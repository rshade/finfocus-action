import * as fs from 'fs';
import * as path from 'path';
import {
  budgetSourceLabel,
  MAX_VENDOR_BUDGETS,
  parseVendorBudgets,
  readVendorBudgets,
  vendorBudgetSkipReason,
  vendorBudgetStatuses,
} from '../../src/vendor-budgets.js';
import { buildBudgetStatus } from '../../src/budget-status.js';
import { parseBudgetAlerts } from '../../src/budget-alerts.js';
import { ActionConfiguration, VendorBudget } from '../../src/types.js';

const overviewFixture = fs.readFileSync(
  path.join(__dirname, '..', 'fixtures', 'finfocus-v0.5.12', 'overview-config-budget.json'),
  'utf8',
);

const baseConfig = {
  pulumiPlanJsonPath: 'plan.json',
  stateOnly: false,
  budgetAmount: undefined,
} as unknown as ActionConfiguration;

const budget = (overrides: Partial<VendorBudget> = {}): VendorBudget => ({
  budgetID: 'b1',
  budgetName: 'Team budget',
  provider: 'cloudzero',
  health: 'OK',
  utilization: 0,
  forecasted: 0,
  currency: 'USD',
  limit: 200,
  currentSpend: 0,
  ...overrides,
});

const defaultAlerts = parseBudgetAlerts(undefined, () => {});

describe('vendorBudgetSkipReason', () => {
  it('runs when no budget-amount, plan, or Terraform input is set', () => {
    expect(vendorBudgetSkipReason(baseConfig)).toBeUndefined();
  });

  it('skips when budget-amount is set, so the user budget stays the override', () => {
    expect(vendorBudgetSkipReason({ ...baseConfig, budgetAmount: 500 })).toBe(
      'budget-amount is set',
    );
  });

  it('skips in state-only mode', () => {
    expect(vendorBudgetSkipReason({ ...baseConfig, stateOnly: true })).toBe(
      'state-only mode reads no plan',
    );
  });

  it('skips Terraform input because overview loads Pulumi projects only', () => {
    expect(
      vendorBudgetSkipReason({ ...baseConfig, terraformPlanJsonPath: 'tfplan.json' }),
    ).toContain('Terraform');
    expect(vendorBudgetSkipReason({ ...baseConfig, terraformStatePath: 'state.json' })).toContain(
      'Terraform',
    );
  });
});

describe('parseVendorBudgets', () => {
  it('reads the budgets array from the real v0.5.12 overview output', () => {
    const budgets = parseVendorBudgets(overviewFixture);
    expect(budgets).toHaveLength(1);
    expect(budgets[0]).toMatchObject({
      budgetName: 'Global Budget',
      provider: 'config',
      currency: 'USD',
      limit: 100,
    });
  });

  it('unwraps the finfocus envelope', () => {
    const wrapped = JSON.stringify({ finfocus: { budgets: [budget()] } });
    expect(parseVendorBudgets(wrapped)).toEqual([budget()]);
  });

  it('returns none when the budgets key is absent', () => {
    expect(parseVendorBudgets(JSON.stringify({ summary: {} }))).toEqual([]);
  });

  it('drops entries without a usable limit, currency, or provider', () => {
    const raw = JSON.stringify({
      budgets: [
        budget(),
        budget({ limit: 0 }),
        budget({ limit: Number.NaN }),
        { budgetName: 'no provider', currency: 'USD', limit: 10 },
      ],
    });
    expect(parseVendorBudgets(raw)).toEqual([budget()]);
  });
});

describe('budgetSourceLabel', () => {
  it('labels the config fallback and plugins distinctly', () => {
    expect(budgetSourceLabel('config')).toBe('from config');
    expect(budgetSourceLabel('cloudzero')).toBe('from plugin: cloudzero');
  });
});

describe('vendorBudgetStatuses', () => {
  it('compares the projected cost with each limit and labels the source', () => {
    const [status] = vendorBudgetStatuses([budget()], 150, 'USD', defaultAlerts);
    expect(status).toMatchObject({
      configured: true,
      amount: 200,
      spent: 150,
      remaining: 50,
      percentUsed: 75,
      source: 'from plugin: cloudzero',
    });
    expect(status.period).toBeUndefined();
  });

  it('keeps the health the plugin reported, apart from the projected percent', () => {
    const [status] = vendorBudgetStatuses(
      [budget({ health: 'CRITICAL' })],
      50,
      'USD',
      defaultAlerts,
    );
    expect(status.health).toBe('CRITICAL');
    expect(status.percentUsed).toBe(25);
  });

  it('marks the default 100% alert as triggered only at or above the limit', () => {
    const under = vendorBudgetStatuses([budget()], 199, 'USD', defaultAlerts)[0];
    const over = vendorBudgetStatuses([budget()], 200, 'USD', defaultAlerts)[0];
    expect(under.alerts?.[0].triggered).toBe(false);
    expect(over.alerts?.[0].triggered).toBe(true);
  });

  it('shows and checks at most five comparable budgets', () => {
    const many = Array.from({ length: MAX_VENDOR_BUDGETS + 1 }, (_, i) =>
      budget({ budgetID: `b${i}` }),
    );
    expect(vendorBudgetStatuses(many, 150, 'USD', defaultAlerts, () => {})).toHaveLength(
      MAX_VENDOR_BUDGETS,
    );
  });

  it('reads no budgets, without throwing, when the plan file is missing', async () => {
    await expect(
      readVendorBudgets({ ...baseConfig, pulumiPlanJsonPath: 'does-not-exist.json' }),
    ).resolves.toEqual([]);
  });

  it('does not let skipped currencies use up the five-budget cap', () => {
    const foreign = Array.from({ length: MAX_VENDOR_BUDGETS }, (_, i) =>
      budget({ budgetID: `eur-${i}`, currency: 'EUR' }),
    );
    const statuses = vendorBudgetStatuses(
      [...foreign, budget({ limit: 100 })],
      150,
      'USD',
      defaultAlerts,
      () => {},
    );
    expect(statuses).toHaveLength(1);
    expect(statuses[0].alerts?.[0].triggered).toBe(true);
  });

  it('skips a budget in another currency with a warning', () => {
    const warnings: string[] = [];
    const statuses = vendorBudgetStatuses(
      [budget({ currency: 'EUR' })],
      150,
      'USD',
      defaultAlerts,
      (message) => warnings.push(message),
    );
    expect(statuses).toEqual([]);
    expect(warnings[0]).toContain('is in EUR');
  });
});

describe('buildBudgetStatus', () => {
  it('reports zero percent for a non-positive limit instead of dividing by it', () => {
    const status = buildBudgetStatus({ amount: 0, currency: 'USD' }, defaultAlerts, 50);
    expect(status.percentUsed).toBe(0);
  });

  it('leaves alerts unset when none are configured', () => {
    const status = buildBudgetStatus({ amount: 100, currency: 'USD' }, [], 50);
    expect(status.alerts).toBeUndefined();
  });
});

describe('MAX_VENDOR_BUDGETS', () => {
  it('caps the budgets shown or checked at five', () => {
    expect(MAX_VENDOR_BUDGETS).toBe(5);
  });
});
