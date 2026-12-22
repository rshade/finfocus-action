import * as core from '@actions/core';
import * as exec from '@actions/exec';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { ActionConfiguration, Anomaly, AnomalyReport } from './types.js';
import { formatEnvelopeError, parseErrorEnvelope } from './errors.js';
import { getFinfocusVersion, isAtLeastVersion } from './install.js';
import { resolveProjectedInput } from './projected-input.js';
import { unwrapJson } from './v04.js';

export const ANOMALIES_MIN_VERSION = '0.5.4';
export const ANOMALY_DAILY_BACKFILL_MIN_VERSION = '0.5.5';

const PULUMI_URN_STACK = /^urn:pulumi:([^:]+)::/;

interface CollectDailyReport {
  storedPoints?: number;
  errors?: Array<{ message?: string }>;
}

/**
 * Build arguments for `finfocus cost anomalies --output json`.
 * Returns `undefined` when neither a Pulumi state file nor a Pulumi plan file
 * exists (including Terraform-only runs, since `cost anomalies` has no
 * Terraform state flag). Never forwards `resource-filter`.
 */
export function anomaliesArgs(config: ActionConfiguration): string[] | undefined {
  const inputArgs: string[] = [];

  if (config.pulumiStateJsonPath && fs.existsSync(config.pulumiStateJsonPath)) {
    inputArgs.push('--pulumi-state', config.pulumiStateJsonPath);
  }
  // pulumi-plan-json defaults to plan.json, so a file there is not this run's input in Terraform mode.
  const input = resolveProjectedInput(config);
  if (input.kind === 'pulumi-plan' && input.path && fs.existsSync(input.path)) {
    inputArgs.push('--pulumi-json', input.path);
  }

  if (inputArgs.length === 0) {
    return undefined;
  }

  return ['cost', 'anomalies', '--output', 'json', ...inputArgs];
}

/**
 * Build arguments for `finfocus cost history collect-daily`.
 */
export function collectDailyArgs(stack: string, statePath: string): string[] {
  return [
    'cost',
    'history',
    'collect-daily',
    '--stack',
    stack,
    '--pulumi-state',
    statePath,
    '--output',
    'json',
  ];
}

/**
 * Read the Pulumi stack name from the first `urn:pulumi:<stack>::...` in a
 * Pulumi state JSON file. Returns `undefined` if the file is missing, invalid,
 * or has no matching resource URN.
 */
export function stackFromState(statePath: string): string | undefined {
  if (!statePath || !fs.existsSync(statePath)) {
    return undefined;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  } catch {
    return undefined;
  }

  if (!parsed || typeof parsed !== 'object') {
    return undefined;
  }

  const deployment = (parsed as { deployment?: unknown }).deployment;
  if (!deployment || typeof deployment !== 'object') {
    return undefined;
  }

  const resources = (deployment as { resources?: unknown }).resources;
  if (!Array.isArray(resources)) {
    return undefined;
  }

  for (const resource of resources) {
    if (!resource || typeof resource !== 'object') {
      continue;
    }
    const urn = (resource as { urn?: unknown }).urn;
    if (typeof urn !== 'string') {
      continue;
    }
    const match = PULUMI_URN_STACK.exec(urn);
    if (match && match[1]) {
      return match[1];
    }
  }

  return undefined;
}

/**
 * Compute the prefix for a unique run-scoped `FINFOCUS_HISTORY_DIR` path so a daily store left on
 * a self-hosted runner by an earlier job cannot feed the current run.
 */
export function resolveHistoryDir(): string {
  const baseDir = process.env.RUNNER_TEMP || os.tmpdir();
  const runId = process.env.GITHUB_RUN_ID || String(process.pid);
  const runAttempt = process.env.GITHUB_RUN_ATTEMPT || '1';
  return path.join(baseDir, `finfocus-history-${runId}-${runAttempt}`);
}

function dateRange(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return undefined;
  const { start, end } = value as Record<string, unknown>;
  if (typeof start !== 'string' || typeof end !== 'string') return undefined;
  return [start, end].map((date) => date.split('T')[0]).join(' – ');
}

function parseAnomaly(value: unknown): Anomaly | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const row = value as Partial<Anomaly>;
  const period = dateRange(row.period);
  if (
    typeof row.resource !== 'string' ||
    typeof row.type !== 'string' ||
    typeof row.currency !== 'string' ||
    typeof row.method !== 'string' ||
    typeof row.severity !== 'string' ||
    !period ||
    ![row.baseline, row.observed, row.deviation].every(Number.isFinite) ||
    (row.percentDrift !== undefined && !Number.isFinite(row.percentDrift))
  )
    return undefined;

  return { ...row, period, baselineWindow: dateRange(row.baselineWindow) } as Anomaly;
}

/**
 * Parse and validate `finfocus cost anomalies --output json` stdout using the
 * shared `unwrapJson` helper. Requires numeric `considered` and array `anomalies`.
 */
export function parseAnomalyReport(stdout: string): AnomalyReport | undefined {
  let parsed: unknown;
  try {
    parsed = unwrapJson<unknown>(stdout);
  } catch {
    return undefined;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return undefined;
  }

  const report = parsed as { considered?: unknown; anomalies?: unknown };
  if (typeof report.considered !== 'number' || !Array.isArray(report.anomalies)) {
    return undefined;
  }

  const anomalies: Anomaly[] = [];
  for (const value of report.anomalies) {
    const row = parseAnomaly(value);
    if (!row) return undefined;
    anomalies.push(row);
  }
  return { considered: report.considered, anomalies };
}

function buildExecEnv(historyDir: string): { [key: string]: string } {
  const env: { [key: string]: string } = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      env[key] = value;
    }
  }
  env.FINFOCUS_HISTORY_DIR = historyDir;
  return env;
}

async function runCollectDaily(
  stack: string,
  statePath: string,
  env: { [key: string]: string },
  debug: boolean,
): Promise<void> {
  const args = collectDailyArgs(stack, statePath);
  if (debug) {
    core.info(`  Command: finfocus ${args.join(' ')}`);
  }

  let output: exec.ExecOutput;
  try {
    output = await exec.getExecOutput('finfocus', args, {
      silent: !debug,
      ignoreReturnCode: true,
      env,
    });
  } catch (error) {
    core.warning(
      `cost history collect-daily failed; running drift-only anomalies: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return;
  }

  if (output.exitCode === 0) {
    core.info('Daily cost history backfill completed.');
    return;
  }

  if (output.exitCode === 1) {
    try {
      const report = unwrapJson<CollectDailyReport>(output.stdout);
      if (report && typeof report === 'object' && !Array.isArray(report)) {
        const messages = Array.isArray(report.errors)
          ? report.errors
              .map((err) => (typeof err?.message === 'string' ? err.message : undefined))
              .filter((msg): msg is string => Boolean(msg))
          : [];
        const detail =
          messages.length > 0 ? messages.join('; ') : 'partial daily collection reported errors';
        core.warning(`cost history collect-daily completed with warnings: ${detail}`);
        return;
      }
    } catch {
      // Fall through to generic warning below.
    }
  }

  const envelope = parseErrorEnvelope(output.stderr);
  const reason = envelope
    ? formatEnvelopeError(envelope, output.exitCode)
    : `exit code ${output.exitCode}`;
  core.warning(`cost history collect-daily failed (${reason}); running drift-only anomalies.`);
}

/**
 * Run `finfocus cost anomalies` (and optional `cost history collect-daily`
 * backfill) against a fresh, run-scoped `FINFOCUS_HISTORY_DIR`, removing the
 * directory afterwards.
 *
 * Returns `undefined` when skipped by the version gate, missing inputs, or an
 * invalid JSON shape. Throws when `finfocus cost anomalies` itself fails so
 * the top-level `behavior-on-error` handler in `src/main.ts` decides how to
 * handle it.
 */
export async function executeAnomalies(
  config: ActionConfiguration,
  installedVersion?: string,
): Promise<AnomalyReport | undefined> {
  const version = installedVersion ?? (await getFinfocusVersion());
  if (!isAtLeastVersion(version, ANOMALIES_MIN_VERSION)) {
    core.warning(`include-anomalies needs finfocus v${ANOMALIES_MIN_VERSION} or later`);
    return undefined;
  }

  const args = anomaliesArgs(config);
  if (!args) {
    core.warning(
      'Skipping cost anomalies: no Pulumi plan or state file found. ' +
        'finfocus cost anomalies has no Terraform state flag.',
    );
    return undefined;
  }

  const historyDir = fs.mkdtempSync(resolveHistoryDir() + '-');

  const env = buildExecEnv(historyDir);
  const debug = config.debug === true;

  try {
    if (config.anomalyDailyBackfill) {
      if (!isAtLeastVersion(version, ANOMALY_DAILY_BACKFILL_MIN_VERSION)) {
        core.warning(
          `anomaly-daily-backfill needs finfocus v${ANOMALY_DAILY_BACKFILL_MIN_VERSION} or later; running drift-only anomalies.`,
        );
      } else if (!config.pulumiStateJsonPath || !fs.existsSync(config.pulumiStateJsonPath)) {
        core.warning(
          'anomaly-daily-backfill requires a Pulumi state file (pulumi-state-json); running drift-only anomalies.',
        );
      } else {
        const stack = config.pulumiStack?.trim() || stackFromState(config.pulumiStateJsonPath);
        if (!stack) {
          core.warning(
            'anomaly-daily-backfill could not determine a Pulumi stack name from pulumi-stack or pulumi-state-json; running drift-only anomalies.',
          );
        } else {
          await runCollectDaily(stack, config.pulumiStateJsonPath, env, debug);
        }
      }
    }

    if (debug) {
      core.info(`  Command: finfocus ${args.join(' ')}`);
    }
    const output = await exec.getExecOutput('finfocus', args, {
      silent: !debug,
      ignoreReturnCode: true,
      env,
    });
    if (output.exitCode !== 0) {
      const envelope = parseErrorEnvelope(output.stderr);
      if (envelope) {
        throw new Error(formatEnvelopeError(envelope, output.exitCode));
      }
      throw new Error(
        `finfocus ${args.join(' ')} failed with exit code ${output.exitCode}.\n` +
          `Stderr: ${output.stderr}\n` +
          `Stdout: ${output.stdout}`,
      );
    }

    const report = parseAnomalyReport(output.stdout);
    if (!report) {
      core.warning(
        'finfocus cost anomalies JSON contains invalid counts or anomaly rows; skipping anomalies section.',
      );
      return undefined;
    }

    return report;
  } finally {
    fs.rmSync(historyDir, { recursive: true, force: true });
  }
}
