import { FinfocusReport, FinfocusReportError, FinfocusResource, isV041Diff } from './types.js';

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
export function monthlyTotals(report: FinfocusReport): MonthlyTotals {
  const plan = report.summary?.totalMonthly ?? report.projected_monthly_cost ?? 0;
  const planCurrency = report.summary?.currency ?? report.currency ?? 'USD';
  const planErrors = report.errors ?? [];
  const stack = report.stack;
  if (
    stack?.complete !== true ||
    !Number.isFinite(stack.totalMonthly) ||
    !stack.currency ||
    (stack.currency !== planCurrency && report.emptyPlan !== true)
  ) {
    return { plan, displayed: plan, errors: planErrors, currency: planCurrency };
  }
  const unchanged = (stack.unchanged ?? []).reduce((sum, r) => sum + (r.monthly ?? 0), 0);
  return {
    plan,
    displayed: stack.totalMonthly,
    stack: stack.totalMonthly,
    stackResources: stack.resources,
    stackBefore: isV041Diff(report.diff) ? report.diff.totalBefore + unchanged : undefined,
    errors: [...planErrors, ...(stack.errors ?? [])],
    currency: stack.currency,
  };
}

/**
 * Returns the resources covered by `monthlyTotals(report).displayed`: the plan
 * resources plus `stack.unchanged` when the stack total is used, and the plan
 * resources alone otherwise.
 */
export function pricedResources(report: FinfocusReport): FinfocusResource[] {
  const planResources = report.resources ?? report.summary?.resources ?? [];
  if (monthlyTotals(report).stack === undefined) {
    return planResources;
  }
  return [...planResources, ...(report.stack?.unchanged ?? [])];
}

/** Action outputs for the totals. `total-monthly-cost` stays the plan total. */
export function totalOutputs(totals: MonthlyTotals): Record<string, string> {
  const outputs: Record<string, string> = { 'total-monthly-cost': totals.plan.toString() };
  if (totals.stack !== undefined) {
    outputs['stack-monthly-cost'] = totals.stack.toString();
  }
  return outputs;
}

/**
 * Action outputs for sustainability metrics. `total-carbon-footprint` stays
 * the plan-only figure; `stack-carbon-footprint` is set only with a stack
 * total; `carbon-intensity` follows the displayed total.
 */
export function carbonOutputs(
  totals: MonthlyTotals,
  planCO2e: number,
  displayedCO2e: number,
  carbonIntensity: number,
): Record<string, string> {
  const outputs: Record<string, string> = {
    'total-carbon-footprint': planCO2e.toString(),
  };
  if (totals.stack !== undefined) {
    outputs['stack-carbon-footprint'] = displayedCO2e.toString();
  }
  outputs['carbon-intensity'] = carbonIntensity.toString();
  return outputs;
}

export interface UnpricedBeforeCounts {
  /** `update` rows with `beforeError` and no `error` — these make the net change unknown. */
  updates: number;
  /** `delete` rows with `beforeError` — savings are missing, but the guardrail stays active. */
  deletes: number;
}

/**
 * Counts resources whose old side could not be priced (`beforeError`).
 * Checks `operation` (Terraform/finfocus plans) and falls back to `change` (Pulumi annotations).
 */
export function unpricedBeforeCounts(report: FinfocusReport): UnpricedBeforeCounts {
  const resources = report.resources ?? report.summary?.resources ?? [];
  let updates = 0;
  let deletes = 0;
  for (const resource of resources) {
    if (!resource.beforeError) {
      continue;
    }
    const op = resource.operation ?? resource.change;
    if (op === 'update' && !resource.error) {
      updates += 1;
    } else if (op === 'delete') {
      deletes += 1;
    }
  }
  return { updates, deletes };
}

/** Short parenthetical note for comment diff/net-change rows when `beforeError` is present. */
export function unpricedBeforeNote(counts: UnpricedBeforeCounts): string {
  const parts: string[] = [];
  if (counts.updates > 0) {
    parts.push(`not exact: ${counts.updates} unpriced before`);
  }
  if (counts.deletes > 0) {
    const noun = counts.deletes === 1 ? 'delete' : 'deletes';
    parts.push(`missing savings: ${counts.deletes} unpriced ${noun}`);
  }
  return parts.join('; ');
}
