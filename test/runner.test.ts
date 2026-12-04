import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { loadConfig } from '../src/config.js';
import { missingEnvironment, runChecks } from '../src/runner.js';
import type { AddressInfo } from 'node:net';

async function fixture(
  handler: (
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse
  ) => void
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: async (): Promise<void> => {
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
    }
  };
}

test('retries transient status, verifies JSON and header, redacts query values', async () => {
  let requests = 0;
  const service = await fixture((_req, res) => {
    requests += 1;
    res.writeHead(requests < 2 ? 503 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok' }));
  });
  try {
    const cfg = loadConfig(
      `name: Local\nrequiredEnv: []\nchecks:\n  - name: Ready\n    kind: readiness\n    url: ${service.url}/ready?token=topsecret\n    expectedStatus: [200]\n    timeoutMs: 500\n    retries: 2\n    backoffMs: 1\n    json: { path: status, equals: ok }\n    headers: [{ name: content-type, equals: application/json }]\n`
    );
    const report = await runChecks(cfg);
    assert.equal(report.status, 'passed');
    assert.equal(report.checks[0]?.attempts, 2);
    assert.match(report.checks[0]?.url ?? '', /\[REDACTED\]/);
    assert.doesNotMatch(JSON.stringify(report), /topsecret/);
  } finally {
    await service.close();
  }
});

test('reports assertion failure without returning body or expected value', async () => {
  const service = await fixture((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"token":"sensitive-body"}');
  });
  try {
    const cfg = loadConfig(
      `name: Local\nrequiredEnv: []\nchecks:\n  - name: Contract\n    kind: endpoint\n    url: ${service.url}/x\n    expectedStatus: [200]\n    timeoutMs: 500\n    retries: 2\n    backoffMs: 1\n    json: { path: token, equals: expected-secret }\n`
    );
    const report = await runChecks(cfg);
    assert.equal(report.checks[0]?.failureClass, 'assertion');
    assert.equal(report.checks[0]?.attempts, 1);
    assert.doesNotMatch(JSON.stringify(report), /sensitive-body|expected-secret/);
  } finally {
    await service.close();
  }
});

test('distinguishes connection failures and missing environment without values', async () => {
  const cfg = loadConfig(
    `name: Local\nrequiredEnv: [PRIVATE_KEY]\nchecks:\n  - name: Down\n    kind: health\n    url: http://127.0.0.1:1\n    expectedStatus: [200]\n    timeoutMs: 200\n    retries: 0\n    backoffMs: 0\n`
  );
  assert.deepEqual(missingEnvironment(cfg.requiredEnv, { PRIVATE_KEY: '' }), ['PRIVATE_KEY']);
  const report = await runChecks(cfg);
  assert.equal(report.checks[0]?.failureClass, 'connection');
});

test('classifies request timeouts and malformed JSON responses', async () => {
  const service = await fixture((req, res) => {
    if (req.url === '/slow') {
      setTimeout(() => {
        res.writeHead(200);
        res.end('late');
      }, 300);
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{not-json');
  });
  try {
    const timeoutConfig = loadConfig(
      `name: Local\nrequiredEnv: []\nchecks:\n  - name: Slow\n    kind: health\n    url: ${service.url}/slow\n    expectedStatus: [200]\n    timeoutMs: 100\n    retries: 0\n    backoffMs: 0\n`
    );
    const timeoutReport = await runChecks(timeoutConfig);
    assert.equal(timeoutReport.checks[0]?.failureClass, 'timeout');

    const formatConfig = loadConfig(
      `name: Local\nrequiredEnv: []\nchecks:\n  - name: Invalid JSON\n    kind: endpoint\n    url: ${service.url}/invalid\n    expectedStatus: [200]\n    timeoutMs: 500\n    retries: 0\n    backoffMs: 0\n    json: { path: status, equals: ok }\n`
    );
    const formatReport = await runChecks(formatConfig);
    assert.equal(formatReport.checks[0]?.failureClass, 'response_format');
    assert.doesNotMatch(JSON.stringify(formatReport), /not-json/);
  } finally {
    await service.close();
  }
});
