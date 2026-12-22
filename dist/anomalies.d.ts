import { ActionConfiguration, AnomalyReport } from './types.js';
export declare const ANOMALIES_MIN_VERSION = "0.5.4";
export declare const ANOMALY_DAILY_BACKFILL_MIN_VERSION = "0.5.5";
/**
 * Build arguments for `finfocus cost anomalies --output json`.
 * Returns `undefined` when neither a Pulumi state file nor a Pulumi plan file
 * exists (including Terraform-only runs, since `cost anomalies` has no
 * Terraform state flag). Never forwards `resource-filter`.
 */
export declare function anomaliesArgs(config: ActionConfiguration): string[] | undefined;
/**
 * Build arguments for `finfocus cost history collect-daily`.
 */
export declare function collectDailyArgs(stack: string, statePath: string): string[];
/**
 * Read the Pulumi stack name from the first `urn:pulumi:<stack>::...` in a
 * Pulumi state JSON file. Returns `undefined` if the file is missing, invalid,
 * or has no matching resource URN.
 */
export declare function stackFromState(statePath: string): string | undefined;
/**
 * Compute the prefix for a unique run-scoped `FINFOCUS_HISTORY_DIR` path so a daily store left on
 * a self-hosted runner by an earlier job cannot feed the current run.
 */
export declare function resolveHistoryDir(): string;
/**
 * Parse and validate `finfocus cost anomalies --output json` stdout using the
 * shared `unwrapJson` helper. Requires numeric `considered` and array `anomalies`.
 */
export declare function parseAnomalyReport(stdout: string): AnomalyReport | undefined;
/**
 * Run `finfocus cost anomalies` (and optional `cost history collect-daily`
 * backfill) against a fresh, run-scoped `FINFOCUS_HISTORY_DIR`, removing the
 * directory afterwards.
 *
 * Returns `undefined` when skipped by the version gate, missing inputs, or an
 * invalid JSON shape. Throws when `finfocus cost anomalies` itself fails so
 * the top-level `behavior-on-error` handler in `src/main.ts` decides how to
 * handle it.
 */
export declare function executeAnomalies(config: ActionConfiguration, installedVersion?: string): Promise<AnomalyReport | undefined>;
