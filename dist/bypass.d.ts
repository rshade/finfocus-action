import { GateFailure } from './types.js';
export type BypassPermission = 'triage' | 'write' | 'maintain' | 'admin';
export interface BypassVerificationResult {
    bypassed: boolean;
    actor: string;
    label: string;
    permission?: string;
    reason?: string;
}
/**
 * Validates the `bypass-min-permission` input. Empty defaults to `write`.
 * Any unknown value throws so a typo never weakens the gate.
 */
export declare function parseBypassMinPermission(raw: string | undefined): BypassPermission;
/**
 * Returns true when `actual` repository permission meets or exceeds `minimum`.
 */
export declare function hasSufficientPermission(actual: string, minimum: BypassPermission): boolean;
/**
 * Checks whether a PR currently carries `label` and whether the most recent
 * actor who applied it is a human user with at least `minPermission`.
 *
 * An approval covers the commit it was given for: a run started by a push or a
 * reopen never accepts the label, and removes one applied earlier so later runs
 * cannot reuse it. Applying the label again starts a run that can.
 *
 * Always fails closed on missing label, missing/bot/unknown actor, insufficient
 * permission, or any GitHub API error.
 */
export declare function verifyBypassLabel(token: string, label: string, minPermission: BypassPermission): Promise<BypassVerificationResult>;
/**
 * Single formatter for the job-log warning emitted when policy gates are bypassed.
 */
export declare function formatBypassWarning(result: BypassVerificationResult, failures: GateFailure[]): string;
/**
 * Single formatter for the Markdown bypass marker used in both the job step
 * summary and the PR comment banner.
 */
export declare function formatBypassBanner(result: BypassVerificationResult, failures: GateFailure[]): string;
