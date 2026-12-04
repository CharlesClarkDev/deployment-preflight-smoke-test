# Portfolio draft

## Upwork project description

**Deployment Preflight and Smoke Test CLI**

I built an original TypeScript command-line demonstration for checking deployment configuration and verifying service health after a release. It validates a strict YAML check plan, confirms required environment variables are present without revealing values, and runs bounded HTTP checks for health, readiness, and critical routes. It supports expected status codes, safe JSON-field and response-header assertions, deterministic retries, human and JSON reports, and documented exit codes. A local fixture demonstrates temporary readiness failures recovering within the retry budget and a separate controlled assertion failure.

This is a self-contained demonstration using local fixture services and synthetic test data. It does not claim paid client work or a real production deployment. Real deployment checks need project-specific expectations, authentication handling, network policy, and operational review.

## Suggested portfolio image concepts

1. **Terminal success report:** Show a cropped terminal capture of the local demo's health, readiness recovery, and critical-route checks passing. Use only synthetic localhost output.
2. **Failure diagnosis comparison:** Show a two-panel mockup with an assertion mismatch and its concise failure classification beside a successful readiness retry sequence.
3. **Configuration-to-report flow:** Show a simple diagram from a safe YAML check plan through validation and bounded HTTP checks to the human and JSON report formats.
