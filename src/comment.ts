import * as fs from 'fs';
import * as github from '@actions/github';
import * as core from '@actions/core';
import {
  ICommenter,
  FinfocusReport,
  ActionConfiguration,
  RecommendationsReport,
  ActualCostReport,
  SustainabilityReport,
  BudgetStatus,
  EstimateReport,
  ClusterReport,
  StateOnlyReport,
} from './types.js';
import { formatCommentBody } from './formatter.js';

const DEFAULT_MARKER = '<!-- finfocus-action-comment -->';
const COMMENT_TAG_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * Validates the `comment-tag` input. An empty tag keeps the default comment.
 * The tag goes inside an HTML comment, so only a safe character set is allowed.
 */
export function parseCommentTag(raw: string | undefined): string | undefined {
  const value = (raw ?? '').trim();
  if (value === '') {
    return undefined;
  }
  if (!COMMENT_TAG_PATTERN.test(value)) {
    throw new Error(
      `Invalid comment-tag "${value}". Use 1-64 letters, digits, dots, underscores or hyphens.`,
    );
  }
  return value;
}

export class Commenter implements ICommenter {
  private readonly marker: string;
  private readonly tag?: string;

  /**
   * A tagged commenter owns its own PR comment, so jobs with different tags
   * post side by side. The tagged marker must not contain DEFAULT_MARKER, or
   * an untagged run would find and overwrite the tagged comment.
   */
  constructor(tag?: string) {
    this.tag = tag;
    this.marker = tag ? `<!-- finfocus-action-comment:${tag} -->` : DEFAULT_MARKER;
  }

  /**
   * Write the PR comment body without calling GitHub.
   * The contract job sets FINFOCUS_COMMENT_PATH so CI can assert the comment.
   */
  writeCommentFile(
    filePath: string,
    report: FinfocusReport,
    config?: ActionConfiguration,
    recommendationsReport?: RecommendationsReport,
    actualCostReport?: ActualCostReport,
    sustainabilityReport?: SustainabilityReport,
    budgetStatus?: BudgetStatus,
    estimateReport?: EstimateReport,
    clusterReport?: ClusterReport,
    stateOnlyReport?: StateOnlyReport,
    bypassBanner?: string,
  ): void {
    fs.writeFileSync(
      filePath,
      this.commentBody(
        report,
        config,
        recommendationsReport,
        actualCostReport,
        sustainabilityReport,
        budgetStatus,
        estimateReport,
        clusterReport,
        stateOnlyReport,
        bypassBanner,
      ),
      'utf8',
    );
  }

  async upsertComment(
    report: FinfocusReport,
    token: string,
    config?: ActionConfiguration,
    recommendationsReport?: RecommendationsReport,
    actualCostReport?: ActualCostReport,
    sustainabilityReport?: SustainabilityReport,
    budgetStatus?: BudgetStatus,
    estimateReport?: EstimateReport,
    clusterReport?: ClusterReport,
    stateOnlyReport?: StateOnlyReport,
    bypassBanner?: string,
  ): Promise<void> {
    const octokit = github.getOctokit(token);
    const context = github.context;

    if (!context.payload.pull_request) {
      core.info('Not a pull request, skipping comment.');
      return;
    }

    const prNumber = context.payload.pull_request.number;
    const body = this.commentBody(
      report,
      config,
      recommendationsReport,
      actualCostReport,
      sustainabilityReport,
      budgetStatus,
      estimateReport,
      clusterReport,
      stateOnlyReport,
      bypassBanner,
    );

    const { data: comments } = await octokit.rest.issues.listComments({
      ...context.repo,
      issue_number: prNumber,
    });

    const existingComment = comments.find((c) => c.body?.includes(this.marker));

    if (existingComment) {
      core.info(`Updating existing comment ${existingComment.id}`);
      await octokit.rest.issues.updateComment({
        ...context.repo,
        comment_id: existingComment.id,
        body,
      });
    } else {
      core.info('Creating new comment');
      await octokit.rest.issues.createComment({
        ...context.repo,
        issue_number: prNumber,
        body,
      });
    }
  }

  private commentBody(
    report: FinfocusReport,
    config?: ActionConfiguration,
    recommendationsReport?: RecommendationsReport,
    actualCostReport?: ActualCostReport,
    sustainabilityReport?: SustainabilityReport,
    budgetStatus?: BudgetStatus,
    estimateReport?: EstimateReport,
    clusterReport?: ClusterReport,
    stateOnlyReport?: StateOnlyReport,
    bypassBanner?: string,
  ): string {
    const label = this.tag ? `<sub>finfocus-action · \`${this.tag}\`</sub>\n\n` : '';
    return formatCommentBody(
      report,
      config,
      recommendationsReport,
      actualCostReport,
      sustainabilityReport,
      budgetStatus,
      estimateReport,
      clusterReport,
      stateOnlyReport,
      bypassBanner,
      `${this.marker}\n${label}`,
    );
  }
}
