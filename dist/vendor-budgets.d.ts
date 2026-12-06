import { ActionConfiguration, BudgetAlert, BudgetStatus, VendorBudget } from './types.js';
/** Budgets shown or compared per run; the rest are logged. */
export declare const MAX_VENDOR_BUDGETS = 5;
export declare const CONFIG_BUDGET_PROVIDER = "config";
/**
 * Returns why the plugin budget read does not run, or undefined when it should.
 * A `budget-amount` always wins, so its output is unchanged. overview loads
 * Pulumi projects only, and state-only reads no plan.
 */
export declare function vendorBudgetSkipReason(config: ActionConfiguration): string | undefined;
/** Reads the `budgets` array of `finfocus overview --output json`; absent means none. */
export declare function parseVendorBudgets(stdout: string): VendorBudget[];
export declare function budgetSourceLabel(provider: string): string;
/**
 * Compares each plugin budget with the projected cost. A budget in another
 * currency is skipped with a warning, because the projected total cannot be
 * compared with it.
 */
export declare function vendorBudgetStatuses(budgets: VendorBudget[], projectedCost: number, currency: string, alerts: BudgetAlert[], onWarning?: (message: string) => void): BudgetStatus[];
/**
 * Reads the budgets installed plugins return. Any failure is a warning, never a
 * failed job: the comment keeps its current shape without a budget.
 */
export declare function readVendorBudgetStatuses(config: ActionConfiguration, projectedCost: number, currency: string): Promise<BudgetStatus[]>;
