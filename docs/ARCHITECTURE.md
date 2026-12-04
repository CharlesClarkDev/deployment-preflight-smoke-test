# Architecture

## Execution flow

```text
YAML file
   │ parse (aliases disabled; duplicate keys rejected)
   ▼
Strict schema + semantic URL/name checks
   │ required environment names checked, values never emitted
   ▼
Bounded concurrent GET checks
   │ timeout + retry policy + response assertions
   ▼
Human summary or stable JSON report + exit code
```

The CLI owns file input, preflight, report formatting, and exit behavior. The configuration module parses YAML and checks its structure and cross-field constraints. The runner performs independent checks concurrently using Node `fetch`; each request has a timeout and retry loop, and response inspection stops at 64 KiB. JSON assertions traverse only plain object keys through a dot-separated safe path. The local demo starts a loopback HTTP server on an ephemeral port and supplies temporary config files to the same CLI entry point.

## Bounds and failure classes

The schema limits check count, URL and name sizes, status assertions, timeouts, retries, backoff, header assertions, JSON path lengths, and expected string lengths. Failures are classified as `configuration_invalid`, `missing_environment`, `connection`, `timeout`, `http_status`, `response_format`, or `assertion`. Connection, timeout, and status failures may be retried. Format and assertion failures do not retry because another attempt would not change the configured contract and could hide a persistent response defect.

## Dependencies

Runtime packages are `yaml` for safe YAML parsing and `ajv` for strict JSON-schema validation. HTTP, timers, file access, JSON handling, and tests use Node.js built-ins. TypeScript, ESLint, Prettier, and `tsx` are development dependencies.
