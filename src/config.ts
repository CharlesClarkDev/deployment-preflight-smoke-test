import { Ajv } from 'ajv';
import { parse } from 'yaml';
import type { AppConfig, CheckDefinition } from './types.js';

const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'requiredEnv', 'checks'],
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 80, pattern: '^[A-Za-z0-9][A-Za-z0-9 _.-]*$' },
    requiredEnv: {
      type: 'array',
      maxItems: 30,
      uniqueItems: true,
      items: { type: 'string', pattern: '^[A-Z][A-Z0-9_]{0,63}$' }
    },
    checks: {
      type: 'array',
      minItems: 1,
      maxItems: 30,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'kind', 'url', 'expectedStatus', 'timeoutMs', 'retries', 'backoffMs'],
        properties: {
          name: {
            type: 'string',
            minLength: 1,
            maxLength: 60,
            pattern: '^[A-Za-z0-9][A-Za-z0-9 _.-]*$'
          },
          kind: { enum: ['health', 'readiness', 'endpoint'] },
          url: { type: 'string', minLength: 1, maxLength: 2048 },
          expectedStatus: {
            type: 'array',
            minItems: 1,
            maxItems: 10,
            uniqueItems: true,
            items: { type: 'integer', minimum: 100, maximum: 599 }
          },
          timeoutMs: { type: 'integer', minimum: 100, maximum: 10000 },
          retries: { type: 'integer', minimum: 0, maximum: 5 },
          backoffMs: { type: 'integer', minimum: 0, maximum: 2000 },
          json: {
            type: 'object',
            additionalProperties: false,
            required: ['path', 'equals'],
            properties: {
              path: {
                type: 'string',
                minLength: 1,
                maxLength: 200,
                pattern: '^[A-Za-z0-9_-]+(\\.[A-Za-z0-9_-]+)*$'
              },
              equals: {
                anyOf: [
                  { type: 'string', maxLength: 200 },
                  { type: 'number' },
                  { type: 'boolean' },
                  { type: 'null' }
                ]
              }
            }
          },
          headers: {
            type: 'array',
            maxItems: 20,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'equals'],
              properties: {
                name: { type: 'string', pattern: '^[!#$%&\\x27*+.^_`|~0-9A-Za-z-]{1,100}$' },
                equals: { type: 'string', maxLength: 500 }
              }
            }
          }
        }
      }
    }
  }
} as const;

const validator = new Ajv({ allErrors: true, strict: true }).compile(schema);

export class ConfigError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function validateTarget(value: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new ConfigError('Check URL is malformed.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol))
    throw new ConfigError('Only HTTP and HTTPS URLs are supported.');
  if (!parsed.hostname || parsed.username || parsed.password)
    throw new ConfigError('Check URL must have a host and must not include credentials.');
  return parsed;
}

export function loadConfig(source: string): AppConfig {
  let data: unknown;
  try {
    data = parse(source, { maxAliasCount: 0, prettyErrors: false, uniqueKeys: true });
  } catch {
    throw new ConfigError('Configuration is not valid YAML or contains duplicate keys.');
  }
  if (!validator(data)) {
    const details = (validator.errors ?? [])
      .slice(0, 8)
      .map((e) => `${e.instancePath || '/'} ${e.message ?? 'is invalid'}`)
      .join('; ');
    throw new ConfigError(`Configuration schema validation failed: ${details}`);
  }
  const cfg = data as AppConfig;
  const names = new Set<string>();
  for (const check of cfg.checks) {
    const normalized = check.name.toLowerCase();
    if (names.has(normalized))
      throw new ConfigError('Check names must be unique, ignoring letter case.');
    names.add(normalized);
    validateTarget(check.url);
    if (
      check.headers &&
      new Set(check.headers.map((h) => h.name.toLowerCase())).size !== check.headers.length
    ) {
      throw new ConfigError(`Check "${check.name}" has duplicate header assertions.`);
    }
  }
  const canonicalKinds = new Set<CheckDefinition['kind']>();
  for (const check of cfg.checks) canonicalKinds.add(check.kind);
  if (canonicalKinds.size === 0) throw new ConfigError('At least one check is required.');
  return cfg;
}
