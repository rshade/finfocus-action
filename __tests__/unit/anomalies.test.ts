import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as core from '@actions/core';
import * as exec from '@actions/exec';

import {
  anomaliesArgs,
  collectDailyArgs,
  executeAnomalies,
  parseAnomalyReport,
  resolveHistoryDir,
  stackFromState,
} from '../../src/anomalies.js';
import { getFinfocusVersion } from '../../src/install.js';
import { ActionConfiguration } from '../../src/types.js';

jest.mock('@actions/core');
jest.mock('@actions/exec');
jest.mock('../../src/install.js', () => {
  const actual = jest.requireActual('../../src/install.js');
  return {
    ...actual,
    getFinfocusVersion: jest.fn(),
  };
});

const mockedCore = core as jest.Mocked<typeof core>;
const mockedExec = exec as jest.Mocked<typeof exec>;
const mockedGetVersion = getFinfocusVersion as jest.MockedFunction<typeof getFinfocusVersion>;

function baseConfig(overrides: Partial<ActionConfiguration> = {}): ActionConfiguration {
  return {
    pulumiPlanJsonPath: '',
    githubToken: '',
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
    ...overrides,
  };
}

describe('anomalies', () => {
  let tmpDir: string;
  let statePath: string;
  let planPath: string;
  const origRunnerTemp = process.env.RUNNER_TEMP;
  const origRunId = process.env.GITHUB_RUN_ID;
  const origRunAttempt = process.env.GITHUB_RUN_ATTEMPT;

  beforeEach(() => {
    jest.clearAllMocks();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'finfocus-anomalies-test-'));
    statePath = path.join(tmpDir, 'state.json');
    planPath = path.join(tmpDir, 'plan.json');
    fs.writeFileSync(
      statePath,
      JSON.stringify({
        deployment: {
          resources: [
            {
              urn: 'urn:pulumi:dev::my-app::pulumi:pulumi:Stack::my-app-dev',
              type: 'pulumi:pulumi:Stack',
            },
            {
              urn: 'urn:pulumi:dev::my-app::aws:ec2/instance:Instance::web',
              type: 'aws:ec2/instance:Instance',
            },
          ],
        },
      }),
    );
    fs.writeFileSync(planPath, JSON.stringify({ steps: [] }));

    process.env.RUNNER_TEMP = tmpDir;
    process.env.GITHUB_RUN_ID = '12345';
    process.env.GITHUB_RUN_ATTEMPT = '2';
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (origRunnerTemp === undefined) delete process.env.RUNNER_TEMP;
    else process.env.RUNNER_TEMP = origRunnerTemp;
    if (origRunId === undefined) delete process.env.GITHUB_RUN_ID;
    else process.env.GITHUB_RUN_ID = origRunId;
    if (origRunAttempt === undefined) delete process.env.GITHUB_RUN_ATTEMPT;
    else process.env.GITHUB_RUN_ATTEMPT = origRunAttempt;
  });

  describe('anomaliesArgs', () => {
    it('passes --pulumi-state when only state exists', () => {
      const args = anomaliesArgs(baseConfig({ pulumiStateJsonPath: statePath }));
      expect(args).toEqual(['cost', 'anomalies', '--output', 'json', '--pulumi-state', statePath]);
    });

    it('passes --pulumi-json when only plan exists', () => {
      const args = anomaliesArgs(baseConfig({ pulumiPlanJsonPath: planPath }));
      expect(args).toEqual(['cost', 'anomalies', '--output', 'json', '--pulumi-json', planPath]);
    });

    it('passes both when state and plan exist', () => {
      const args = anomaliesArgs(
        baseConfig({ pulumiStateJsonPath: statePath, pulumiPlanJsonPath: planPath }),
      );
      expect(args).toEqual([
        'cost',
        'anomalies',
        '--output',
        'json',
        '--pulumi-state',
        statePath,
        '--pulumi-json',
        planPath,
      ]);
    });

    it('returns undefined when neither exists or only terraform-state is set', () => {
      expect(anomaliesArgs(baseConfig())).toBeUndefined();
      expect(
        anomaliesArgs(baseConfig({ terraformStatePath: path.join(tmpDir, 'tfstate') })),
      ).toBeUndefined();
    });

    it.each(['terraformPlanJsonPath', 'terraformStatePath'])(
      'ignores a plan.json on disk when %s is the input',
      (input) => {
        const config = baseConfig({ pulumiPlanJsonPath: planPath, [input]: planPath });
        expect(anomaliesArgs(config)).toBeUndefined();
      },
    );

    it('never forwards resource-filter', () => {
      const args = anomaliesArgs(
        baseConfig({
          pulumiStateJsonPath: statePath,
          resourceFilters: ['tag:env=prod', 'type=ec2'],
        }),
      );
      expect(args).not.toContain('--filter');
      expect(args).not.toContain('tag:env=prod');
    });
  });

  describe('collectDailyArgs', () => {
    it('builds collect-daily flags', () => {
      expect(collectDailyArgs('prod', statePath)).toEqual([
        'cost',
        'history',
        'collect-daily',
        '--stack',
        'prod',
        '--pulumi-state',
        statePath,
        '--output',
        'json',
      ]);
    });
  });

  describe('stackFromState', () => {
    it('extracts stack from a valid URN', () => {
      expect(stackFromState(statePath)).toBe('dev');
    });

    it('extracts stack when state contains only the stack resource', () => {
      const stackOnly = path.join(tmpDir, 'stack-only.json');
      fs.writeFileSync(
        stackOnly,
        JSON.stringify({
          deployment: {
            resources: [
              {
                urn: 'urn:pulumi:staging::svc::pulumi:pulumi:Stack::svc-staging',
                type: 'pulumi:pulumi:Stack',
              },
            ],
          },
        }),
      );
      expect(stackFromState(stackOnly)).toBe('staging');
    });

    it('returns undefined for invalid or missing files', () => {
      const bad = path.join(tmpDir, 'bad.json');
      fs.writeFileSync(bad, '{not-json');
      expect(stackFromState(bad)).toBeUndefined();
      expect(stackFromState(path.join(tmpDir, 'missing.json'))).toBeUndefined();
    });
  });

  describe('parseAnomalyReport', () => {
    it('parses the v0.5.4 shape (percentDrift always present)', () => {
      const report = parseAnomalyReport(
        JSON.stringify({
          considered: 4,
          anomalies: [
            {
              resource: 'urn:pulumi:dev::app::aws:ec2/instance:Instance::web',
              type: 'aws:ec2/instance:Instance',
              period: '2026-12',
              baseline: 50,
              observed: 80,
              deviation: 30,
              percentDrift: 60,
              severity: 'warning',
              method: 'drift',
              currency: 'USD',
            },
          ],
        }),
      );
      expect(report).toBeDefined();
      expect(report?.considered).toBe(4);
      expect(report?.anomalies).toHaveLength(1);
      expect(report?.anomalies[0].percentDrift).toBe(60);
    });

    it('parses the v0.5.9 shape (baselineWindow, omitted percentDrift)', () => {
      const report = parseAnomalyReport(
        JSON.stringify({
          considered: 5,
          anomalies: [
            {
              resource: 'urn:pulumi:dev::app::aws:s3/bucket:Bucket::logs',
              type: 'aws:s3/bucket:Bucket',
              period: '2026-12-20',
              baseline: 0,
              observed: 12.5,
              deviation: 12.5,
              severity: 'warning',
              method: 'robust-median',
              currency: 'USD',
              baselineWindow: '2026-12-06..2026-12-19',
            },
          ],
        }),
      );
      expect(report?.considered).toBe(5);
      expect(report?.anomalies[0].percentDrift).toBeUndefined();
      expect(report?.anomalies[0].baselineWindow).toBe('2026-12-06..2026-12-19');
    });

    it('accepts CLI date ranges and rejects malformed rows before formatting', () => {
      const row = {
        resource: 'web', type: 'instance', method: 'drift', severity: 'warning',
        baseline: 1, observed: 3, deviation: 2, currency: 'USD',
        period: { start: '2026-12-01T00:00:00Z', end: '2026-12-20T00:00:00Z' },
      };
      const parse = (item: unknown) =>
        parseAnomalyReport(JSON.stringify({ considered: 1, anomalies: [item] }));
      expect(parse(row)?.anomalies[0].period).toBe('2026-12-01 – 2026-12-20');
      expect(parse(null)).toBeUndefined();
      expect(parse({ ...row, observed: '3' })).toBeUndefined();
    });

    it('unwraps a finfocus envelope and rejects invalid shapes', () => {
      const wrapped = parseAnomalyReport(
        JSON.stringify({ finfocus: { considered: 2, anomalies: [] } }),
      );
      expect(wrapped).toEqual({ considered: 2, anomalies: [] });
      expect(parseAnomalyReport('{"considered":"2","anomalies":[]}')).toBeUndefined();
      expect(parseAnomalyReport('{"considered":2}')).toBeUndefined();
      expect(parseAnomalyReport('not-json')).toBeUndefined();
    });
  });

  describe('executeAnomalies', () => {
    it('warns and skips below v0.5.4 without running any command', async () => {
      mockedGetVersion.mockResolvedValue('0.5.3');
      const result = await executeAnomalies(
        baseConfig({ includeAnomalies: true, pulumiStateJsonPath: statePath }),
      );
      expect(result).toBeUndefined();
      expect(mockedCore.warning).toHaveBeenCalledWith(
        'include-anomalies needs finfocus v0.5.4 or later',
      );
      expect(mockedExec.getExecOutput).not.toHaveBeenCalled();
    });

    it('warns and skips when no plan or Pulumi state exists', async () => {
      mockedGetVersion.mockResolvedValue('0.5.4');
      const result = await executeAnomalies(
        baseConfig({ includeAnomalies: true, terraformStatePath: '/tmp/tfstate' }),
      );
      expect(result).toBeUndefined();
      expect(mockedCore.warning).toHaveBeenCalledWith(expect.stringContaining('Terraform state'));
      expect(mockedExec.getExecOutput).not.toHaveBeenCalled();
    });

    it('runs with a fresh empty run-scoped FINFOCUS_HISTORY_DIR and removes it afterwards', async () => {
      mockedGetVersion.mockResolvedValue('0.5.4');
      const expectedDir = resolveHistoryDir();
      fs.mkdirSync(expectedDir, { recursive: true });
      fs.writeFileSync(path.join(expectedDir, 'stale.daily.db'), 'stale');

      let actualDir = '';
      let seenDirContents: string[] = [];
      mockedExec.getExecOutput.mockImplementation(async (_cmd, _args, options) => {
        const dir = options?.env?.FINFOCUS_HISTORY_DIR;
        actualDir = dir ?? '';
        expect(actualDir.startsWith(expectedDir + '-')).toBe(true);
        seenDirContents = fs.readdirSync(dir as string);
        return {
          exitCode: 0,
          stdout: JSON.stringify({ considered: 4, anomalies: [] }),
          stderr: '',
        };
      });

      const result = await executeAnomalies(
        baseConfig({ includeAnomalies: true, pulumiStateJsonPath: statePath }),
      );
      expect(result).toEqual({ considered: 4, anomalies: [] });
      expect(seenDirContents).toEqual([]);
      expect(fs.existsSync(actualDir)).toBe(false);
      expect(fs.existsSync(path.join(expectedDir, 'stale.daily.db'))).toBe(true);
    });

    it('warns and runs drift-only when anomaly-daily-backfill is set on v0.5.4', async () => {
      mockedGetVersion.mockResolvedValue('0.5.4');
      mockedExec.getExecOutput.mockResolvedValue({
        exitCode: 0,
        stdout: JSON.stringify({ considered: 3, anomalies: [] }),
        stderr: '',
      });

      const result = await executeAnomalies(
        baseConfig({
          includeAnomalies: true,
          anomalyDailyBackfill: true,
          pulumiStateJsonPath: statePath,
        }),
      );
      expect(result).toEqual({ considered: 3, anomalies: [] });
      expect(mockedCore.warning).toHaveBeenCalledWith(
        expect.stringContaining('v0.5.5 or later'),
      );
      expect(mockedExec.getExecOutput).toHaveBeenCalledTimes(1);
    });

    it('runs collect-daily before cost anomalies on v0.5.5+, preferring pulumi-stack, and treats exit 1 JSON as a warning', async () => {
      mockedGetVersion.mockResolvedValue('0.5.5');
      mockedExec.getExecOutput
        .mockResolvedValueOnce({
          exitCode: 1,
          stdout: JSON.stringify({
            storedPoints: 0,
            errors: [{ message: 'no billing plugin' }],
          }),
          stderr: '',
        })
        .mockResolvedValueOnce({
          exitCode: 0,
          stdout: JSON.stringify({ considered: 4, anomalies: [] }),
          stderr: '',
        });

      const result = await executeAnomalies(
        baseConfig({
          includeAnomalies: true,
          anomalyDailyBackfill: true,
          pulumiStateJsonPath: statePath,
          pulumiStack: 'prod',
        }),
      );

      expect(result).toEqual({ considered: 4, anomalies: [] });
      const expectedDir = mockedExec.getExecOutput.mock.calls[0][2]?.env?.FINFOCUS_HISTORY_DIR ?? '';
      expect(expectedDir.startsWith(resolveHistoryDir() + '-')).toBe(true);
      expect(mockedExec.getExecOutput).toHaveBeenNthCalledWith(
        1,
        'finfocus',
        collectDailyArgs('prod', statePath),
        expect.objectContaining({
          env: expect.objectContaining({ FINFOCUS_HISTORY_DIR: expectedDir }),
        }),
      );
      expect(mockedExec.getExecOutput).toHaveBeenNthCalledWith(
        2,
        'finfocus',
        ['cost', 'anomalies', '--output', 'json', '--pulumi-state', statePath],
        expect.objectContaining({
          env: expect.objectContaining({ FINFOCUS_HISTORY_DIR: expectedDir }),
        }),
      );
      expect(mockedCore.warning).toHaveBeenCalledWith(expect.stringContaining('no billing plugin'));
      expect(fs.existsSync(expectedDir)).toBe(false);
    });

    it('throws when cost anomalies exits non-zero so behavior-on-error decides', async () => {
      mockedGetVersion.mockResolvedValue('0.5.5');
      mockedExec.getExecOutput.mockResolvedValue({
        exitCode: 2,
        stdout: '',
        stderr: JSON.stringify({ error_code: 'validation_error', message: 'bad flag' }),
      });

      await expect(
        executeAnomalies(baseConfig({ includeAnomalies: true, pulumiStateJsonPath: statePath })),
      ).rejects.toThrow('bad flag');
      expect(fs.readdirSync(tmpDir).filter((name) => name.startsWith('finfocus-history-'))).toEqual([]);
    });
  });
});
