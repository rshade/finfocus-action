import * as fs from 'fs';
import * as core from '@actions/core';
import * as exec from '@actions/exec';
import {
  executeForecast,
  forecastArgs,
  parseForecastDocument,
  parseForecastGrowthRate,
  projectMonthlyCost,
} from '../../src/forecast.js';
import { ActionConfiguration } from '../../src/types.js';

jest.mock('@actions/core');
jest.mock('@actions/exec');
jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  existsSync: jest.fn(),
}));

const baseConfig = (overrides: Partial<ActionConfiguration> = {}): ActionConfiguration => ({
  pulumiPlanJsonPath: 'plan.json',
  githubToken: 'token',
  finfocusVersion: 'latest',
  installPlugins: [],
  behaviorOnError: 'fail',
  postComment: false,
  threshold: null,
  analyzerMode: false,
  detailedComment: false,
  includeRecommendations: false,
  logLevel: 'error',
  debug: false,
  includeActualCosts: false,
  actualCostsPeriod: '7d',
  pulumiStateJsonPath: '',
  actualCostsGroupBy: 'provider',
  includeSustainability: false,
  utilizationRate: '1.0',
  sustainabilityEquivalents: false,
  failOnCarbonIncrease: null,
  includeForecast: true,
  forecastMonths: 3,
  ...overrides,
});

describe('projectMonthlyCost', () => {
  it('holds the current total when the growth rate is 0', () => {
    expect(projectMonthlyCost(7.59, 0, 3, 'linear')).toBeCloseTo(7.59, 5);
    expect(projectMonthlyCost(7.59, 0, 3, 'exponential')).toBeCloseTo(7.59, 5);
    expect(projectMonthlyCost(7.59, 0, 3, 'average')).toBeCloseTo(7.59, 5);
  });

  it('applies linear, exponential, and average growth', () => {
    expect(projectMonthlyCost(100, 0.1, 3, 'linear')).toBeCloseTo(130, 5);
    expect(projectMonthlyCost(100, 0.1, 3, 'exponential')).toBeCloseTo(133.1, 5);
    expect(projectMonthlyCost(100, 0.1, 6, 'average')).toBeCloseTo(110, 5);
  });
});

describe('parseForecastGrowthRate', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns undefined for empty input', () => {
    expect(parseForecastGrowthRate(undefined)).toBeUndefined();
    expect(parseForecastGrowthRate('')).toBeUndefined();
    expect(parseForecastGrowthRate('   ')).toBeUndefined();
  });

  it('parses valid decimal fractions', () => {
    expect(parseForecastGrowthRate('0.05')).toBe(0.05);
    expect(parseForecastGrowthRate('0')).toBe(0);
    expect(parseForecastGrowthRate(' 0.1 ')).toBe(0.1);
  });

  it('warns and returns undefined for invalid values', () => {
    expect(parseForecastGrowthRate('abc')).toBeUndefined();
    expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('forecast-growth-rate'));
  });
});

describe('forecastArgs', () => {
  const existsSync = fs.existsSync as jest.MockedFunction<typeof fs.existsSync>;

  beforeEach(() => {
    jest.clearAllMocks();
    existsSync.mockReturnValue(true);
  });

  it('builds args for a Pulumi plan with --no-history and without --growth-type', () => {
    const args = forecastArgs(
      baseConfig({
        forecastMonths: 6,
        resourceFilters: ['type=ec2', 'tag:env=prod'],
        forecastGrowthRate: 0.05,
      }),
      'plan.json',
      '0.5.9',
    );
    expect(args).toEqual([
      'cost',
      'forecast',
      '--output',
      'json',
      '--no-history',
      '--months',
      '6',
      '--pulumi-json',
      'plan.json',
      '--filter',
      'type=ec2',
      '--filter',
      'tag:env=prod',
      '--growth-rate',
      '0.05',
    ]);
    expect(args).not.toContain('--growth-type');
  });

  it('omits --growth-rate when forecastGrowthRate is unset', () => {
    const args = forecastArgs(baseConfig(), 'plan.json', '0.5.1');
    expect(args).toContain('--no-history');
    expect(args).not.toContain('--growth-rate');
    expect(args).not.toContain('--growth-type');
  });

  it('uses --terraform-state when plan file does not exist', () => {
    existsSync.mockReturnValue(false);
    const args = forecastArgs(
      baseConfig({ terraformStatePath: 'terraform.tfstate' }),
      'plan.json',
      '0.4.5',
    );
    expect(args).toEqual([
      'cost',
      'forecast',
      '--output',
      'json',
      '--no-history',
      '--months',
      '3',
      '--terraform-state',
      'terraform.tfstate',
    ]);
  });

  it('prices the Terraform state even when a plan.json exists, like cost projected', () => {
    const args = forecastArgs(
      baseConfig({ terraformStatePath: 'terraform.tfstate' }),
      'plan.json',
      '0.5.9',
    );
    expect(args).toContain('--terraform-state');
    expect(args).not.toContain('--pulumi-json');
  });

  it('omits filters with --pulumi-state because the state-only total is unfiltered', () => {
    existsSync.mockReturnValue(false);
    const args = forecastArgs(
      baseConfig({ pulumiStateJsonPath: 'state.json', resourceFilters: ['type=ec2'] }),
      'plan.json',
      '0.5.9',
    );
    expect(args).toContain('--pulumi-state');
    expect(args).not.toContain('--filter');
  });

  it('uses --pulumi-state on v0.5.4+ for state-only runs and skips on older CLIs', () => {
    existsSync.mockReturnValue(false);
    const cfg = baseConfig({ pulumiStateJsonPath: 'state.json' });
    expect(forecastArgs(cfg, 'plan.json', '0.5.3')).toBeUndefined();
    expect(forecastArgs(cfg, 'plan.json', '0.5.4')).toEqual([
      'cost',
      'forecast',
      '--output',
      'json',
      '--no-history',
      '--months',
      '3',
      '--pulumi-state',
      'state.json',
    ]);
  });

  it('uses --terraform-plan on v0.5.4+ and skips on older CLIs', () => {
    const cfg = baseConfig({ terraformPlanJsonPath: 'tfplan.json' });
    expect(forecastArgs(cfg, 'plan.json', '0.5.3')).toBeUndefined();
    expect(forecastArgs(cfg, 'plan.json', '0.5.4')).toEqual([
      'cost',
      'forecast',
      '--output',
      'json',
      '--no-history',
      '--months',
      '3',
      '--terraform-plan',
      'tfplan.json',
    ]);
  });
});

describe('parseForecastDocument', () => {
  const v051Doc = {
    currency: 'USD',
    months: 3,
    series: [
      {
        name: 'forecast',
        points: [
          { time: '2026-12-01T00:00:00Z', value: 7.592 },
          { time: '2027-01-01T00:00:00Z', value: 8.3512 },
          { time: '2027-02-01T00:00:00Z', value: 9.1104 },
          { time: '2027-03-01T00:00:00Z', value: 9.8696 },
        ],
      },
      {
        name: 'aws',
        points: [
          { time: '2026-12-01T00:00:00Z', value: 7.592 },
          { time: '2027-01-01T00:00:00Z', value: 8.3512 },
          { time: '2027-02-01T00:00:00Z', value: 9.1104 },
          { time: '2027-03-01T00:00:00Z', value: 9.8696 },
        ],
      },
    ],
    warnings: ['plugin declined foo'],
  };

  it('parses the v0.5.1 shape without model', () => {
    const doc = parseForecastDocument(JSON.stringify(v051Doc), 3);
    expect(doc.currency).toBe('USD');
    expect(doc.series).toHaveLength(2);
    expect(doc.warnings).toEqual(['plugin declined foo']);
  });

  it('parses the v0.5.4 shape with model, confidence, lower, and upper series', () => {
    const v054Doc = {
      ...v051Doc,
      model: 'growth',
      confidence: 0.95,
      series: [
        ...v051Doc.series,
        { name: 'lower', points: v051Doc.series[0].points },
        { name: 'upper', points: v051Doc.series[0].points },
      ],
    };
    const doc = parseForecastDocument(JSON.stringify(v054Doc), 3);
    expect(doc.model).toBe('growth');
    expect(doc.confidence).toBe(0.95);
    expect(doc.series.map((s) => s.name)).toEqual(['forecast', 'aws', 'lower', 'upper']);
  });

  it.each([
    ['currency', { currency: 123 }],
    ['budget currency', { budget: { limit: 5, currency: 1 } }],
    ['budget date', { budget: { limit: 5, exceeded: true, exceededAt: 7 } }],
    ['month count', { months: 6 }],
  ])('rejects an invalid %s before the report reaches the formatter', (_name, override) => {
    expect(() => parseForecastDocument(JSON.stringify({ ...v051Doc, ...override }), 3)).toThrow();
  });

  it('does not quote the output when the JSON is invalid', () => {
    expect(() => parseForecastDocument('secret-value', 3)).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('secret-value') }),
    );
  });

  it('unwraps a future {"finfocus": ...} wrapper', () => {
    const doc = parseForecastDocument(JSON.stringify({ finfocus: v051Doc }), 3);
    expect(doc.currency).toBe('USD');
    expect(doc.series[0].name).toBe('forecast');
  });

  it('rejects missing timestamps before the report reaches the formatter', () => {
    const invalid = JSON.stringify(v051Doc, (key, value) => key === 'time' ? undefined : value);
    expect(() => parseForecastDocument(invalid, 3)).toThrow('timestamp');
  });

  it('throws when the forecast series is missing', () => {
    const missing = { ...v051Doc, series: [v051Doc.series[1]] };
    expect(() => parseForecastDocument(JSON.stringify(missing), 3)).toThrow(
      'missing the "forecast" series',
    );
  });

  it('throws when the forecast series length does not match months + 1', () => {
    const short = {
      ...v051Doc,
      series: [{ name: 'forecast', points: v051Doc.series[0].points.slice(0, 2) }],
    };
    expect(() => parseForecastDocument(JSON.stringify(short), 3)).toThrow(
      'has 2 point(s); expected 4',
    );
  });

  it('throws when a forecast point has a non-numeric value', () => {
    const bad = {
      ...v051Doc,
      series: [
        {
          name: 'forecast',
          points: [
            { time: '2026-12-01T00:00:00Z', value: 7.592 },
            { time: '2027-01-01T00:00:00Z', value: 'bad' },
            { time: '2027-02-01T00:00:00Z', value: 9.1104 },
            { time: '2027-03-01T00:00:00Z', value: 9.8696 },
          ],
        },
      ],
    };
    expect(() => parseForecastDocument(JSON.stringify(bad), 3)).toThrow('non-numeric');
  });
});

describe('executeForecast', () => {
  const existsSync = fs.existsSync as jest.MockedFunction<typeof fs.existsSync>;
  const getExecOutput = exec.getExecOutput as jest.MockedFunction<typeof exec.getExecOutput>;

  beforeEach(() => {
    jest.clearAllMocks();
    existsSync.mockReturnValue(true);
  });

  it('surfaces exit 1 envelope messages', async () => {
    getExecOutput.mockResolvedValue({
      exitCode: 1,
      stdout: '',
      stderr: JSON.stringify({ error_code: 'internal_error', message: 'no cost data available' }),
    });
    await expect(executeForecast('plan.json', baseConfig(), '0.5.9')).rejects.toThrow(
      'no cost data available',
    );
  });

  it('surfaces exit 2 validation envelope messages', async () => {
    getExecOutput.mockResolvedValue({
      exitCode: 2,
      stdout: '',
      stderr: JSON.stringify({ error_code: 'validation_error', message: 'invalid growth rate' }),
    });
    await expect(
      executeForecast('plan.json', baseConfig({ forecastGrowthRate: -5 }), '0.5.9'),
    ).rejects.toThrow('invalid growth rate');
  });
});
