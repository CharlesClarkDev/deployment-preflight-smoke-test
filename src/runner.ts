import type { AppConfig, CheckDefinition, CheckResult, FailureClass, RunReport } from './types.js';

const MAX_RESPONSE_BYTES = 65_536;

function safeUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.username = '';
    url.password = '';
    for (const key of [...url.searchParams.keys()]) url.searchParams.set(key, '[REDACTED]');
    url.hash = '';
    return url.toString().replaceAll('%5BREDACTED%5D', '[REDACTED]');
  } catch {
    return '[invalid URL]';
  }
}

async function readBounded(response: Response): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error('response_too_large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

function jsonPathValue(root: unknown, path: string): unknown {
  let value: unknown = root;
  for (const segment of path.split('.')) {
    if (
      value === null ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !Object.hasOwn(value, segment)
    )
      return undefined;
    value = (value as Record<string, unknown>)[segment];
  }
  return value;
}

interface AttemptOutcome {
  ok: boolean;
  failureClass?: FailureClass;
  message: string;
  retryable: boolean;
}

async function attempt(check: CheckDefinition): Promise<AttemptOutcome> {
  let response: Response;
  try {
    response = await fetch(check.url, {
      method: 'GET',
      headers: { accept: 'application/json, text/plain;q=0.9, */*;q=0.1' },
      redirect: 'manual',
      signal: AbortSignal.timeout(check.timeoutMs)
    });
  } catch (error) {
    const timedOut =
      error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    return {
      ok: false,
      failureClass: timedOut ? 'timeout' : 'connection',
      message: timedOut
        ? `Request exceeded ${check.timeoutMs} ms.`
        : 'Could not connect to the target.',
      retryable: true
    };
  }
  if (!check.expectedStatus.includes(response.status)) {
    await response.body?.cancel();
    return {
      ok: false,
      failureClass: 'http_status',
      message: `Received HTTP ${response.status}; expected an allowed status.`,
      retryable: true
    };
  }
  for (const assertion of check.headers ?? []) {
    const actual = response.headers.get(assertion.name);
    if (actual !== assertion.equals) {
      await response.body?.cancel();
      return {
        ok: false,
        failureClass: 'assertion',
        message: `Response header "${assertion.name}" did not match its configured expectation.`,
        retryable: false
      };
    }
  }
  if (check.json) {
    let payload: unknown;
    try {
      const text = await readBounded(response);
      payload = JSON.parse(text) as unknown;
    } catch (error) {
      const oversized = error instanceof Error && error.message === 'response_too_large';
      return {
        ok: false,
        failureClass: 'response_format',
        message: oversized
          ? 'Response exceeded the 64 KiB inspection limit.'
          : 'Expected a JSON response but received invalid or unreadable content.',
        retryable: false
      };
    }
    if (jsonPathValue(payload, check.json.path) !== check.json.equals) {
      return {
        ok: false,
        failureClass: 'assertion',
        message: `JSON field "${check.json.path}" did not match its configured expectation.`,
        retryable: false
      };
    }
  } else {
    await response.body?.cancel();
  }
  return { ok: true, message: 'HTTP response and configured assertions passed.', retryable: false };
}

async function runCheck(check: CheckDefinition): Promise<CheckResult> {
  const started = Date.now();
  let outcome: AttemptOutcome = {
    ok: false,
    failureClass: 'connection',
    message: 'Check did not run.',
    retryable: false
  };
  let attempts = 0;
  for (let index = 0; index <= check.retries; index += 1) {
    attempts += 1;
    outcome = await attempt(check);
    if (outcome.ok || !outcome.retryable || index === check.retries) break;
    const delay = check.backoffMs * (index + 1);
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
  }
  const result: CheckResult = {
    name: check.name,
    kind: check.kind,
    status: outcome.ok ? 'passed' : 'failed',
    attempts,
    durationMs: Date.now() - started,
    message: outcome.message,
    url: safeUrl(check.url)
  };
  if (outcome.failureClass) result.failureClass = outcome.failureClass;
  return result;
}

export function missingEnvironment(required: string[], env: NodeJS.ProcessEnv): string[] {
  return required.filter((name) => !env[name]?.trim());
}

export async function runChecks(config: AppConfig): Promise<RunReport> {
  const startedAt = new Date().toISOString();
  const start = Date.now();
  const results = await Promise.all(config.checks.map(runCheck));
  const failures = results.flatMap((result) =>
    result.failureClass
      ? [{ classification: result.failureClass, message: `${result.name}: ${result.message}` }]
      : []
  );
  return {
    project: config.name,
    status: failures.length ? 'failed' : 'passed',
    startedAt,
    durationMs: Date.now() - start,
    checks: results,
    failures
  };
}
