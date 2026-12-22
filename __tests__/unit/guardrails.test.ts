import {
  checkThreshold,
  carbonPercentHasNoBaseline,
  isCarbonThreshold,
  checkCarbonThreshold,
  checkBudgetThresholdWithExitCodes,
  checkBudgetThresholdWithJson,
  checkBudgetThreshold,
  checkPluginBudgets,
  checkStackBudget,
  pluginStackCurrencyError,
  stackTotalError,
  BudgetThresholdMessages,
} from '../../src/guardrails.js';
import {
  ActionConfiguration,
  BudgetExitCode,
  BudgetStatus,
  FinfocusReport,
} from '../../src/types.js';
import { vendorBudgetStatuses } from '../../src/vendor-budgets.js';
import { monthlyTotals } from '../../src/totals.js';
import { Analyzer } from '../../src/analyze.js';
import * as core from '@actions/core';
import * as exec from '@actions/exec';
import * as fs from 'fs';
import * as path from 'path';

jest.mock('@actions/core');
jest.mock('@actions/exec');
describe('Guardrails', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('checkThreshold', () => {
    it('should return false if threshold is null', () => {
      expect(checkThreshold(null, 100, 'USD')).toBe(false);
    });

    it('should return true if cost increase exceeds threshold', () => {
      expect(checkThreshold('50USD', 100, 'USD')).toBe(true);
    });

    it('should return false if cost increase is within threshold', () => {
      expect(checkThreshold('150USD', 100, 'USD')).toBe(false);
    });

    it('should warn and return false for malformed threshold', () => {
      expect(checkThreshold('invalid', 100, 'USD')).toBe(false);
      expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('Malformed threshold'));
    });

    it('should warn and return false for currency mismatch', () => {
      expect(checkThreshold('50EUR', 100, 'USD')).toBe(false);
      expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('Currency mismatch'));
    });
  });

  describe('checkCarbonThreshold', () => {
    it('should return false if threshold is null', () => {
      expect(checkCarbonThreshold(null, 10, 100)).toBe(false);
    });

    it('should return true if absolute carbon increase exceeds threshold', () => {
      expect(checkCarbonThreshold('5kg', 10, 100)).toBe(true);
      expect(checkCarbonThreshold('5kgCO2e', 10, 100)).toBe(true);
    });

    it('should return false if absolute carbon increase is within threshold', () => {
      expect(checkCarbonThreshold('15kg', 10, 100)).toBe(false);
    });

    it('should return true if percent carbon increase exceeds threshold', () => {
      expect(checkCarbonThreshold('5%', 10, 100)).toBe(true);
    });

    it('should return false if percent carbon increase is within threshold', () => {
      expect(checkCarbonThreshold('15%', 10, 100)).toBe(false);
    });

    it('should warn and return false for malformed carbon threshold', () => {
      expect(checkCarbonThreshold('invalid', 10, 100)).toBe(false);
      expect(core.warning).toHaveBeenCalledWith(
        expect.stringContaining('Malformed carbon threshold'),
      );
    });

    it('should handle zero base total for percent threshold', () => {
      expect(checkCarbonThreshold('10%', 10, 0)).toBe(false);
    });
  });

  describe('carbon guardrail with beforeSustainability metrics', () => {
    const analyzer = new Analyzer();

    it('should fail when carbon increase exceeds absolute or percent threshold', () => {
      const report: FinfocusReport = {
        summary: { totalMonthly: 100, totalHourly: 0.137, currency: 'USD' },
        resources: [
          {
            resourceType: 'aws:ec2/instance:Instance',
            resourceId: 'web',
            adapter: 'aws-public',
            currency: 'USD',
            monthly: 100,
            hourly: 0.137,
            operation: 'update',
            sustainability: {
              gCO2e: { value: 30000, unit: 'gCO2e' },
              carbon_footprint: { value: 30000, unit: 'gCO2e' },
            },
            beforeSustainability: {
              gCO2e: { value: 20000, unit: 'gCO2e' },
              carbon_footprint: { value: 20000, unit: 'gCO2e' },
            },
          },
        ],
      };

      const metrics = analyzer.calculateSustainabilityMetrics(report);
      expect(metrics.totalCO2eDiff).toBeCloseTo(10, 5);
      const baseTotal = metrics.totalCO2e - metrics.totalCO2eDiff!;

      expect(checkCarbonThreshold('5kg', metrics.totalCO2eDiff!, baseTotal)).toBe(true);
      expect(checkCarbonThreshold('20%', metrics.totalCO2eDiff!, baseTotal)).toBe(true);
    });

    it('should pass when carbon increase is under threshold', () => {
      const report: FinfocusReport = {
        summary: { totalMonthly: 100, totalHourly: 0.137, currency: 'USD' },
        resources: [
          {
            resourceType: 'aws:ec2/instance:Instance',
            resourceId: 'web',
            adapter: 'aws-public',
            currency: 'USD',
            monthly: 100,
            hourly: 0.137,
            operation: 'update',
            sustainability: {
              gCO2e: { value: 22000, unit: 'gCO2e' },
              carbon_footprint: { value: 22000, unit: 'gCO2e' },
            },
            beforeSustainability: {
              gCO2e: { value: 20000, unit: 'gCO2e' },
              carbon_footprint: { value: 20000, unit: 'gCO2e' },
            },
          },
        ],
      };

      const metrics = analyzer.calculateSustainabilityMetrics(report);
      expect(metrics.totalCO2eDiff).toBeCloseTo(2, 5);
      const baseTotal = metrics.totalCO2e - metrics.totalCO2eDiff!;

      expect(checkCarbonThreshold('5kg', metrics.totalCO2eDiff!, baseTotal)).toBe(false);
      expect(checkCarbonThreshold('20%', metrics.totalCO2eDiff!, baseTotal)).toBe(false);
    });

    it('should pass when carbon decreases (negative diff)', () => {
      const report: FinfocusReport = {
        summary: { totalMonthly: 50, totalHourly: 0.068, currency: 'USD' },
        resources: [
          {
            resourceType: 'aws:ec2/instance:Instance',
            resourceId: 'web',
            adapter: 'aws-public',
            currency: 'USD',
            monthly: 50,
            hourly: 0.068,
            operation: 'update',
            sustainability: {
              gCO2e: { value: 10000, unit: 'gCO2e' },
              carbon_footprint: { value: 10000, unit: 'gCO2e' },
            },
            beforeSustainability: {
              gCO2e: { value: 25000, unit: 'gCO2e' },
              carbon_footprint: { value: 25000, unit: 'gCO2e' },
            },
          },
        ],
      };

      const metrics = analyzer.calculateSustainabilityMetrics(report);
      expect(metrics.totalCO2eDiff).toBeCloseTo(-15, 5);
      const baseTotal = metrics.totalCO2e - metrics.totalCO2eDiff!;

      expect(checkCarbonThreshold('1kg', metrics.totalCO2eDiff!, baseTotal)).toBe(false);
      expect(checkCarbonThreshold('1%', metrics.totalCO2eDiff!, baseTotal)).toBe(false);
    });

    it('should use unchanged stack carbon in baseTotal for percent threshold checks', () => {
      const report: FinfocusReport = {
        summary: { totalMonthly: 50, totalHourly: 0.068, currency: 'USD' },
        resources: [
          {
            resourceType: 'aws:ec2/instance:Instance',
            resourceId: 'web',
            adapter: 'aws-public',
            currency: 'USD',
            monthly: 50,
            hourly: 0.068,
            operation: 'update',
            sustainability: {
              gCO2e: { value: 30000, unit: 'gCO2e' },
              carbon_footprint: { value: 30000, unit: 'gCO2e' },
            },
            beforeSustainability: {
              gCO2e: { value: 20000, unit: 'gCO2e' },
              carbon_footprint: { value: 20000, unit: 'gCO2e' },
            },
          },
        ],
        stack: {
          totalMonthly: 250,
          currency: 'USD',
          resources: 2,
          complete: true,
          unchanged: [
            {
              resourceType: 'aws:rds/instance:Instance',
              resourceId: 'db',
              adapter: 'aws-public',
              currency: 'USD',
              monthly: 200,
              hourly: 0.274,
              sustainability: {
                gCO2e: { value: 180000, unit: 'gCO2e' },
                carbon_footprint: { value: 180000, unit: 'gCO2e' },
              },
            },
          ],
        },
      };

      const metrics = analyzer.calculateSustainabilityMetrics(report);
      // diff = 30 - 20 = +10 kg; total = 210 kg; baseTotal = 200 kg (180 unchanged + 20 before) -> +5%
      expect(metrics.totalCO2eDiff).toBeCloseTo(10, 5);
      const baseTotal = metrics.totalCO2e - metrics.totalCO2eDiff!;
      expect(baseTotal).toBeCloseTo(200, 5);

      expect(checkCarbonThreshold('4%', metrics.totalCO2eDiff!, baseTotal)).toBe(true);
      expect(checkCarbonThreshold('10%', metrics.totalCO2eDiff!, baseTotal)).toBe(false);
    });
  });

  describe('checkBudgetThresholdWithExitCodes', () => {
    const mockConfig = {
      pulumiPlanJsonPath: 'plan.json',
      githubToken: 'token',
      finfocusVersion: 'latest',
      installPlugins: [],
      behaviorOnError: 'fail' as const,
      postComment: true,
      threshold: null,
      analyzerMode: false,
      detailedComment: false,
      includeRecommendations: true,
      logLevel: 'error',
      debug: false,
      includeActualCosts: false,
      actualCostsPeriod: '7d',
      pulumiStateJsonPath: '',
      actualCostsGroupBy: 'provider',
      includeSustainability: true,
      utilizationRate: '1.0',
      sustainabilityEquivalents: true,
      failOnCarbonIncrease: null,
    };

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('should pass the plan with --pulumi-json and the action-owned threshold exit code', async () => {
      (exec.getExecOutput as jest.Mock).mockResolvedValue({
        exitCode: BudgetExitCode.PASS,
        stdout: 'Budget check passed',
        stderr: '',
      });

      await checkBudgetThresholdWithExitCodes(mockConfig);

      expect(exec.getExecOutput).toHaveBeenCalledWith(
        'finfocus',
        [
          'cost',
          'projected',
          '--pulumi-json',
          'plan.json',
          '--exit-on-threshold',
          '--exit-code',
          String(BudgetExitCode.THRESHOLD_BREACH),
        ],
        expect.objectContaining({ silent: true, ignoreReturnCode: true }),
      );
    });

    it('checks the Terraform state, not the Pulumi plan, when terraform-state is configured', async () => {
      (exec.getExecOutput as jest.Mock).mockResolvedValue({
        exitCode: BudgetExitCode.PASS,
        stdout: '',
        stderr: '',
      });

      const result = await checkBudgetThresholdWithExitCodes({
        ...mockConfig,
        terraformStatePath: 'terraform.tfstate',
      });

      const args = (exec.getExecOutput as jest.Mock).mock.calls[0][1] as string[];
      expect(args.slice(0, 4)).toEqual([
        'cost',
        'projected',
        '--terraform-state',
        'terraform.tfstate',
      ]);
      expect(args).not.toContain('--pulumi-json');
      expect(args).not.toContain('plan.json');
      expect(result.passed).toBe(true);
    });

    it('checks the Terraform plan with --terraform-plan', async () => {
      (exec.getExecOutput as jest.Mock).mockResolvedValue({
        exitCode: BudgetExitCode.THRESHOLD_BREACH,
        stdout: '',
        stderr: '',
      });

      const result = await checkBudgetThresholdWithExitCodes({
        ...mockConfig,
        terraformPlanJsonPath: 'tfplan.json',
      });

      const args = (exec.getExecOutput as jest.Mock).mock.calls[0][1] as string[];
      expect(args.slice(0, 4)).toEqual(['cost', 'projected', '--terraform-plan', 'tfplan.json']);
      expect(args).not.toContain('--pulumi-json');
      expect(result.passed).toBe(false);
    });

    it('should return passed=true with severity=none for exit code 0 (pass)', async () => {
      (exec.getExecOutput as jest.Mock).mockResolvedValue({
        exitCode: BudgetExitCode.PASS,
        stdout: 'Budget check passed',
        stderr: '',
      });

      const result = await checkBudgetThresholdWithExitCodes(mockConfig);

      expect(result.passed).toBe(true);
      expect(result.severity).toBe('none');
      expect(result.exitCode).toBe(0);
      expect(result.message).toBe(BudgetThresholdMessages.PASS);
    });

    it('should return passed=false with severity=exceeded for the threshold breach code', async () => {
      (exec.getExecOutput as jest.Mock).mockResolvedValue({
        exitCode: BudgetExitCode.THRESHOLD_BREACH,
        stdout: 'Budget threshold breached',
        stderr: '',
      });

      const result = await checkBudgetThresholdWithExitCodes(mockConfig);

      expect(result.passed).toBe(false);
      expect(result.severity).toBe('exceeded');
      expect(result.exitCode).toBe(BudgetExitCode.THRESHOLD_BREACH);
      expect(result.message).toBe(BudgetThresholdMessages.EXCEEDED);
    });

    it('returns the finfocus BUDGET STATUS block that names the breached alert', async () => {
      (exec.getExecOutput as jest.Mock).mockResolvedValue({
        exitCode: BudgetExitCode.THRESHOLD_BREACH,
        stdout: [
          'COST DIFF',
          'Change     +23.03 USD',
          '',
          'BUDGET STATUS',
          '=============',
          'Budget: $20.00/monthly',
          'Projected: $23.03 (115.2%)',
          'Status: [WARNING] Exceeds 100% threshold',
          '',
        ].join('\n'),
        stderr: '',
      });

      const result = await checkBudgetThresholdWithExitCodes(mockConfig);

      expect(result.details).toBe(
        [
          'BUDGET STATUS',
          '=============',
          'Budget: $20.00/monthly',
          'Projected: $23.03 (115.2%)',
          'Status: [WARNING] Exceeds 100% threshold',
        ].join('\n'),
      );
    });

    it('falls back to the last stdout lines when there is no BUDGET STATUS block', async () => {
      (exec.getExecOutput as jest.Mock).mockResolvedValue({
        exitCode: BudgetExitCode.THRESHOLD_BREACH,
        stdout: Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n'),
        stderr: '',
      });

      const result = await checkBudgetThresholdWithExitCodes(mockConfig);

      expect(result.details?.split('\n')).toEqual(
        Array.from({ length: 10 }, (_, i) => `line ${i + 21}`),
      );
    });

    it('should fail with stderr for an unknown exit code instead of a generic throw', async () => {
      (exec.getExecOutput as jest.Mock).mockResolvedValue({
        exitCode: 7,
        stdout: '',
        stderr: 'something strange happened',
      });

      await expect(checkBudgetThresholdWithExitCodes(mockConfig)).rejects.toThrow(
        'something strange happened',
      );
      await expect(checkBudgetThresholdWithExitCodes(mockConfig)).rejects.not.toThrow(
        'Unexpected finfocus exit code',
      );
    });

    it('should throw error for command execution failure', async () => {
      (exec.getExecOutput as jest.Mock).mockRejectedValue(new Error('Command timeout'));

      await expect(checkBudgetThresholdWithExitCodes(mockConfig)).rejects.toThrow(
        'Failed to run budget threshold check: Command timeout',
      );
    });

    it('should use debug logging when debug=true', async () => {
      const debugConfig = { ...mockConfig, debug: true };
      (exec.getExecOutput as jest.Mock).mockResolvedValue({
        exitCode: BudgetExitCode.PASS,
        stdout: 'Budget check passed',
        stderr: '',
      });

      await checkBudgetThresholdWithExitCodes(debugConfig);

      expect(core.debug).toHaveBeenCalledWith(expect.stringContaining('exit code: 0'));
    });
  });

  describe('AC-2.1: error envelope on non-zero exit', () => {
    const fixtureDir = path.join(__dirname, '..', 'fixtures', 'finfocus-v0.4.0');
    const mockConfig = {
      pulumiPlanJsonPath: 'plan.json',
      githubToken: 'token',
      finfocusVersion: 'latest',
      installPlugins: [],
      behaviorOnError: 'fail' as const,
      postComment: true,
      threshold: null,
      analyzerMode: false,
      detailedComment: false,
      includeRecommendations: true,
      logLevel: 'error',
      debug: false,
      includeActualCosts: false,
      actualCostsPeriod: '7d',
      pulumiStateJsonPath: '',
      actualCostsGroupBy: 'provider',
      includeSustainability: true,
      utilizationRate: '1.0',
      sustainabilityEquivalents: true,
      failOnCarbonIncrease: null,
    };

    it('exit 2 with a validation_error envelope is a configuration error, never a budget result', async () => {
      const stderr = fs.readFileSync(path.join(fixtureDir, 'exit2-validation-error.json'), 'utf8');
      (exec.getExecOutput as jest.Mock).mockResolvedValue({
        exitCode: 2,
        stdout: '',
        stderr,
      });

      // Must not resolve to a "critical budget breach" result: it throws with
      // the envelope message instead.
      await expect(checkBudgetThresholdWithExitCodes(mockConfig)).rejects.toThrow(
        'loading Pulumi plan: reading plan file',
      );
      await expect(checkBudgetThresholdWithExitCodes(mockConfig)).rejects.toThrow(
        'configuration error',
      );
    });

    it('exit 1 with an internal_error envelope is a tool failure', async () => {
      const stderr = fs.readFileSync(path.join(fixtureDir, 'exit1-no-pulumi-project.json'), 'utf8');
      (exec.getExecOutput as jest.Mock).mockResolvedValue({
        exitCode: 1,
        stdout: '',
        stderr,
      });

      await expect(checkBudgetThresholdWithExitCodes(mockConfig)).rejects.toThrow(
        'no Pulumi project found',
      );
      await expect(checkBudgetThresholdWithExitCodes(mockConfig)).rejects.toThrow('tool failure');
    });
  });

  describe('checkBudgetThresholdWithJson', () => {
    const mockConfig = {
      pulumiPlanJsonPath: 'plan.json',
      githubToken: 'token',
      finfocusVersion: 'latest',
      installPlugins: [],
      behaviorOnError: 'fail' as const,
      postComment: true,
      threshold: '100USD',
      analyzerMode: false,
      detailedComment: false,
      includeRecommendations: true,
      logLevel: 'error',
      debug: false,
      includeActualCosts: false,
      actualCostsPeriod: '7d',
      pulumiStateJsonPath: '',
      actualCostsGroupBy: 'provider',
      includeSustainability: true,
      utilizationRate: '1.0',
      sustainabilityEquivalents: true,
      failOnCarbonIncrease: null,
    };

    const mockReport: FinfocusReport = {
      summary: {
        totalMonthly: 150,
        totalHourly: 0.21,
        currency: 'USD',
      },
      diff: {
        monthly_cost_change: 50,
        percent_change: 10,
      },
    };

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('should return passed=true when cost is within threshold', () => {
      const result = checkBudgetThresholdWithJson(mockConfig, mockReport);

      expect(result.passed).toBe(true);
      expect(result.severity).toBe('none');
      expect(result.message).toContain('within budget');
    });

    it('should return passed=false when cost exceeds threshold', () => {
      const exceedingReport: FinfocusReport = {
        ...mockReport,
        diff: {
          monthly_cost_change: 150,
          percent_change: 30,
        },
      };

      const result = checkBudgetThresholdWithJson(mockConfig, exceedingReport);

      expect(result.passed).toBe(false);
      expect(result.severity).toBe('exceeded');
      expect(result.message).toContain('exceeds');
    });

    it('should return passed=true when threshold is null', () => {
      const noThresholdConfig = { ...mockConfig, threshold: null };
      const result = checkBudgetThresholdWithJson(noThresholdConfig, mockReport);

      expect(result.passed).toBe(true);
      expect(result.severity).toBe('none');
    });

    it('should return passed=true when no diff data available', () => {
      const noDiffReport: FinfocusReport = {
        summary: {
          totalMonthly: 150,
          totalHourly: 0.21,
          currency: 'USD',
        },
      };

      const result = checkBudgetThresholdWithJson(mockConfig, noDiffReport);

      expect(result.passed).toBe(true);
      expect(result.severity).toBe('none');
    });

    it('should handle v0.4.1 diff format (totalDelta) when within threshold', () => {
      const v041Report: FinfocusReport = {
        summary: {
          totalMonthly: 150,
          totalHourly: 0.21,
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
      };

      const result = checkBudgetThresholdWithJson(mockConfig, v041Report);

      expect(result.passed).toBe(true);
      expect(result.severity).toBe('none');
      expect(result.message).toContain('within budget');
    });

    it('should handle v0.4.1 diff format (totalDelta) when exceeding threshold', () => {
      const v041Report: FinfocusReport = {
        summary: {
          totalMonthly: 150,
          totalHourly: 0.21,
          currency: 'USD',
        },
        diff: {
          totalBefore: 0,
          totalAfter: 150,
          totalDelta: 150,
          currency: 'USD',
          creates: 3,
          updates: 0,
          deletes: 0,
          unchanged: 0,
        },
      };

      const config = { ...mockConfig, threshold: '100USD' };
      const result = checkBudgetThresholdWithJson(config, v041Report);

      expect(result.passed).toBe(false);
      expect(result.severity).toBe('exceeded');
      expect(result.message).toContain('exceeds');
    });

    it('should still handle v0.4.0 legacy diff format (monthly_cost_change)', () => {
      const v040Report: FinfocusReport = {
        summary: {
          totalMonthly: 150,
          totalHourly: 0.21,
          currency: 'USD',
        },
        diff: {
          monthly_cost_change: 50,
          percent_change: 10,
        },
      };

      const result = checkBudgetThresholdWithJson(mockConfig, v040Report);

      expect(result.passed).toBe(true);
      expect(result.severity).toBe('none');
    });
  });

  describe('checkBudgetThreshold', () => {
    const mockConfig = {
      pulumiPlanJsonPath: 'plan.json',
      githubToken: 'token',
      finfocusVersion: 'latest',
      installPlugins: [],
      behaviorOnError: 'fail' as const,
      postComment: true,
      threshold: '100USD',
      analyzerMode: false,
      detailedComment: false,
      includeRecommendations: true,
      logLevel: 'error',
      debug: false,
      includeActualCosts: false,
      actualCostsPeriod: '7d',
      pulumiStateJsonPath: '',
      actualCostsGroupBy: 'provider',
      includeSustainability: true,
      utilizationRate: '1.0',
      sustainabilityEquivalents: true,
      failOnCarbonIncrease: null,
    };

    const mockReport: FinfocusReport = {
      summary: {
        totalMonthly: 150,
        totalHourly: 0.21,
        currency: 'USD',
      },
      diff: {
        monthly_cost_change: 50,
        percent_change: 10,
      },
    };

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('compares the diff locally and does not call finfocus', () => {
      const result = checkBudgetThreshold(mockConfig, mockReport);

      expect(result.passed).toBe(true);
      expect(result.severity).toBe('none');
      expect(exec.getExecOutput).not.toHaveBeenCalled();
    });

    it('fails a +137 USD diff against 100USD and passes a +50 USD diff', () => {
      const over: FinfocusReport = {
        summary: { totalMonthly: 200, totalHourly: 0.27, currency: 'USD' },
        diff: { totalDelta: 137, hourlyDelta: 0, percentChange: 0 },
      };
      const under: FinfocusReport = {
        summary: { totalMonthly: 100, totalHourly: 0.14, currency: 'USD' },
        diff: { totalDelta: 50, hourlyDelta: 0, percentChange: 0 },
      };

      expect(checkBudgetThreshold(mockConfig, over).passed).toBe(false);
      expect(checkBudgetThreshold(mockConfig, under).passed).toBe(true);
      expect(exec.getExecOutput).not.toHaveBeenCalled();
    });

    it('still fails a legacy monthly_cost_change above the threshold', () => {
      const exceedingReport: FinfocusReport = {
        ...mockReport,
        diff: {
          monthly_cost_change: 150,
          percent_change: 30,
        },
      };

      const result = checkBudgetThreshold(mockConfig, exceedingReport);

      expect(result.passed).toBe(false);
      expect(result.severity).toBe('exceeded');
    });

    it('passes with a warning when an update has beforeError and no error (false increase over threshold)', () => {
      const report: FinfocusReport = {
        summary: { totalMonthly: 200, totalHourly: 0.27, currency: 'USD' },
        diff: {
          totalBefore: 0,
          totalAfter: 200,
          totalDelta: 200,
          currency: 'USD',
          creates: 0,
          updates: 1,
          deletes: 0,
          unchanged: 0,
        },
        resources: [
          {
            resourceType: 'aws:rds/instance:Instance',
            resourceId: 'urn::db',
            adapter: 'aws-public',
            currency: 'USD',
            monthly: 200,
            hourly: 0.27,
            operation: 'update',
            beforeError: {
              code: 'NO_PRICE',
              message: 'old price unavailable',
              resourceType: 'aws:rds/instance:Instance',
            },
          },
        ],
      };

      const result = checkBudgetThresholdWithJson(mockConfig, report);

      expect(result.passed).toBe(true);
      expect(result.severity).toBe('none');
      expect(result.skipped).toBe(true);
      expect(result.message).toContain('unavailable');
      expect(result.message).toContain('1');
      expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('1 updated resource'));
    });

    it('still fails when a create exceeds the threshold even if a delete has beforeError', () => {
      const report: FinfocusReport = {
        summary: { totalMonthly: 150, totalHourly: 0.2, currency: 'USD' },
        diff: {
          totalBefore: 0,
          totalAfter: 150,
          totalDelta: 150,
          currency: 'USD',
          creates: 1,
          updates: 0,
          deletes: 1,
          unchanged: 0,
        },
        resources: [
          {
            resourceType: 'aws:ec2/instance:Instance',
            resourceId: 'urn::web',
            adapter: 'aws-public',
            currency: 'USD',
            monthly: 150,
            hourly: 0.2,
            operation: 'create',
          },
          {
            resourceType: 'random:index/randomId:RandomId',
            resourceId: 'urn::rid',
            adapter: 'none',
            currency: 'USD',
            monthly: 0,
            hourly: 0,
            operation: 'delete',
            beforeError: {
              code: 'NO_PRICE',
              message: 'unsupported resource type',
              resourceType: 'random:index/randomId:RandomId',
            },
          },
        ],
      };

      const result = checkBudgetThresholdWithJson(mockConfig, report);

      expect(result.passed).toBe(false);
      expect(result.severity).toBe('exceeded');
    });

    it('still fails when an update has both beforeError and error', () => {
      const report: FinfocusReport = {
        summary: { totalMonthly: 150, totalHourly: 0.2, currency: 'USD' },
        diff: {
          totalBefore: 0,
          totalAfter: 150,
          totalDelta: 150,
          currency: 'USD',
          creates: 0,
          updates: 1,
          deletes: 0,
          unchanged: 0,
        },
        resources: [
          {
            resourceType: 'aws:rds/instance:Instance',
            resourceId: 'urn::db',
            adapter: 'aws-public',
            currency: 'USD',
            monthly: 0,
            hourly: 0,
            operation: 'update',
            error: {
              code: 'NO_PRICE',
              message: 'after price unavailable',
              resourceType: 'aws:rds/instance:Instance',
            },
            beforeError: {
              code: 'NO_PRICE',
              message: 'old price unavailable',
              resourceType: 'aws:rds/instance:Instance',
            },
          },
        ],
      };

      const result = checkBudgetThresholdWithJson(mockConfig, report);

      expect(result.passed).toBe(false);
      expect(result.severity).toBe('exceeded');
    });

    it('reads unpriced beforeError updates from summary.resources using change', () => {
      const report: FinfocusReport = {
        summary: {
          totalMonthly: 200,
          totalHourly: 0.27,
          currency: 'USD',
          resources: [
            {
              resourceType: 'aws:ec2/instance:Instance',
              resourceId: 'urn::web-1',
              adapter: 'aws-public',
              currency: 'USD',
              monthly: 100,
              hourly: 0.14,
              change: 'update',
              beforeError: { message: 'no old price' },
            },
            {
              resourceType: 'aws:ec2/instance:Instance',
              resourceId: 'urn::web-2',
              adapter: 'aws-public',
              currency: 'USD',
              monthly: 100,
              hourly: 0.14,
              change: 'update',
              beforeError: { message: 'no old price' },
            },
          ],
        },
        diff: {
          totalBefore: 0,
          totalAfter: 200,
          totalDelta: 200,
          currency: 'USD',
          creates: 0,
          updates: 2,
          deletes: 0,
          unchanged: 0,
        },
      };

      const result = checkBudgetThresholdWithJson(mockConfig, report);

      expect(result.passed).toBe(true);
      expect(result.message).toContain('2 updated resources have no old price');
    });
  });

  describe('BudgetThresholdMessages', () => {
    const mockConfig = {
      pulumiPlanJsonPath: 'plan.json',
      githubToken: 'token',
      finfocusVersion: 'latest',
      installPlugins: [],
      behaviorOnError: 'fail' as const,
      postComment: true,
      threshold: null,
      analyzerMode: false,
      detailedComment: false,
      includeRecommendations: true,
      logLevel: 'error',
      debug: false,
      includeActualCosts: false,
      actualCostsPeriod: '7d',
      pulumiStateJsonPath: '',
      actualCostsGroupBy: 'provider',
      includeSustainability: true,
      utilizationRate: '1.0',
      sustainabilityEquivalents: true,
      failOnCarbonIncrease: null,
    };

    it('should have a distinct exceeded message for the threshold breach code', async () => {
      (exec.getExecOutput as jest.Mock).mockResolvedValue({
        exitCode: BudgetExitCode.THRESHOLD_BREACH,
        stdout: '',
        stderr: '',
      });

      const result = await checkBudgetThresholdWithExitCodes(mockConfig);

      expect(result.message).toBe(BudgetThresholdMessages.EXCEEDED);
      expect(result.message).toContain('exceeded');
    });
  });
  describe('checkPluginBudgets', () => {
    const status = (source: string, triggered: boolean): BudgetStatus => ({
      configured: true,
      amount: 100,
      currency: 'USD',
      source,
      alerts: [{ threshold: 100, type: 'forecasted', triggered }],
    });

    it('passes when no plugin budget alert triggered', () => {
      const result = checkPluginBudgets([status('from plugin: cloudzero', false)]);
      expect(result).toEqual({ passed: true, message: '' });
    });

    it('names every breached plugin budget', () => {
      const result = checkPluginBudgets([
        status('from plugin: cloudzero', true),
        status('from plugin: vantage', false),
        status('from plugin: flexera', true),
      ]);
      expect(result).toEqual({
        passed: false,
        message:
          'Budget exceeded: from plugin: cloudzero (100 USD), from plugin: flexera (100 USD)',
      });
    });

    it('passes a budget with no alerts', () => {
      expect(checkPluginBudgets([{ configured: true, amount: 5 }]).passed).toBe(true);
    });
  });

  it.each([
    ['10', true],
    ['10.5kgCO2e', true],
    ['10%', true],
    ['10 tons', false],
    ['ten%', false],
  ])('recognizes carbon threshold %s: %s', (threshold, valid) => {
    expect(isCarbonThreshold(threshold)).toBe(valid);
  });

  it('flags only a percent carbon threshold with an increase from zero', () => {
    expect(carbonPercentHasNoBaseline('10%', 15, 0)).toBe(true);
    expect(carbonPercentHasNoBaseline('10%', 15, 5)).toBe(false);
    expect(carbonPercentHasNoBaseline('10%', 0, 0)).toBe(false);
    expect(carbonPercentHasNoBaseline('10kg', 15, 0)).toBe(false);
  });

  describe('checkStackBudget and stackTotalError', () => {
    const baseReport: FinfocusReport = {
      summary: { totalMonthly: 100, totalHourly: 0.14, currency: 'USD' },
      stack: { totalMonthly: 250, currency: 'USD', resources: 5, complete: true },
    };

    const budgetConfig = (amount: number, extra: Partial<ActionConfiguration> = {}) =>
      ({
        budgetAmount: amount,
        budgetCurrency: 'USD',
        budgetPeriod: 'monthly',
        budgetScope: 'stack',
        ...extra,
      }) as ActionConfiguration;

    it('fails when budget is below both totals (stack=250, plan=100, budget=50)', () => {
      const result = checkStackBudget(budgetConfig(50), baseReport);
      expect(result.passed).toBe(false);
      expect(result.severity).toBe('exceeded');
      expect(result.message).toContain('stack total 250.00 USD');
    });

    it('fails when budget is between plan and stack totals (stack=250, plan=100, budget=150)', () => {
      const result = checkStackBudget(budgetConfig(150), baseReport);
      expect(result.passed).toBe(false);
      expect(result.message).toContain('150 USD');
    });

    it('passes when budget is above both totals (stack=250, plan=100, budget=300)', () => {
      const result = checkStackBudget(budgetConfig(300), baseReport);
      expect(result.passed).toBe(true);
      expect(result.severity).toBe('none');
      expect(result.message).toBe(BudgetThresholdMessages.PASS);
    });

    it('evaluates configured budget-alerts thresholds against the stack total', () => {
      const result = checkStackBudget(
        budgetConfig(300, { budgetAlerts: JSON.stringify([{ threshold: 80, type: 'actual' }]) }),
        baseReport,
      );
      expect(result.passed).toBe(false);
      expect(result.message).toContain('80% (actual)');
    });

    it('fails with a clear message when stack total is missing (state not read)', () => {
      const incomplete: FinfocusReport = {
        summary: { totalMonthly: 100, totalHourly: 0.14, currency: 'USD' },
        stack: {
          totalMonthly: 100,
          currency: 'USD',
          complete: false,
          incompleteReason: 'pulumi state not available',
        },
      };
      const result = checkStackBudget(budgetConfig(300), incomplete);
      expect(result.passed).toBe(false);
      expect(result.message).toContain('unavailable');
      expect(result.message).toContain('pulumi state not available');

      const absent: FinfocusReport = {
        summary: { totalMonthly: 100, totalHourly: 0.14, currency: 'USD' },
      };
      expect(stackTotalError(absent)).toContain('stack state was not read');
    });

    it('fails with a clear message when stack has mixed currencies', () => {
      const mixed: FinfocusReport = {
        summary: { totalMonthly: 100, totalHourly: 0.14, currency: 'USD' },
        stack: { totalMonthly: 250, currency: '', complete: true },
      };
      const result = checkStackBudget(budgetConfig(300), mixed);
      expect(result.passed).toBe(false);
      expect(result.message).toContain('mixed currencies');
    });

    it('fails on currency mismatch between budget-currency and stack currency', () => {
      const result = checkStackBudget(budgetConfig(300, { budgetCurrency: 'EUR' }), baseReport);
      expect(result.passed).toBe(false);
      expect(result.message).toContain('stack total is in USD');
      expect(result.message).toContain('budget-currency is EUR');
    });

    it('fails an empty plan when the deployed stack is already over budget', () => {
      const emptyPlan: FinfocusReport = {
        summary: { totalMonthly: 0, totalHourly: 0, currency: 'USD' },
        emptyPlan: true,
        stack: { totalMonthly: 250, currency: 'USD', resources: 4, complete: true },
      };
      const result = checkStackBudget(budgetConfig(200), emptyPlan);
      expect(result.passed).toBe(false);
      expect(result.message).toContain('stack total 250.00 USD');
    });

    it('reports plugin budgets that cannot be compared with the stack total', () => {
      expect(pluginStackCurrencyError([], 'USD')).toBeUndefined();
      expect(pluginStackCurrencyError(['EUR', 'USD'], 'USD')).toBeUndefined();
      expect(pluginStackCurrencyError(['EUR', 'EUR'], 'USD')).toContain('(EUR)');
    });

    it('plugin budgets follow budget-scope when comparing against totals', () => {
      const totals = monthlyTotals(baseReport);
      const pluginBudget = [
        {
          budgetID: 'b1',
          budgetName: 'Monthly Limit',
          provider: 'cloudzero',
          health: 'OK',
          utilization: 0,
          forecasted: 0,
          currency: 'USD',
          limit: 150,
          currentSpend: 0,
        },
      ];
      const alerts = [{ threshold: 100, type: 'actual' as const }];

      const planGate = vendorBudgetStatuses(pluginBudget, totals.plan, 'USD', alerts, () => {});
      expect(checkPluginBudgets(planGate).passed).toBe(true);

      const stackGate = vendorBudgetStatuses(
        pluginBudget,
        totals.stack as number,
        totals.currency,
        alerts,
        () => {},
      );
      expect(checkPluginBudgets(stackGate).passed).toBe(false);
      expect(checkPluginBudgets(stackGate).message).toContain('from plugin: cloudzero (150 USD)');
    });
  });
});
