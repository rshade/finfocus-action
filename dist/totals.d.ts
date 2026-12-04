import { FinfocusReport, FinfocusReportError } from './types.js';
export interface MonthlyTotals {
    /** finfocus plan total: only the resources the plan changes. Budget exit codes use it. */
    plan: number;
    /** The projected monthly cost the comment, budget status and forecast show. */
    displayed: number;
    /** The whole stack after the change, set only when finfocus read the stack state. */
    stack?: number;
    /** Resources in the stack total. */
    stackResources?: number;
    /** The stack before the change: the plan's before total plus the unchanged resources. */
    stackBefore?: number;
    /** Resources finfocus could not price, unchanged stack resources included with a stack total. */
    errors: FinfocusReportError[];
    currency: string;
}
/**
 * Picks the projected monthly totals from a finfocus report. From v0.5.3 a
 * Pulumi report carries `stack`: the total of the whole stack after the
 * change, unchanged deployed resources included. It is used when finfocus
 * read the stack state (`complete`) and priced it in one currency, which is
 * the plan's currency or, for a plan with nothing to price (`emptyPlan`), any
 * currency.
 * finfocus reports an empty stack currency for mixed currencies. Otherwise
 * the total is the plan total, which covers only the changed resources.
 */
export declare function monthlyTotals(report: FinfocusReport): MonthlyTotals;
/** Action outputs for the totals. `total-monthly-cost` stays the plan total. */
export declare function totalOutputs(totals: MonthlyTotals): Record<string, string>;
