# Deployment Preflight Smoke Test

Deployments can appear successful while the application is unusable: required configuration may be missing, readiness may still be failing, a dependency may be unavailable, or a critical route may return the wrong response. This small CLI checks those conditions before or after a deployment and gives a concise diagnosis suitable for a developer or CI job.

**This is an original demonstration project.** Its illustrative configuration, local demo fixture service, and test data are examples. It does not represent paid client work or a real production deployment.

## What it does

- Validates a declarative YAML file against a strict schema and rejects unknown keys, duplicate names, unsafe URLs, and out-of-range limits.
- Checks that named environment variables exist and are nonblank without reading or printing their values.
- Sends bounded HTTP GET requests for health, readiness, and selected endpoint checks.
- Asserts allowed status codes, selected headers, and simple JSON fields such as `data.status`.
- Retries transient connection, timeout, and HTTP status failures with deterministic linear backoff.
- Prints a concise terminal summary or machine-readable JSON. URLs have query values redacted; response bodies and environment values are never included in reports.

It does not run commands from configuration, evaluate expressions, or expose a server interface.

## Requirements and installation

Node.js 22 is required. From a clean checkout:

```sh
npm ci
npm run build
```

For a local development invocation, use `node --import tsx src/cli.ts ...`. After building, the executable is `node dist/src/cli.js` (or `deploy-check` when installed from a package).

## Configuration

```yaml
name: Example service
requiredEnv:
  - SERVICE_API_TOKEN
checks:
  - name: Health
    kind: health
    url: https://service.example.invalid/health
    expectedStatus: [200]
    timeoutMs: 1500
    retries: 0
    backoffMs: 100
    json: { path: status, equals: ok }
  - name: Readiness
    kind: readiness
    url: https://service.example.invalid/ready
    expectedStatus: [200]
    timeoutMs: 2000
    retries: 3
    backoffMs: 250
  - name: Create order route
    kind: endpoint
    url: https://service.example.invalid/api/orders
    expectedStatus: [200, 201]
    timeoutMs: 2000
    retries: 1
    backoffMs: 200
    headers:
      - { name: content-type, equals: application/json }
```

Allowed check kinds are `health`, `readiness`, and `endpoint`; each is an HTTP GET, and the kind is descriptive. URLs must be HTTP or HTTPS and cannot embed credentials. Timeouts are 100–10,000 ms, retries 0–5, and backoff 0–2,000 ms. Linear backoff waits `backoffMs × n` after failed attempt _n_. Checks are limited to 30, and JSON response inspection is capped at 64 KiB. JSON paths are dot-separated object keys containing letters, numbers, underscores, or hyphens; arrays, indexes, wildcards, and expressions are deliberately unsupported. JSON assertions compare primitive values, while response-header assertions compare the complete returned value as an exact string.

## Use

```sh
node --import tsx src/cli.ts --help
```

The checked-in `fixtures/example.yaml` is an illustrative template rather than a runnable configuration: its hosts use the reserved `.invalid` domain and are not expected to resolve or pass. Replace them with reviewed targets, adjust the synthetic check names and expectations, and set the listed environment variables before running the customized file:

```sh
node --import tsx src/cli.ts fixtures/example.yaml
node --import tsx src/cli.ts fixtures/example.yaml --json
```

The automated demonstration is `npm run demo`; it creates temporary configuration for its own local fixture service on an ephemeral loopback port.

The human report shows check name, kind, status, attempts, duration, and a redacted target URL. JSON output contains `project`, `status`, `startedAt`, `durationMs`, `checks`, and `failures`; each check has a stable classification when it fails. Failure reports contain no response body and do not echo configured expected values. The JSON `startedAt` is a timestamp, while all demo outcomes and exit codes are deterministic.

### Exit codes

| Code | Meaning                                                                       |
| ---- | ----------------------------------------------------------------------------- |
| `0`  | All preflight and smoke checks passed, or help was requested                  |
| `1`  | One or more HTTP checks failed, or an unexpected internal error occurred      |
| `2`  | Configuration is unreadable/invalid or required environment names are missing |
| `64` | CLI usage error                                                               |

Failure classes are `configuration_invalid`, `missing_environment`, `connection`, `timeout`, `http_status`, `response_format`, and `assertion`.

## Demonstration

```sh
npm run demo
```

The demo starts a fixture HTTP server bound only to an ephemeral loopback port. It shows: successful config and environment preflight; readiness returning two temporary 503 statuses before passing on its third attempt; passing health and critical-route checks; a controlled JSON assertion failure; and JSON report output with exit code `1`. It makes no external network or account requests and removes temporary YAML files when it finishes.

## Development quality checks

```sh
npm ci
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
npm run demo
npm audit --omit=dev
```

Tests use Node's test runner and ephemeral loopback fixtures. No external service is contacted.

## Security and production considerations

See [Security](docs/SECURITY.md), [Architecture](docs/ARCHITECTURE.md), and [Case study](docs/CASE_STUDY.md). The CLI redacts URL query values and URL credentials are rejected. It does not print environment values, response bodies, authorization headers, or assertion values. Configuration and response sizes, request durations, retries, check counts, and inspected body size are bounded.

A real deployment needs provider-specific health expectations, authentication handling, network policy, TLS and trust decisions, rate-limit considerations, and operational review. This demonstration intentionally does not implement secret injection into HTTP requests, authentication protocols, DNS/IP allowlisting, proxy configuration, deployment orchestration, alerting, or continuous monitoring. Review any real target configuration before use; the tool can still make requests to whatever HTTP(S) host that configuration names.

## Repository structure

```text
src/                  CLI, strict configuration loader, HTTP runner, local demo
fixtures/             Illustrative YAML template using reserved .invalid targets
test/                 Unit and integration tests
docs/                 Case study, architecture, and security notes
.github/workflows/    CI on Node.js 22
```
