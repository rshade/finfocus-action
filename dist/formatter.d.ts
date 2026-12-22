import { FinfocusReport, ActionConfiguration, EquivalencyMetrics, Recommendation, EstimateReport, AnomalyReport, CommentSections, DriftReportMeta } from './types.js';
/**
 * Calculate achievable savings from recommendations by taking the max per resource+action_type group.
 *
 * finfocus CLI returns multiple options per resource_id + action_type to give users choices
 * (e.g., resize to medium vs resize to small). Since users can only pick ONE option per
 * resource/action, summing all options inflates the total. This function groups by
 * resource_id + action_type and takes the max savings per group for an accurate total.
 *
 * This is a heuristic. `finfocus cost recommendations --output json` does not emit the engine's
 * actionDetail (including the modify detail's modificationType), so the action cannot group by it.
 * Two independent recommendations of the same action type on one resource therefore look like
 * alternatives, and only the larger one is counted.
 *
 * Savings are only summed in one currency. When the recommendations carry more than one distinct
 * non-empty currency, there is no meaningful total and the result is undefined.
 *
 * @param recommendations - Array of recommendations from finfocus, or undefined
 * @returns Total achievable savings (max per resource+action_type group), or undefined for mixed currencies
 */
export declare function calculateAchievableSavings(recommendations: Recommendation[] | undefined): number | undefined;
/**
 * Get currency symbol for display formatting.
 * @param currency - Currency code (e.g., 'USD', 'EUR')
 * @returns Currency symbol (e.g., '$', '€') or the code itself if unknown
 */
export declare function getCurrencySymbol(currency?: string): string;
/**
 * Converts a total CO2e amount into illustrative environmental equivalents.
 *
 * @param totalCO2e - Total greenhouse gas emissions in kilograms of CO2e
 * @returns An object with:
 *  - `trees`: estimated number of trees required to sequester the given CO2e (approximate, based on ~22 kg CO2/year per tree),
 *  - `milesDriven`: estimated miles driven equivalent (approximate, based on ~0.4 kg CO2 per mile),
 *  - `homeElectricityDays`: estimated number of average home electricity days equivalent (approximate, using ~30 kWh/day and ~0.42 kg CO2/kWh)
 */
export declare function calculateEquivalents(totalCO2e: number): EquivalencyMetrics;
/**
 * Render the What-If Cost Estimate section as Markdown for the PR comment.
 *
 * Single-resource estimates show one estimated cost table. A report with a
 * non-zero baseline keeps the before/after layout for a future `--modify` mode.
 *
 * @param report - Estimate report from `Analyzer.runEstimate`
 * @returns Markdown string for the estimate section
 */
export declare function formatEstimateSection(report: EstimateReport): string;
/**
 * Format the Cost Anomalies section from `finfocus cost anomalies --output json`.
 * Keeps "no anomalies among N resources" distinct from "not run".
 */
export declare function formatAnomaliesSection(report?: AnomalyReport, maxRows?: number): string;
/**
 * Assembles a markdown-formatted cloud cost comment combining cost, resource, budget, recommendation, actuals, anomalies, and sustainability data.
 *
 * @param report - Primary finfocus report containing summary, resources, diffs, and provider breakdown
 * @param config - Optional action configuration that controls formatting and which sections to show
 * @param sections - Optional report sections to render inside the comment body
 * @returns A markdown string containing the assembled comment body.
 */
export declare function formatCommentBody(report: FinfocusReport, config?: ActionConfiguration, sections?: CommentSections, prefix?: string): string;
/**
 * Renders a scheduled/push/workflow_dispatch cost drift report from the current
 * run's sections and metadata. Omits PR-only diff / "Monthly change" rows and
 * never reads anything from a previous issue body.
 */
export declare function formatDriftReport(sections: CommentSections, meta: DriftReportMeta, report?: FinfocusReport, config?: ActionConfiguration): string;
