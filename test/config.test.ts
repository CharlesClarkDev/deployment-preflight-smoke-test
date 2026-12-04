import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, ConfigError } from '../src/config.js';

const valid = `name: Sample\nrequiredEnv: [API_TOKEN]\nchecks:\n  - name: Health\n    kind: health\n    url: https://example.test/health\n    expectedStatus: [200]\n    timeoutMs: 500\n    retries: 1\n    backoffMs: 10\n`;

test('accepts a bounded HTTP check and required environment names', () => {
  assert.equal(loadConfig(valid).checks[0]?.name, 'Health');
});

test('rejects unsupported protocols and URL credentials', () => {
  assert.throws(
    () => loadConfig(valid.replace('https://example.test', 'ftp://example.test')),
    ConfigError
  );
  assert.throws(
    () => loadConfig(valid.replace('https://example.test', 'https://user:pass@example.test')),
    ConfigError
  );
});

test('rejects unknown keys, duplicate check names and unsafe JSON paths', () => {
  assert.throws(() => loadConfig(`${valid}extra: true\n`), ConfigError);
  assert.throws(
    () =>
      loadConfig(
        valid.replace(
          '    backoffMs: 10',
          '    backoffMs: 10\n  - name: health\n    kind: health\n    url: https://example.test/a\n    expectedStatus: [200]\n    timeoutMs: 500\n    retries: 0\n    backoffMs: 0'
        )
      ),
    /unique/
  );
  assert.throws(
    () =>
      loadConfig(
        valid.replace('backoffMs: 10', 'backoffMs: 10\n    json: { path: "a[0].b", equals: true }')
      ),
    /schema/
  );
});

test('rejects YAML duplicate keys and unbounded settings', () => {
  assert.throws(
    () => loadConfig(valid.replace('name: Sample', 'name: Sample\nname: Duplicate')),
    /YAML/
  );
  assert.throws(() => loadConfig(valid.replace('timeoutMs: 500', 'timeoutMs: 50000')), /schema/);
});

test('rejects case-insensitive duplicate header assertions and invalid environment names', () => {
  const duplicateHeaders = valid.replace(
    'backoffMs: 10',
    'backoffMs: 10\n    headers: [{ name: Content-Type, equals: application/json }, { name: content-type, equals: text/plain }]'
  );
  assert.throws(() => loadConfig(duplicateHeaders), /duplicate header assertions/i);

  const invalidEnvironmentName = valid.replace('API_TOKEN', 'api_token');
  assert.throws(() => loadConfig(invalidEnvironmentName), /schema/);
});
