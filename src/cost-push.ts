import * as core from '@actions/core';
import * as exec from '@actions/exec';
import * as fs from 'fs';
import { formatEnvelopeError, parseErrorEnvelope } from './errors.js';
import { ActionConfiguration, CostPushResult } from './types.js';

type PushConfig = Partial<
  Pick<
    ActionConfiguration,
    | 'pushCosts'
    | 'pushDryRun'
    | 'pulumiStack'
    | 'pulumiProjectDir'
    | 'analyzerMode'
    | 'stateOnly'
    | 'terraformPlanJsonPath'
    | 'terraformStatePath'
    | 'generateArtifact'
    | 'debug'
  >
>;

export interface CostPushValidation {
  /** Set when push-costs cannot run with the other inputs; the action must fail. */
  error?: string;
  warnings: string[];
}

/**
 * Checks the push inputs before anything is installed. `finfocus cost push`
 * reads a deployed Pulumi Cloud stack, so push mode replaces the plan analysis
 * and cannot run with the inputs that pick another mode or input, or with
 * generate-artifact, whose upload step needs the report push mode never writes.
 */
export function validateCostPushInputs(config: PushConfig): CostPushValidation {
  if (!config.pushCosts) {
    const unused = [
      config.pushDryRun && 'push-dry-run',
      config.pulumiStack && 'pulumi-stack',
      config.pulumiProjectDir && 'pulumi-project-dir',
    ].filter((input): input is string => Boolean(input));
    return {
      warnings: unused.map((input) => `${input} has no effect unless push-costs is true.`),
    };
  }
  const conflicts = [
    config.analyzerMode && 'analyzer-mode',
    config.stateOnly && 'state-only',
    config.terraformPlanJsonPath && 'terraform-plan-json',
    config.terraformStatePath && 'terraform-state',
    config.generateArtifact && 'generate-artifact',
  ].filter((input): input is string => Boolean(input));
  if (conflicts.length > 0) {
    return {
      error:
        'push-costs publishes a deployed Pulumi Cloud stack instead of analyzing a plan; ' +
        `remove ${conflicts.join(', ')} or push-costs.`,
      warnings: [],
    };
  }
  return { warnings: [] };
}

export function costPushArgs(config: PushConfig): string[] {
  const args = ['cost', 'push', '--output', 'json'];
  if (config.pushDryRun) {
    args.push('--dry-run');
  }
  if (config.pulumiStack) {
    args.push('--stack', config.pulumiStack);
  }
  return args;
}

/** Reads the JSON result, wrapped in a `finfocus` key or not; undefined for anything else. */
export function parseCostPushResult(stdout: string): CostPushResult | undefined {
  const trimmed = stdout.trim();
  if (!trimmed) {
    return undefined;
  }
  let document: unknown;
  try {
    document = JSON.parse(trimmed);
  } catch {
    return undefined;
  }
  const record = document as Record<string, unknown> | null;
  const result = (record?.finfocus ?? record) as Partial<CostPushResult> | null;
  if (typeof result?.stack !== 'string' || !Array.isArray(result.outcomes)) {
    return undefined;
  }
  return result as CostPushResult;
}

export function costPushLines(result: CostPushResult): string[] {
  const mode = result.dryRun ? 'dry run: nothing written' : 'live';
  const coverage = (c: { priced: number; unpriced: number }): string =>
    `${c.priced} priced, ${c.unpriced} unpriced`;
  return [
    `Stack: ${result.stack} (update version ${result.stackUpdateVersion}, ${result.currency}, ${mode})`,
    `Coverage: projected ${coverage(result.projectedCoverage)}; ` +
      `month-to-date ${coverage(result.actualCoverage)}`,
    ...result.outcomes.map((outcome) => {
      const detail = outcome.value ?? (outcome.sizeBytes ? `${outcome.sizeBytes} bytes` : '');
      const reason = outcome.reason ? `(${outcome.reason})` : '';
      return `  ${[outcome.target, outcome.status, detail, reason].filter(Boolean).join(' ')}`;
    }),
  ];
}

/**
 * finfocus v0.5.12 exits 0 when it priced nothing, as on a runner with no
 * pricing plugin, and removes the earlier projected and month-to-date tags.
 */
export function costPushCoverageWarning(result: CostPushResult): string | undefined {
  const { priced, unpriced } = result.projectedCoverage;
  if (priced > 0 || unpriced === 0) {
    return undefined;
  }
  return (
    `finfocus cost push priced none of the ${unpriced} resources in ${result.stack}, so ` +
    'finfocus:projected and finfocus:mtd hold no total. Check that install-plugins installs ' +
    'a pricing plugin for this stack, such as aws-public.'
  );
}

function failureMessage(
  result: CostPushResult | undefined,
  exitCode: number,
  stderr: string,
): string {
  const failed = result?.outcomes.filter((outcome) => outcome.status === 'failed') ?? [];
  if (failed.length > 0) {
    const targets = failed
      .map((outcome) => `${outcome.target}${outcome.reason ? ` (${outcome.reason})` : ''}`)
      .join(', ');
    return `finfocus cost push could not write ${targets}.`;
  }
  const envelope = parseErrorEnvelope(stderr);
  if (envelope) {
    return formatEnvelopeError(envelope, exitCode);
  }
  const lastLine = stderr.trim().split('\n').pop() ?? '';
  return `finfocus cost push failed (exit ${exitCode})${lastLine ? `: ${lastLine}` : ''}`;
}

/**
 * Runs `finfocus cost push` in the Pulumi project directory. finfocus v0.5.12
 * finds the project in its working directory and ignores `--project-dir`, so
 * the directory is the process working directory. The result is set as the
 * `cost-push-result` output, also when a write failed.
 */
export async function runCostPush(config: PushConfig): Promise<CostPushResult> {
  const cwd = config.pulumiProjectDir || undefined;
  if (cwd && !fs.existsSync(cwd)) {
    throw new Error(`pulumi-project-dir "${cwd}" does not exist.`);
  }

  const { exitCode, stdout, stderr } = await exec.getExecOutput('finfocus', costPushArgs(config), {
    cwd,
    ignoreReturnCode: true,
    silent: !config.debug,
  });

  const result = parseCostPushResult(stdout);
  if (result) {
    core.setOutput('cost-push-result', JSON.stringify(result));
    costPushLines(result).forEach((line) => core.info(line));
    const coverageWarning = costPushCoverageWarning(result);
    if (coverageWarning) {
      core.warning(coverageWarning);
    }
  }
  if (exitCode !== 0) {
    throw new Error(failureMessage(result, exitCode, stderr));
  }
  if (!result) {
    throw new Error('finfocus cost push exited 0 without a JSON result');
  }
  return result;
}
