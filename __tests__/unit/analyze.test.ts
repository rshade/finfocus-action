import * as exec from '@actions/exec';
import * as fs from 'fs';
import * as path from 'path';
import * as core from '@actions/core';
import type { FinfocusReport } from '../../src/types.js';
import { Analyzer, normalizeCarbonToKg } from '../../src/analyze.js';

jest.mock('@actions/exec');
jest.mock('@actions/core');
jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  existsSync: jest.fn(),
  statSync: jest.fn(),
  readFileSync: jest.fn(),
}));

describe('Analyzer', () => {
  let analyzer: Analyzer;

  beforeEach(() => {
    analyzer = new Analyzer();
    jest.clearAllMocks();
    (fs.existsSync as jest.Mock).mockReturnValue(true);
    (fs.statSync as jest.Mock).mockReturnValue({
      size: 1000,
      mtime: new Date('2025-01-01T00:00:00Z'),
    });
    (fs.readFileSync as jest.Mock).mockReturnValue('{}');
  });

  it('should run analysis and return report', async () => {
    const mockReport = {
      projected_monthly_cost: 120.5,
      currency: 'USD',
      diff: {
        monthly_cost_change: 10.0,
        percent_change: 8.33,
      },
    };

    (exec.getExecOutput as jest.Mock).mockResolvedValue({
      exitCode: 0,
      stdout: JSON.stringify(mockReport),
      stderr: '',
    });

    const report = await analyzer.runAnalysis('plan.json');

    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'finfocus',
      ['cost', 'projected', '--pulumi-json', 'plan.json', '--output', 'json'],
      expect.objectContaining({ silent: true, ignoreReturnCode: true }),
    );
    expect(report).toEqual(mockReport);
  });

  it('should parse v0.4.1 diff format with totalDelta', async () => {
    const v041Report = {
      finfocus: {
        summary: {
          totalMonthly: 7.592,
          totalHourly: 0.0104,
          currency: 'USD',
        },
        diff: {
          totalBefore: 0,
          totalAfter: 7.592,
          totalDelta: 7.592,
          currency: 'USD',
          creates: 3,
          updates: 0,
          deletes: 0,
          unchanged: 0,
        },
      },
    };

    (exec.getExecOutput as jest.Mock).mockResolvedValue({
      exitCode: 0,
      stdout: JSON.stringify(v041Report),
      stderr: '',
    });

    const report = await analyzer.runAnalysis('plan.json');

    expect(report).toBeDefined();
    expect(report.diff).toEqual({
      totalBefore: 0,
      totalAfter: 7.592,
      totalDelta: 7.592,
      currency: 'USD',
      creates: 3,
      updates: 0,
      deletes: 0,
      unchanged: 0,
    });
  });

  it('should throw error if plan file not found', async () => {
    (fs.existsSync as jest.Mock).mockReturnValue(false);

    await expect(analyzer.runAnalysis('missing.json')).rejects.toThrow(
      'Pulumi plan file not found: missing.json',
    );
  });

  it('should throw error if plan file is empty', async () => {
    (fs.existsSync as jest.Mock).mockReturnValue(true);
    (fs.statSync as jest.Mock).mockReturnValue({
      size: 0,
      mtime: new Date('2025-01-01T00:00:00Z'),
    });

    await expect(analyzer.runAnalysis('empty.json')).rejects.toThrow(
      'Pulumi plan file is empty: empty.json',
    );
  });

  it('should throw error if exec fails', async () => {
    (exec.getExecOutput as jest.Mock).mockResolvedValue({
      exitCode: 1,
      stdout: '',
      stderr: 'command failed',
    });

    await expect(analyzer.runAnalysis('plan.json')).rejects.toThrow(
      'finfocus analysis failed with exit code 1',
    );
  });

  it('should surface the finfocus error envelope message on non-zero exit', async () => {
    const realFs = jest.requireActual<typeof fs>('fs');
    const envelope = realFs.readFileSync(
      require('path').join(
        __dirname,
        '..',
        'fixtures',
        'finfocus-v0.4.0',
        'exit2-validation-error.json',
      ),
      'utf8',
    );

    (exec.getExecOutput as jest.Mock).mockResolvedValue({
      exitCode: 2,
      stdout: '',
      stderr: envelope,
    });

    await expect(analyzer.runAnalysis('plan.json')).rejects.toThrow(
      'loading Pulumi plan: reading plan file',
    );
    await expect(analyzer.runAnalysis('plan.json')).rejects.toThrow('configuration error');
  });

  it('should throw error if JSON parsing fails', async () => {
    (exec.getExecOutput as jest.Mock).mockResolvedValue({
      exitCode: 0,
      stdout: 'not valid json',
      stderr: '',
    });

    await expect(analyzer.runAnalysis('plan.json')).rejects.toThrow(
      'Failed to parse finfocus JSON output',
    );
  });

  describe('Terraform plan input', () => {
    const fixture = (name: string): string => {
      const realFs = jest.requireActual<typeof fs>('fs');
      return realFs.readFileSync(
        require('path').join(__dirname, '..', 'fixtures', 'finfocus-v0.5.11', name),
        'utf8',
      );
    };

    it('prices it with --terraform-plan, filters and utilization', async () => {
      (exec.getExecOutput as jest.Mock).mockResolvedValue({
        exitCode: 0,
        stdout: fixture('cost-projected-terraform-plan.json'),
        stderr: '',
      });

      const report = await analyzer.runAnalysis('plan.json', {
        terraformPlanJsonPath: 'tfplan.json',
        resourceFilters: ['type=aws_instance'],
        utilizationRate: '0.5',
      } as any);

      expect(exec.getExecOutput).toHaveBeenCalledWith(
        'finfocus',
        [
          'cost',
          'projected',
          '--terraform-plan',
          'tfplan.json',
          '--output',
          'json',
          '--filter',
          'type=aws_instance',
          '--utilization',
          '0.5',
        ],
        expect.anything(),
      );
      expect(report.summary.totalMonthly).toBe(70.08);
      expect(report.resources?.[0]).toMatchObject({
        resourceId: 'aws_instance.web',
        operation: 'create',
      });
    });

    it('reads a no-change plan as a zero report', async () => {
      (exec.getExecOutput as jest.Mock).mockResolvedValue({
        exitCode: 0,
        stdout: fixture('cost-projected-terraform-plan-no-changes.json'),
        stderr: '',
      });

      const report = await analyzer.runAnalysis('plan.json', {
        terraformPlanJsonPath: 'tfplan.json',
      } as any);

      expect(report.summary.totalMonthly).toBe(0);
    });

    it('fails with a terraform show hint when the plan file is missing', async () => {
      (fs.existsSync as jest.Mock).mockReturnValue(false);

      await expect(
        analyzer.runAnalysis('plan.json', { terraformPlanJsonPath: 'tfplan.json' } as any),
      ).rejects.toThrow('Terraform plan file not found: tfplan.json. Run `terraform show -json');
    });

    it('rejects a binary plan file and says to run terraform show -json', async () => {
      (fs.readFileSync as jest.Mock).mockReturnValue('PK\u0003\u0004binary-plan');

      await expect(
        analyzer.runAnalysis('plan.json', { terraformPlanJsonPath: 'tfplan' } as any),
      ).rejects.toThrow(/is not JSON\. Pass the output of `terraform show -json/);
      expect(exec.getExecOutput).not.toHaveBeenCalled();
    });

    it('rejects a Terraform plan given as pulumi-plan-json instead of pricing it at $0', async () => {
      (fs.readFileSync as jest.Mock).mockReturnValue(fixture('terraform-plan.json'));

      await expect(analyzer.runAnalysis('plan.json', {} as any)).rejects.toThrow(
        'plan.json looks like a Terraform plan; use terraform-plan-json',
      );
      expect(exec.getExecOutput).not.toHaveBeenCalled();
    });
  });

  it('should use --terraform-state instead of --pulumi-json when configured', async () => {
    const mockReport = { summary: { totalMonthly: 7.592, totalHourly: 0.0104, currency: 'USD' } };
    (exec.getExecOutput as jest.Mock).mockResolvedValue({
      exitCode: 0,
      stdout: JSON.stringify({ finfocus: mockReport }),
      stderr: '',
    });

    const config = { terraformStatePath: 'terraform.tfstate', debug: false } as any;
    const report = await analyzer.runAnalysis('plan.json', config);

    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'finfocus',
      ['cost', 'projected', '--terraform-state', 'terraform.tfstate', '--output', 'json'],
      expect.objectContaining({ silent: true, ignoreReturnCode: true }),
    );
    expect(report.summary.totalMonthly).toBe(7.592);
  });

  it.each([
    ['a Terraform state', { terraformStatePath: 'terraform.tfstate' }],
    ['a Terraform plan', { terraformPlanJsonPath: 'tfplan.json' }],
    ['a Pulumi plan', {}],
  ])('never logs the content of %s under debug', async (_name, input) => {
    const marker = 'SECRET-MARKER-db-password';
    (fs.readFileSync as jest.Mock).mockReturnValue(JSON.stringify({ password: marker }));
    (exec.getExecOutput as jest.Mock).mockResolvedValue({
      exitCode: 0,
      stdout: JSON.stringify({
        finfocus: { summary: { totalMonthly: 1, totalHourly: 0, currency: 'USD' } },
      }),
      stderr: '',
    });

    await analyzer.runAnalysis('plan.json', { ...input, debug: true } as any);

    const logged = [
      ...(core.info as jest.Mock).mock.calls,
      ...(core.debug as jest.Mock).mock.calls,
      ...(core.warning as jest.Mock).mock.calls,
      ...(core.error as jest.Mock).mock.calls,
    ].map((call) => String(call[0]));
    expect(logged.some((line) => line.includes(marker))).toBe(false);
    expect(logged).toContainEqual(expect.stringContaining('Input file size: 1000 bytes'));
    expect(logged).toContainEqual(expect.stringContaining('Input file content length:'));
  });

  it('reports an invalid input file without quoting its content', async () => {
    const marker = 'hunter2';
    (fs.readFileSync as jest.Mock).mockReturnValue(`${marker} {}`);

    const run = analyzer.runAnalysis('plan.json', {
      terraformStatePath: 'terraform.tfstate',
    } as any);

    await expect(run).rejects.toThrow('Input file is not valid JSON');
    await expect(run).rejects.not.toThrow(marker);
    const logged = (core.error as jest.Mock).mock.calls.map((call) => String(call[0]));
    expect(logged.some((line) => line.includes(marker))).toBe(false);
    expect(exec.getExecOutput).not.toHaveBeenCalled();
  });

  it('reports an invalid plan to recommendations without quoting its content', async () => {
    (fs.readFileSync as jest.Mock).mockReturnValue('hunter2 {}');

    const run = analyzer.runRecommendations('plan.json', {} as any);

    await expect(run).rejects.toThrow('Pulumi plan file is not valid JSON');
    await expect(run).rejects.not.toThrow('hunter');
    expect(exec.getExecOutput).not.toHaveBeenCalled();
  });

  it('should warn when both pulumi plan and terraform state are configured', async () => {
    (exec.getExecOutput as jest.Mock).mockResolvedValue({
      exitCode: 0,
      stdout: JSON.stringify({
        finfocus: { summary: { totalMonthly: 1, totalHourly: 0, currency: 'USD' } },
      }),
      stderr: '',
    });

    const config = { terraformStatePath: 'terraform.tfstate', debug: false } as any;
    await analyzer.runAnalysis('plan.json', config);

    expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('mutually exclusive'));
  });

  it('should parse sustainability data when present in report', async () => {
    const mockReportWithSustainability = {
      summary: {
        totalMonthly: 100,
        totalHourly: 0.1,
        currency: 'USD',
      },
      resources: [
        {
          resourceType: 'aws:ec2/instance:Instance',
          monthly: 7.5,
          sustainability: {
            gCO2e: { value: 12.5, unit: 'gCO2e/month' },
            carbon_footprint: { value: 12.5, unit: 'kgCO2e/month' },
          },
        },
      ],
    };

    (exec.getExecOutput as jest.Mock).mockResolvedValue({
      exitCode: 0,
      stdout: JSON.stringify(mockReportWithSustainability),
      stderr: '',
    });

    const report = await analyzer.runAnalysis('plan.json');

    expect(report.resources?.[0].sustainability).toBeDefined();
    expect(report.resources?.[0].sustainability?.gCO2e.value).toBe(12.5);
    expect(report.resources?.[0].sustainability?.carbon_footprint.unit).toBe('kgCO2e/month');
  });

  it('should pass utilization flag to finfocus when configured', async () => {
    const config = {
      utilizationRate: '0.8',
    } as any;

    (exec.getExecOutput as jest.Mock).mockResolvedValue({
      exitCode: 0,
      stdout: '{}',
      stderr: '',
    });

    await analyzer.runAnalysis('plan.json', config);

    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'finfocus',
      expect.arrayContaining(['--utilization', '0.8']),
      expect.anything(),
    );
  });

  it('should pass each resource filter to cost projected', async () => {
    (exec.getExecOutput as jest.Mock).mockResolvedValue({
      exitCode: 0,
      stdout: JSON.stringify({
        finfocus: { summary: { totalMonthly: 1, totalHourly: 0, currency: 'USD' } },
      }),
      stderr: '',
    });

    await analyzer.runAnalysis('plan.json', {
      resourceFilters: ['type=ec2', 'tag:env=prod'],
      debug: false,
    } as any);

    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'finfocus',
      expect.arrayContaining(['--filter', 'type=ec2', '--filter', 'tag:env=prod']),
      expect.anything(),
    );
  });

  describe('calculateBudgetStatus', () => {
    it('should return undefined when budget is not configured', () => {
      const config = {
        budgetAmount: undefined,
      } as any;

      const report = {
        summary: { totalMonthly: 50, currency: 'USD' },
      } as any;

      const result = analyzer.calculateBudgetStatus(config, report);

      expect(result).toBeUndefined();
    });

    it('should return undefined when budget amount is 0 or negative', () => {
      const config = {
        budgetAmount: 0,
      } as any;

      const report = {
        summary: { totalMonthly: 50, currency: 'USD' },
      } as any;

      const result = analyzer.calculateBudgetStatus(config, report);

      expect(result).toBeUndefined();
    });

    it('should calculate budget status correctly when under budget', () => {
      const config = {
        budgetAmount: 100,
        budgetCurrency: 'USD',
        budgetPeriod: 'monthly',
        budgetAlerts: JSON.stringify([
          { threshold: 80, type: 'actual' },
          { threshold: 100, type: 'forecasted' },
        ]),
      } as any;

      const report = {
        summary: { totalMonthly: 50, currency: 'USD' },
      } as any;

      const result = analyzer.calculateBudgetStatus(config, report);

      expect(result).toBeDefined();
      expect(result?.configured).toBe(true);
      expect(result?.amount).toBe(100);
      expect(result?.currency).toBe('USD');
      expect(result?.period).toBe('monthly');
      expect(result?.spent).toBe(50);
      expect(result?.remaining).toBe(50);
      expect(result?.percentUsed).toBe(50);
      expect(result?.alerts).toHaveLength(2);
      expect(result?.alerts?.[0].triggered).toBe(false);
      expect(result?.alerts?.[1].triggered).toBe(false);
    });

    it('should calculate budget status correctly when at 80% threshold', () => {
      const config = {
        budgetAmount: 100,
        budgetCurrency: 'USD',
        budgetPeriod: 'monthly',
        budgetAlerts: JSON.stringify([
          { threshold: 80, type: 'actual' },
          { threshold: 100, type: 'forecasted' },
        ]),
      } as any;

      const report = {
        summary: { totalMonthly: 80, currency: 'USD' },
      } as any;

      const result = analyzer.calculateBudgetStatus(config, report);

      expect(result).toBeDefined();
      expect(result?.spent).toBe(80);
      expect(result?.remaining).toBe(20);
      expect(result?.percentUsed).toBe(80);
      expect(result?.alerts?.[0].triggered).toBe(true); // 80% alert triggered
      expect(result?.alerts?.[1].triggered).toBe(false); // 100% not triggered
    });

    it('should calculate budget status correctly when over budget', () => {
      const config = {
        budgetAmount: 100,
        budgetCurrency: 'USD',
        budgetPeriod: 'monthly',
        budgetAlerts: JSON.stringify([
          { threshold: 80, type: 'actual' },
          { threshold: 100, type: 'forecasted' },
        ]),
      } as any;

      const report = {
        summary: { totalMonthly: 120, currency: 'USD' },
      } as any;

      const result = analyzer.calculateBudgetStatus(config, report);

      expect(result).toBeDefined();
      expect(result?.spent).toBe(120);
      expect(result?.remaining).toBe(-20);
      expect(result?.percentUsed).toBe(120);
      expect(result?.alerts?.[0].triggered).toBe(true);
      expect(result?.alerts?.[1].triggered).toBe(true);
    });

    it('triggers no alert at 85% of the budget with the default alerts', () => {
      const config = {
        budgetAmount: 100,
        budgetCurrency: 'USD',
        budgetPeriod: 'monthly',
      } as any;

      const report = {
        summary: { totalMonthly: 85, currency: 'USD' },
      } as any;

      const result = analyzer.calculateBudgetStatus(config, report);

      expect(result).toBeDefined();
      expect(result?.alerts).toEqual([{ threshold: 100, type: 'actual', triggered: false }]);
    });

    it('should handle legacy report format with projected_monthly_cost', () => {
      const config = {
        budgetAmount: 100,
        budgetCurrency: 'USD',
        budgetPeriod: 'monthly',
      } as any;

      const report = {
        projected_monthly_cost: 75,
        currency: 'USD',
      } as any;

      const result = analyzer.calculateBudgetStatus(config, report);

      expect(result).toBeDefined();
      expect(result?.spent).toBe(75);
      expect(result?.remaining).toBe(25);
      expect(result?.percentUsed).toBe(75);
    });

    it('should use defaults for currency and period when not provided', () => {
      const config = {
        budgetAmount: 100,
      } as any;

      const report = {
        summary: { totalMonthly: 50, currency: 'USD' },
      } as any;

      const result = analyzer.calculateBudgetStatus(config, report);

      expect(result).toBeDefined();
      expect(result?.currency).toBe('USD');
      expect(result?.period).toBe('monthly');
    });
  });

  describe('runEstimate', () => {
    // Verbatim capture from the real finfocus v0.4.0 binary (2026-10-03,
    // aws-public v0.1.9):
    //   finfocus cost estimate --provider aws \
    //     --resource-type aws:ec2/instance:Instance \
    //     --property instanceType=m5.large --region us-east-1 --output json
    const capturedEstimateJson = JSON.stringify({
      resource: {
        type: 'aws:ec2/instance:Instance',
        id: 'estimate-resource',
        provider: 'aws',
        properties: { region: 'us-east-1' },
      },
      baseline: {
        resourceType: 'aws:ec2/instance:Instance',
        resourceId: 'estimate-resource',
        adapter: '',
        currency: 'USD',
        monthly: 0,
        hourly: 0,
        notes: '',
        breakdown: null,
        startDate: '0001-01-01T00:00:00Z',
        endDate: '0001-01-01T00:00:00Z',
      },
      modified: {
        resourceType: 'aws:ec2/instance:Instance',
        resourceId: 'estimate-resource',
        adapter: '',
        currency: 'USD',
        monthly: 70.08,
        hourly: 0.096,
        notes: '',
        breakdown: null,
        startDate: '0001-01-01T00:00:00Z',
        endDate: '0001-01-01T00:00:00Z',
      },
      totalChange: 70.08,
      deltas: [
        { property: 'instanceType', originalValue: '', newValue: 'm5.large', costChange: 70.08 },
      ],
    });

    const estimateSpec = JSON.stringify({
      provider: 'aws',
      resource_type: 'aws:ec2/instance:Instance',
      properties: { instanceType: 'm5.large' },
      region: 'us-east-1',
    });

    it('should return undefined and not run finfocus when estimateSpec is empty', async () => {
      const result = await analyzer.runEstimate({ estimateSpec: '' } as any);

      expect(result).toBeUndefined();
      expect(exec.getExecOutput).not.toHaveBeenCalled();
    });

    it('should run finfocus cost estimate and return the report', async () => {
      (exec.getExecOutput as jest.Mock).mockResolvedValue({
        exitCode: 0,
        stdout: capturedEstimateJson,
        stderr: '',
      });

      const report = await analyzer.runEstimate({ estimateSpec, debug: false } as any);

      expect(exec.getExecOutput).toHaveBeenCalledWith(
        'finfocus',
        [
          'cost',
          'estimate',
          '--provider',
          'aws',
          '--resource-type',
          'aws:ec2/instance:Instance',
          '--property',
          'instanceType=m5.large',
          '--region',
          'us-east-1',
          '--output',
          'json',
        ],
        expect.objectContaining({ silent: true, ignoreReturnCode: true }),
      );
      expect(report).toBeDefined();
      expect(report?.totalChange).toBe(70.08);
      expect(report?.modified.monthly).toBe(70.08);
      expect(report?.modified.currency).toBe('USD');
      expect(report?.deltas).toHaveLength(1);
      expect(report?.deltas[0].property).toBe('instanceType');
    });

    it('should omit --property and --region when not specified', async () => {
      (exec.getExecOutput as jest.Mock).mockResolvedValue({
        exitCode: 0,
        stdout: capturedEstimateJson,
        stderr: '',
      });

      await analyzer.runEstimate({
        estimateSpec: JSON.stringify({
          provider: 'aws',
          resource_type: 'aws:ec2/instance:Instance',
        }),
      } as any);

      expect(exec.getExecOutput).toHaveBeenCalledWith(
        'finfocus',
        [
          'cost',
          'estimate',
          '--provider',
          'aws',
          '--resource-type',
          'aws:ec2/instance:Instance',
          '--output',
          'json',
        ],
        expect.anything(),
      );
    });

    it('should warn and return undefined on invalid spec JSON', async () => {
      const result = await analyzer.runEstimate({ estimateSpec: '{not json' } as any);

      expect(result).toBeUndefined();
      expect(core.warning).toHaveBeenCalledWith(
        expect.stringContaining('Invalid estimate-spec JSON'),
      );
      expect(exec.getExecOutput).not.toHaveBeenCalled();
    });

    it('should warn and return undefined when provider is missing', async () => {
      const result = await analyzer.runEstimate({
        estimateSpec: JSON.stringify({ resource_type: 'aws:ec2/instance:Instance' }),
      } as any);

      expect(result).toBeUndefined();
      expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('"provider"'));
      expect(exec.getExecOutput).not.toHaveBeenCalled();
    });

    it('should warn and return undefined when resource_type is missing', async () => {
      const result = await analyzer.runEstimate({
        estimateSpec: JSON.stringify({ provider: 'aws' }),
      } as any);

      expect(result).toBeUndefined();
      expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('"resource_type"'));
      expect(exec.getExecOutput).not.toHaveBeenCalled();
    });

    it('should warn and return undefined when spec is not a JSON object', async () => {
      const result = await analyzer.runEstimate({ estimateSpec: '"aws"' } as any);

      expect(result).toBeUndefined();
      expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('must be a JSON object'));
      expect(exec.getExecOutput).not.toHaveBeenCalled();
    });

    it('should throw with the envelope message on non-zero exit with an error envelope', async () => {
      (exec.getExecOutput as jest.Mock).mockResolvedValue({
        exitCode: 1,
        stdout: '',
        stderr:
          '{"error_code":"internal_error","message":"parsing properties: invalid property format \\"badprop\\""}',
      });

      await expect(analyzer.runEstimate({ estimateSpec } as any)).rejects.toThrow(
        'parsing properties: invalid property format',
      );
      await expect(analyzer.runEstimate({ estimateSpec } as any)).rejects.toThrow('tool failure');
    });

    it('should fall back to stderr text on non-zero exit without an envelope', async () => {
      (exec.getExecOutput as jest.Mock).mockResolvedValue({
        exitCode: 1,
        stdout: '',
        stderr: 'boom',
      });

      await expect(analyzer.runEstimate({ estimateSpec } as any)).rejects.toThrow(
        'finfocus estimate failed with exit code 1',
      );
    });
  });
});

describe('calculateSustainabilityMetrics units', () => {
  const analyzer = new Analyzer();
  const resource = (value: number, unit: string, id = 'r') => ({
    resourceType: 'aws:ec2/instance:Instance',
    resourceId: id,
    sustainability: { carbon_footprint: { value, unit } },
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('normalizes gram values from aws-public to kg', () => {
    const report: any = {
      summary: { totalMonthly: 137.67, currency: 'USD' },
      resources: [
        resource(3507.61, 'gCO2e', 'a'),
        resource(3507.61, 'gCO2e', 'b'),
        resource(2757.1, 'gCO2e', 'c'),
        resource(14.72, 'gCO2e', 'd'),
      ],
    };
    const { totalCO2e, carbonIntensity } = analyzer.calculateSustainabilityMetrics(report);
    expect(totalCO2e).toBeCloseTo(9.78704, 5);
    expect(carbonIntensity).toBeCloseTo(71.09, 2);
  });

  it.each([
    ['g', 1000, 1],
    ['GCO2E', 1000, 1],
    ['kg', 2, 2],
    ['kgCO2e', 2, 2],
    ['t', 1, 1000],
    ['tCO2e', 1, 1000],
    ['lb', 10, 4.53592],
    ['lbCO2e', 10, 4.53592],
  ])('converts %s to kg', (unit, value, expectedKg) => {
    const report: any = { resources: [resource(value, unit)] };
    expect(analyzer.calculateSustainabilityMetrics(report).totalCO2e).toBeCloseTo(expectedKg, 5);
  });

  it('treats a /month suffix as the same unit', () => {
    const report: any = {
      summary: { totalMonthly: 10, currency: 'USD' },
      resources: [resource(2500, 'gCO2e/month')],
    };
    const metrics = analyzer.calculateSustainabilityMetrics(report);
    expect(metrics.totalCO2e).toBeCloseTo(2.5, 5);
    expect(metrics.carbonIntensity).toBeCloseTo(250, 5);
    expect(metrics.totalCO2eDiff).toBeUndefined();
  });

  it('does not invent a zero carbon diff', () => {
    const report: any = { resources: [resource(1000, 'gCO2e')] };
    expect(analyzer.calculateSustainabilityMetrics(report).totalCO2eDiff).toBeUndefined();
  });

  it('skips resources with an unknown unit and warns', () => {
    const report: any = { resources: [resource(5, 'kgCO2e', 'a'), resource(999, 'stone', 'b')] };
    expect(analyzer.calculateSustainabilityMetrics(report).totalCO2e).toBe(5);
    expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('"stone"'));
  });

  it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty'])(
    'rejects inherited property name "%s" as a unit',
    (unit) => {
      expect(normalizeCarbonToKg(5, unit)).toBeUndefined();
      const report: any = { resources: [resource(5, 'kgCO2e', 'a'), resource(7, unit, 'b')] };
      expect(analyzer.calculateSustainabilityMetrics(report).totalCO2e).toBe(5);
      expect(core.warning).toHaveBeenCalledWith(expect.stringContaining(`"${unit}"`));
    },
  );

  it.each([
    ['NaN', NaN],
    ['negative', -3],
    ['Infinity', Infinity],
    ['-Infinity', -Infinity],
  ])('warns and skips a %s carbon value', (_label, value) => {
    const report: any = { resources: [resource(5, 'kgCO2e', 'a'), resource(value, 'kgCO2e', 'b')] };
    expect(analyzer.calculateSustainabilityMetrics(report).totalCO2e).toBe(5);
    expect(core.warning).toHaveBeenCalledTimes(1);
    expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('invalid value'));
  });

  it('skips zero and missing carbon values silently', () => {
    const report: any = {
      resources: [
        resource(0, 'kgCO2e', 'a'),
        { resourceType: 't', resourceId: 'b', sustainability: { carbon_footprint: {} } },
        { resourceType: 't', resourceId: 'c' },
        resource(4, 'kg', 'd'),
      ],
    };
    expect(analyzer.calculateSustainabilityMetrics(report).totalCO2e).toBe(4);
    expect(core.warning).not.toHaveBeenCalled();
  });
});

describe('calculateSustainabilityMetrics beforeSustainability diff (finfocus v0.5.16+)', () => {
  const analyzer = new Analyzer();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('computes positive carbon diff from mixed create/update/delete with unchanged stack resources', () => {
    const fixturePath = path.join(
      __dirname,
      '../fixtures/finfocus-v0.5.16/cost-projected-before-sustainability.json',
    );
    const realFs = jest.requireActual<typeof fs>('fs');
    const report = JSON.parse(realFs.readFileSync(fixturePath, 'utf8')).finfocus;

    const metrics = analyzer.calculateSustainabilityMetrics(report);

    // plan after: 30kg (update) + 15kg (create) + 0kg (delete) = 45kg
    // plan before: 20kg (update) + 0kg (create) + 5kg (delete) = 25kg
    // unchanged stack resource: 100kg (contributes 0 to diff, included in totalCO2e)
    expect(metrics.totalCO2e).toBeCloseTo(145, 5);
    expect(metrics.totalCO2eDiff).toBeCloseTo(20, 5);
    expect(metrics.carbonIntensity).toBeCloseTo((145 * 1000) / 250, 5);
    expect(core.warning).not.toHaveBeenCalled();
  });

  it('uses zero as the baseline for a create-only plan on supported CLIs', () => {
    const report = {
      summary: { totalHourly: 1, totalMonthly: 100, currency: 'USD' },
      resources: [{
        resourceType: 'instance', resourceId: 'web', operation: 'create',
        monthly: 100, hourly: 1, adapter: 'aws', currency: 'USD',
        sustainability: { carbon_footprint: { value: 2500, unit: 'gCO2e' } },
      }],
    };
    expect(analyzer.calculateSustainabilityMetrics(report).totalCO2eDiff).toBeUndefined();
    expect(analyzer.calculateSustainabilityMetrics(report, true).totalCO2eDiff).toBe(2.5);
  });

  it('ignores unchanged resources without carbon data in a create-only plan', () => {
    const row = (resourceId: string, operation: string, sustainability?: any) => ({
      resourceType: 't', resourceId, operation, sustainability,
      monthly: 1, hourly: 1, adapter: 'aws', currency: 'USD',
    });
    const report: any = {
      summary: { totalHourly: 1, totalMonthly: 2, currency: 'USD' },
      resources: [
        row('role', 'same'),
        row('web', 'create', { carbon_footprint: { value: 2500, unit: 'gCO2e' } }),
      ],
    };
    expect(analyzer.calculateSustainabilityMetrics(report, true).totalCO2eDiff).toBe(2.5);
    report.resources.pop();
    expect(analyzer.calculateSustainabilityMetrics(report, true).totalCO2eDiff).toBeUndefined();
  });

  it.each([
    ['one create has no carbon data', [2500, undefined], 2.5],
    ['every create reports zero', [0, undefined], 0],
    ['no create has carbon data', [undefined, undefined], undefined],
    ['one create has an unreadable value', [2500, -1], undefined],
  ])('create-only plan where %s', (_name, values, expected) => {
    const report: any = {
      summary: { totalHourly: 1, totalMonthly: 2, currency: 'USD' },
      resources: values.map((value, i) => ({
        resourceType: 't', resourceId: `r${i}`, operation: 'create',
        monthly: 1, hourly: 1, adapter: 'aws', currency: 'USD',
        sustainability: value === undefined ? undefined : { carbon_footprint: { value, unit: 'gCO2e' } },
      })),
    };
    expect(analyzer.calculateSustainabilityMetrics(report, true).totalCO2eDiff).toBe(expected);
  });

  describe('changed resources with no carbon data on either side', () => {
    const noData = { code: 'NO_COST_DATA', message: 'No pricing information available' };
    const kg = (value: number) => ({ carbon_footprint: { value, unit: 'kgCO2e' } });
    const diffOf = (rows: any[]) =>
      analyzer.calculateSustainabilityMetrics(
        {
          summary: { totalHourly: 1, totalMonthly: 2, currency: 'USD' },
          resources: rows.map((row, i) => ({
            resourceType: 't', resourceId: `r${i}`, monthly: 1, hourly: 1,
            adapter: 'aws', currency: 'USD', ...row,
          })),
        } as any,
        true,
      ).totalCO2eDiff;
    const web = { operation: 'update', sustainability: kg(30), beforeSustainability: kg(10) };

    it.each([
      ['updated', { operation: 'update', error: noData, beforeError: noData }],
      ['updated without an error', { operation: 'update' }],
      ['deleted', { operation: 'delete', beforeError: noData }],
    ])('counts an %s one as zero and says so', (_name, row) => {
      expect(diffOf([web, row])).toBe(20);
      expect(core.info).toHaveBeenCalledWith(expect.stringContaining('does not count 1 changed'));
      expect(core.warning).not.toHaveBeenCalled();
    });

    it('allows one beside a create with no other before side', () => {
      expect(diffOf([{ operation: 'update' }, { operation: 'create', sustainability: kg(5) }])).toBe(5);
    });

    it.each([
      ['a failed lookup', { operation: 'update', beforeError: { code: 'PLUGIN_ERROR', message: 'x' } }],
      ['a failed lookup on a create', { operation: 'create', error: { code: 'PLUGIN_ERROR', message: 'x' } }],
      ['carbon only after', { operation: 'update', sustainability: kg(5) }],
      ['carbon only before', { operation: 'update', beforeSustainability: kg(5) }],
    ])('still gives no diff for %s', (_name, row) => {
      expect(diffOf([web, row])).toBeUndefined();
      expect(core.warning).toHaveBeenCalled();
    });
  });

  it('keeps totalCO2eDiff undefined for older reports without beforeSustainability', () => {
    const report: FinfocusReport = {
      summary: { totalHourly: 1, totalMonthly: 100, currency: 'USD' },
      resources: [
        {
          adapter: 'aws', currency: 'USD', monthly: 0, hourly: 0,
          resourceType: 'aws:ec2/instance:Instance',
          resourceId: 'web',
          operation: 'update',
          sustainability: { carbon_footprint: { value: 25, unit: 'kgCO2e' } },
        },
      ],
    };

    const metrics = analyzer.calculateSustainabilityMetrics(report);

    expect(metrics.totalCO2e).toBeCloseTo(25, 5);
    expect(metrics.totalCO2eDiff).toBeUndefined();
    expect(core.warning).not.toHaveBeenCalled();
  });

  it('computes negative carbon diff on decrease or delete', () => {
    const report: FinfocusReport = {
      summary: { totalHourly: 1, totalMonthly: 50, currency: 'USD' },
      resources: [
        {
          adapter: 'aws', currency: 'USD', monthly: 0, hourly: 0,
          resourceType: 'aws:ec2/instance:Instance',
          resourceId: 'web',
          operation: 'update',
          sustainability: { carbon_footprint: { value: 10, unit: 'kgCO2e' } },
          beforeSustainability: { carbon_footprint: { value: 30, unit: 'kgCO2e' } },
        },
        {
          adapter: 'aws', currency: 'USD', monthly: 0, hourly: 0,
          resourceType: 'aws:ec2/instance:Instance',
          resourceId: 'retired',
          operation: 'delete',
          beforeSustainability: { carbon_footprint: { value: 5000, unit: 'gCO2e' } },
        },
      ],
    };

    const metrics = analyzer.calculateSustainabilityMetrics(report);

    expect(metrics.totalCO2e).toBeCloseTo(10, 5);
    expect(metrics.totalCO2eDiff).toBeCloseTo(-25, 5);
    expect(core.warning).not.toHaveBeenCalled();
  });

  it('normalizes mixed units between sustainability and beforeSustainability', () => {
    const report: FinfocusReport = {
      summary: { totalHourly: 1, totalMonthly: 100, currency: 'USD' },
      resources: [
        {
          adapter: 'aws', currency: 'USD', monthly: 0, hourly: 0,
          resourceType: 'aws:ec2/instance:Instance',
          resourceId: 'web',
          operation: 'update',
          sustainability: { carbon_footprint: { value: 15, unit: 'kgCO2e/month' } },
          beforeSustainability: { carbon_footprint: { value: 5000, unit: 'gCO2e' } },
        },
      ],
    };

    const metrics = analyzer.calculateSustainabilityMetrics(report);

    expect(metrics.totalCO2e).toBeCloseTo(15, 5);
    expect(metrics.totalCO2eDiff).toBeCloseTo(10, 5);
    expect(core.warning).not.toHaveBeenCalled();
  });

  it('warns and leaves totalCO2eDiff undefined when non-create resource lacks beforeSustainability', () => {
    const report: FinfocusReport = {
      summary: { totalHourly: 1, totalMonthly: 100, currency: 'USD' },
      resources: [
        {
          adapter: 'aws', currency: 'USD', monthly: 0, hourly: 0,
          resourceType: 'aws:ec2/instance:Instance',
          resourceId: 'with-before',
          operation: 'update',
          sustainability: { carbon_footprint: { value: 20, unit: 'kgCO2e' } },
          beforeSustainability: { carbon_footprint: { value: 10, unit: 'kgCO2e' } },
        },
        {
          adapter: 'aws', currency: 'USD', monthly: 0, hourly: 0,
          resourceType: 'aws:ec2/instance:Instance',
          resourceId: 'missing-before',
          operation: 'update',
          sustainability: { carbon_footprint: { value: 30, unit: 'kgCO2e' } },
        },
      ],
    };

    const metrics = analyzer.calculateSustainabilityMetrics(report);

    expect(metrics.totalCO2e).toBeCloseTo(50, 5);
    expect(metrics.totalCO2eDiff).toBeUndefined();
    expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('partial beforeSustainability'));
    expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('missing-before'));
  });

  it('warns and leaves totalCO2eDiff undefined when beforeSustainability has an unknown unit', () => {
    const report: FinfocusReport = {
      summary: { totalHourly: 1, totalMonthly: 100, currency: 'USD' },
      resources: [
        {
          adapter: 'aws', currency: 'USD', monthly: 0, hourly: 0,
          resourceType: 'aws:ec2/instance:Instance',
          resourceId: 'bad-unit',
          operation: 'update',
          sustainability: { carbon_footprint: { value: 20, unit: 'kgCO2e' } },
          beforeSustainability: { carbon_footprint: { value: 10, unit: 'stone' } },
        },
      ],
    };

    const metrics = analyzer.calculateSustainabilityMetrics(report);

    expect(metrics.totalCO2e).toBeCloseTo(20, 5);
    expect(metrics.totalCO2eDiff).toBeUndefined();
    expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('beforeSustainability'));
    expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('"stone"'));
  });

  it.each([
    ['after unit is unknown', { value: 15, unit: 'stone' }, { value: 20, unit: 'kgCO2e' }],
    ['after footprint is missing', undefined, { value: 20, unit: 'kgCO2e' }],
    ['before footprint is missing', { value: 15, unit: 'kgCO2e' }, undefined],
  ])('leaves totalCO2eDiff undefined when the %s', (_name, after, before) => {
    const report = {
      summary: { totalHourly: 1, totalMonthly: 50, currency: 'USD' },
      resources: [
        {
          adapter: 'aws', currency: 'USD', monthly: 0, hourly: 0,
          resourceType: 'aws:ec2/instance:Instance',
          resourceId: 'incomplete',
          operation: 'update',
          sustainability: after && { carbon_footprint: after },
          beforeSustainability: before ? { carbon_footprint: before } : {},
        },
      ],
    } as unknown as FinfocusReport;

    expect(analyzer.calculateSustainabilityMetrics(report).totalCO2eDiff).toBeUndefined();
    expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('incomplete'));
  });

  it('counts a same row as zero change even without carbon data', () => {
    const row = { adapter: 'aws', currency: 'USD', monthly: 0, hourly: 0, resourceType: 'aws_instance' };
    const report: FinfocusReport = {
      summary: { totalHourly: 1, totalMonthly: 50, currency: 'USD' },
      resources: [
        {
          ...row,
          resourceId: 'updated',
          operation: 'update',
          sustainability: { carbon_footprint: { value: 30, unit: 'kgCO2e' } },
          beforeSustainability: { carbon_footprint: { value: 20, unit: 'kgCO2e' } },
        },
        {
          ...row,
          resourceId: 'same-with-carbon',
          operation: 'same',
          sustainability: { carbon_footprint: { value: 100, unit: 'kgCO2e' } },
        },
        { ...row, resourceId: 'same-without-carbon', operation: 'same' },
      ],
    };

    expect(analyzer.calculateSustainabilityMetrics(report).totalCO2eDiff).toBeCloseTo(10, 5);
    expect(core.warning).not.toHaveBeenCalled();
  });

  it('treats unchanged stack resources as zero contribution to totalCO2eDiff', () => {
    const report: FinfocusReport = {
      summary: { totalHourly: 1, totalMonthly: 50, currency: 'USD' },
      resources: [
        {
          adapter: 'aws', currency: 'USD', monthly: 0, hourly: 0,
          resourceType: 'aws:ec2/instance:Instance',
          resourceId: 'updated',
          change: 'update',
          sustainability: { carbon_footprint: { value: 30, unit: 'kgCO2e' } },
          beforeSustainability: { carbon_footprint: { value: 20, unit: 'kgCO2e' } },
        },
      ],
      stack: {
        totalMonthly: 250,
        currency: 'USD',
        resources: 2,
        complete: true,
        unchanged: [
          {
            adapter: 'aws', currency: 'USD', hourly: 0,
            resourceType: 'aws:rds/instance:Instance',
            resourceId: 'stable-db',
            monthly: 200,
            sustainability: { carbon_footprint: { value: 500, unit: 'kgCO2e' } },
          },
        ],
      },
    };

    const metrics = analyzer.calculateSustainabilityMetrics(report);

    expect(metrics.totalCO2e).toBeCloseTo(530, 5);
    expect(metrics.totalCO2eDiff).toBeCloseTo(10, 5);
    // baseTotal in main.ts = totalCO2e - totalCO2eDiff = 520 (500 unchanged + 20 before)
    expect(metrics.totalCO2e - (metrics.totalCO2eDiff ?? 0)).toBeCloseTo(520, 5);
    expect(core.warning).not.toHaveBeenCalled();
  });

  it('uses change field to recognize Pulumi create resources alongside update/delete', () => {
    const report: FinfocusReport = {
      summary: { totalHourly: 1, totalMonthly: 100, currency: 'USD' },
      resources: [
        {
          adapter: 'aws', currency: 'USD', monthly: 0, hourly: 0,
          resourceType: 'aws:ec2/instance:Instance',
          resourceId: 'new-box',
          change: 'create',
          sustainability: { carbon_footprint: { value: 12, unit: 'kgCO2e' } },
        },
        {
          adapter: 'aws', currency: 'USD', monthly: 0, hourly: 0,
          resourceType: 'aws:ec2/instance:Instance',
          resourceId: 'updated-box',
          change: 'update',
          sustainability: { carbon_footprint: { value: 25, unit: 'kgCO2e' } },
          beforeSustainability: { carbon_footprint: { value: 20, unit: 'kgCO2e' } },
        },
        {
          adapter: 'aws', currency: 'USD', monthly: 0, hourly: 0,
          resourceType: 'aws:ec2/instance:Instance',
          resourceId: 'deleted-box',
          change: 'delete',
          beforeSustainability: { carbon_footprint: { value: 7, unit: 'kgCO2e' } },
        },
      ],
    };

    const metrics = analyzer.calculateSustainabilityMetrics(report);

    // after: 12 + 25 + 0 = 37; before: 0 + 20 + 7 = 27; diff = +10
    expect(metrics.totalCO2e).toBeCloseTo(37, 5);
    expect(metrics.totalCO2eDiff).toBeCloseTo(10, 5);
    expect(core.warning).not.toHaveBeenCalled();
  });
});
