import * as core from '@actions/core';

/**
 * Writes Markdown to `$GITHUB_STEP_SUMMARY` via `@actions/core`.
 * No-op with a debug log when `GITHUB_STEP_SUMMARY` is unset.
 */
export async function writeStepSummary(markdown: string): Promise<void> {
  if (!process.env.GITHUB_STEP_SUMMARY?.trim()) {
    core.debug('GITHUB_STEP_SUMMARY is not set; skipping step summary.');
    return;
  }
  await core.summary.addRaw(markdown).write();
}
