/**
 * Writes Markdown to `$GITHUB_STEP_SUMMARY` via `@actions/core`.
 * No-op with a debug log when `GITHUB_STEP_SUMMARY` is unset.
 */
export declare function writeStepSummary(markdown: string): Promise<void>;
