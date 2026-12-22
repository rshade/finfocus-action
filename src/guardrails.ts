import * as core from '@actions/core';
import * as exec from '@actions/exec';
import {
  BudgetExitCode,
  BudgetThresholdResult,
  ActionConfiguration,
  BudgetStatus,
  FinfocusReport,
  isV041Diff,
} from './types.js';
import { parseErrorEnvelope, formatEnvelopeError } from './errors.js';
import { filterArgs } from './display.js';
import { projectedInputArgs, resolveProjectedInput } from './projected-input.js';
import { monthlyTotals, unpricedBeforeCounts } from './totals.js';
import { buildBudgetStatus } from './budget-status.js';
import { parseBudgetAlerts } from './budget-alerts.js';

/**
 * Human-readable messages for each budget threshold result.
 */
export const BudgetThresholdMessages = {
  PASS: 'Budget thresholds passed',
  EXCEEDED: 'Budget exceeded',
} as const;

const BREACH_FALLBACK_LINES = 10;

/**
 * The part of finfocus `cost projected` output that says which alert fired:
 * its BUDGET STATUS block, or the last lines when the block is missing.
 */
function budgetBreachDetails(stdout: string): string | undefined {
  const lines = stdout.trimEnd().split('\n');
  const start = lines.findIndex((line) => line.trim() === 'BUDGET STATUS');
  const block = start >= 0 ? lines.slice(start) : lines.slice(-BREACH_FALLBACK_LINES);
  const text = block.join('\n').trim();
  return text || undefined;
}

/**
 * Check budget thresholds using a finfocus exit code the action owns.
 *
 * Runs `finfocus cost projected` on the configured input (`--terraform-state
 * <state>` or `--pulumi-json <plan>`) with `--exit-on-threshold --exit-code
 * 10`. Exit code 10 is owned by this action (it cannot collide with finfocus
 * codes: 0 = success, 1 = internal_error, 2 = validation_error), so exit 10
 * unambiguously means "budget threshold breached".
 *
 * Any other non-zero exit is a command failure, not a budget result: the
 * error envelope on stderr is surfaced as the failure message, and unknown
 * codes fail with the raw stderr.
 *
 * @param config - Action configuration
 * @returns BudgetThresholdResult with pass/fail status and severity
 */
export async function checkBudgetThresholdWithExitCodes(
  config: ActionConfiguration,
): Promise<BudgetThresholdResult> {
  try {
    const result = await exec.getExecOutput(
      'finfocus',
      [
        'cost',
        'projected',
        ...projectedInputArgs(resolveProjectedInput(config)),
        '--exit-on-threshold',
        '--exit-code',
        String(BudgetExitCode.THRESHOLD_BREACH),
        ...filterArgs(config.resourceFilters),
      ],
      {
        ignoreReturnCode: true,
        silent: !config.debug,
      },
    );

    if (config.debug) {
      core.debug(`Budget threshold check exit code: ${result.exitCode}`);
      core.debug(`Budget threshold check stdout: ${result.stdout}`);
    }

    if (result.exitCode === BudgetExitCode.PASS) {
      return {
        passed: true,
        severity: 'none',
        exitCode: BudgetExitCode.PASS,
        message: BudgetThresholdMessages.PASS,
      };
    }

    if (result.exitCode === BudgetExitCode.THRESHOLD_BREACH) {
      return {
        passed: false,
        severity: 'exceeded',
        exitCode: BudgetExitCode.THRESHOLD_BREACH,
        message: BudgetThresholdMessages.EXCEEDED,
        details: budgetBreachDetails(result.stdout),
      };
    }

    // Not a budget result: the finfocus call itself failed. Surface the error
    // envelope message when present, otherwise the raw stderr.
    const envelope = parseErrorEnvelope(result.stderr);
    if (envelope) {
      throw new Error(formatEnvelopeError(envelope, result.exitCode));
    }
    throw new Error(
      `finfocus cost projected exited with code ${result.exitCode}: ` +
        (result.stderr.trim() || '(no stderr output)'),
    );
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.startsWith('finfocus cost projected exited') ||
        error.message.startsWith('finfocus '))
    ) {
      throw error;
    }
    throw new Error(
      `Failed to run budget threshold check: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

/**
 * Check budget threshold using JSON parsing (fallback for finfocus < v0.2.5).
 * Uses the existing checkThreshold() function to compare cost difference against threshold.
 *
 * @param config - Action configuration
 * @param report - Finfocus report with cost data
 * @returns BudgetThresholdResult with pass/fail status
 */
export function checkBudgetThresholdWithJson(
  config: ActionConfiguration,
  report: FinfocusReport,
): BudgetThresholdResult {
  if (!config.threshold) {
    return {
      passed: true,
      severity: 'none',
      message: 'No threshold configured',
    };
  }

  if (!report.diff) {
    return {
      passed: true,
      severity: 'none',
      message: 'No cost diff data available',
    };
  }

  const unpricedBefore = unpricedBeforeCounts(report);
  if (unpricedBefore.updates > 0) {
    const noun = unpricedBefore.updates === 1 ? 'resource has' : 'resources have';
    const message =
      `Cost change is unavailable: ${unpricedBefore.updates} updated ${noun} no old price ` +
      '(beforeError). Skipping fail-on-cost-increase.';
    core.warning(message);
    return {
      passed: true,
      severity: 'none',
      skipped: true,
      message,
    };
  }

  const currency = report.summary?.currency ?? report.currency ?? 'USD';

  // Extract cost change, handling both v0.4.0 (legacy) and v0.4.1 formats using type guard
  const costChange = isV041Diff(report.diff)
    ? report.diff.totalDelta
    : ((report.diff as any).monthly_cost_change ?? 0);

  const failed = checkThreshold(config.threshold, costChange, currency);

  if (failed) {
    return {
      passed: false,
      severity: 'exceeded',
      message: `Cost increase of ${costChange} ${currency} exceeds threshold ${config.threshold}`,
    };
  }

  return {
    passed: true,
    severity: 'none',
    message: `Cost within budget threshold (${costChange} ${currency} < ${config.threshold})`,
  };
}

/**
 * Compare `fail-on-cost-increase` with the projected cost diff.
 *
 * This does not call finfocus. Budget enforcement is
 * `checkBudgetThresholdWithExitCodes`, and only when `fail-on-budget-breach`
 * is set.
 */
export function checkBudgetThreshold(
  config: ActionConfiguration,
  report: FinfocusReport,
): BudgetThresholdResult {
  return checkBudgetThresholdWithJson(config, report);
}

export function checkThreshold(threshold: string | null, diff: number, currency: string): boolean {
  if (!threshold) return false;

  const regex = /^(\d+(\.\d{1,2})?)([A-Z]{3})$/;
  const match = threshold.match(regex);

  if (!match) {
    core.warning(
      `Malformed threshold input: "${threshold}". Expected format like "100USD". Skipping guardrail.`,
    );
    return false;
  }

  const limitValue = parseFloat(match[1]);
  const limitCurrency = match[3];

  if (limitCurrency !== currency) {
    core.warning(
      `Currency mismatch in threshold. Threshold: ${limitCurrency}, Report: ${currency}. Skipping guardrail.`,
    );
    return false;
  }

  if (diff > limitValue) {
    return true;
  }

  return false;
}

/** Absolute carbon thresholds: "10", "10kg", "10.5kgCO2e". */
const CARBON_ABSOLUTE = /^(\d+(\.\d{1,2})?)(kg|kgCO2e)?$/i;
/** Percent carbon thresholds: "10%". */
const CARBON_PERCENT = /^(\d+(\.\d{1,2})?)%$/;

/** Whether `checkCarbonThreshold` can evaluate this threshold. */
export function isCarbonThreshold(threshold: string): boolean {
  return CARBON_ABSOLUTE.test(threshold) || CARBON_PERCENT.test(threshold);
}

/**
 * Determines whether a carbon threshold is exceeded.
 *
 * Accepts absolute thresholds (e.g., "10kg" or "10.5kgCO2e") or percent thresholds (e.g., "10%").
 *
 * @param threshold - Threshold string to evaluate; absolute values are interpreted in kilograms and percent values compare (diff / baseTotal) * 100.
 * @param diff - Change in carbon emissions (in kilograms).
 * @param baseTotal - Base total emissions (in kilograms) used for percent comparisons.
 * @returns `true` if the provided `diff` exceeds the parsed threshold, `false` otherwise. Malformed thresholds or percent checks with `baseTotal <= 0` return `false`.
 */
export function checkCarbonThreshold(
  threshold: string | null,
  diff: number,
  baseTotal: number,
): boolean {
  if (!threshold) return false;

  const absMatch = threshold.match(CARBON_ABSOLUTE);
  const pctMatch = threshold.match(CARBON_PERCENT);

  if (absMatch) {
    const limitValue = parseFloat(absMatch[1]);
    return diff > limitValue;
  }

  if (pctMatch) {
    const limitPct = parseFloat(pctMatch[1]);
    if (baseTotal <= 0) return false; // Avoid division by zero or nonsensical checks
    const currentPct = (diff / baseTotal) * 100;
    return currentPct > limitPct;
  }

  core.warning(
    `Malformed carbon threshold input: "${threshold}". Expected format like "10kg" or "10%". Skipping guardrail.`,
  );
  return false;
}

/**
 * Whether a percent carbon threshold cannot judge this increase because the
 * baseline is zero, as with a plan that only creates resources.
 */
export function carbonPercentHasNoBaseline(
  threshold: string,
  diff: number,
  baseTotal: number,
): boolean {
  return threshold.trim().endsWith('%') && diff > 0 && baseTotal <= 0;
}

/**
 * Returns why `budget-scope: stack` cannot evaluate a report's stack total, or
 * undefined when `totals.stack` is available.
 */
export function stackTotalError(report: FinfocusReport): string | undefined {
  const totals = monthlyTotals(report);
  if (totals.stack !== undefined) {
    return undefined;
  }
  const stack = report.stack;
  if (stack?.complete === true) {
    if (!stack.currency) {
      return 'budget-scope is "stack", but the stack total has mixed currencies and cannot be compared against the budget.';
    }
    const planCurrency = report.summary?.currency ?? report.currency ?? 'USD';
    if (stack.currency !== planCurrency && report.emptyPlan !== true) {
      return `budget-scope is "stack", but the stack total currency (${stack.currency}) differs from the plan currency (${planCurrency}).`;
    }
  }
  if (stack?.incompleteReason) {
    return `budget-scope is "stack", but the Pulumi stack total is unavailable: ${stack.incompleteReason}.`;
  }
  return 'budget-scope is "stack", but the Pulumi stack total is unavailable (stack state was not read).';
}

/**
 * Returns why `budget-scope: stack` cannot enforce any plugin budget, or
 * undefined when there are none or at least one is in the stack currency.
 */
export function pluginStackCurrencyError(
  budgetCurrencies: string[],
  stackCurrency: string,
): string | undefined {
  if (budgetCurrencies.length === 0 || budgetCurrencies.includes(stackCurrency)) {
    return undefined;
  }
  const currencies = [...new Set(budgetCurrencies)].join(', ');
  return `budget-scope is "stack", but the stack total is in ${stackCurrency} and every plugin budget is in another currency (${currencies}).`;
}

/**
 * Evaluates `budget-amount` against the whole Pulumi stack total using
 * `buildBudgetStatus`. Never falls back to the plan total when the stack total
 * is missing, has mixed currencies, or uses a different currency than the budget.
 */
export function checkStackBudget(
  config: ActionConfiguration,
  report: FinfocusReport,
): BudgetThresholdResult {
  const missing = stackTotalError(report);
  if (missing) {
    return {
      passed: false,
      severity: 'exceeded',
      message: missing,
    };
  }
  const totals = monthlyTotals(report);
  const stackTotal = totals.stack as number;
  const currency = config.budgetCurrency || 'USD';
  if (totals.currency !== currency) {
    return {
      passed: false,
      severity: 'exceeded',
      message: `budget-scope is "stack", but the stack total is in ${totals.currency} and budget-currency is ${currency}.`,
    };
  }
  const period = config.budgetPeriod || 'monthly';
  const alerts = parseBudgetAlerts(config.budgetAlerts, () => {});
  const status = buildBudgetStatus(
    { amount: config.budgetAmount as number, currency, period },
    alerts,
    stackTotal,
  );
  const triggered = status.alerts?.filter((alert) => alert.triggered) ?? [];
  if (triggered.length > 0) {
    const summary = triggered.map((alert) => `${alert.threshold}% (${alert.type})`).join(', ');
    return {
      passed: false,
      severity: 'exceeded',
      message: `${BudgetThresholdMessages.EXCEEDED}: stack total ${stackTotal.toFixed(2)} ${currency} triggered alert(s) ${summary} for budget ${config.budgetAmount} ${currency}`,
    };
  }
  return {
    passed: true,
    severity: 'none',
    message: BudgetThresholdMessages.PASS,
  };
}

/**
 * Check the plugin budgets `fail-on-budget-breach` compares when `budget-amount`
 * is unset. A budget breaches when any of its alerts triggered; the message
 * names each breached budget's source and amount.
 */
export function checkPluginBudgets(statuses: BudgetStatus[]): { passed: boolean; message: string } {
  const breached = statuses.filter((status) => status.alerts?.some((alert) => alert.triggered));
  if (breached.length === 0) {
    return { passed: true, message: '' };
  }
  return {
    passed: false,
    message: `Budget exceeded: ${breached.map((status) => `${status.source} (${status.amount} ${status.currency})`).join(', ')}`,
  };
}
