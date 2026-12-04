import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main, EXIT } from '../src/cli.js';

const yaml = `name: Safe\nrequiredEnv: [API_TOKEN]\nchecks:\n  - name: Health\n    kind: health\n    url: http://127.0.0.1:1\n    expectedStatus: [200]\n    timeoutMs: 100\n    retries: 0\n    backoffMs: 0\n`;

test('returns stable usage, missing-environment, and config exit codes', async () => {
  assert.equal(await main([]), EXIT.usage);
  assert.equal(await main(['missing-file.yaml']), EXIT.configurationInvalid);
  const dir = await mkdtemp(join(tmpdir(), 'deploy-check-test-'));
  const path = join(dir, 'config.yaml');
  try {
    await writeFile(path, yaml);
    assert.equal(await main([path, '--json'], { API_TOKEN: '' }), EXIT.configurationInvalid);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
