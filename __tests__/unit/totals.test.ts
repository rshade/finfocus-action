import * as fs from 'fs';
import * as path from 'path';
import * as core from '@actions/core';

import { Analyzer } from '../../src/analyze.js';
import { formatCommentBody } from '../../src/formatter.js';
import { carbonOutputs, monthlyTotals, pricedResources, totalOutputs } from '../../src/totals.js';
import { ActionConfiguration, FinfocusReport, FinfocusReportDiff } from '../../src/types.js';

jest.mock('@actions/core');

beforeEach(() => {
  jest.clearAllMocks();
});

const fixture = (version: string, name: string): FinfocusReport =>
  JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'fixtures', `finfocus-${version}`, name), 'utf8'),
  ).finfocus;

const stackChanges = fixture('v0.5.12', 'cost-projected-stack-changes.json');
const stackNoChanges = fixture('v0.5.12', 'cost-projected-stack-no-changes.json');
const stackIncomplete = fixture('v0.5.12', 'cost-projected-stack-incomplete.json');
const noStackBlock = fixture('v0.5.11', 'cost-projected-terraform-plan.json');

describe('monthlyTotals', () => {
  it.each([
    ['a complete stack with changes', stackChanges, 140.072, 129.28, 140.072],
    ['a complete stack and an empty plan', stackNoChanges, 20.06, 0, 20.06],
    ['an incomplete stack', stackIncomplete, 129.28, 129.28, undefined],
    ['a report without a stack block', noStackBlock, 70.08, 70.08, undefined],
  ])('for %s', (_name, report, displayed, plan, stack) => {
    const totals = monthlyTotals(report);
    expect(totals.displayed).toBeCloseTo(displayed, 6);
    expect(totals.plan).toBeCloseTo(plan, 6);
    if (stack === undefined) {
      expect(totals.stack).toBeUndefined();
    } else {
      expect(totals.stack).toBeCloseTo(stack, 6);
    }
    expect(totals.currency).toBe('USD');
  });

  it('counts the stack resources when the stack total is used', () => {
    expect(monthlyTotals(stackChanges).stackResources).toBe(8);
    expect(monthlyTotals(stackIncomplete).stackResources).toBeUndefined();
  });

  it('keeps the plan total when the stack is in another currency', () => {
    const report: FinfocusReport = {
      ...stackChanges,
      stack: { ...stackChanges.stack!, currency: 'EUR' },
    };
    expect(monthlyTotals(report).displayed).toBeCloseTo(129.28, 6);
    expect(monthlyTotals(report).stack).toBeUndefined();
  });

  it('keeps the plan total when finfocus reports mixed stack currencies', () => {
    const report: FinfocusReport = {
      ...stackChanges,
      stack: { ...stackChanges.stack!, currency: '' },
    };
    expect(monthlyTotals(report).displayed).toBeCloseTo(129.28, 6);
    expect(monthlyTotals(report).stack).toBeUndefined();
  });

  it('keeps the plan total for a stack in another currency when the plan prices to zero', () => {
    const report: FinfocusReport = {
      ...stackChanges,
      summary: { ...stackChanges.summary, totalMonthly: 0 },
      stack: { ...stackChanges.stack!, currency: 'EUR' },
    };
    expect(monthlyTotals(report).displayed).toBe(0);
    expect(monthlyTotals(report).currency).toBe('USD');
  });

  it('keeps the plan total for a mixed-currency stack and an empty plan', () => {
    const report: FinfocusReport = {
      ...stackNoChanges,
      stack: { ...stackNoChanges.stack!, currency: '' },
    };
    expect(monthlyTotals(report).displayed).toBe(0);
    expect(monthlyTotals(report).stack).toBeUndefined();
  });

  it('uses a stack in another currency when the plan has nothing to price', () => {
    const report: FinfocusReport = {
      ...stackNoChanges,
      stack: { ...stackNoChanges.stack!, currency: 'EUR' },
    };
    expect(monthlyTotals(report).displayed).toBeCloseTo(20.06, 6);
    expect(monthlyTotals(report).currency).toBe('EUR');
  });

  it('puts the stack before the change at the plan before total plus the unchanged resources', () => {
    expect(monthlyTotals(stackChanges).stackBefore).toBeCloseTo(20.06, 6);
    expect(monthlyTotals(stackNoChanges).stackBefore).toBeCloseTo(20.06, 6);
  });

  it('adds unpriced unchanged resources only with a stack total', () => {
    const error = {
      resourceType: 'aws:rds/instance:Instance',
      resourceId: 'urn:pulumi:dev::demo::aws:rds/instance:Instance::db',
      pluginName: 'aws-public',
      message: 'no price',
    };
    const priced = { ...stackChanges, stack: { ...stackChanges.stack!, errors: [error] } };
    const unread = { ...stackIncomplete, stack: { ...stackIncomplete.stack!, errors: [error] } };
    expect(monthlyTotals(priced).errors).toEqual([error]);
    expect(monthlyTotals(unread).errors).toEqual([]);
    expect(formatCommentBody(priced)).toContain(
      '| aws:rds/instance:Instance | db | aws-public | no price |',
    );
  });

  it('sets stack-monthly-cost only with a stack total and keeps total-monthly-cost on the plan', () => {
    expect(totalOutputs(monthlyTotals(stackChanges))).toEqual({
      'total-monthly-cost': '129.28',
      'stack-monthly-cost': '140.072',
    });
    expect(totalOutputs(monthlyTotals(stackIncomplete))).toEqual({
      'total-monthly-cost': '129.28',
    });
  });

  it('reads the legacy projected_monthly_cost', () => {
    const report = { projected_monthly_cost: 12.5, currency: 'EUR' } as FinfocusReport;
    expect(monthlyTotals(report)).toEqual({
      plan: 12.5,
      displayed: 12.5,
      errors: [],
      currency: 'EUR',
    });
  });
});

describe('comment totals with a Pulumi stack', () => {
  it('shows the stack total as the projected monthly cost and the change as the diff', () => {
    const body = formatCommentBody(stackChanges);
    expect(body).toContain('**$140.07** USD');
    expect(body).toContain('| **Projected Monthly** | 140.07 USD |');
    expect(body).toContain('| **Changed Resources** | 129.28 USD |');
    expect(body).toContain('| **Cost Diff** | 📈 +120.01 USD |');
    expect(body).toContain('whole stack (8 resources)');
    // +120.012 on a stack that was 140.072 - 120.012 = 20.06 before
    expect(body).toContain('| **% Change** | 598.27% |');
  });

  it('does not present an empty plan as a $0 stack', () => {
    const body = formatCommentBody(stackNoChanges);
    expect(body).toContain('**$20.06** USD');
    expect(body).toContain('| **Projected Monthly** | 20.06 USD |');
    expect(body).toContain('| **Cost Diff** | 0.00 USD |');
    expect(body).toContain('| **% Change** | 0.00% |');
  });

  it.each([
    ['an incomplete stack', stackIncomplete, '**$129.28** USD'],
    ['a report without a stack block', noStackBlock, '**$70.08** USD'],
  ])('keeps the plan total and adds no stack rows for %s', (_name, report, headline) => {
    const body = formatCommentBody(report);
    expect(body).toContain(headline);
    expect(body).not.toContain('Changed Resources');
    expect(body).not.toContain('whole stack');
  });

  it('says the budget gate checks the plan total when the totals differ', () => {
    const config = { failOnBudgetBreach: true } as ActionConfiguration;
    const budget = new Analyzer().calculateBudgetStatus(
      { budgetAmount: 105, budgetCurrency: 'USD' } as ActionConfiguration,
      stackChanges,
    );
    const body = formatCommentBody(stackChanges, config, undefined, undefined, undefined, budget);
    expect(body).toContain('`fail-on-budget-breach` checks the changed resources (129.28 USD)');
  });

  it('omits the gate mismatch note when budget-scope is stack', () => {
    const config = { failOnBudgetBreach: true, budgetScope: 'stack' } as ActionConfiguration;
    const budget = new Analyzer().calculateBudgetStatus(
      { budgetAmount: 105, budgetCurrency: 'USD' } as ActionConfiguration,
      stackChanges,
    );
    const body = formatCommentBody(stackChanges, config, undefined, undefined, undefined, budget);
    expect(body).not.toContain('checks the changed resources');
  });

  it('adds no gate note when the gate is off', () => {
    const budget = new Analyzer().calculateBudgetStatus(
      { budgetAmount: 105, budgetCurrency: 'USD' } as ActionConfiguration,
      stackChanges,
    );
    const body = formatCommentBody(
      stackChanges,
      {} as ActionConfiguration,
      undefined,
      undefined,
      undefined,
      budget,
    );
    expect(body).not.toContain('fail-on-budget-breach');
  });
});

describe('% Change with a stack repriced against its inventory', () => {
  it('measures the change on the stack totals', () => {
    // finfocus adds repricing of changed resources to the stack total only
    const report: FinfocusReport = {
      ...stackChanges,
      stack: { ...stackChanges.stack!, totalMonthly: 160.06 },
    };
    // (160.06 - 20.06) / 20.06
    expect(formatCommentBody(report)).toContain('| **% Change** | 697.91% |');
  });
});

describe('% Change for a stack that cost nothing before', () => {
  it('reports 100% instead of dividing by zero', () => {
    const report: FinfocusReport = {
      ...stackChanges,
      diff: { ...(stackChanges.diff as FinfocusReportDiff), totalBefore: 0 },
      stack: { ...stackChanges.stack!, unchanged: [] },
    };
    expect(formatCommentBody(report)).toContain('| **% Change** | 100.00% |');
  });
});

describe('pricedResources', () => {
  it('returns plan plus unchanged resources when the stack total is used', () => {
    expect(pricedResources(stackChanges)).toHaveLength(8);
    expect(pricedResources(stackNoChanges)).toHaveLength(7);
  });

  it('returns plan resources alone when the stack total is not used', () => {
    expect(pricedResources(stackIncomplete)).toHaveLength(2);
    expect(pricedResources(noStackBlock)).toHaveLength(noStackBlock.resources?.length ?? 0);
    const mixedCurrency: FinfocusReport = {
      ...stackChanges,
      stack: { ...stackChanges.stack!, currency: '' },
    };
    expect(pricedResources(mixedCurrency)).toHaveLength(2);
  });
});

describe('carbonOutputs', () => {
  it('sets stack-carbon-footprint only with a stack total and keeps total-carbon-footprint on the plan', () => {
    expect(carbonOutputs(monthlyTotals(stackChanges), 6.27, 9.8, 70)).toEqual({
      'total-carbon-footprint': '6.27',
      'stack-carbon-footprint': '9.8',
      'carbon-intensity': '70',
    });
    expect(carbonOutputs(monthlyTotals(stackIncomplete), 6.27, 6.27, 48.5)).toEqual({
      'total-carbon-footprint': '6.27',
      'carbon-intensity': '48.5',
    });
  });
});

describe('carbon footprint and intensity with a Pulumi stack', () => {
  const sustainabilityConfig = { includeSustainability: true } as ActionConfiguration;

  it('includes unchanged stack resources when the plan has no changes', () => {
    const metrics = new Analyzer().calculateSustainabilityMetrics(stackNoChanges);
    expect(metrics.totalCO2e).toBeCloseTo(4.4, 2);
    expect(metrics.carbonIntensity).toBeCloseTo((metrics.totalCO2e * 1000) / 20.06, 2);
    expect(metrics.carbonIntensity).toBeCloseTo(219.13, 1);

    const body = formatCommentBody(
      stackNoChanges,
      sustainabilityConfig,
      undefined,
      undefined,
      metrics,
    );
    expect(body).toContain('### Resources by Carbon Impact');
    expect(body).toContain('| demo-instance |');
    expect(body).toContain('| legacy-instance |');
    expect(body).toContain('| demo-volume |');
    expect(body).toContain('| legacy-volume |');
  });

  it('includes unchanged stack resources when the stack has changes', () => {
    const metrics = new Analyzer().calculateSustainabilityMetrics(stackChanges);
    expect(metrics.totalCO2e).toBeCloseTo(9.8, 2);
    expect(metrics.carbonIntensity).toBeCloseTo((metrics.totalCO2e * 1000) / 140.072, 6);
  });

  it('uses plan-only carbon over the plan total for an incomplete stack', () => {
    const metrics = new Analyzer().calculateSustainabilityMetrics(stackIncomplete);
    expect(metrics.totalCO2e).toBeCloseTo(6.27, 2);
    expect(metrics.carbonIntensity).toBeCloseTo((metrics.totalCO2e * 1000) / 129.28, 6);
  });

  it('renders reports without a stack block as before', () => {
    const metrics = new Analyzer().calculateSustainabilityMetrics(noStackBlock);
    expect(metrics.totalCO2e).toBeCloseTo(2.98, 2);
    expect(metrics.carbonIntensity).toBeCloseTo((metrics.totalCO2e * 1000) / 70.08, 6);
    const body = formatCommentBody(
      noStackBlock,
      sustainabilityConfig,
      undefined,
      undefined,
      metrics,
    );
    expect(body).toContain('### Resources by Carbon Impact');
    expect(body).toContain('2.98 kgCO₂e/month');
  });

  it('falls back to plan-only carbon for a mixed-currency stack', () => {
    const mixed: FinfocusReport = {
      ...stackChanges,
      stack: { ...stackChanges.stack!, currency: '' },
    };
    const metrics = new Analyzer().calculateSustainabilityMetrics(mixed);
    expect(metrics.totalCO2e).toBeCloseTo(6.27, 2);
    expect(metrics.carbonIntensity).toBeCloseTo((metrics.totalCO2e * 1000) / 129.28, 6);
  });

  it('warns on an unknown carbon unit in an unchanged stack resource', () => {
    const withBadUnit: FinfocusReport = {
      ...stackNoChanges,
      stack: {
        ...stackNoChanges.stack!,
        unchanged: [
          ...(stackNoChanges.stack?.unchanged ?? []),
          {
            resourceType: 'aws:ec2/instance:Instance',
            resourceId: 'urn:pulumi:dev::demo::aws:ec2/instance:Instance::bad-unit',
            adapter: 'aws-public',
            currency: 'USD',
            monthly: 0,
            hourly: 0,
            sustainability: {
              gCO2e: { value: 10, unit: 'widgets' },
              carbon_footprint: { value: 10, unit: 'widgets' },
            },
          },
        ],
      },
    };
    const metrics = new Analyzer().calculateSustainabilityMetrics(withBadUnit);
    expect(metrics.totalCO2e).toBeCloseTo(4.4, 2);
    expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('unrecognized unit "widgets"'));
  });
});

describe('budget status with a Pulumi stack', () => {
  const config = { budgetAmount: 105, budgetCurrency: 'USD' } as ActionConfiguration;

  it('compares the budget with the stack total', () => {
    const status = new Analyzer().calculateBudgetStatus(config, stackChanges);
    expect(status?.spent).toBeCloseTo(140.072, 6);
    expect(status?.percentUsed).toBeCloseTo(133.4, 1);
  });

  it('compares the budget with the stack total when the plan is empty', () => {
    const status = new Analyzer().calculateBudgetStatus(config, stackNoChanges);
    expect(status?.spent).toBeCloseTo(20.06, 6);
  });

  it('falls back to the plan total when the stack is in another currency than the budget', () => {
    const report: FinfocusReport = {
      ...stackNoChanges,
      stack: { ...stackNoChanges.stack!, currency: 'EUR' },
    };
    const status = new Analyzer().calculateBudgetStatus(config, report);
    expect(status?.spent).toBe(0);
    expect(core.warning).toHaveBeenCalledWith(
      expect.stringContaining('in EUR and the budget in USD'),
    );
  });

  it('falls back to the plan total without a complete stack', () => {
    const status = new Analyzer().calculateBudgetStatus(config, stackIncomplete);
    expect(status?.spent).toBeCloseTo(129.28, 6);
    expect(core.warning).not.toHaveBeenCalled();
  });
});
