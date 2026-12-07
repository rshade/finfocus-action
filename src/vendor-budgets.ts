import * as core from '@actions/core';
import * as fs from 'fs';
import { ActionConfiguration, BudgetAlert, BudgetStatus, VendorBudget } from './types.js';
import { buildBudgetStatus } from './budget-status.js';
import { runFinFocus, unwrapJson } from './v04.js';

/** Budgets shown or compared per run; the rest are logged. */
export const MAX_VENDOR_BUDGETS = 5;

export const CONFIG_BUDGET_PROVIDER = 'config';

/**
 * Returns why the plugin budget read does not run, or undefined when it should.
 * A `budget-amount` always wins, so its output is unchanged. overview loads
 * Pulumi projects only, and state-only reads no plan.
 */
export function vendorBudgetSkipReason(config: ActionConfiguration): string | undefined {
  if (config.budgetAmount && config.budgetAmount > 0) {
    return 'budget-amount is set';
  }
  if (config.stateOnly) {
    return 'state-only mode reads no plan';
  }
  if (config.terraformPlanJsonPath || config.terraformStatePath) {
    return 'overview reads Pulumi projects only, so Terraform input has no plugin budgets';
  }
  return undefined;
}

function isVendorBudget(value: unknown): value is VendorBudget {
  const budget = value as Partial<VendorBudget> | null;
  return (
    typeof budget?.budgetName === 'string' &&
    typeof budget.provider === 'string' &&
    typeof budget.currency === 'string' &&
    typeof budget.limit === 'number' &&
    Number.isFinite(budget.limit) &&
    budget.limit > 0
  );
}

/** Reads the `budgets` array of `finfocus overview --output json`; absent means none. */
export function parseVendorBudgets(stdout: string): VendorBudget[] {
  const parsed = unwrapJson<{ budgets?: unknown }>(stdout);
  const raw = Array.isArray(parsed?.budgets) ? parsed.budgets : [];
  return raw.filter(isVendorBudget);
}

export function budgetSourceLabel(provider: string): string {
  return provider === CONFIG_BUDGET_PROVIDER ? 'from config' : `from plugin: ${provider}`;
}

/**
 * Compares each plugin budget with the projected cost. A budget in another
 * currency is skipped with a warning and does not count toward the cap.
 */
export function vendorBudgetStatuses(
  budgets: VendorBudget[],
  projectedCost: number,
  currency: string,
  alerts: BudgetAlert[],
  onWarning: (message: string) => void = core.warning,
): BudgetStatus[] {
  const comparable = budgets.filter((budget) => {
    if (budget.currency !== currency) {
      onWarning(
        `Budget "${budget.budgetName}" is in ${budget.currency}, but the projected cost is in ` +
          `${currency}, so it is not compared.`,
      );
      return false;
    }
    return true;
  });
  return comparable.slice(0, MAX_VENDOR_BUDGETS).map((budget) =>
    buildBudgetStatus(
      {
        amount: budget.limit,
        currency: budget.currency,
        source: budgetSourceLabel(budget.provider),
        health: budget.health,
      },
      alerts,
      projectedCost,
    ),
  );
}

/**
 * Reads the budgets installed plugins return. Any failure is a warning, never a
 * failed job: the comment keeps its current shape without a budget.
 */
export async function readVendorBudgets(config: ActionConfiguration): Promise<VendorBudget[]> {
  const skipReason = vendorBudgetSkipReason(config);
  if (skipReason) {
    core.info(`Plugin budgets not read: ${skipReason}.`);
    return [];
  }
  if (!fs.existsSync(config.pulumiPlanJsonPath)) {
    core.info('Plugin budgets not read: the Pulumi plan file is missing.');
    return [];
  }

  try {
    // Silent even in debug: overview JSON carries full resource rows, so it must not reach the log.
    const stdout = await runFinFocus(
      [
        'overview',
        '--pulumi-json',
        config.pulumiPlanJsonPath,
        '--output',
        'json',
        '--exit-on-threshold=false',
      ],
      false,
    );
    const budgets = parseVendorBudgets(stdout);
    if (budgets.length === 0) {
      core.info('No plugin budget returned.');
    }
    return budgets;
  } catch (err) {
    core.warning(
      `Could not read plugin budgets; the budget section is omitted. ${err instanceof Error ? err.message : String(err)}`,
    );
    return [];
  }
}
