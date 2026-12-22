import { ActionConfiguration, CommentSections, DriftIssueResult, DriftReportMeta, FinfocusReport, IIssueReporter } from './types.js';
export declare const DEFAULT_DRIFT_REPORT_LABEL = "finfocus-drift-report";
export declare const GITHUB_ISSUE_BODY_LIMIT = 65536;
/**
 * Returns true when the workflow event is a pull request event
 * (`pull_request`, `pull_request_target`, or any payload carrying `pull_request`).
 */
export declare function isPullRequestEvent(eventName: string, payload?: {
    pull_request?: unknown;
}): boolean;
/**
 * Validates and resolves the tracking issue key for a drift report.
 * Priority: `drift-report-key` -> `pulumi-stack` -> stack in `pulumi-state-json` -> `'default'`.
 */
export declare function resolveDriftReportKey(config: Pick<ActionConfiguration, 'driftReportKey' | 'pulumiStack' | 'pulumiStateJsonPath'>): string;
/**
 * Hidden HTML marker used solely to locate the open tracking issue.
 */
export declare function buildDriftReportMarker(key: string): string;
/**
 * Builds drift report header metadata solely from the current run's context.
 */
export declare function buildDriftReportMeta(key: string, options?: {
    stack?: string;
    anomaliesUnavailableReason?: string;
    now?: Date;
}): DriftReportMeta;
/**
 * Combines the hidden marker and rendered report markdown, truncating anomaly
 * and resource tables if the body would exceed GitHub's issue body limit.
 * The marker and header are never dropped.
 */
export declare function buildIssueBody(marker: string, markdown: string, meta: DriftReportMeta, maxLength?: number): string;
/**
 * Upserts a single open tracking issue per drift-report key.
 * The previous issue body is inspected only for the hidden marker; no content
 * from it is ever parsed or carried forward into the new report.
 */
export declare class IssueReporter implements IIssueReporter {
    upsertIssue(report: FinfocusReport, token: string, meta: DriftReportMeta, config?: ActionConfiguration, sections?: CommentSections): Promise<DriftIssueResult | undefined>;
    private ensureLabel;
}
