import { BudgetAlert, BudgetStatus } from './types.js';
export interface BudgetLimit {
    amount: number;
    currency: string;
    period?: string;
    source?: string;
    health?: string;
}
/**
 * Compares the projected monthly cost with one budget limit. Shared by the
 * user-set `budget-amount` and the budgets that installed plugins return.
 */
export declare function buildBudgetStatus(limit: BudgetLimit, alerts: BudgetAlert[], projectedCost: number): BudgetStatus;
