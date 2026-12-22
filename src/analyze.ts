import * as exec from '@actions/exec';
import * as core from '@actions/core';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

import {
  IAnalyzer,
  FinfocusReport,
  FinfocusResource,
  ActionConfiguration,
  RecommendationsReport,
  ActualCostReport,
  BudgetStatus,
  EstimateReport,
  EstimateSpec,
  ClusterReport,
  ForecastDocument,
  StateOnlyReport,
  AnomalyReport,
  isV041Diff,
} from './types.js';
import { executeForecast } from './forecast.js';
import { parseErrorEnvelope, formatEnvelopeError, jsonErrorWithoutExcerpt } from './errors.js';
import { executeAnomalies } from './anomalies.js';
import {
  executeCluster,
  executeRecommendationLifecycle,
  executeStateOnly,
  hideDismissedRecommendations,
  recommendationArgs,
} from './v04.js';
import { filterArgs } from './display.js';
import { monthlyTotals, pricedResources } from './totals.js';
import {
  ProjectedInputKind,
  projectedInputDocumentError,
  projectedInputArgs,
  resolveProjectedInput,
} from './projected-input.js';
import { failedScoringWarnings } from './scoring.js';
import { supportsLanguageHost } from './install.js';
import { parseBudgetAlerts } from './budget-alerts.js';
import { buildBudgetStatus } from './budget-status.js';

const LEGACY_POLICY_ENTRY = 'pulumi-analyzer-policy-finfocus';
const LANGUAGE_HOST_ENTRY = 'pulumi-language-finfocus';

const CARBON_UNIT_TO_KG = new Map<string, number>([
  ['g', 0.001],
  ['gco2e', 0.001],
  ['kg', 1],
  ['kgco2e', 1],
  ['t', 1000],
  ['tco2e', 1000],
  ['lb', 0.453592],
  ['lbco2e', 0.453592],
]);

/**
 * Converts a carbon value to kilograms, mirroring finfocus core's NormalizeToKg.
 * Returns undefined for unrecognized units and for negative or non-finite values.
 */
export function normalizeCarbonToKg(value: number, unit: string | undefined): number | undefined {
  if (!Number.isFinite(value) || value < 0) {
    return undefined;
  }
  const key = (unit ?? '')
    .toLowerCase()
    .trim()
    .replace(/\/(month|mo|year|yr)$/, '');
  const factor = CARBON_UNIT_TO_KG.get(key);
  return factor === undefined ? undefined : value * factor;
}

/**
 * Sums the carbon footprint (in kgCO2e) across the given resources.
 * Resources without a carbon footprint (or with value 0) add nothing.
 * Unrecognized units or invalid values are skipped with a warning when `warn` is true.
 */
export function sumCarbonFootprint(resources: FinfocusResource[], warn: boolean = true): number {
  let totalCO2e = 0;

  for (const resource of resources) {
    const footprint = resource.sustainability?.carbon_footprint;
    if (footprint?.value === undefined || footprint.value === null || footprint.value === 0) {
      continue;
    }
    const kg = normalizeCarbonToKg(footprint.value, footprint.unit);
    if (kg === undefined) {
      if (warn) {
        const reason =
          Number.isFinite(footprint.value) && footprint.value >= 0
            ? `unrecognized unit "${footprint.unit}"`
            : 'invalid value';
        core.warning(
          `Skipping carbon footprint of ${resource.resourceType ?? 'resource'} ${resource.resourceId ?? ''}: ${reason} (value ${footprint.value}, unit "${footprint.unit}")`,
        );
      }
      continue;
    }
    totalCO2e += kg;
  }

  return totalCO2e;
}

/** Whether the after side can be compared with a before side. A delete has none. */
function hasUsableAfterCarbon(resource: FinfocusResource): boolean {
  if ((resource.operation ?? resource.change) === 'delete') {
    return true;
  }
  const after = resource.sustainability?.carbon_footprint;
  if (after?.value === undefined || after.value === null) {
    return false;
  }
  return after.value === 0 || normalizeCarbonToKg(after.value, after.unit) !== undefined;
}

/**
 * Whether finfocus has no carbon data for a changed resource, before or after,
 * as for an IAM role. Any error other than "no cost data" means the footprint is
 * unknown, not absent.
 */
function hasNoCarbonData(resource: FinfocusResource): boolean {
  return (
    typeof resource.sustainability?.carbon_footprint?.value !== 'number' &&
    typeof resource.beforeSustainability?.carbon_footprint?.value !== 'number' &&
    [resource.error, resource.beforeError].every((error) => !error || error.code === 'NO_COST_DATA')
  );
}

/**
 * Computes the plan-level carbon footprint diff (after minus before, in kgCO2e)
 * from finfocus v0.5.16+ `beforeSustainability` entries.
 *
 * Returns `undefined` when:
 * - No plan resource carries `beforeSustainability` (older finfocus < v0.5.16).
 * - Any carbon footprint, before or after, is missing where the other side has
 *   one, or has an unknown unit or invalid value.
 *
 * A changed resource with no carbon data on either side adds 0.
 *
 * For `create` resources in a report that uses `beforeSustainability`, before-side
 * carbon is treated as 0, and a create without carbon data adds 0, unless no
 * create in the plan has any. `same` rows and unchanged stack resources contribute 0
 * to the diff.
 */
function calculateCarbonDiff(
  planResources: FinfocusResource[],
  planAfterCO2e: number,
  supportsBefore: boolean,
): number | undefined {
  const hasAnyBefore = planResources.some(
    (resource) =>
      resource.beforeSustainability !== undefined && resource.beforeSustainability !== null,
  );
  // Creates have a known zero baseline even though the CLI omits their old metrics.
  const hasCreateWithCarbon = planResources.some(
    (resource) =>
      (resource.operation ?? resource.change) === 'create' &&
      typeof resource.sustainability?.carbon_footprint?.value === 'number',
  );
  if (!hasAnyBefore && !(supportsBefore && hasCreateWithCarbon)) {
    return undefined;
  }

  let planBeforeCO2e = 0;
  let withoutCarbonData = 0;
  for (const resource of planResources) {
    const label = `${resource.resourceType ?? 'resource'} ${resource.resourceId ?? ''}`.trim();
    const before = resource.beforeSustainability;

    if ((resource.operation ?? resource.change) === 'same') {
      planBeforeCO2e += sumCarbonFootprint([resource], false);
      continue;
    }
    if (hasNoCarbonData(resource)) {
      withoutCarbonData += 1;
      continue;
    }
    if (!hasUsableAfterCarbon(resource)) {
      core.warning(
        `Cannot calculate carbon diff: ${label} has no usable carbon footprint after the change. Skipping carbon diff.`,
      );
      return undefined;
    }

    if (before === undefined || before === null) {
      const op = resource.operation ?? resource.change;
      if (op === 'create') {
        continue;
      }
      core.warning(
        `Cannot calculate carbon diff: partial beforeSustainability data — non-create resource ${label} is missing beforeSustainability. Skipping carbon diff.`,
      );
      return undefined;
    }

    const footprint = before.carbon_footprint;
    if (footprint?.value === undefined || footprint.value === null) {
      core.warning(
        `Cannot calculate carbon diff: beforeSustainability for ${label} has no carbon_footprint value. Skipping carbon diff.`,
      );
      return undefined;
    }
    if (footprint.value === 0) {
      continue;
    }
    const kg = normalizeCarbonToKg(footprint.value, footprint.unit);
    if (kg === undefined) {
      const reason =
        Number.isFinite(footprint.value) && footprint.value >= 0
          ? `unrecognized unit "${footprint.unit}"`
          : 'invalid value';
      core.warning(
        `Cannot calculate carbon diff: beforeSustainability carbon_footprint for ${label} has ${reason} (value ${footprint.value}, unit "${footprint.unit}"). Skipping carbon diff.`,
      );
      return undefined;
    }
    planBeforeCO2e += kg;
  }

  if (withoutCarbonData > 0) {
    core.info(
      `Carbon change does not count ${withoutCarbonData} changed resource(s) with no carbon data before or after.`,
    );
  }
  return planAfterCO2e - planBeforeCO2e;
}

const INPUT_LABELS: Record<ProjectedInputKind, string> = {
  'pulumi-plan': 'Pulumi plan file',
  'terraform-plan': 'Terraform plan file',
  'terraform-state': 'Terraform state file',
};

const MISSING_INPUT_HINTS: Record<ProjectedInputKind, (inputPath: string) => string> = {
  'pulumi-plan': (inputPath) => ` Make sure to run 'pulumi preview --json > ${inputPath}' first.`,
  'terraform-plan': (inputPath) =>
    ` Run \`terraform show -json tfplan > ${inputPath}\` (or \`tofu show -json\`) first.`,
  'terraform-state': () => '',
};

export class Analyzer implements IAnalyzer {
  async runAnalysis(planPath: string, config?: ActionConfiguration): Promise<FinfocusReport> {
    const debug = config?.debug === true;

    const input = resolveProjectedInput({
      pulumiPlanJsonPath: planPath,
      terraformStatePath: config?.terraformStatePath,
      terraformPlanJsonPath: config?.terraformPlanJsonPath,
    });
    const inputPath = input.path;
    const isTerraformState = input.kind === 'terraform-state';
    const label = INPUT_LABELS[input.kind];
    if (isTerraformState && fs.existsSync(planPath)) {
      core.warning(
        `Both pulumi-plan-json ("${planPath}") and terraform-state ("${inputPath}") ` +
          `are present; finfocus treats them as mutually exclusive. Using --terraform-state.`,
      );
    }

    if (debug) {
      core.info(`=== Analyzer: Running cost analysis ===`);
      core.info(`  Input file path: ${inputPath} (${input.flag})`);
      core.info(`  Absolute path: ${path.resolve(inputPath)}`);
    }

    if (!fs.existsSync(inputPath)) {
      core.error(`  Input file NOT FOUND: ${inputPath}`);
      if (debug) {
        core.info(`  Current working directory: ${process.cwd()}`);
        core.info(`  Directory contents:`);
        const files = fs.readdirSync('.');
        for (const file of files) {
          try {
            const stat = fs.statSync(file);
            core.info(`    ${file} (${stat.isDirectory() ? 'directory' : stat.size + ' bytes'})`);
          } catch {
            core.info(`    ${file} (stat failed)`);
          }
        }
      }
      throw new Error(
        `${label} not found: ${inputPath}.${MISSING_INPUT_HINTS[input.kind](inputPath)}`,
      );
    }

    const planStats = fs.statSync(inputPath);
    if (debug) {
      core.info(`  Input file size: ${planStats.size} bytes`);
      core.info(`  Input file modified: ${planStats.mtime.toISOString()}`);
    }

    if (planStats.size === 0) {
      core.error(`  Input file is EMPTY`);
      throw new Error(`${label} is empty: ${inputPath}`);
    }

    const planContent = fs.readFileSync(inputPath, 'utf8');
    if (debug) {
      core.info(`  Input file content length: ${planContent.length} chars`);
    }

    let parsedInput: unknown;
    try {
      parsedInput = JSON.parse(planContent);
      if (debug) core.info(`  Input file is valid JSON`);
    } catch (parseErr) {
      const reason = jsonErrorWithoutExcerpt(parseErr);
      core.error(`  Input file is NOT valid JSON`);
      core.error(`  JSON parse error: ${reason}`);
      if (input.kind === 'terraform-plan') {
        throw new Error(
          `Terraform plan file ${inputPath} is not JSON. Pass the output of ` +
            '`terraform show -json tfplan` (or `tofu show -json tfplan`), not the binary plan file.',
          { cause: parseErr },
        );
      }
      throw new Error(`Input file is not valid JSON: ${reason}`, { cause: parseErr });
    }

    const documentError = projectedInputDocumentError(input, parsedInput);
    if (documentError) {
      throw new Error(documentError);
    }

    const args = ['cost', 'projected', ...projectedInputArgs(input), '--output', 'json'];
    args.push(...filterArgs(config?.resourceFilters));

    // Add utilization flag if provided and different from default
    if (config?.utilizationRate && config.utilizationRate !== '1.0') {
      args.push('--utilization', config.utilizationRate);
    }

    if (debug) {
      core.info(`=== Running finfocus command ===`);
      core.info(`  Command: finfocus ${args.join(' ')}`);
    }

    const analysisStart = Date.now();
    const output = await exec.getExecOutput('finfocus', args, {
      silent: !debug,
      ignoreReturnCode: true,
    });

    if (debug) {
      core.info(`  Execution took: ${Date.now() - analysisStart}ms`);
      core.info(`  Exit code: ${output.exitCode}`);
      core.info(`  Stdout length: ${output.stdout.length} chars`);
      core.info(`  Stderr length: ${output.stderr.length} chars`);

      if (output.stdout) {
        if (output.stdout.length < 5000) {
          core.info(`  Stdout:\n${output.stdout}`);
        } else {
          core.info(`  Stdout (first 2000 chars):\n${output.stdout.substring(0, 2000)}`);
          core.info(`  ... (truncated, total ${output.stdout.length} chars)`);
        }
      }

      if (output.stderr) {
        core.info(`  Stderr:\n${output.stderr}`);
      }
    }

    if (output.exitCode !== 0) {
      core.error(`  finfocus command FAILED with exit code ${output.exitCode}`);
      const envelope = parseErrorEnvelope(output.stderr);
      if (envelope) {
        throw new Error(formatEnvelopeError(envelope, output.exitCode));
      }
      throw new Error(
        `finfocus analysis failed with exit code ${output.exitCode}.\n` +
          `Stderr: ${output.stderr}\n` +
          `Stdout: ${output.stdout}`,
      );
    }

    if (debug) core.info(`=== Parsing analysis output ===`);
    try {
      const parsed = JSON.parse(output.stdout);

      // Handle wrapped format (finfocus v0.2.4+) where output is wrapped in "finfocus" key
      // Also maintain backward compatibility with unwrapped format
      const report = (parsed.finfocus ? parsed.finfocus : parsed) as FinfocusReport;

      if (debug) {
        core.info(`  Parsed successfully`);
        core.info(`  Format: ${parsed.finfocus ? 'wrapped' : 'unwrapped'}`);
        core.info(`  Report fields: ${Object.keys(report).join(', ')}`);
        core.info(`  projected_monthly_cost: ${report.projected_monthly_cost}`);
        core.info(`  currency: ${report.currency}`);
        if (report.diff) {
          let diffChange: number;
          if (isV041Diff(report.diff)) {
            diffChange = report.diff.totalDelta;
          } else {
            diffChange = (report.diff as any).monthly_cost_change;
          }
          core.info(`  diff change: ${diffChange}`);
        }
      }
      return report;
    } catch (err) {
      core.error(`  Failed to parse finfocus output as JSON`);
      core.error(`  Parse error: ${err instanceof Error ? err.message : String(err)}`);
      core.error(`  Raw output (first 1000 chars): ${output.stdout.substring(0, 1000)}`);
      throw new Error(
        `Failed to parse finfocus JSON output.\n` +
          `Error: ${err instanceof Error ? err.message : String(err)}\n` +
          `Raw output: ${output.stdout.substring(0, 500)}...`,
        { cause: err },
      );
    }
  }

  calculateSustainabilityMetrics(
    report: FinfocusReport,
    supportsBefore = false,
  ): {
    totalCO2e: number;
    totalCO2eDiff?: number;
    carbonIntensity: number;
  } {
    const planResources = report.resources ?? report.summary?.resources ?? [];
    const totalCO2e = sumCarbonFootprint(pricedResources(report));
    const planAfterCO2e =
      monthlyTotals(report).stack !== undefined
        ? sumCarbonFootprint(planResources, false)
        : totalCO2e;
    const totalCO2eDiff = calculateCarbonDiff(planResources, planAfterCO2e, supportsBefore);

    // Both the footprint and displayed cost cover the same resources (plan plus
    // unchanged stack resources when the stack total is used).
    const totalCost = monthlyTotals(report).displayed;
    const carbonIntensity = totalCost > 0 ? (totalCO2e * 1000) / totalCost : 0;

    return {
      totalCO2e,
      totalCO2eDiff,
      carbonIntensity,
    };
  }

  async runRecommendations(
    planPath: string,
    config?: ActionConfiguration,
  ): Promise<RecommendationsReport> {
    const debug = config?.debug === true;
    const input = resolveProjectedInput({
      pulumiPlanJsonPath: planPath,
      terraformPlanJsonPath: config?.terraformPlanJsonPath,
    });
    const label = INPUT_LABELS[input.kind];

    if (!fs.existsSync(input.path)) {
      throw new Error(`${label} not found: ${input.path}`);
    }

    const planStats = fs.statSync(input.path);
    if (planStats.size === 0) {
      throw new Error(`${label} is empty: ${input.path}`);
    }

    const planContent = fs.readFileSync(input.path, 'utf8');
    try {
      JSON.parse(planContent);
    } catch (parseErr) {
      throw new Error(`${label} is not valid JSON: ${jsonErrorWithoutExcerpt(parseErr)}`, {
        cause: parseErr,
      });
    }

    const args = recommendationArgs(input, config);
    if (debug) {
      core.info(`=== Running finfocus recommendations command ===`);
      core.info(`  Command: finfocus ${args.join(' ')}`);
    }

    const output = await exec.getExecOutput('finfocus', args, {
      silent: !debug,
      ignoreReturnCode: true,
    });

    if (output.exitCode !== 0) {
      core.warning(
        `finfocus recommendations failed with exit code ${output.exitCode}: ${output.stderr}`,
      );
      // Return empty recommendations instead of failing
      return {
        summary: {
          total_count: 0,
          total_savings: 0,
          currency: 'USD',
          count_by_action_type: {},
        },
        recommendations: [],
      };
    }

    try {
      const parsed = JSON.parse(output.stdout) as RecommendationsReport & {
        finfocus?: RecommendationsReport;
      };
      const report = hideDismissedRecommendations(parsed.finfocus ?? parsed, config);
      for (const warning of failedScoringWarnings(report)) {
        core.warning(`finfocus scoring: ${warning}`);
      }
      if (debug) {
        core.info(`  Parsed recommendations successfully`);
        core.info(`  Total recommendations: ${report.summary.total_count}`);
      }
      return report;
    } catch (err) {
      core.warning(
        `Failed to parse finfocus recommendations output: ${err instanceof Error ? err.message : String(err)}`,
      );
      // Return empty recommendations
      return {
        summary: {
          total_count: 0,
          total_savings: 0,
          currency: 'USD',
          count_by_action_type: {},
        },
        recommendations: [],
      };
    }
  }

  async runCluster(config: ActionConfiguration): Promise<ClusterReport> {
    return executeCluster(config);
  }

  async runStateOnly(config: ActionConfiguration): Promise<StateOnlyReport> {
    return executeStateOnly(config);
  }

  async runForecast(
    planPath: string,
    config: ActionConfiguration,
    version: string,
  ): Promise<ForecastDocument> {
    return executeForecast(planPath, config, version);
  }

  async runAnomalies(
    config: ActionConfiguration,
    installedVersion?: string,
  ): Promise<AnomalyReport | undefined> {
    return executeAnomalies(config, installedVersion);
  }

  async applyRecommendationLifecycle(
    planPath: string | undefined,
    config: ActionConfiguration,
  ): Promise<void> {
    return executeRecommendationLifecycle(planPath, config);
  }

  async runActualCosts(config: ActionConfiguration): Promise<ActualCostReport> {
    const debug = config?.debug === true;
    if (debug) {
      core.info(`=== Analyzer: Running actual costs ===`);
    }

    // Validate group-by parameter
    const validGroupByOptions = ['resource', 'type', 'provider', 'service', 'region', 'tag'];
    if (config.actualCostsGroupBy && !validGroupByOptions.includes(config.actualCostsGroupBy)) {
      throw new Error(
        `Invalid actual-costs-group-by value: "${config.actualCostsGroupBy}". Supported: ${validGroupByOptions.join(', ')}`,
      );
    }

    const args = ['cost', 'actual', '--output', 'json'];

    // Handle input file selection for cost estimation
    // Priority: state file (if exists) > plan file (if exists)
    // State files provide actual resource creation timestamps for cost estimation
    // when billing APIs are not available
    if (config.pulumiStateJsonPath) {
      if (fs.existsSync(config.pulumiStateJsonPath)) {
        args.push('--pulumi-state', config.pulumiStateJsonPath);
      } else if (config.pulumiPlanJsonPath && fs.existsSync(config.pulumiPlanJsonPath)) {
        // Fall back to plan file if state file doesn't exist but plan does
        args.push('--pulumi-json', config.pulumiPlanJsonPath);
      } else {
        throw new Error(`Pulumi state file not found: ${config.pulumiStateJsonPath}`);
      }
    } else if (config.pulumiPlanJsonPath) {
      if (fs.existsSync(config.pulumiPlanJsonPath)) {
        args.push('--pulumi-json', config.pulumiPlanJsonPath);
      } else {
        throw new Error(`Pulumi plan file not found: ${config.pulumiPlanJsonPath}`);
      }
    }

    const { from, to } = this.getDateRange(config.actualCostsPeriod);
    args.push('--from', from);
    args.push('--to', to);

    if (config.actualCostsGroupBy) {
      args.push('--group-by', config.actualCostsGroupBy);
    }
    args.push(...filterArgs(config.resourceFilters));

    if (debug) {
      core.info(`  Command: finfocus ${args.join(' ')}`);
    }

    const output = await exec.getExecOutput('finfocus', args, {
      silent: !debug,
      ignoreReturnCode: true,
    });

    if (output.exitCode !== 0) {
      core.warning(
        `finfocus cost actual failed with exit code ${output.exitCode}: ${output.stderr}`,
      );
      return {
        total: 0,
        currency: 'USD',
        startDate: from,
        endDate: to,
        items: [],
      };
    }

    try {
      const raw = JSON.parse(output.stdout);
      if (debug) {
        core.info(`  Parsed actual costs successfully`);
      }

      // Map raw output to ActualCostReport
      const total = raw.total ?? raw.summary?.total ?? raw.totalCost ?? 0;
      const currency = raw.currency ?? raw.summary?.currency ?? 'USD';
      const items = (raw.items ?? raw.resources ?? []).map((item: any) => ({
        name: item.name ?? item.resourceId ?? item.provider ?? 'Unknown',
        cost: item.cost ?? item.total ?? item.monthly ?? 0,
        currency: item.currency ?? currency,
      }));

      return {
        total,
        currency,
        startDate: from,
        endDate: to,
        items,
      };
    } catch (err) {
      core.warning(
        `Failed to parse actual cost output: ${err instanceof Error ? err.message : String(err)}`,
      );
      return {
        total: 0,
        currency: 'USD',
        startDate: from,
        endDate: to,
        items: [],
      };
    }
  }

  async runEstimate(config: ActionConfiguration): Promise<EstimateReport | undefined> {
    const debug = config.debug === true;
    const rawSpec = config.estimateSpec;
    if (!rawSpec || rawSpec.trim() === '') {
      return undefined;
    }

    const spec = this.parseEstimateSpec(rawSpec);
    if (!spec) {
      return undefined;
    }

    if (debug) {
      core.info(`=== Analyzer: Running what-if cost estimate ===`);
      core.info(`  Provider: ${spec.provider}`);
      core.info(`  Resource type: ${spec.resource_type}`);
    }

    const args = [
      'cost',
      'estimate',
      '--provider',
      spec.provider,
      '--resource-type',
      spec.resource_type,
    ];
    for (const [key, value] of Object.entries(spec.properties ?? {})) {
      args.push('--property', `${key}=${value}`);
    }
    if (spec.region) {
      args.push('--region', spec.region);
    }
    args.push('--output', 'json');

    if (debug) {
      core.info(`=== Running finfocus estimate command ===`);
      core.info(`  Command: finfocus ${args.join(' ')}`);
    }

    const estimateStart = Date.now();
    const output = await exec.getExecOutput('finfocus', args, {
      silent: !debug,
      ignoreReturnCode: true,
    });

    if (debug) {
      core.info(`  Execution took: ${Date.now() - estimateStart}ms`);
      core.info(`  Exit code: ${output.exitCode}`);
      core.info(`  Stdout length: ${output.stdout.length} chars`);
      core.info(`  Stderr length: ${output.stderr.length} chars`);
      if (output.stderr) {
        core.info(`  Stderr:\n${output.stderr}`);
      }
    }

    if (output.exitCode !== 0) {
      core.error(`  finfocus estimate command FAILED with exit code ${output.exitCode}`);
      const envelope = parseErrorEnvelope(output.stderr);
      if (envelope) {
        throw new Error(formatEnvelopeError(envelope, output.exitCode));
      }
      throw new Error(
        `finfocus estimate failed with exit code ${output.exitCode}.\n` +
          `Stderr: ${output.stderr}\n` +
          `Stdout: ${output.stdout}`,
      );
    }

    try {
      const report = JSON.parse(output.stdout) as EstimateReport;
      if (debug) {
        core.info(`  Parsed estimate successfully`);
        core.info(`  Total change: ${report.totalChange} ${report.modified.currency}`);
        core.info(`  Deltas: ${report.deltas.length}`);
      }
      return report;
    } catch (err) {
      core.error(`  Failed to parse finfocus estimate output as JSON`);
      core.error(`  Parse error: ${err instanceof Error ? err.message : String(err)}`);
      throw new Error(
        `Failed to parse finfocus estimate JSON output.\n` +
          `Error: ${err instanceof Error ? err.message : String(err)}\n` +
          `Raw output: ${output.stdout.substring(0, 500)}...`,
        { cause: err },
      );
    }
  }

  private parseEstimateSpec(raw: string): EstimateSpec | undefined {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      core.warning(
        `Invalid estimate-spec JSON: ${err instanceof Error ? err.message : String(err)}. ` +
          `Skipping what-if estimate.`,
      );
      return undefined;
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      core.warning('Invalid estimate-spec: must be a JSON object. Skipping what-if estimate.');
      return undefined;
    }

    const spec = parsed as Record<string, unknown>;
    if (typeof spec.provider !== 'string' || spec.provider.trim() === '') {
      core.warning(
        'Invalid estimate-spec: "provider" must be a non-empty string. Skipping what-if estimate.',
      );
      return undefined;
    }
    if (typeof spec.resource_type !== 'string' || spec.resource_type.trim() === '') {
      core.warning(
        'Invalid estimate-spec: "resource_type" must be a non-empty string. Skipping what-if estimate.',
      );
      return undefined;
    }
    if (spec.properties !== undefined) {
      if (
        !spec.properties ||
        typeof spec.properties !== 'object' ||
        Array.isArray(spec.properties)
      ) {
        core.warning(
          'Invalid estimate-spec: "properties" must be an object of string values. ' +
            'Skipping what-if estimate.',
        );
        return undefined;
      }
      for (const value of Object.values(spec.properties)) {
        if (typeof value !== 'string') {
          core.warning(
            'Invalid estimate-spec: "properties" values must be strings. Skipping what-if estimate.',
          );
          return undefined;
        }
      }
    }
    if (spec.region !== undefined && typeof spec.region !== 'string') {
      core.warning('Invalid estimate-spec: "region" must be a string. Skipping what-if estimate.');
      return undefined;
    }

    return spec as unknown as EstimateSpec;
  }

  private getDateRange(period: string): { from: string; to: string } {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const to = today.toISOString().split('T')[0];

    // Validate period format
    if (!this.isValidPeriodFormat(period)) {
      throw new Error(
        `Invalid actual-costs-period format: "${period}". Supported: 7d, 30d, mtd, or YYYY-MM-DD`,
      );
    }

    let fromDate: Date;

    if (period === '7d') {
      fromDate = new Date(today);
      fromDate.setDate(today.getDate() - 7);
    } else if (period === '30d') {
      fromDate = new Date(today);
      fromDate.setDate(today.getDate() - 30);
    } else if (period === 'mtd') {
      fromDate = new Date(today.getFullYear(), today.getMonth(), 1);
    } else {
      // Custom YYYY-MM-DD date
      fromDate = this.parseAndValidateCustomDate(period);
      if (fromDate > today) {
        throw new Error(`Custom date cannot be in the future: ${period}`);
      }
    }

    const from = fromDate.toISOString().split('T')[0];
    return { from, to };
  }

  private isValidPeriodFormat(period: string): boolean {
    if (['7d', '30d', 'mtd'].includes(period)) {
      return true;
    }

    // Check YYYY-MM-DD format
    const dateMatch = period.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!dateMatch) return false;

    // Validate it's a real date
    const [, year, month, day] = dateMatch;
    const date = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
    return (
      date.getFullYear() === parseInt(year) &&
      date.getMonth() === parseInt(month) - 1 &&
      date.getDate() === parseInt(day)
    );
  }

  private parseAndValidateCustomDate(dateStr: string): Date {
    const [year, month, day] = dateStr.split('-').map(Number);
    const date = new Date(year, month - 1, day);

    // Additional validation
    if (year < 2020) {
      throw new Error(`Custom date too far in the past: ${dateStr}. Minimum year: 2020`);
    }

    return date;
  }

  async setupAnalyzerMode(config?: ActionConfiguration): Promise<void> {
    const debug = config?.debug === true;
    if (debug) core.info(`=== Analyzer: Setting up analyzer mode ===`);
    else core.info(`Setting up finfocus analyzer mode...`);

    // 1. Get finfocus version for metadata
    let version = '0.0.0-dev';
    try {
      const versionOutput = await exec.getExecOutput('finfocus', ['--version'], {
        silent: true,
        ignoreReturnCode: true,
      });
      version = versionOutput.stdout.trim().match(/v?[\d.]+/)?.[0] || version;
    } catch (e) {
      core.debug(`Failed to get version: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (debug) core.info(`  Using version: ${version}`);

    // 2. Define Policy Pack Directory
    const policyPackDir = path.join(os.homedir(), '.finfocus', 'analyzer');
    if (debug) core.info(`  Policy Pack directory: ${policyPackDir}`);

    if (!fs.existsSync(policyPackDir)) {
      if (debug) core.info(`  Creating policy pack directory...`);
      fs.mkdirSync(policyPackDir, { recursive: true });
    }

    // 3. Create PulumiPolicy.yaml
    const policyYamlPath = path.join(policyPackDir, 'PulumiPolicy.yaml');
    if (debug) core.info(`  Writing PulumiPolicy.yaml to: ${policyYamlPath}`);
    // The runtime 'finfocus' tells Pulumi which binary names to look for (see step 4)
    const policyYamlContent = `runtime: finfocus\nname: finfocus\nversion: ${version}\n`;
    fs.writeFileSync(policyYamlPath, policyYamlContent);

    // 4. Locate and Copy Binary
    const finfocusBinary = await this.findBinary('finfocus', debug);
    if (debug) core.info(`  Source binary: ${finfocusBinary}`);

    // Pulumi before 3.270 launches 'pulumi-analyzer-policy-finfocus' for the 'finfocus'
    // runtime; 3.270+ launches the language host 'pulumi-language-finfocus' instead.
    const entries = this.policyPackEntries(version);
    for (const entry of entries) {
      const entryPath = path.join(policyPackDir, entry);
      if (debug) core.info(`  Installing policy binary to: ${entryPath}`);
      // copyFileSync writes through an existing symlink (finfocus analyzer install
      // creates them), which would overwrite the binary it points to.
      fs.rmSync(entryPath, { force: true });
      fs.copyFileSync(finfocusBinary, entryPath);
      fs.chmodSync(entryPath, 0o755);
    }
    // A language host left by an earlier run with a newer finfocus would be what Pulumi
    // 3.270+ launches, so remove it when this version cannot serve as one.
    if (!entries.includes(LANGUAGE_HOST_ENTRY)) {
      fs.rmSync(path.join(policyPackDir, LANGUAGE_HOST_ENTRY), { force: true });
    }

    // 5. Configure Environment
    // - Add to PATH so Pulumi can find the policy pack binaries
    if (debug) {
      core.info(`  Adding ${policyPackDir} to PATH`);
      core.addPath(policyPackDir);
    } else {
      core.addPath(policyPackDir);
    }

    // - Export environment variables to trigger automatic loading in subsequent steps
    // PULUMI_POLICY_PACK is the environment variable equivalent of the --policy-pack flag
    if (debug) {
      core.info(`  Exporting PULUMI_POLICY_PACK=${policyPackDir}`);
      core.exportVariable('PULUMI_POLICY_PACK', policyPackDir);
      core.exportVariable('PULUMI_POLICY_PACKS', policyPackDir);
      core.exportVariable('PULUMI_POLICY_PACK_PATH', policyPackDir);
    } else {
      core.exportVariable('PULUMI_POLICY_PACK', policyPackDir);
      core.exportVariable('PULUMI_POLICY_PACKS', policyPackDir);
      core.exportVariable('PULUMI_POLICY_PACK_PATH', policyPackDir);
    }

    // - Export log level if provided
    if (config?.logLevel) {
      if (debug) core.info(`  Exporting FINFOCUS_LOG_LEVEL=${config.logLevel}`);
      core.exportVariable('FINFOCUS_LOG_LEVEL', config.logLevel);
    }

    // Set output for use in subsequent steps
    core.setOutput('policy-pack-path', policyPackDir);

    if (debug) core.info(`  Analyzer (Policy Pack) setup complete.`);
  }

  calculateBudgetStatus(
    config: ActionConfiguration,
    report: FinfocusReport,
  ): BudgetStatus | undefined {
    // Return undefined if budget is not configured
    if (!config.budgetAmount || config.budgetAmount <= 0) {
      return undefined;
    }

    const debug = config?.debug === true;
    if (debug) {
      core.info('=== Calculating budget status ===');
    }

    const currency = config.budgetCurrency || 'USD';
    const totals = monthlyTotals(report);
    let projectedCost = totals.displayed;
    if (totals.stack !== undefined && totals.currency !== currency) {
      core.warning(
        `The stack total is in ${totals.currency} and the budget in ${currency}, so the budget status uses the plan total.`,
      );
      projectedCost = totals.plan;
    }
    const period = config.budgetPeriod || 'monthly';
    const alerts = parseBudgetAlerts(config.budgetAlerts, () => {});
    const status = buildBudgetStatus(
      { amount: config.budgetAmount, currency, period },
      alerts,
      projectedCost,
    );

    if (debug) {
      core.info(`  Budget amount: ${config.budgetAmount} ${currency}/${period}`);
      core.info(`  Projected cost: ${projectedCost} ${currency}`);
      core.info(`  Spent: ${status.spent?.toFixed(2)} ${currency}`);
      core.info(`  Remaining: ${status.remaining?.toFixed(2)} ${currency}`);
      core.info(`  Percent used: ${status.percentUsed?.toFixed(1)}%`);
      status.alerts
        ?.filter((alert) => alert.triggered)
        .forEach((alert) => core.info(`  Alert triggered: ${alert.threshold}% (${alert.type})`));
    }

    return status;
  }

  private policyPackEntries(version: string): string[] {
    if (!/^v?\d+\.\d+\.\d+$/.test(version)) {
      core.warning(
        `Could not determine the finfocus version ("${version}"); installing ${LANGUAGE_HOST_ENTRY} ` +
          `for Pulumi 3.270+. finfocus before v0.5.4 cannot run under that name.`,
      );
      return [LEGACY_POLICY_ENTRY, LANGUAGE_HOST_ENTRY];
    }
    return supportsLanguageHost(version)
      ? [LEGACY_POLICY_ENTRY, LANGUAGE_HOST_ENTRY]
      : [LEGACY_POLICY_ENTRY];
  }

  private async findBinary(name: string, debug: boolean): Promise<string> {
    if (debug) core.info(`  Finding binary: ${name}`);
    const output = await exec.getExecOutput('which', [name], {
      silent: !debug,
      ignoreReturnCode: true,
    });
    if (debug) {
      core.info(`  which exit code: ${output.exitCode}`);
      core.info(`  which output: ${output.stdout.trim()}`);
    }

    if (output.exitCode !== 0) {
      core.error(`  Binary not found in PATH`);
      throw new Error(`Could not find ${name} binary in PATH`);
    }
    return output.stdout.trim();
  }
}
