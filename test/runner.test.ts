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

test('rejects oversized inspected responses without disclosing response contents', async () => {
  const marker = 'OVERSIZED_FIXTURE_BODY_MARKER';
  const payload = Buffer.from(marker.repeat(3000));
  const service = await fixture((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(payload);
  });
  try {
    const config = loadConfig(
      `name: Local\nrequiredEnv: []\nchecks:\n  - name: Large payload\n    kind: endpoint\n    url: ${service.url}/large\n    expectedStatus: [200]\n    timeoutMs: 1000\n    retries: 3\n    backoffMs: 1\n    json: { path: ok, equals: true }\n`
    );
    const report = await runChecks(config);
    const serialized = JSON.stringify(report);
    assert.equal(report.checks[0]?.failureClass, 'response_format');
    assert.equal(report.checks[0]?.attempts, 1);
    assert.match(report.checks[0]?.message ?? '', /64 KiB/);
    assert.doesNotMatch(serialized, /OVERSIZED_FIXTURE_BODY_MARKER/);
  } finally {
    await service.close();
  }
});

test('classifies header mismatches without retrying or disclosing either value', async () => {
  let requests = 0;
  const actualValue = 'fixture-header-actual-value';
  const expectedValue = 'fixture-header-expected-value';
  const service = await fixture((_req, res) => {
    requests += 1;
    res.writeHead(200, { 'x-release-label': actualValue });
    res.end('fixture response');
  });
  try {
    const config = loadConfig(
      `name: Local\nrequiredEnv: []\nchecks:\n  - name: Release label\n    kind: endpoint\n    url: ${service.url}/version\n    expectedStatus: [200]\n    timeoutMs: 500\n    retries: 4\n    backoffMs: 1\n    headers: [{ name: x-release-label, equals: ${expectedValue} }]\n`
    );
    const report = await runChecks(config);
    const serialized = JSON.stringify(report);
    assert.equal(report.checks[0]?.failureClass, 'assertion');
    assert.equal(report.checks[0]?.attempts, 1);
    assert.equal(requests, 1);
    assert.doesNotMatch(serialized, /fixture-header-actual-value|fixture-header-expected-value/);
    assert.doesNotMatch(serialized, /fixture response/);
  } finally {
    await service.close();
  }
});

test('retries unexpected statuses through the configured limit and reports exact attempts', async () => {
  let requests = 0;
  const service = await fixture((_req, res) => {
    requests += 1;
    res.writeHead(503, { 'content-type': 'text/plain' });
    res.end('fixture status response');
  });
  try {
    const config = loadConfig(
      `name: Local\nrequiredEnv: []\nchecks:\n  - name: Readiness\n    kind: readiness\n    url: ${service.url}/ready\n    expectedStatus: [200]\n    timeoutMs: 500\n    retries: 2\n    backoffMs: 0\n`
    );
    const report = await runChecks(config);
    assert.equal(report.checks[0]?.failureClass, 'http_status');
    assert.equal(report.checks[0]?.attempts, 3);
    assert.equal(requests, 3);
    assert.doesNotMatch(JSON.stringify(report), /fixture status response/);
  } finally {
    await service.close();
  }
});

test('supports nested JSON paths and safely reports a missing field', async () => {
  const privateMarker = 'fixture-json-response-marker';
  const service = await fixture((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: { status: 'ready' }, note: privateMarker }));
  });
  try {
    const config = loadConfig(
      `name: Local\nrequiredEnv: []\nchecks:\n  - name: Nested field\n    kind: health\n    url: ${service.url}/nested?key=fixture-query-value\n    expectedStatus: [200]\n    timeoutMs: 500\n    retries: 0\n    backoffMs: 0\n    json: { path: data.status, equals: ready }\n  - name: Missing field\n    kind: endpoint\n    url: ${service.url}/missing\n    expectedStatus: [200]\n    timeoutMs: 500\n    retries: 0\n    backoffMs: 0\n    json: { path: data.absent, equals: fixture-expected-value }\n`
    );
    const report = await runChecks(config);
    const serialized = JSON.stringify(report);
    assert.deepEqual(
      report.checks.map((check) => check.status),
      ['passed', 'failed']
    );
    assert.equal(report.checks[1]?.failureClass, 'assertion');
    assert.match(report.checks[0]?.url ?? '', /\[REDACTED\]/);
    assert.doesNotMatch(
      serialized,
      /fixture-query-value|fixture-json-response-marker|fixture-expected-value/
    );
  } finally {
    await service.close();
  }
});

test('aggregates every check in input order and keeps report values redacted', async () => {
  const calls = new Map<string, number>();
  const service = await fixture((req, res) => {
    const path = req.url?.split('?')[0] ?? '/unknown';
    calls.set(path, (calls.get(path) ?? 0) + 1);
    if (path === '/unavailable') {
      res.writeHead(503);
      res.end('fixture-downstream-response-marker');
      return;
    }
    if (path === '/contract') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"state":"degraded","note":"fixture-private-response-marker"}');
      return;
    }
    res.writeHead(200);
    res.end('fixture healthy response');
  });
  try {
    const config = loadConfig(
      `name: Local\nrequiredEnv: []\nchecks:\n  - name: First unavailable\n    kind: readiness\n    url: ${service.url}/unavailable?access_token=fixture-query-secret\n    expectedStatus: [200]\n    timeoutMs: 500\n    retries: 0\n    backoffMs: 0\n  - name: Second healthy\n    kind: health\n    url: ${service.url}/healthy\n    expectedStatus: [200]\n    timeoutMs: 500\n    retries: 0\n    backoffMs: 0\n  - name: Third contract\n    kind: endpoint\n    url: ${service.url}/contract\n    expectedStatus: [200]\n    timeoutMs: 500\n    retries: 0\n    backoffMs: 0\n    json: { path: state, equals: available }\n`
    );
    const report = await runChecks(config);
    const serialized = JSON.stringify(report);
    assert.equal(report.status, 'failed');
    assert.deepEqual(
      report.checks.map((check) => check.name),
      ['First unavailable', 'Second healthy', 'Third contract']
    );
    assert.deepEqual(
      report.checks.map((check) => check.status),
      ['failed', 'passed', 'failed']
    );
    assert.equal(calls.get('/unavailable'), 1);
    assert.equal(calls.get('/healthy'), 1);
    assert.equal(calls.get('/contract'), 1);
    assert.doesNotMatch(
      serialized,
      /fixture-query-secret|fixture-downstream-response-marker|fixture-private-response-marker|fixture healthy response/
    );
  } finally {
    await service.close();
  }
});
