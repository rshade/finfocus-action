import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as core from '@actions/core';
import * as exec from '@actions/exec';
import * as github from '@actions/github';

import { Analyzer } from '../../src/analyze.js';
import { formatDriftReport } from '../../src/formatter.js';
import { IssueReporter, buildDriftReportMeta, resolveDriftReportKey } from '../../src/report-issue.js';
import { writeStepSummary } from '../../src/summary.js';
import { ActionConfiguration } from '../../src/types.js';
import { reportFromStateOnly } from '../../src/v04.js';

jest.mock('@actions/exec');
jest.mock('@actions/github');

const mockedExec = exec as jest.Mocked<typeof exec>;
const mockedGithub = github as jest.Mocked<typeof github>;

describe('Workflow Integration', () => {
  const originalSummary = process.env.GITHUB_STEP_SUMMARY;
  let tempDir: string;

  beforeEach(() => {
    jest.clearAllMocks();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'finfocus-wf-'));
    core.summary.emptyBuffer();
    Object.assign(mockedGithub.context, {
      eventName: 'schedule',
      repo: { owner: 'owner', repo: 'repo' },
      sha: 'abc1234',
      runId: 77,
      serverUrl: 'https://github.com',
      payload: {},
    });
  });

  afterEach(() => {
    if (originalSummary === undefined) {
      delete process.env.GITHUB_STEP_SUMMARY;
    } else {
      process.env.GITHUB_STEP_SUMMARY = originalSummary;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('runs a schedule drift report end to end with mocked exec and Octokit', async () => {
    const stateFile = path.join(tempDir, 'state.json');
    fs.writeFileSync(
      stateFile,
      JSON.stringify({
        deployment: {
          resources: [{ urn: 'urn:pulumi:prod::app::aws:ec2/instance:Instance::web' }],
        },
      }),
      'utf8',
    );
    const summaryPath = path.join(tempDir, 'summary.md');
    fs.writeFileSync(summaryPath, '', 'utf8');
    process.env.GITHUB_STEP_SUMMARY = summaryPath;

    mockedExec.getExecOutput.mockImplementation(async (_cmd, args) => {
      if (args?.includes('--version') || args?.includes('version')) {
        return { exitCode: 0, stdout: 'finfocus v0.5.16\n', stderr: '' };
      }
      if (args?.includes('overview')) {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            summary: {
              totalActualMTD: 42.1,
              projectedMonthly: 120.5,
              projectedDelta: 0,
              potentialSavings: 10,
              currency: 'USD',
            },
          }),
          stderr: '',
        };
      }
      if (args?.includes('anomalies')) {
        return {
          exitCode: 0,
          stdout: JSON.stringify({ considered: 1, anomalies: [] }),
          stderr: '',
        };
      }
      return { exitCode: 0, stdout: '{}', stderr: '' };
    });

    const octokit = {
      paginate: jest.fn().mockResolvedValue([]),
      rest: {
        issues: {
          getLabel: jest.fn().mockResolvedValue({ data: { name: 'finfocus-drift-report' } }),
          createLabel: jest.fn(),
          listForRepo: jest.fn(),
          create: jest.fn().mockResolvedValue({
            data: { number: 42, html_url: 'https://github.com/owner/repo/issues/42' },
          }),
          update: jest.fn(),
        },
      },
    };
    mockedGithub.getOctokit.mockReturnValue(octokit as never);

    const config: ActionConfiguration = {
      pulumiPlanJsonPath: path.join(tempDir, 'missing-plan.json'),
      githubToken: 'token',
      finfocusVersion: 'latest',
      installPlugins: [],
      behaviorOnError: 'fail',
      postComment: true,
      threshold: null,
      analyzerMode: false,
      detailedComment: false,
      includeRecommendations: false,
      logLevel: 'error',
      debug: false,
      includeActualCosts: false,
      actualCostsPeriod: 'mtd',
      pulumiStateJsonPath: stateFile,
      actualCostsGroupBy: 'provider',
      includeSustainability: false,
      utilizationRate: '1.0',
      sustainabilityEquivalents: false,
      failOnCarbonIncrease: null,
      stateOnly: true,
      includeAnomalies: true,
      driftReport: true,
      driftReportIssue: true,
      driftReportLabel: 'finfocus-drift-report',
    };

    const analyzer = new Analyzer();
    const stateOnly = await analyzer.runStateOnly(config);
    const report = reportFromStateOnly(stateOnly);
    const anomalies = await analyzer.runAnomalies(config);

    const key = resolveDriftReportKey(config);
    const meta = buildDriftReportMeta(key, { stack: 'prod' });
    const sections = { stateOnly, anomalies };
    const markdown = formatDriftReport(sections, meta, report, config);

    await writeStepSummary(markdown);
    const issue = await new IssueReporter().upsertIssue(report, 'token', meta, config, sections);

    const writtenSummary = fs.readFileSync(summaryPath, 'utf8');
    expect(writtenSummary).toContain('## Scheduled Cost Drift Report');
    expect(writtenSummary).toContain('120.50 USD');
    expect(writtenSummary).toContain('No anomalies among 1 resource');
    expect(issue).toEqual({
      number: 42,
      url: 'https://github.com/owner/repo/issues/42',
      created: true,
    });
    expect(octokit.rest.issues.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Cost drift report: prod',
        body: expect.stringContaining('<!-- finfocus-drift-report:prod -->'),
      }),
    );
  });
});
