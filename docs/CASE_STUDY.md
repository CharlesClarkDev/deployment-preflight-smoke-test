# Case study: deployment preflight and smoke checks

## Customer problem

A deployment can complete while an application still cannot serve users. A missing environment setting, readiness check that never recovers, failed downstream dependency, or broken critical route may be discovered only after users encounter it. A compact preflight and smoke-test command can turn those unknowns into a repeatable, bounded check with a useful result for a developer or CI pipeline.

## Demonstration scope

This original demonstration project validates a small YAML check plan, confirms required environment names are present, and makes bounded HTTP GET checks for health, readiness, and chosen routes. It reports status, retries, duration, and a failure class. A local loopback fixture reproduces transient readiness failures and a deliberate JSON assertion mismatch. The sample data is synthetic; no paid client work or real production deployment is represented.

## Design choices

The utility uses a strict allowlisted configuration shape, exact primitive assertions, fixed retry bounds, and no executable configuration. The HTTP client is Node's built-in `fetch`; the only runtime packages parse YAML and validate its schema. Failure output omits response bodies, environment values, and expected assertion values. JSON output supports automation without requiring a hosted service.

## Result and limits

The fixture demonstrates both a recovered readiness check and an actionable assertion failure. It is suitable as a small freelance portfolio example of deployment troubleshooting utility work. A production engagement would need its own provider-specific health expectations, authentication design, network policy, secret management integration, operational review, and acceptance criteria. This project does not claim those integrations or a real-world customer outcome.
