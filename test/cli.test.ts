import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main, EXIT } from '../src/cli.js';
import type { AddressInfo } from 'node:net';

interface Captured<T> {
  result: T;
  stdout: string[];
  stderr: string[];
}

async function captureOutput<T>(action: () => Promise<T>): Promise<Captured<T>> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (...values: unknown[]): void => {
    stdout.push(values.map(String).join(' '));
  };
  console.error = (...values: unknown[]): void => {
    stderr.push(values.map(String).join(' '));
  };
  try {
    return { result: await action(), stdout, stderr };
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
}

async function withDirectory<T>(action: (directory: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), 'deploy-check-cli-test-'));
  try {
    return await action(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function localService(
  handler: (req: IncomingMessage, res: ServerResponse) => void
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

test('captures expected usage output and returns stable help and usage codes', async () => {
  const help = await captureOutput(() => main(['--help']));
  assert.equal(help.result, EXIT.passed);
  assert.match(help.stdout.join('\n'), /Usage: deploy-check/);
  assert.deepEqual(help.stderr, []);

  const usage = await captureOutput(() => main([]));
  assert.equal(usage.result, EXIT.usage);
  assert.match(usage.stderr.join('\n'), /Usage: deploy-check/);
  assert.deepEqual(usage.stdout, []);
});

test('returns configuration-invalid code 2 and valid JSON for oversized config', async () => {
  await withDirectory(async (directory) => {
    const path = join(directory, 'oversized.yaml');
    const marker = 'OVERSIZED_CONFIG_CONTENT_MARKER';
    await writeFile(path, Buffer.from(marker.repeat(9000)));
    const captured = await captureOutput(() => main([path, '--json'], {}));
    assert.equal(captured.result, EXIT.configurationInvalid);
    assert.deepEqual(captured.stderr, []);
    const report = JSON.parse(captured.stdout.join('\n')) as {
      status: string;
      failures: Array<{ classification: string; message: string }>;
    };
    assert.equal(report.status, 'configuration_invalid');
    assert.equal(report.failures[0]?.classification, 'configuration_invalid');
    assert.match(report.failures[0]?.message ?? '', /256 KiB/);
    assert.doesNotMatch(JSON.stringify(report), /OVERSIZED_CONFIG_CONTENT_MARKER/);
  });
});

test('returns valid JSON and correct exit codes for successful and failed smoke checks', async () => {
  const privateBody = 'CLI_FIXTURE_PRIVATE_RESPONSE_MARKER';
  const service = await localService((req, res) => {
    if (req.url === '/success') {
      res.writeHead(200);
      res.end('healthy');
      return;
    }
    res.writeHead(503);
    res.end(privateBody);
  });
  try {
    await withDirectory(async (directory) => {
      const successPath = join(directory, 'success.yaml');
      const failurePath = join(directory, 'failure.yaml');
      const config = (name: string, path: string): string =>
        `name: ${name}\nrequiredEnv: []\nchecks:\n  - name: HTTP check\n    kind: health\n    url: ${service.url}${path}\n    expectedStatus: [200]\n    timeoutMs: 500\n    retries: 0\n    backoffMs: 0\n`;
      await writeFile(successPath, config('Successful local check', '/success'));
      await writeFile(
        failurePath,
        config('Failed local check', '/failure?token=CLI_FIXTURE_QUERY_MARKER')
      );

      const success = await captureOutput(() => main([successPath, '--json'], {}));
      assert.equal(success.result, EXIT.passed);
      assert.deepEqual(success.stderr, []);
      assert.equal((JSON.parse(success.stdout.join('\n')) as { status: string }).status, 'passed');

      const failure = await captureOutput(() => main([failurePath, '--json'], {}));
      assert.equal(failure.result, EXIT.failed);
      assert.deepEqual(failure.stderr, []);
      const report = JSON.parse(failure.stdout.join('\n')) as {
        status: string;
        checks: Array<{ failureClass?: string; url: string }>;
      };
      assert.equal(report.status, 'failed');
      assert.equal(report.checks[0]?.failureClass, 'http_status');
      const serialized = JSON.stringify(report);
      assert.match(report.checks[0]?.url ?? '', /\[REDACTED\]/);
      assert.doesNotMatch(
        serialized,
        /CLI_FIXTURE_QUERY_MARKER|CLI_FIXTURE_PRIVATE_RESPONSE_MARKER/
      );
    });
  } finally {
    await service.close();
  }
});

test('emits valid JSON for malformed configuration and missing environment', async () => {
  await withDirectory(async (directory) => {
    const malformed = join(directory, 'malformed.yaml');
    const missingEnvironment = join(directory, 'missing-env.yaml');
    await writeFile(malformed, 'name: [invalid');
    await writeFile(
      missingEnvironment,
      'name: Safe\nrequiredEnv: [PRIVATE_API_TOKEN]\nchecks:\n  - name: Health\n    kind: health\n    url: https://service.example.invalid/health\n    expectedStatus: [200]\n    timeoutMs: 500\n    retries: 0\n    backoffMs: 0\n'
    );

    const invalid = await captureOutput(() => main([malformed, '--json'], {}));
    assert.equal(invalid.result, EXIT.configurationInvalid);
    assert.equal(
      (JSON.parse(invalid.stdout.join('\n')) as { status: string }).status,
      'configuration_invalid'
    );

    const absent = await captureOutput(() => main([missingEnvironment, '--json'], {}));
    assert.equal(absent.result, EXIT.configurationInvalid);
    const report = JSON.parse(absent.stdout.join('\n')) as {
      status: string;
      failures: Array<{ classification: string; message: string }>;
    };
    assert.equal(report.status, 'configuration_invalid');
    assert.equal(report.failures[0]?.classification, 'missing_environment');
    assert.match(report.failures[0]?.message ?? '', /PRIVATE_API_TOKEN/);
  });
});
