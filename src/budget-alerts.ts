import * as core from '@actions/core';
import { BudgetAlert } from './types.js';
import { isAtLeastVersion } from './install.js';

/**
 * One alert at 100% of the budget. finfocus `cost projected` compares the
 * plan's projected monthly cost with each alert, so this fails
 * `fail-on-budget-breach` only when the projected cost reaches `budget-amount`.
 */
export const DEFAULT_BUDGET_ALERTS: readonly BudgetAlert[] = Object.freeze([
  { threshold: 100, type: 'actual' },
]);

/**
 * First finfocus release that evaluates `forecasted` alerts on a projected plan
 * without extrapolating from the day of the month (rshade/finfocus#2271).
 */
const FORECASTED_ALERTS_FIXED_VERSION = '0.5.11';

/** finfocus rejects a config whose alert threshold is above 1000 percent. */
const MAX_THRESHOLD_PERCENT = 1000;

function defaults(): BudgetAlert[] {
  return DEFAULT_BUDGET_ALERTS.map((alert) => ({ ...alert }));
}

/**
 * Parses the `budget-alerts` input. Empty input gives the default; invalid
 * entries are dropped with a warning, and input with no valid entry falls back
 * to the default with a warning. A caller that parses the input again can pass
 * a no-op `onWarning` so the same warning is not repeated.
 */
export function parseBudgetAlerts(
  alertsInput?: string,
  onWarning: (message: string) => void = core.warning,
): BudgetAlert[] {
  if (!alertsInput || alertsInput.trim() === '') {
    return defaults();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(alertsInput);
  } catch (err) {
    onWarning(
      `Failed to parse budget alerts JSON: ${err instanceof Error ? err.message : String(err)}. Using default alerts.`,
    );
    return defaults();
  }

  if (!Array.isArray(parsed)) {
    onWarning('Budget alerts must be an array. Using default alerts.');
    return defaults();
  }

  const validAlerts = (parsed as unknown[]).filter((entry): entry is BudgetAlert => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      onWarning(`Budget alert ${JSON.stringify(entry)} is not an alert object. Skipping.`);
      return false;
    }
    const alert = entry as Partial<BudgetAlert>;
    if (
      typeof alert.threshold !== 'number' ||
      !Number.isFinite(alert.threshold) ||
      alert.threshold <= 0 ||
      alert.threshold > MAX_THRESHOLD_PERCENT
    ) {
      onWarning(
        `Invalid alert threshold: ${alert.threshold}. Use a percentage above 0 and at most ${MAX_THRESHOLD_PERCENT}. Skipping.`,
      );
      return false;
    }
    if (alert.type !== 'actual' && alert.type !== 'forecasted') {
      onWarning(`Invalid alert type: ${alert.type}. Must be "actual" or "forecasted". Skipping.`);
      return false;
    }
    return true;
  });

  if (validAlerts.length === 0) {
    onWarning('No valid alerts found. Using default alerts.');
    return defaults();
  }

  return validAlerts.map(({ threshold, type }) => ({ threshold, type }));
}

/**
 * The warning for a `forecasted` alert under `fail-on-budget-breach` when the
 * installed finfocus predates v0.5.11. Those releases treat the projected
 * monthly cost as month-to-date spend and extrapolate it by the day of the
 * month, so the gate can fail a plan that is under budget.
 */
export function forecastedAlertWarning(
  alerts: readonly BudgetAlert[],
  failOnBudgetBreach: boolean,
  finfocusVersion: string,
): string | undefined {
  if (!failOnBudgetBreach || !alerts.some((alert) => alert.type === 'forecasted')) {
    return undefined;
  }
  if (isAtLeastVersion(finfocusVersion, FORECASTED_ALERTS_FIXED_VERSION)) {
    return undefined;
  }
  return (
    `budget-alerts has a "forecasted" alert and fail-on-budget-breach is on. finfocus ` +
    `${finfocusVersion} forecasts a plan's projected cost from the day of the month, so the ` +
    `gate can fail a plan that is under budget. Use finfocus v${FORECASTED_ALERTS_FIXED_VERSION} ` +
    `or later, or an "actual" alert.`
  );
}
