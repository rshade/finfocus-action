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
export function buildBudgetStatus(
  limit: BudgetLimit,
  alerts: BudgetAlert[],
  projectedCost: number,
): BudgetStatus {
  const remaining = limit.amount - projectedCost;
  const percentUsed = limit.amount > 0 ? (projectedCost / limit.amount) * 100 : 0;
  const alertStatuses = alerts.map((alert) => ({
    threshold: alert.threshold,
    type: alert.type,
    triggered: percentUsed >= alert.threshold,
  }));

  return {
    configured: true,
    amount: limit.amount,
    currency: limit.currency,
    period: limit.period,
    source: limit.source,
    health: limit.health,
    spent: projectedCost,
    remaining,
    percentUsed,
    alerts: alertStatuses.length > 0 ? alertStatuses : undefined,
  };
}
