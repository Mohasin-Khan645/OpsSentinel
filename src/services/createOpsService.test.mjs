import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'vite';

test('demo mode remains independent of AWS authentication and requests', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: {
      middlewareMode: true,
      ws: false,
    },
    appType: 'custom',
  });

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error('Demo mode must not call the AWS API.');
  };

  try {
    const { createOpsService } = await vite.ssrLoadModule('/src/services/createOpsService.ts');
    const { resolveRuntimeDataMode } = await vite.ssrLoadModule('/src/config/dataMode.ts');
    const selectedMode = resolveRuntimeDataMode('aws', {
      getItem() {
        return 'demo';
      },
    });
    const defaultService = createOpsService(undefined);
    const service = createOpsService(selectedMode.mode, 'https://api.example.test/prod', {
      roles: ['ADMIN'],
      getAccessToken: async () => {
        throw new Error('Demo mode must not request a Cognito access token.');
      },
      onUnauthorized() {
        throw new Error('Demo mode must not handle AWS API authorization.');
      },
    });

    assert.equal(defaultService.mode, 'demo');
    assert.equal(selectedMode.mode, 'demo');
    assert.equal(service.mode, 'demo');
    assert.equal(service.getRuntimeStatus().mode, 'demo');
    assert.equal(service.getRuntimeStatus().state, 'connected');

    await service.initialize();
    await service.refresh();

    assert.ok(service.getSnapshot().incidents.length > 0);
    assert.equal(service.getRuntimeStatus().state, 'connected');
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test('AWS mode without Cognito integration fails closed before making API requests', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: {
      middlewareMode: true,
      ws: false,
    },
    appType: 'custom',
  });

  const originalFetch = globalThis.fetch;
  let requestCount = 0;
  globalThis.fetch = async () => {
    requestCount += 1;
    throw new Error('An unauthenticated AWS API request must not be sent.');
  };

  try {
    const { createOpsService } = await vite.ssrLoadModule('/src/services/createOpsService.ts');
    const service = createOpsService('aws', 'https://api.example.test/prod');

    await service.initialize();

    assert.equal(service.getRuntimeStatus().state, 'error');
    assert.match(service.getRuntimeStatus().message, /requires Cognito authentication/);
    assert.equal(requestCount, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});
