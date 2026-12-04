# Security notes

## Controls in this demonstration

- YAML aliases are disabled and duplicate mapping keys are rejected.
- Schema validation rejects unknown properties, unsupported protocols, URL credentials, unsafe JSON paths, and out-of-range values.
- Configuration cannot run shell commands, JavaScript, templates, or expressions.
- Required environment variable values are not read for display or included in reports; only presence and variable names are used.
- URL query parameter values are replaced with `[REDACTED]` in output, URL user information is stripped defensively, fragments are omitted, and configured URL credentials are rejected.
- The runner never prints response bodies or actual/expected assertion values. JSON response inspection is bounded to 64 KiB; requests have finite timeouts and retries.
- The demonstration binds only to loopback and uses synthetic responses. Tests use ephemeral local ports and do not call external services.

## Limits and safe operation

This is a bounded CLI, not a hosted monitor. It accepts HTTP(S) URLs from its configuration and therefore can send traffic to any host reachable by the invoking machine. The demonstration makes no external request, but real use requires review of target URLs, network egress policy, TLS expectations, rate limits, and authorization boundaries. The tool intentionally does not add credentials to requests. A real deployment may need provider-specific authentication handling, secret injection, network policy, and operational approval before checks run.

Do not put secret values into YAML assertions: although mismatch messages do not echo them, the configuration itself is plain text. Avoid putting secrets in URL query strings; their output values are redacted, but URLs should not be used as a secret transport. Configure only routes that are appropriate for automated GET requests. Logs, CI artifacts, and shell environments remain subject to the operator's controls.
