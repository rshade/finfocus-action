import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as core from '@actions/core';
import * as github from '@actions/github';

import {
  DEFAULT_DRIFT_REPORT_LABEL,
  GITHUB_ISSUE_BODY_LIMIT,
  IssueReporter,
  buildDriftReportMarker,
  buildDriftReportMeta,
  buildIssueBody,
  isPullRequestEvent,
  resolveDriftReportKey,
} from '../../src/report-issue.js';
import { formatDriftReport } from '../../src/formatter.js';
import { ActionConfiguration, CommentSections, DriftReportMeta, FinfocusReport } from '../../src/types.js';

jest.mock('@actions/github');
jest.mock('@actions/core');

const mockedGithub = github as jest.Mocked<typeof github>;
const mockedCore = core as jest.Mocked<typeof core>;

function baseConfig(overrides: Partial<ActionConfiguration> = {}): ActionConfiguration {
  return {
    pulumiPlanJsonPath: 'plan.json',
    githubToken: 'token',
    finfocusVersion: 'latest',
    installPlugins: [],
    behaviorOnError: 'fail',
    postComment: true,
    threshold: null,
    analyzerMode: false,
    detailedComment: false,
    includeRecommendations: true,
    logLevel: 'error',
    debug: false,
    includeActualCosts: false,
    actualCostsPeriod: 'mtd',
    pulumiStateJsonPath: '',
    actualCostsGroupBy: 'provider',
    includeSustainability: false,
    utilizationRate: '1.0',
    sustainabilityEquivalents: false,
    failOnCarbonIncrease: null,
    stateOnly: true,
    driftReport: true,
    driftReportIssue: true,
    driftReportLabel: DEFAULT_DRIFT_REPORT_LABEL,
    ...overrides,
  };
}

function baseMeta(overrides: Partial<DriftReportMeta> = {}): DriftReportMeta {
  return {
    key: 'prod',
    stack: 'prod',
    sha: 'abc1234',
    runUrl: 'https://github.com/owner/repo/actions/runs/42',
    runTime: '2026-12-21T06:17:00.000Z',
    ...overrides,
  };
}

const sampleReport: FinfocusReport = {
  summary: {
    totalMonthly: 120.5,
    totalHourly: 0.165,
    currency: 'USD',
    resources: [
      {
        resourceType: 'aws:ec2/instance:Instance',
        resourceId: 'urn:pulumi:prod::app::aws:ec2/instance:Instance::web',
        adapter: 'aws-public',
        currency: 'USD',
        monthly: 120.5,
        hourly: 0.165,
      },
    ],
  },
};

const BOT = { type: 'Bot' };

function makeOctokit(overrides: {
  getLabel?: jest.Mock;
  createLabel?: jest.Mock;
  paginate?: jest.Mock;
  create?: jest.Mock;
  update?: jest.Mock;
} = {}) {
  const octokit = {
    paginate: overrides.paginate ?? jest.fn().mockResolvedValue([]),
    rest: {
      issues: {
        getLabel: overrides.getLabel ?? jest.fn().mockResolvedValue({ data: { name: DEFAULT_DRIFT_REPORT_LABEL } }),
        createLabel: overrides.createLabel ?? jest.fn().mockResolvedValue({ data: { name: DEFAULT_DRIFT_REPORT_LABEL } }),
        addLabels: jest.fn(),
        listForRepo: jest.fn(),
        create:
          overrides.create ??
          jest.fn().mockResolvedValue({
            data: { number: 10, html_url: 'https://github.com/owner/repo/issues/10' },
          }),
        update:
          overrides.update ??
          jest.fn().mockResolvedValue({
            data: { number: 10, html_url: 'https://github.com/owner/repo/issues/10' },
          }),
      },
    },
  };
  mockedGithub.getOctokit.mockReturnValue(octokit as never);
  return octokit;
}

describe('isPullRequestEvent', () => {
  it.each([
    ['pull_request', undefined, true],
    ['pull_request_target', undefined, true],
    ['schedule', { pull_request: { number: 1 } }, true],
    ['schedule', {}, false],
    ['push', {}, false],
    ['workflow_dispatch', {}, false],
  ])('event=%s payload=%j -> %s', (eventName, payload, expected) => {
    expect(isPullRequestEvent(eventName, payload)).toBe(expected);
  });
});

describe('resolveDriftReportKey', () => {
  it('prefers explicit drift-report-key over pulumi-stack and state file', () => {
    expect(
      resolveDriftReportKey({
        driftReportKey: 'custom-key',
        pulumiStack: 'prod',
        pulumiStateJsonPath: '',
      }),
    ).toBe('custom-key');
  });

  it('keeps fully qualified Pulumi stacks distinct', () => {
    const pulumiStack = 'org/project/prod';
    expect(resolveDriftReportKey({ pulumiStack, pulumiStateJsonPath: '' })).toBe(pulumiStack);
  });

  it('falls back to pulumi-stack, then state file URN, then default', () => {
    expect(
      resolveDriftReportKey({
        driftReportKey: '',
        pulumiStack: 'staging',
        pulumiStateJsonPath: '',
      }),
    ).toBe('staging');

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'finfocus-key-'));
    const stateFile = path.join(tmp, 'state.json');
    fs.writeFileSync(
      stateFile,
      JSON.stringify({
        deployment: {
          resources: [{ urn: 'urn:pulumi:prod-us::app::aws:s3/bucket:Bucket::b' }],
        },
      }),
      'utf8',
    );
    expect(
      resolveDriftReportKey({
        driftReportKey: '',
        pulumiStack: '',
        pulumiStateJsonPath: stateFile,
      }),
    ).toBe('prod-us');
    fs.rmSync(tmp, { recursive: true, force: true });

    expect(
      resolveDriftReportKey({
        driftReportKey: '',
        pulumiStack: '',
        pulumiStateJsonPath: '',
      }),
    ).toBe('default');
  });

  it('rejects unsafe drift-report-key values', () => {
    expect(() =>
      resolveDriftReportKey({
        driftReportKey: 'bad-->key',
        pulumiStack: '',
        pulumiStateJsonPath: '',
      }),
    ).toThrow('Invalid drift-report-key');
  });
});

describe('buildDriftReportMeta', () => {
  it('reads sha, repo, and runId from github.context', () => {
    Object.assign(mockedGithub.context, {
      serverUrl: 'https://github.com',
      repo: { owner: 'owner', repo: 'repo' },
      sha: 'deadbeef',
      runId: 99,
    });
    const meta = buildDriftReportMeta('prod', {
      stack: 'prod',
      now: new Date('2026-12-21T06:17:00.000Z'),
    });
    expect(meta).toEqual({
      key: 'prod',
      stack: 'prod',
      sha: 'deadbeef',
      runUrl: 'https://github.com/owner/repo/actions/runs/99',
      runTime: '2026-12-21T06:17:00.000Z',
      anomaliesUnavailableReason: undefined,
    });
  });
});

describe('buildIssueBody truncation', () => {
  it.each(['Top Resources', 'Full Resource Breakdown'])('truncates only the %s block', (name) => {
    const marker = buildDriftReportMarker('prod');
    const section = '<details>\n<summary><strong>' + name + '</strong></summary>\n';
    const markdown = '# Report\n\n' + section + 'x'.repeat(2000) + '</details>\nFooter';
    const body = buildIssueBody(marker, markdown, baseMeta(), 1000);
    expect(body).toContain('Resource table truncated');
    expect(body).toContain('Footer');
    expect(body).not.toContain('xxxxxxxx');
  });

  it('truncates anomaly and resource tables while preserving marker and header', () => {
    const marker = buildDriftReportMarker('prod');
    const meta = baseMeta();
    const bigAnomalies = Array.from({ length: 500 }, (_, i) => ({
      resource: `urn:pulumi:prod::app::aws:ec2/instance:Instance::very-long-instance-name-${i}-${'x'.repeat(80)}`,
      type: 'aws:ec2/instance:Instance',
      period: '2026-12',
      baseline: 100,
      observed: 200,
      deviation: 100,
      percentDrift: 100,
      severity: 'warning',
      method: 'drift',
      currency: 'USD',
    }));
    const bigResources = Array.from({ length: 500 }, (_, i) => ({
      resourceType: 'aws:ec2/instance:Instance',
      resourceId: `urn:pulumi:prod::app::aws:ec2/instance:Instance::res-${i}-${'y'.repeat(80)}`,
      adapter: 'aws-public',
      currency: 'USD',
      monthly: 10 + i,
      hourly: 0.01,
    }));
    const markdown = formatDriftReport(
      { anomalies: { considered: 500, anomalies: bigAnomalies } },
      meta,
      { summary: { totalMonthly: 1000, totalHourly: 1, currency: 'USD', resources: bigResources } },
      baseConfig({ detailedComment: true, maxResourcesDisplayed: 0 }),
    );
    expect(markdown.length).toBeGreaterThan(GITHUB_ISSUE_BODY_LIMIT);

    const body = buildIssueBody(marker, markdown, meta, GITHUB_ISSUE_BODY_LIMIT);
    expect(body.length).toBeLessThanOrEqual(GITHUB_ISSUE_BODY_LIMIT);
    expect(body.startsWith(`${marker}\n`)).toBe(true);
    expect(body).toContain('## Scheduled Cost Drift Report');
    expect(body).toContain('**Key:** `prod`');
    expect(body).toContain('truncated');
  });
});

describe('IssueReporter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.assign(mockedGithub.context, {
      repo: { owner: 'owner', repo: 'repo' },
      sha: 'abc1234',
      runId: 42,
      serverUrl: 'https://github.com',
      eventName: 'schedule',
      payload: {},
    });
  });

  it('creates an issue on first run and bootstraps the label on 404', async () => {
    const getLabel = jest.fn().mockRejectedValue(Object.assign(new Error('Not Found'), { status: 404 }));
    const octokit = makeOctokit({ getLabel });

    const reporter = new IssueReporter();
    const result = await reporter.upsertIssue(sampleReport, 'token', baseMeta(), baseConfig());

    expect(octokit.rest.issues.createLabel).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: 'owner',
        repo: 'repo',
        name: DEFAULT_DRIFT_REPORT_LABEL,
      }),
    );
    expect(octokit.rest.issues.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Cost drift report: prod',
        labels: [DEFAULT_DRIFT_REPORT_LABEL],
        body: expect.stringContaining('<!-- finfocus-drift-report:prod -->'),
      }),
    );
    expect(result).toEqual({
      number: 10,
      url: 'https://github.com/owner/repo/issues/10',
      created: true,
    });
  });

  it.each([
    ['already_exists', true],
    ['invalid', false],
  ])('label creation answered 422 %s: report created=%s', async (code, succeeds) => {
    const octokit = makeOctokit({
      getLabel: jest.fn().mockRejectedValue({ status: 404 }),
      createLabel: jest
        .fn()
        .mockRejectedValue({ status: 422, response: { data: { errors: [{ code }] } } }),
    });
    const run = new IssueReporter().upsertIssue(sampleReport, 'token', baseMeta(), baseConfig());
    if (succeeds) {
      await expect(run).resolves.toEqual(expect.objectContaining({ created: true }));
    } else {
      await expect(run).rejects.toEqual(expect.objectContaining({ status: 422 }));
    }
    expect(octokit.rest.issues.create).toHaveBeenCalledTimes(succeeds ? 1 : 0);
  });

  it('updates existing open issue matching marker and is completely stateless (byte-for-byte)', async () => {
    const marker = buildDriftReportMarker('prod');
    const seededBody = `${marker}\n\nSTALE TEXT 999999.99 PREVIOUS DATE 1999-01-01`;
    const meta = baseMeta();
    const sections: CommentSections = {
      stateOnly: {
        summary: {
          totalActualMTD: 40,
          projectedMonthly: 120.5,
          projectedDelta: 0,
          potentialSavings: 10,
          currency: 'USD',
        },
      },
    };
    const config = baseConfig();
    const octokit = makeOctokit({
      paginate: jest.fn().mockResolvedValue([{ number: 7, body: seededBody, user: BOT }]),
      update: jest.fn().mockResolvedValue({
        data: { number: 7, html_url: 'https://github.com/owner/repo/issues/7' },
      }),
    });

    const reporter = new IssueReporter();
    const result = await reporter.upsertIssue(sampleReport, 'token', meta, config, sections);

    expect(octokit.rest.issues.addLabels).toHaveBeenCalledWith({
      owner: 'owner', repo: 'repo', issue_number: 7, labels: [DEFAULT_DRIFT_REPORT_LABEL],
    });
    const expectedBody = `${marker}\n${formatDriftReport(sections, meta, sampleReport, config)}`;
    expect(octokit.rest.issues.update).toHaveBeenCalledWith({
      owner: 'owner',
      repo: 'repo',
      issue_number: 7,
      title: 'Cost drift report: prod',
      body: expectedBody,
    });
    expect(expectedBody).not.toContain('STALE TEXT');
    expect(expectedBody).not.toContain('999999.99');
    expect(expectedBody).not.toContain('1999-01-01');
    expect(result).toEqual({
      number: 7,
      url: 'https://github.com/owner/repo/issues/7',
      created: false,
    });
  });

  it('keeps separate keys in separate issues and ignores pull requests in listForRepo', async () => {
    const octokit = makeOctokit({
      paginate: jest.fn().mockResolvedValue([
        { number: 3, body: '<!-- finfocus-drift-report:staging -->\nold' },
        { number: 4, body: '<!-- finfocus-drift-report:prod -->\npr', pull_request: {} },
      ]),
    });

    const reporter = new IssueReporter();
    await reporter.upsertIssue(sampleReport, 'token', baseMeta({ key: 'prod' }), baseConfig());

    expect(octokit.rest.issues.update).not.toHaveBeenCalled();
    expect(octokit.rest.issues.create).toHaveBeenCalledTimes(1);
    expect(octokit.rest.issues.listForRepo).not.toHaveBeenCalled();
    expect(octokit.paginate).toHaveBeenCalledWith(octokit.rest.issues.listForRepo, {
      owner: 'owner',
      repo: 'repo',
      state: 'open',
      per_page: 100,
    });
  });

  it.each(['NONE', 'CONTRIBUTOR', undefined])(
    'never overwrites an issue with the marker from an outside author (%s)',
    async (association) => {
      const outsider = {
        number: 9,
        body: '<!-- finfocus-drift-report:prod -->\nmine',
        user: { type: 'User' },
        author_association: association,
      };
      const octokit = makeOctokit({ paginate: jest.fn().mockResolvedValue([outsider]) });

      await new IssueReporter().upsertIssue(sampleReport, 'token', baseMeta(), baseConfig());

      expect(octokit.rest.issues.update).not.toHaveBeenCalled();
      expect(octokit.rest.issues.create).toHaveBeenCalledTimes(1);
    },
  );

  it('matches issues returned on later pages via octokit.paginate', async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => ({
      number: i + 1,
      body: `<!-- finfocus-drift-report:other-${i} -->`,
    }));
    const page2 = [{ number: 105, body: '<!-- finfocus-drift-report:prod -->\nold', author_association: 'COLLABORATOR' }];
    const octokit = makeOctokit({
      paginate: jest.fn().mockResolvedValue([...page1, ...page2]),
      update: jest.fn().mockResolvedValue({
        data: { number: 105, html_url: 'https://github.com/owner/repo/issues/105' },
      }),
    });

    const result = await new IssueReporter().upsertIssue(sampleReport, 'token', baseMeta(), baseConfig());
    expect(octokit.rest.issues.update).toHaveBeenCalledWith(expect.objectContaining({ issue_number: 105 }));
    expect(result?.number).toBe(105);
  });

  it('does not reopen closed issues: only queries state=open and creates a new issue', async () => {
    const octokit = makeOctokit({
      paginate: jest.fn().mockResolvedValue([]),
    });

    await new IssueReporter().upsertIssue(sampleReport, 'token', baseMeta(), baseConfig());

    expect(octokit.paginate).toHaveBeenCalledWith(
      octokit.rest.issues.listForRepo,
      expect.objectContaining({ state: 'open' }),
    );
    expect(octokit.rest.issues.create).toHaveBeenCalledTimes(1);
  });

  it('warns naming issues: write and returns undefined on HTTP 403', async () => {
    makeOctokit({
      create: jest.fn().mockRejectedValue(Object.assign(new Error('Resource not accessible'), { status: 403 })),
    });

    const result = await new IssueReporter().upsertIssue(sampleReport, 'token', baseMeta(), baseConfig());

    expect(result).toBeUndefined();
    expect(mockedCore.warning).toHaveBeenCalledWith(expect.stringContaining('issues: write'));
  });

  it('warns naming issues: write and returns undefined when token is empty', async () => {
    const result = await new IssueReporter().upsertIssue(sampleReport, '', baseMeta(), baseConfig());

    expect(result).toBeUndefined();
    expect(mockedCore.warning).toHaveBeenCalledWith(expect.stringContaining('issues: write'));
    expect(mockedGithub.getOctokit).not.toHaveBeenCalled();
  });
});
