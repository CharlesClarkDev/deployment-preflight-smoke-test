export type CheckKind = 'health' | 'readiness' | 'endpoint';

export interface JsonAssertion {
  path: string;
  equals: string | number | boolean | null;
}

export interface HeaderAssertion {
  name: string;
  equals: string;
}

export interface CheckDefinition {
  name: string;
  kind: CheckKind;
  url: string;
  expectedStatus: number[];
  timeoutMs: number;
  retries: number;
  backoffMs: number;
  json?: JsonAssertion;
  headers?: HeaderAssertion[];
}

export interface AppConfig {
  name: string;
  requiredEnv: string[];
  checks: CheckDefinition[];
}

export type FailureClass =
  | 'configuration_invalid'
  | 'missing_environment'
  | 'connection'
  | 'timeout'
  | 'http_status'
  | 'response_format'
  | 'assertion';

export interface CheckResult {
  name: string;
  kind: CheckKind;
  status: 'passed' | 'failed';
  attempts: number;
  durationMs: number;
  failureClass?: FailureClass;
  message: string;
  url: string;
}

export interface RunReport {
  project: string;
  status: 'passed' | 'failed' | 'configuration_invalid';
  startedAt: string;
  durationMs: number;
  checks: CheckResult[];
  failures: Array<{ classification: FailureClass; message: string }>;
}
