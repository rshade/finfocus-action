import { ActionConfiguration, ForecastDocument, ForecastSeries } from './types.js';
export type GrowthModel = 'linear' | 'exponential' | 'average';
/**
 * Project a monthly cost.
 * `monthlyGrowthRate` is a fraction (0.1 is 10% per month).
 * Used as the fallback when finfocus cannot run `cost forecast`.
 */
export declare function projectMonthlyCost(current: number, monthlyGrowthRate: number, months: number, model: GrowthModel): number;
/**
 * Parse `forecast-growth-rate` input into a finite fraction, or undefined when unset/invalid.
 */
export declare function parseForecastGrowthRate(raw: string | undefined): number | undefined;
/**
 * Build CLI arguments for `finfocus cost forecast`.
 * Returns `undefined` when a state-only run needs `--pulumi-state` (or `--terraform-plan`)
 * on a CLI older than v0.5.4, or when no supported input file is available.
 * Never passes `--growth-type`; each pricing plugin supplies its own growth type.
 */
export declare function forecastArgs(config: ActionConfiguration, planPath: string, version: string): string[] | undefined;
/**
 * Parse and validate `finfocus cost forecast --output json` output.
 * Tolerates both unwrapped documents and a future `{"finfocus": ...}` wrapper.
 */
export declare function parseForecastDocument(stdout: string, expectedMonths: number): ForecastDocument;
export declare function extractForecastSeries(doc: ForecastDocument): ForecastSeries | undefined;
export declare function executeForecast(planPath: string, config: ActionConfiguration, version: string): Promise<ForecastDocument>;
