import * as core from '@actions/core';
import * as github from '@actions/github';

import {
  ActionConfiguration,
  CommentSections,
  DriftIssueResult,
  DriftReportMeta,
  FinfocusReport,
  IIssueReporter,
} from './types.js';
import { stackFromState } from './anomalies.js';
import { formatDriftReport } from './formatter.js';

export const DEFAULT_DRIFT_REPORT_LABEL = 'finfocus-drift-report';
export const GITHUB_ISSUE_BODY_LIMIT = 65536;

const DRIFT_REPORT_KEY_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;
const DEFAULT_LABEL_COLOR = '0e8a16';
const DEFAULT_LABEL_DESCRIPTION = 'Automated finfocus cost drift report';

/**
 * Returns true when the workflow event is a pull request event
 * (`pull_request`, `pull_request_target`, or any payload carrying `pull_request`).
 */
export function isPullRequestEvent(
  eventName: string,
  payload?: { pull_request?: unknown },
): boolean {
  if (eventName === 'pull_request' || eventName === 'pull_request_target') {
    return true;
  }
  return Boolean(payload && payload.pull_request);
}

/**
 * Validates and resolves the tracking issue key for a drift report.
 * Priority: `drift-report-key` -> `pulumi-stack` -> stack in `pulumi-state-json` -> `'default'`.
 */
export function resolveDriftReportKey(
  config: Pick<ActionConfiguration, 'driftReportKey' | 'pulumiStack' | 'pulumiStateJsonPath'>,
): string {
  const explicit = config.driftReportKey?.trim();
  if (explicit) {
    if (!DRIFT_REPORT_KEY_PATTERN.test(explicit)) {
      throw new Error(
        `Invalid drift-report-key "${explicit}". Use 1-64 letters, digits, dots, underscores, colons, or hyphens.`,
      );
    }
    return explicit;
  }

  const stack = config.pulumiStack?.trim() || stackFromState(config.pulumiStateJsonPath);
  if (stack && /^[A-Za-z0-9._:-]+(?:\/[A-Za-z0-9._:-]+){0,2}$/.test(stack)) {
    return stack;
  }

  return 'default';
}

/**
 * Hidden HTML marker used solely to locate the open tracking issue.
 */
export function buildDriftReportMarker(key: string): string {
  return `<!-- finfocus-drift-report:${key} -->`;
}

/**
 * Builds drift report header metadata solely from the current run's context.
 */
export function buildDriftReportMeta(
  key: string,
  options?: {
    stack?: string;
    anomaliesUnavailableReason?: string;
    now?: Date;
  },
): DriftReportMeta {
  const context = github.context;
  const serverUrl = context.serverUrl || 'https://github.com';
  const { owner, repo } = context.repo;
  const runUrl =
    owner && repo && context.runId
      ? `${serverUrl}/${owner}/${repo}/actions/runs/${context.runId}`
      : '';

  return {
    key,
    stack: options?.stack,
    sha: context.sha || '',
    runUrl,
    runTime: (options?.now ?? new Date()).toISOString(),
    anomaliesUnavailableReason: options?.anomaliesUnavailableReason,
  };
}

function replaceDetailsSection(
  markdown: string,
  summaryMatch: string,
  replacement: string,
): string {
  const pattern = new RegExp(
    `<details(?:\\s+open)?>\\s*<summary>[^<]*<strong>[^<]*(?:${summaryMatch})[\\s\\S]*?<\\/details>`,
    'g',
  );
  return markdown.replace(pattern, replacement);
}

/**
 * Combines the hidden marker and rendered report markdown, truncating anomaly
 * and resource tables if the body would exceed GitHub's issue body limit.
 * The marker and header are never dropped.
 */
export function buildIssueBody(
  marker: string,
  markdown: string,
  meta: DriftReportMeta,
  maxLength: number = GITHUB_ISSUE_BODY_LIMIT,
): string {
  const full = `${marker}\n${markdown}`;
  if (full.length <= maxLength) {
    return full;
  }

  const notice =
    '\n\n> [!NOTE]\n> This report was truncated to fit the GitHub issue body limit. ' +
    (meta.runUrl
      ? `See the [workflow step summary](${meta.runUrl}) and report artifact for full details.`
      : 'See the workflow step summary and report artifact for full details.');

  let body = full;

  body = replaceDetailsSection(
    body,
    'Cost Anomalies',
    '<details>\n<summary><strong>🚨 Cost Anomalies</strong> (truncated)</summary>\n\n' +
      'Anomaly table truncated due to GitHub issue body size limit. ' +
      'See the workflow step summary and report artifact.\n\n</details>',
  );

  if (body.length + notice.length > maxLength) {
    body = replaceDetailsSection(
      body,
      'Full Resource Breakdown|Top Resources',
      '<details>\n<summary><strong>📊 Resources</strong> (truncated)</summary>\n\n' +
        'Resource table truncated due to GitHub issue body size limit. ' +
        'See the workflow step summary and report artifact.\n\n</details>',
    );
  }

  if (body.length + notice.length <= maxLength) {
    return `${body}${notice}`;
  }

  const budget = Math.max(0, maxLength - notice.length);
  const headerEnd = body.indexOf('\n\n', marker.length + 1);
  const minKeep = headerEnd === -1 ? marker.length : headerEnd;
  const keepLength = Math.max(minKeep, budget);
  return `${body.slice(0, keepLength)}${notice}`.slice(0, maxLength);
}

function getHttpStatus(error: unknown): number | undefined {
  if (error && typeof error === 'object' && 'status' in error) {
    const status = (error as { status?: unknown }).status;
    return typeof status === 'number' ? status : undefined;
  }
  return undefined;
}

/** An overlapping run can create the label first; GitHub then answers 422 `already_exists`. */
function isAlreadyExists(error: unknown): boolean {
  const errors = (error as { response?: { data?: { errors?: Array<{ code?: string }> } } })
    ?.response?.data?.errors;
  return (
    getHttpStatus(error) === 422 && Boolean(errors?.some((item) => item.code === 'already_exists'))
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface RepoIssue {
  number: number;
  html_url?: string;
  body?: string | null;
  labels?: Array<string | { name?: string }>;
  pull_request?: unknown;
  user?: { type?: string } | null;
  author_association?: string;
}

const TRUSTED_ASSOCIATIONS = ['OWNER', 'MEMBER', 'COLLABORATOR'];

/**
 * The marker is public text, so anyone who can open an issue can copy it. Only
 * an issue from a bot (the workflow token) or someone with repository access can
 * be the tracking issue.
 */
function isTrustedAuthor(issue: RepoIssue): boolean {
  return (
    issue.user?.type === 'Bot' || TRUSTED_ASSOCIATIONS.includes(issue.author_association ?? '')
  );
}

/**
 * Upserts a single open tracking issue per drift-report key.
 * The previous issue body is inspected only for the hidden marker; no content
 * from it is ever parsed or carried forward into the new report.
 */
export class IssueReporter implements IIssueReporter {
  async upsertIssue(
    report: FinfocusReport,
    token: string,
    meta: DriftReportMeta,
    config?: ActionConfiguration,
    sections?: CommentSections,
  ): Promise<DriftIssueResult | undefined> {
    if (!token?.trim()) {
      core.warning(
        'github-token is empty; skipping drift report issue. Grant "permissions: issues: write" to create or update the tracking issue.',
      );
      return undefined;
    }

    const label = config?.driftReportLabel?.trim() || DEFAULT_DRIFT_REPORT_LABEL;
    const marker = buildDriftReportMarker(meta.key);
    const title = `Cost drift report: ${meta.key}`;
    const rendered = formatDriftReport(sections ?? {}, meta, report, config);
    const body = buildIssueBody(marker, rendered, meta);

    const octokit = github.getOctokit(token);
    const { owner, repo } = github.context.repo;

    try {
      await this.ensureLabel(octokit, owner, repo, label);

      const issues = (await octokit.paginate(octokit.rest.issues.listForRepo, {
        owner,
        repo,
        state: 'open',
        per_page: 100,
      })) as RepoIssue[];

      const existing = issues.find(
        (item) =>
          item.pull_request === undefined && item.body?.startsWith(marker) && isTrustedAuthor(item),
      );

      if (existing) {
        core.info(`Updating drift report issue #${existing.number} (${meta.key})`);
        const hasLabel = existing.labels?.some(
          (entry) => (typeof entry === 'string' ? entry : entry.name) === label,
        );
        if (!hasLabel) {
          await octokit.rest.issues.addLabels({
            owner,
            repo,
            issue_number: existing.number,
            labels: [label],
          });
        }
        const updated = await octokit.rest.issues.update({
          owner,
          repo,
          issue_number: existing.number,
          title,
          body,
        });
        return {
          number: updated.data.number,
          url: updated.data.html_url,
          created: false,
        };
      }

      core.info(`Creating drift report issue (${meta.key})`);
      const created = await octokit.rest.issues.create({
        owner,
        repo,
        title,
        body,
        labels: [label],
      });
      return {
        number: created.data.number,
        url: created.data.html_url,
        created: true,
      };
    } catch (error) {
      const status = getHttpStatus(error);
      if (status === 403 || status === 404) {
        core.warning(
          `Failed to upsert drift report issue (HTTP ${status}). ` +
            'Ensure the workflow token has "permissions: issues: write". ' +
            `The step summary was already written. (${errorMessage(error)})`,
        );
        return undefined;
      }
      throw error;
    }
  }

  private async ensureLabel(
    octokit: ReturnType<typeof github.getOctokit>,
    owner: string,
    repo: string,
    label: string,
  ): Promise<void> {
    try {
      await octokit.rest.issues.getLabel({ owner, repo, name: label });
    } catch (error) {
      if (getHttpStatus(error) === 404) {
        core.info(`Creating label "${label}" for drift report issues`);
        try {
          await octokit.rest.issues.createLabel({
            owner,
            repo,
            name: label,
            color: DEFAULT_LABEL_COLOR,
            description: DEFAULT_LABEL_DESCRIPTION,
          });
        } catch (createError) {
          if (!isAlreadyExists(createError)) {
            throw createError;
          }
        }
        return;
      }
      throw error;
    }
  }
}
