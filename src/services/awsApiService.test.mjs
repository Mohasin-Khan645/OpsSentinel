import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'vite';

function mockBrowserTimers() {
  const originalWindow = globalThis.window;
  globalThis.window = {
    setTimeout,
    clearTimeout,
  };

  return () => {
    globalThis.window = originalWindow;
  };
}

function apiResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return payload;
    },
  };
}

test('AWS requests use only the current access token as the bearer credential', async () => {
  const restoreWindow = mockBrowserTimers();
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });
  const originalFetch = globalThis.fetch;
  let requestHeaders;

  globalThis.fetch = async (_url, init) => {
    requestHeaders = new Headers(init.headers);
    return apiResponse(200, { data: { id: 'INC-1' } });
  };

  try {
    const { AwsApiService } = await vite.ssrLoadModule('/src/services/awsApiService.ts');
    const service = new AwsApiService('https://api.example.test/prod', undefined, {
      roles: ['RESPONDER'],
      getAccessToken: async () => 'access-only-token',
      onUnauthorized() {},
    });

    const incident = await service.getIncidentById('INC-1');

    assert.equal(incident.id, 'INC-1');
    assert.equal(requestHeaders.get('authorization'), 'Bearer access-only-token');
    assert.equal(requestHeaders.get('authorization')?.includes('id-token'), false);
  } finally {
    globalThis.fetch = originalFetch;
    restoreWindow();
    await vite.close();
  }
});

test('AWS incident creation sends the expected POST and refreshes the incident list', async () => {
  const restoreWindow = mockBrowserTimers();
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });
  const originalFetch = globalThis.fetch;
  const originalConsoleInfo = console.info;
  const originalConsoleWarn = console.warn;
  const requests = [];
  const accessToken = 'must-not-appear-in-diagnostics';
  const incidentTitle = 'Sensitive sample title must not be logged';
  const diagnosticOutput = [];

  console.info = (...values) => diagnosticOutput.push(values);
  console.warn = (...values) => diagnosticOutput.push(values);
  const createdIncident = { id: 'INC-CREATED-01', title: incidentTitle };

  globalThis.fetch = async (url, init = {}) => {
    const requestUrl = new URL(url);
    const method = init.method ?? 'GET';
    const headers = new Headers(init.headers);
    requests.push({ url: requestUrl, method, headers, body: init.body });

    if (method === 'POST' && requestUrl.pathname.endsWith('/incidents')) {
      return apiResponse(201, { data: createdIncident });
    }

    if (requestUrl.pathname.endsWith('/health')) {
      return apiResponse(200, { data: { status: 'ok' } });
    }

    if (requestUrl.pathname.endsWith('/incidents')) {
      return apiResponse(200, { data: [createdIncident] });
    }

    return apiResponse(200, { data: [] });
  };

  try {
    const { AwsApiService } = await vite.ssrLoadModule('/src/services/awsApiService.ts');
    const service = new AwsApiService('https://api.example.test/staging', undefined, {
      roles: ['ADMIN'],
      getAccessToken: async () => accessToken,
      onUnauthorized() {},
      createIdempotencyKey: () => 'incident-create-key',
    });
    const incidentInput = {
      title: incidentTitle,
      description: 'The queue is processing messages more slowly than expected.',
      severity: 'Warning',
      category: 'Application',
      resourceId: 'worker-01',
      environment: 'Staging',
    };

    const incident = await service.createIncident(incidentInput);

    const postRequest = requests.find((request) => request.method === 'POST');
    assert.ok(postRequest);
    assert.equal(postRequest.url.href, 'https://api.example.test/staging/incidents');
    assert.equal(postRequest.headers.get('content-type'), 'application/json');
    assert.equal(postRequest.headers.get('authorization'), `Bearer ${accessToken}`);
    assert.equal(postRequest.headers.get('idempotency-key'), 'incident-create-key');
    assert.deepEqual(JSON.parse(postRequest.body), incidentInput);
    assert.equal(incident.id, createdIncident.id);
    assert.equal(service.getSnapshot().incidents[0].id, createdIncident.id);
    assert.ok(
      requests.some(
        (request) => request.method === 'GET' && request.url.pathname.endsWith('/incidents'),
      ),
    );
    const serializedDiagnostics = JSON.stringify(diagnosticOutput);
    assert.equal(serializedDiagnostics.includes(accessToken), false);
    assert.equal(serializedDiagnostics.includes(incidentTitle), false);
  } finally {
    globalThis.fetch = originalFetch;
    console.info = originalConsoleInfo;
    console.warn = originalConsoleWarn;
    restoreWindow();
    await vite.close();
  }
});

test('AWS API endpoints require HTTPS except for local development', async () => {
  const restoreWindow = mockBrowserTimers();
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { AwsApiService } = await vite.ssrLoadModule('/src/services/awsApiService.ts');
    const insecureService = new AwsApiService('http://api.example.test/prod', undefined, {
      roles: ['RESPONDER'],
      getAccessToken: async () => 'access-only-token',
      onUnauthorized() {},
    });
    const localService = new AwsApiService('http://localhost:3000/prod', undefined, {
      roles: ['RESPONDER'],
      getAccessToken: async () => 'access-only-token',
      onUnauthorized() {},
    });

    assert.equal(insecureService.getRuntimeStatus().state, 'error');
    assert.match(insecureService.getRuntimeStatus().message, /must use HTTPS/);
    assert.equal(localService.getRuntimeStatus().state, 'loading');
    assert.equal(localService.getRuntimeStatus().apiBaseUrl, 'http://localhost:3000/prod');
  } finally {
    restoreWindow();
    await vite.close();
  }
});

test('AWS API 401 expires the application session and 403 remains an authorization error', async () => {
  const restoreWindow = mockBrowserTimers();
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });
  const originalFetch = globalThis.fetch;
  const unauthorizedCalls = [];

  try {
    const { ApiRequestError, AwsApiService } = await vite.ssrLoadModule(
      '/src/services/awsApiService.ts',
    );

    globalThis.fetch = async () =>
      apiResponse(401, { error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } });
    const unauthorizedService = new AwsApiService('https://api.example.test/prod', undefined, {
      roles: ['RESPONDER'],
      getAccessToken: async () => 'access-only-token',
      onUnauthorized: () => unauthorizedCalls.push('expired'),
    });

    await assert.rejects(unauthorizedService.getIncidentById('INC-1'), (error) => {
      assert.equal(error instanceof ApiRequestError, true);
      assert.equal(error.status, 401);
      return true;
    });
    assert.deepEqual(unauthorizedCalls, ['expired']);

    globalThis.fetch = async () =>
      apiResponse(403, { error: { code: 'FORBIDDEN', message: 'Role is not authorized.' } });
    const forbiddenService = new AwsApiService('https://api.example.test/prod', undefined, {
      roles: ['RESPONDER'],
      getAccessToken: async () => 'access-only-token',
      onUnauthorized: () => unauthorizedCalls.push('unexpected-expiry'),
    });

    await assert.rejects(forbiddenService.getIncidentById('INC-1'), (error) => {
      assert.equal(error.status, 403);
      assert.match(error.message, /Role is not authorized/);
      return true;
    });
    assert.deepEqual(unauthorizedCalls, ['expired']);
  } finally {
    globalThis.fetch = originalFetch;
    restoreWindow();
    await vite.close();
  }
});

test('AWS create requests reuse an idempotency key after an uncertain network failure', async () => {
  const restoreWindow = mockBrowserTimers();
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });
  const originalFetch = globalThis.fetch;
  let keySequence = 0;
  let failFirstCreate = true;
  const createKeys = [];

  try {
    const { AwsApiService } = await vite.ssrLoadModule('/src/services/awsApiService.ts');
    const service = new AwsApiService('https://api.example.test/staging', undefined, {
      roles: ['RESPONDER'],
      getAccessToken: async () => 'access-only-token',
      onUnauthorized() {},
      createIdempotencyKey: () => {
        keySequence += 1;
        return `incident-key-${keySequence}`;
      },
    });
    const incidentInput = {
      title: 'Queue processing delay',
      description: 'The queue is processing messages more slowly than expected.',
      severity: 'Warning',
      category: 'Processing',
      resourceId: 'worker-01',
      environment: 'Staging',
    };

    globalThis.fetch = async (url, init = {}) => {
      const requestUrl = new URL(url);
      const method = init.method ?? 'GET';

      if (method === 'POST' && requestUrl.pathname.endsWith('/incidents')) {
        const headers = new Headers(init.headers);
        createKeys.push(headers.get('idempotency-key'));

        if (failFirstCreate) {
          failFirstCreate = false;
          throw new TypeError('Simulated network interruption.');
        }

        return apiResponse(201, {
          data: {
            id: 'INC-RETRY-01',
            title: incidentInput.title,
          },
        });
      }

      if (requestUrl.pathname.endsWith('/health')) {
        return apiResponse(200, { data: { status: 'ok' } });
      }

      return apiResponse(200, { data: [] });
    };

    await assert.rejects(service.createIncident(incidentInput), /could not be reached/);
    const created = await service.createIncident(incidentInput);
    const createdAgain = await service.createIncident(incidentInput);

    assert.equal(created.id, 'INC-RETRY-01');
    assert.equal(createdAgain.id, 'INC-RETRY-01');
    assert.deepEqual(createKeys, ['incident-key-1', 'incident-key-1', 'incident-key-2']);
  } finally {
    globalThis.fetch = originalFetch;
    restoreWindow();
    await vite.close();
  }
});
