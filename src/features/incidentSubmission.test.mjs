import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'vite';

const validIncidentInput = {
  title: 'Queue processing delay',
  description: 'The queue is processing messages more slowly than expected.',
  severity: 'Warning',
  category: 'Application',
  resourceId: 'worker-01',
  environment: 'Staging',
};

async function withIncidentSubmission(run) {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const module = await vite.ssrLoadModule('/src/features/incidentSubmission.ts');
    await run(module, vite);
  } finally {
    await vite.close();
  }
}

function createService(mode, createIncident) {
  return {
    mode,
    createIncident,
  };
}

test('valid AWS incident form invokes the selected service once', async () => {
  await withIncidentSubmission(async ({ submitIncidentForm }) => {
    const createdIncident = { id: 'INC-101' };
    const calls = [];
    const service = createService('aws', async (input) => {
      calls.push(input);
      return createdIncident;
    });

    const result = await submitIncidentForm(service, 'aws', validIncidentInput);

    assert.deepEqual(result, { status: 'created', id: 'INC-101', mode: 'aws' });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].title, validIncidentInput.title);
  });
});

test('invalid incident form returns field errors and does not invoke the service', async () => {
  await withIncidentSubmission(async ({ submitIncidentForm }) => {
    let createCalls = 0;
    const service = createService('aws', async () => {
      createCalls += 1;
      return { id: 'INC-102' };
    });

    const result = await submitIncidentForm(service, 'aws', {
      ...validIncidentInput,
      title: 'bad',
      description: 'short',
    });

    assert.equal(result.status, 'invalid');
    assert.match(result.errors.title, /at least 5 characters/);
    assert.match(result.errors.description, /operational description/);
    assert.equal(createCalls, 0);
  });
});

test('demo success is identified as demo and a stale demo service cannot claim AWS success', async () => {
  await withIncidentSubmission(async ({ submitIncidentForm }) => {
    let demoCalls = 0;
    const demoService = createService('demo', async () => {
      demoCalls += 1;
      return { id: 'INC-DEMO-01' };
    });

    const demoResult = await submitIncidentForm(demoService, 'demo', validIncidentInput);
    assert.deepEqual(demoResult, { status: 'created', id: 'INC-DEMO-01', mode: 'demo' });

    const mismatchedResult = await submitIncidentForm(demoService, 'aws', validIncidentInput);
    assert.equal(mismatchedResult.status, 'failed');
    assert.match(mismatchedResult.message, /active data mode changed/);
    assert.equal(demoCalls, 1);
  });
});

test('API errors shown by the incident form include their HTTP status', async () => {
  await withIncidentSubmission(async ({ formatIncidentSubmissionError }, vite) => {
    const { ApiRequestError } = await vite.ssrLoadModule('/src/services/awsApiService.ts');

    assert.equal(
      formatIncidentSubmissionError(
        new ApiRequestError('The request could not be completed.', 500),
      ),
      'The request could not be completed. (HTTP 500).',
    );
  });
});
