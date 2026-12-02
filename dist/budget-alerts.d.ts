import { BudgetAlert } from './types.js';
/**
 * One alert at 100% of the budget. finfocus `cost projected` compares the
 * plan's projected monthly cost with each alert, so this fails
 * `fail-on-budget-breach` only when the projected cost reaches `budget-amount`.
 */
export declare const DEFAULT_BUDGET_ALERTS: readonly BudgetAlert[];
/**
 * Parses the `budget-alerts` input. Empty input gives the default; invalid
 * entries are dropped with a warning, and input with no valid entry falls back
 * to the default with a warning. A caller that parses the input again can pass
 * a no-op `onWarning` so the same warning is not repeated.
 */
export declare function parseBudgetAlerts(alertsInput?: string, onWarning?: (message: string) => void): BudgetAlert[];
/**
 * The warning for a `forecasted` alert under `fail-on-budget-breach` when the
 * installed finfocus predates v0.5.11. Those releases treat the projected
 * monthly cost as month-to-date spend and extrapolate it by the day of the
 * month, so the gate can fail a plan that is under budget.
 */
export declare function forecastedAlertWarning(alerts: readonly BudgetAlert[], failOnBudgetBreach: boolean, finfocusVersion: string): string | undefined;
