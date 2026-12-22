import { BudgetThresholdResult, ActionConfiguration, BudgetStatus, FinfocusReport } from './types.js';
/**
 * Human-readable messages for each budget threshold result.
 */
export declare const BudgetThresholdMessages: {
    readonly PASS: "Budget thresholds passed";
    readonly EXCEEDED: "Budget exceeded";
};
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
export declare function checkBudgetThresholdWithExitCodes(config: ActionConfiguration): Promise<BudgetThresholdResult>;
/**
 * Check budget threshold using JSON parsing (fallback for finfocus < v0.2.5).
 * Uses the existing checkThreshold() function to compare cost difference against threshold.
 *
 * @param config - Action configuration
 * @param report - Finfocus report with cost data
 * @returns BudgetThresholdResult with pass/fail status
 */
export declare function checkBudgetThresholdWithJson(config: ActionConfiguration, report: FinfocusReport): BudgetThresholdResult;
/**
 * Compare `fail-on-cost-increase` with the projected cost diff.
 *
 * This does not call finfocus. Budget enforcement is
 * `checkBudgetThresholdWithExitCodes`, and only when `fail-on-budget-breach`
 * is set.
 */
export declare function checkBudgetThreshold(config: ActionConfiguration, report: FinfocusReport): BudgetThresholdResult;
export declare function checkThreshold(threshold: string | null, diff: number, currency: string): boolean;
/** Whether `checkCarbonThreshold` can evaluate this threshold. */
export declare function isCarbonThreshold(threshold: string): boolean;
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
export declare function checkCarbonThreshold(threshold: string | null, diff: number, baseTotal: number): boolean;
/**
 * Whether a percent carbon threshold cannot judge this increase because the
 * baseline is zero, as with a plan that only creates resources.
 */
export declare function carbonPercentHasNoBaseline(threshold: string, diff: number, baseTotal: number): boolean;
/**
 * Returns why `budget-scope: stack` cannot evaluate a report's stack total, or
 * undefined when `totals.stack` is available.
 */
export declare function stackTotalError(report: FinfocusReport): string | undefined;
/**
 * Returns why `budget-scope: stack` cannot enforce any plugin budget, or
 * undefined when there are none or at least one is in the stack currency.
 */
export declare function pluginStackCurrencyError(budgetCurrencies: string[], stackCurrency: string): string | undefined;
/**
 * Evaluates `budget-amount` against the whole Pulumi stack total using
 * `buildBudgetStatus`. Never falls back to the plan total when the stack total
 * is missing, has mixed currencies, or uses a different currency than the budget.
 */
export declare function checkStackBudget(config: ActionConfiguration, report: FinfocusReport): BudgetThresholdResult;
/**
 * Check the plugin budgets `fail-on-budget-breach` compares when `budget-amount`
 * is unset. A budget breaches when any of its alerts triggered; the message
 * names each breached budget's source and amount.
 */
export declare function checkPluginBudgets(statuses: BudgetStatus[]): {
    passed: boolean;
    message: string;
};
