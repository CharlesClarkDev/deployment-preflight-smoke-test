#!/usr/bin/env node
import { readFile, stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { ConfigError, loadConfig } from './config.js';
import { missingEnvironment, runChecks } from './runner.js';
import type { RunReport } from './types.js';

export const EXIT = { passed: 0, failed: 1, configurationInvalid: 2, usage: 64 } as const;
const MAX_CONFIG_BYTES = 262_144;

function usage(): string {
  return 'Usage: deploy-check <config.yaml> [--json]\n       deploy-check --help\n';
}

function printHuman(report: RunReport): void {
  console.log(`Deployment smoke report: ${report.project}`);
  console.log(`Status: ${report.status.toUpperCase()} | ${report.durationMs} ms`);
  for (const check of report.checks) {
    const marker = check.status === 'passed' ? 'PASS' : 'FAIL';
    console.log(
      `${marker} ${check.name} (${check.kind}) — ${check.message} [${check.attempts} attempt(s), ${check.durationMs} ms]`
    );
    console.log(`  ${check.url}`);
  }
  for (const failure of report.failures)
    console.log(`Failure: ${failure.classification} — ${failure.message}`);
}

export async function main(args: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(usage());
    return EXIT.passed;
  }
  const json = args.includes('--json');
  const positional = args.filter((arg) => arg !== '--json');
  if (positional.length !== 1 || positional[0]?.startsWith('-')) {
    console.error(usage());
    return EXIT.usage;
  }
  const startedAt = new Date().toISOString();
  let config;
  try {
    const fileInfo = await stat(positional[0]!);
    if (fileInfo.size > MAX_CONFIG_BYTES)
      throw new ConfigError('Configuration exceeds the 256 KiB input limit.');
    const source = await readFile(positional[0]!, 'utf8');
    config = loadConfig(source);
  } catch (error) {
    const message =
      error instanceof ConfigError ? error.message : 'Could not read the configuration file.';
    const report: RunReport = {
      project: 'unknown',
      status: 'configuration_invalid',
      startedAt,
      durationMs: 0,
      checks: [],
      failures: [{ classification: 'configuration_invalid', message }]
    };
    if (json) console.log(JSON.stringify(report, null, 2));
    else console.error(`CONFIGURATION INVALID — ${message}`);
    return EXIT.configurationInvalid;
  }
  const missing = missingEnvironment(config.requiredEnv, env);
  if (missing.length) {
    const report: RunReport = {
      project: config.name,
      status: 'configuration_invalid',
      startedAt,
      durationMs: 0,
      checks: [],
      failures: [
        {
          classification: 'missing_environment',
          message: `Required environment variables are missing or blank: ${missing.join(', ')}.`
        }
      ]
    };
    if (json) console.log(JSON.stringify(report, null, 2));
    else console.error(`PREFLIGHT FAILED — ${report.failures[0]!.message}`);
    return EXIT.configurationInvalid;
  }
  const report = await runChecks(config);
  if (json) console.log(JSON.stringify(report, null, 2));
  else printHuman(report);
  return report.status === 'passed' ? EXIT.passed : EXIT.failed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.error('Unexpected error. No sensitive details were emitted.');
      process.exitCode = EXIT.failed;
    });
}
