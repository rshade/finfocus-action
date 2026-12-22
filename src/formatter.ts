import {
  FinfocusReport,
  ActionConfiguration,
  RecommendationsReport,
  SustainabilityReport,
  EquivalencyMetrics,
  BudgetStatus,
  Recommendation,
  EstimateReport,
  FinfocusReportError,
  ClusterReport,
  StateOnlyReport,
  AnomalyReport,
  CommentSections,
  DriftReportMeta,
  isV041Diff,
} from './types.js';
import { normalizeCarbonToKg } from './analyze.js';
import { collectDeclineNotes } from './v04.js';
import { formatDisplaySections, markdownTableCell, usesDisplayControls } from './display.js';
import { formatSupportLifecycleSection } from './lifecycle.js';
import {
  monthlyTotals,
  pricedResources,
  unpricedBeforeCounts,
  unpricedBeforeNote,
} from './totals.js';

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
export function calculateAchievableSavings(
  recommendations: Recommendation[] | undefined,
): number | undefined {
  if (!recommendations || recommendations.length === 0) {
    return 0;
  }

  const currencies = new Set(recommendations.map((rec) => rec.currency).filter(Boolean));
  if (currencies.size > 1) {
    return undefined;
  }

  const groups = new Map<string, number>();

  for (const rec of recommendations) {
    const key = `${rec.resource_id}::${rec.action_type}`;
    const current = groups.get(key) ?? 0;
    groups.set(key, Math.max(current, rec.estimated_savings ?? 0));
  }

  return Array.from(groups.values()).reduce((sum, val) => sum + val, 0);
}

/**
 * Get currency symbol for display formatting.
 * @param currency - Currency code (e.g., 'USD', 'EUR')
 * @returns Currency symbol (e.g., '$', '€') or the code itself if unknown
 */
export function getCurrencySymbol(currency: string = 'USD'): string {
  const symbols: Record<string, string> = {
    USD: '$',
    EUR: '€',
    GBP: '£',
    JPY: '¥',
    CNY: '¥',
  };
  return symbols[currency.toUpperCase()] || currency;
}

/**
 * Converts a total CO2e amount into illustrative environmental equivalents.
 *
 * @param totalCO2e - Total greenhouse gas emissions in kilograms of CO2e
 * @returns An object with:
 *  - `trees`: estimated number of trees required to sequester the given CO2e (approximate, based on ~22 kg CO2/year per tree),
 *  - `milesDriven`: estimated miles driven equivalent (approximate, based on ~0.4 kg CO2 per mile),
 *  - `homeElectricityDays`: estimated number of average home electricity days equivalent (approximate, using ~30 kWh/day and ~0.42 kg CO2/kWh)
 */
export function calculateEquivalents(totalCO2e: number): EquivalencyMetrics {
  // Source: EPA Greenhouse Gas Equivalencies Calculator
  // Note: These are approximations for illustrative purposes.

  // Trees: 1 tree absorbs ~22 kg CO₂/year (Illustrative; varies by species/age/location)
  const trees = (totalCO2e * 12) / 22;

  // Miles driven: ~0.4 kg CO₂/mile (Approx. based on average passenger vehicle)
  const milesDriven = totalCO2e / 0.4;

  // Home electricity: ~0.42 kg CO₂/kWh (Approx; EPA US avg is 0.394 kg/kWh), avg home uses ~30 kWh/day
  const homeElectricityDays = totalCO2e / (30 * 0.42);

  return {
    trees,
    milesDriven,
    homeElectricityDays,
  };
}

/**
 * Generate a simple text-based progress bar using Unicode blocks
 * @param percent - Percentage value (0-100+, can exceed 100%)
 * @param width - Width of the progress bar in characters (default: 10)
 * @returns Progress bar string with filled (▓) and empty (░) blocks
 */
function generateProgressBar(percent: number, width: number = 10): string {
  const capped = Math.min(100, percent);
  const filled = Math.floor((capped / 100) * width);
  const empty = width - filled;
  return '▓'.repeat(filled) + '░'.repeat(empty);
}

/**
 * Get status icon for the dashboard based on budget percentage
 * @param percentUsed - Budget usage percentage
 * @returns Status icon emoji
 */
function getDashboardStatusIcon(percentUsed?: number): string {
  if (percentUsed === undefined) return '—';
  if (percentUsed >= 100) return '⛔';
  if (percentUsed >= 80) return '🔴';
  if (percentUsed >= 50) return '🟡';
  return '🟢';
}

/**
 * Formats the dashboard summary row - a 3-column at-a-glance status table
 * Shows: Monthly Cost | Budget Status | Potential Savings
 *
 * @param totalMonthly - Projected monthly cost
 * @param currency - Currency code
 * @param percentUsed - Budget usage percentage (optional)
 * @param totalSavings - Total potential savings from recommendations (optional)
 * @returns Markdown table string
 */
function formatDashboardSummary(
  totalMonthly: number,
  currency: string,
  percentUsed?: number,
  totalSavings?: number,
): string {
  const currencySymbol = getCurrencySymbol(currency);

  // Monthly cost column
  const costDisplay = `**${currencySymbol}${totalMonthly.toFixed(2)}** ${currency}`;

  // Budget status column
  let budgetDisplay = '—';
  if (percentUsed !== undefined) {
    const icon = getDashboardStatusIcon(percentUsed);
    budgetDisplay = `${icon} **${percentUsed.toFixed(0)}%** used`;
  }

  // Savings column
  let savingsDisplay = '—';
  if (totalSavings !== undefined && totalSavings > 0) {
    savingsDisplay = `**${currencySymbol}${totalSavings.toFixed(2)}**/mo`;
  }

  return `| 💰 Monthly Cost | 📊 Budget Status | 💡 Potential Savings |
|:---------------:|:----------------:|:--------------------:|
| ${costDisplay} | ${budgetDisplay} | ${savingsDisplay} |
`;
}

/**
 * Get GitHub alert type based on budget health status
 * Uses GitHub's blockquote alert syntax: [!NOTE], [!WARNING], [!CAUTION]
 * @param status - Health status or percentage
 * @returns GitHub alert type string
 */
function getAlertType(status: string | number): 'NOTE' | 'WARNING' | 'CAUTION' {
  if (typeof status === 'number') {
    if (status >= 100) return 'CAUTION';
    if (status >= 80) return 'WARNING';
    return 'NOTE';
  }
  switch (status) {
    case 'exceeded':
    case 'critical':
      return 'CAUTION';
    case 'warning':
      return 'WARNING';
    default:
      return 'NOTE';
  }
}

/**
 * Renders budget status using GitHub's native alert syntax for better visual impact.
 *
 * Uses [!CAUTION] for exceeded/critical, [!WARNING] for warning state, [!NOTE] otherwise.
 * Displays budget amount, projected monthly cost, progress bar, and the alert
 * thresholds the projected cost reaches. Every alert, whatever its type, is a
 * plain comparison of the projected cost with the budget.
 *
 * @param budgetStatus - Budget status data; returns empty string if not configured
 * @returns Markdown string with GitHub alert syntax, or empty string when budget not configured
 */
function formatBudgetSection(budgetStatus?: BudgetStatus, gateNote?: string): string {
  if (!budgetStatus || !budgetStatus.configured) {
    return '';
  }

  const { amount, period, source, health, spent, percentUsed, alerts, currency } = budgetStatus;
  const currencySymbol = getCurrencySymbol(currency);
  const alertType = getAlertType(percentUsed ?? 0);

  // Build status title
  let statusTitle = 'Budget Status';
  if (percentUsed !== undefined) {
    if (percentUsed >= 100) {
      statusTitle = 'Budget Exceeded';
    } else if (percentUsed >= 80) {
      statusTitle = 'Budget Warning';
    }
  }

  // Build content lines
  const lines: string[] = [];
  lines.push(`> [!${alertType}]`);
  lines.push(`> **${statusTitle}**`);
  lines.push(`>`);

  const periodSuffix = period === undefined ? '' : `/${period}`;
  const sourceSuffix = source === undefined ? '' : ` (${source})`;
  const budgetLine = `> **Budget:** ${currencySymbol}${amount?.toFixed(2) ?? 'N/A'}${periodSuffix}${sourceSuffix}`;
  lines.push(budgetLine);
  if (health !== undefined) {
    lines.push(`> **Plugin health:** ${health}`);
  }

  if (spent !== undefined && percentUsed !== undefined) {
    const progressBar = generateProgressBar(percentUsed);
    lines.push(
      `> **Projected:** ${currencySymbol}${spent.toFixed(2)} (${percentUsed.toFixed(0)}%) ${progressBar}`,
    );
  }

  // Add triggered alerts
  if (alerts && alerts.length > 0) {
    const triggeredAlerts = alerts.filter((a) => a.triggered);
    if (triggeredAlerts.length > 0) {
      lines.push(`>`);
      triggeredAlerts.forEach((a) => {
        lines.push(`> - Projected cost is at least ${a.threshold}% of the budget`);
      });
    }
  }

  if (gateNote) {
    lines.push(`>`);
    lines.push(`> ${gateNote}`);
  }

  return '\n' + lines.join('\n') + '\n';
}

/**
 * Render the Sustainability section as a Markdown string for inclusion in the comment body.
 *
 * Builds a "Sustainability Impact" block showing total carbon, month-over-month change, and carbon intensity.
 * When enabled via config, includes environmental equivalents (trees, miles driven, home electricity days).
 * When a finfocusReport with resource data is provided, includes a top-10 resources-by-carbon table.
 *
 * @param report - Sustainability metrics (must include `totalCO2e`, `totalCO2eDiff`, and `carbonIntensity`)
 * @param config - Optional action configuration; honors `includeSustainability` and `sustainabilityEquivalents` flags
 * @param finfocusReport - Optional finfocus report used to generate a Resources by Carbon Impact table when present
 * @returns A Markdown string containing the formatted Sustainability section, or an empty string if sustainability is not enabled
 */
function formatSustainabilitySection(
  report: SustainabilityReport,
  config?: ActionConfiguration,
  finfocusReport?: FinfocusReport,
): string {
  if (!config?.includeSustainability) return '';

  const { totalCO2e, totalCO2eDiff, carbonIntensity } = report;
  const equivalents = config.sustainabilityEquivalents
    ? calculateEquivalents(totalCO2e)
    : undefined;

  let changeRow = '';
  if (totalCO2eDiff !== undefined) {
    let diffText = `${totalCO2eDiff.toFixed(2)} kgCO₂e/month`;
    if (totalCO2eDiff > 0) diffText = `+${diffText}`;
    changeRow = `| **Carbon Change** | ${diffText} |\n`;
  }

  let equivalentsSection = '';
  if (equivalents) {
    equivalentsSection = `
<details>
<summary>Environmental Equivalents</summary>

- 🌲 Equivalent to planting **${equivalents.trees.toFixed(2)} trees** annually to offset
- 🚗 Equivalent to driving **${equivalents.milesDriven.toFixed(2)} miles** per month
- 💡 Equivalent to **${equivalents.homeElectricityDays.toFixed(2)} days** of home electricity use
</details>
`;
  }

  // Build Resource Breakdown by Carbon Impact
  let resourceTable = '';
  const resources = finfocusReport ? pricedResources(finfocusReport) : [];

  if (resources.length > 0) {
    const resourcesWithCarbon = resources
      .map((resource) => {
        const footprint = resource.sustainability?.carbon_footprint;
        const kg = normalizeCarbonToKg(footprint?.value ?? Number.NaN, footprint?.unit);
        return kg !== undefined && kg > 0 ? { resource, kg } : undefined;
      })
      .filter((entry): entry is { resource: (typeof resources)[number]; kg: number } =>
        Boolean(entry),
      )
      .sort((a, b) => b.kg - a.kg);

    if (resourcesWithCarbon.length > 0) {
      const resourceRows = resourcesWithCarbon
        .slice(0, 10)
        .map(({ resource, kg }) => {
          const name = resource.resourceId.split('::').pop() || resource.resourceId;
          return `| ${name} | ${resource.resourceType} | ${kg.toFixed(2)} kgCO2e |`;
        })
        .join('\n');

      if (resourceRows) {
        resourceTable = `
### Resources by Carbon Impact

| Resource | Type | CO₂/month |
| :--- | :--- | ---: |
${resourceRows}
`;
      }
    }
  }

  return `

<details>
<summary><strong>🌱 Sustainability</strong> — ${totalCO2e.toFixed(2)} kgCO₂e/month</summary>

| Metric | Value |
| :--- | ---: |
| **Carbon Footprint** | ${totalCO2e.toFixed(2)} kgCO₂e/month |
${changeRow}| **Carbon Intensity** | ${carbonIntensity.toFixed(2)} gCO₂e/USD |
${equivalentsSection}${resourceTable}
</details>
`;
}

/**
 * Render the What-If Cost Estimate section as Markdown for the PR comment.
 *
 * Single-resource estimates show one estimated cost table. A report with a
 * non-zero baseline keeps the before/after layout for a future `--modify` mode.
 *
 * @param report - Estimate report from `Analyzer.runEstimate`
 * @returns Markdown string for the estimate section
 */
export function formatEstimateSection(report: EstimateReport): string {
  const currency = report.modified.currency || 'USD';
  const currencySymbol = getCurrencySymbol(currency);
  const region = report.resource.properties?.region;

  const detailParts = [`**Provider:** \`${report.resource.provider}\``];
  if (typeof region === 'string' && region !== '') {
    detailParts.push(`**Region:** \`${region}\``);
  }

  const changeText =
    report.totalChange > 0
      ? `+${currencySymbol}${report.totalChange.toFixed(2)}`
      : `${currencySymbol}${report.totalChange.toFixed(2)}`;

  const singleResource =
    report.baseline.monthly === 0 &&
    report.baseline.hourly === 0 &&
    report.deltas.every((delta) => delta.originalValue === '');

  let deltasTable = '';
  if (report.deltas.length > 0) {
    const deltaRows = report.deltas
      .map((delta) => {
        const cost =
          delta.costChange > 0
            ? `+${currencySymbol}${delta.costChange.toFixed(2)}`
            : `${currencySymbol}${delta.costChange.toFixed(2)}`;
        if (singleResource) {
          return `| ${delta.property} | ${delta.newValue} | ${cost} |`;
        }
        const original = delta.originalValue === '' ? '—' : delta.originalValue;
        return `| ${delta.property} | ${original} | ${delta.newValue} | ${cost} |`;
      })
      .join('\n');

    deltasTable = singleResource
      ? `
| Property | Value | Monthly Cost |
| :--- | :--- | ---: |
${deltaRows}
`
      : `
| Property | Original | New | Cost Change |
| :--- | :--- | :--- | ---: |
${deltaRows}
`;
  }

  const costTable = singleResource
    ? `| Metric | Estimated |
| :--- | ---: |
| **Monthly Cost** | ${currencySymbol}${report.modified.monthly.toFixed(2)} |
| **Hourly Cost** | ${currencySymbol}${report.modified.hourly.toFixed(4)} |`
    : `| Metric | Baseline | Modified |
| :--- | ---: | ---: |
| **Monthly Cost** | ${currencySymbol}${report.baseline.monthly.toFixed(2)} | ${currencySymbol}${report.modified.monthly.toFixed(2)} |
| **Hourly Cost** | ${currencySymbol}${report.baseline.hourly.toFixed(4)} | ${currencySymbol}${report.modified.hourly.toFixed(4)} |

**Total Change:** ${changeText} ${currency}/month`;

  return `

## 🔮 What-If Cost Estimate

**Resource:** \`${report.resource.type}\`
${detailParts.join(' · ')}

${costTable}
${deltasTable}`;
}

/**
 * Extract monthly cost change from diff, handling both v0.4.0 (legacy) and v0.4.1 formats.
 * Uses type guard to safely access the correct format.
 * @param diff - The diff object from the report
 * @returns The monthly cost change, or 0 if not available
 */
function extractMonthlyCostChange(diff?: any): number {
  if (!diff) return 0;
  if (isV041Diff(diff)) {
    return diff.totalDelta;
  }
  // v0.4.0 format: monthly_cost_change
  if ('monthly_cost_change' in diff) {
    return diff.monthly_cost_change;
  }
  return 0;
}

/**
 * Extract percent change from diff, handling both v0.4.0 (legacy) and v0.4.1 formats.
 * Uses type guard to safely access the correct format.
 * @param diff - The diff object from the report
 * @returns The percent change, or 0 if not available
 */
function extractPercentChange(diff?: any): number {
  if (!diff) return 0;
  if (isV041Diff(diff)) {
    // v0.4.1: calculate from totalBefore/totalAfter
    if (diff.totalBefore === 0) return diff.totalAfter > 0 ? 100 : 0;
    return ((diff.totalAfter - diff.totalBefore) / diff.totalBefore) * 100;
  }
  // v0.4.0 format: percent_change
  if ('percent_change' in diff) {
    return diff.percent_change;
  }
  return 0;
}

/**
 * Percent change of the whole stack. The stack total can also include changed
 * resources repriced against the whole stack, which the plan diff leaves out,
 * so the change is measured on the stack totals, not the plan diff.
 */
function percentOfStackBefore(stackTotal: number, before: number): number {
  const change = stackTotal - before;
  if (before <= 0) return change > 0 ? 100 : 0;
  return (change / before) * 100;
}

function formatForecastDate(time: string): string {
  const match = time.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : time;
}

function formatForecastSection(
  forecast: ActionConfiguration['forecast'],
  currency: string,
): string {
  if (!forecast) {
    return '';
  }
  const fcCurrency = forecast.currency || currency;
  const symbol = getCurrencySymbol(fcCurrency);

  if (forecast.source === 'cli' && forecast.points && forecast.points.length > 0) {
    const modelNote = forecast.cliModel ? ` (${forecast.cliModel})` : '';
    const rows = forecast.points
      .map(
        (point, index) =>
          `| ${index} | ${formatForecastDate(point.time)} | ${symbol}${point.value.toFixed(2)} ${fcCurrency} |`,
      )
      .join('\n');

    let budgetLine = '';
    if (forecast.budget) {
      const budgetCurrency = forecast.budget.currency || fcCurrency;
      const budgetSymbol = getCurrencySymbol(budgetCurrency);
      const limit =
        typeof forecast.budget.limit === 'number'
          ? forecast.budget.limit
          : typeof forecast.budget.amount === 'number'
            ? forecast.budget.amount
            : undefined;
      if (limit !== undefined) {
        const exceededNote =
          forecast.budget.exceeded === true
            ? forecast.budget.exceededAt
              ? ` (exceeded at ${formatForecastDate(forecast.budget.exceededAt)})`
              : ' (exceeded)'
            : '';
        budgetLine = `\n\nBudget: ${budgetSymbol}${limit.toFixed(2)} ${budgetCurrency}${exceededNote}.`;
      }
    }

    const warningsBlock =
      forecast.warnings && forecast.warnings.length > 0
        ? `\n\n<details>\n<summary>Forecast warnings (${forecast.warnings.length})</summary>\n\n${forecast.warnings.map((w) => `- ${w}`).join('\n')}\n</details>`
        : '';

    return `

### Cost forecast

Source: \`finfocus cost forecast\`${modelNote}.

| Month | Date | Projected monthly |
| :--- | :--- | ---: |
${rows}${budgetLine}${warningsBlock}
`;
  }

  const reason = forecast.fallbackReason || 'finfocus < v0.4.5';
  const fallbackRows: string[] = [];
  for (let m = 0; m <= forecast.months; m++) {
    fallbackRows.push(`| ${m} | ${symbol}${forecast.projected.toFixed(2)} ${fcCurrency} |`);
  }

  return `

### Cost forecast

Source: held at the current total (${reason}).

| Month | Projected monthly |
| :--- | ---: |
${fallbackRows.join('\n')}
`;
}

function formatRecommendationsSection(recommendationsReport?: RecommendationsReport): string {
  if (!recommendationsReport || recommendationsReport.recommendations.length === 0) {
    return '';
  }
  const totalSavings = calculateAchievableSavings(recommendationsReport.recommendations);
  const savingsSummary =
    totalSavings === undefined
      ? `${recommendationsReport.recommendations.length} recommendations (mixed currencies)`
      : `Save up to <strong>${totalSavings.toFixed(2)} ${recommendationsReport.summary.currency}/mo</strong>`;
  const scored = recommendationsReport.recommendations.some((rec) => rec.scores);
  const recRows = recommendationsReport.recommendations
    .map((rec) => {
      const name = rec.resource_id.split('::').pop() || rec.resource_id;
      const savings =
        rec.estimated_savings === undefined
          ? '—'
          : `${rec.estimated_savings.toFixed(2)} ${rec.currency}`;
      if (!scored) {
        return `| ${name} | ${rec.description} | ${savings} |`;
      }
      const risk = formatScore(rec.scores?.risk);
      const review = rec.scores?.needs_review ? ' review' : '';
      const worth = formatScore(rec.scores?.worth_acting);
      return `| ${name} | ${rec.description} | ${savings} | ${risk}${review} | ${worth} |`;
    })
    .join('\n');

  const header = scored
    ? `| Resource | Recommendation | Savings | Risk | Worth acting |
| :--- | :--- | ---: | ---: | ---: |`
    : `| Resource | Recommendation | Savings |
| :--- | :--- | ---: |`;

  const scoring = recommendationsReport.scoring;
  const scoringNote = scoring
    ? `\n\nScoring${scoring.scorer ? ` (${scoring.scorer})` : ''}: scored ${scoring.scored} of ${scoring.requested}. Scores rank work for review; they do not dismiss a recommendation.` +
      (scoring.warnings && scoring.warnings.length > 0
        ? ` Warnings: ${scoring.warnings.join('; ')}.`
        : '')
    : '';

  return `

<details open>
<summary><strong>💡 Optimization Opportunities</strong> — ${savingsSummary}</summary>

${header}
${recRows}
${scoringNote}

</details>
`;
}

function formatScore(value: number | undefined): string {
  return typeof value === 'number' ? value.toFixed(2) : '—';
}

function formatDeclineSection(report: FinfocusReport): string {
  const declines = collectDeclineNotes(report);
  if (declines.length === 0) {
    return '';
  }
  const rows = declines
    .slice(0, 20)
    .map((decline) => {
      const resourceId = decline.resourceId.split('::').pop() || decline.resourceId;
      return `| ${decline.resourceType} | ${resourceId} | ${decline.note} |`;
    })
    .join('\n');
  const more = declines.length > 20 ? `\n\nand ${declines.length - 20} more` : '';
  return `

<details>
<summary><strong>Plugin declines</strong> (${declines.length})</summary>

| Type | Resource | Reason |
| :--- | :--- | :--- |
${rows}${more}

*A plugin Supports() call declined the resource. The note is why it was not priced.*

</details>
`;
}

function formatClusterSection(report: ClusterReport): string {
  const currency = report.currency || 'USD';
  const rows = report.groups
    .map((group) => {
      const notes = group.notes && group.notes.length > 0 ? group.notes.join('; ') : '';
      return `| ${group.key} | ${group.cpu_cost.toFixed(2)} | ${group.mem_cost.toFixed(2)} | ${group.total_cost.toFixed(2)} ${currency} | ${notes} |`;
    })
    .join('\n');
  const idle =
    typeof report.idle === 'number'
      ? `\n\nIdle: ${report.idle.toFixed(2)} ${currency}`
      : '\n\nIdle omitted (namespace scoped).';
  const incomplete = report.incomplete ? '\n\nSome cluster resources could not be priced.' : '';
  const warnings =
    report.warnings && report.warnings.length > 0
      ? `\n\nWarnings: ${report.warnings.join('; ')}`
      : '';
  return `

<details>
<summary><strong>Cluster costs</strong> — ${report.total.toFixed(2)} ${currency}/mo by ${report.group_by}</summary>

| Group | CPU | Memory | Total | Notes |
| :--- | ---: | ---: | ---: | :--- |
${rows}${idle}${incomplete}${warnings}

</details>
`;
}

function formatStateOnlySection(report: StateOnlyReport): string {
  const summary = report.summary;
  const currency = summary.currency || 'USD';
  return `

<details>
<summary><strong>State-only overview</strong> — pulumi preview was not run</summary>

| Metric | Value |
| :--- | ---: |
| **Projected monthly** | ${summary.projectedMonthly.toFixed(2)} ${currency} |
| **Actual month-to-date** | ${summary.totalActualMTD.toFixed(2)} ${currency} |
| **Projected delta** | ${summary.projectedDelta.toFixed(2)} ${currency} |
| **Potential savings** | ${summary.potentialSavings.toFixed(2)} ${currency} |

*From \`finfocus overview --state-only\`. Pending changes are not included.*

</details>
`;
}

/**
 * Format the unpriced resources section when resources could not be priced.
 * Renders a table showing resource type, resource ID (short form), plugin name, and error message.
 * Includes a note that these resources are NOT included in the total cost.
 *
 * @param errors - Array of FinfocusReportError entries, or null/empty
 * @returns Markdown string with the unpriced resources section, or empty string if no errors
 */
function formatUnpricedResourcesSection(errors?: FinfocusReportError[] | null): string {
  if (!errors || errors.length === 0) {
    return '';
  }

  const displayErrors = errors.slice(0, 20);
  const truncated = errors.length > 20 ? errors.length - 20 : 0;

  const errorRows = displayErrors
    .map((err) => {
      const resourceIdShort = err.resourceId.split('::').pop() || err.resourceId;
      return `| ${err.resourceType} | ${resourceIdShort} | ${err.pluginName} | ${err.message} |`;
    })
    .join('\n');

  const truncatedNote = truncated > 0 ? `\nand ${truncated} more` : '';

  return `
<details>
<summary><strong>⚠️ Resources Not Priced</strong> (${errors.length} ${errors.length === 1 ? 'resource' : 'resources'})</summary>

| Type | Resource | Plugin | Reason |
| :--- | :--- | :--- | :--- |
${errorRows}${truncatedNote}

*These resources could not be priced and are not included in the cost total above.*

</details>`;
}

/**
 * Format the Cost Anomalies section from `finfocus cost anomalies --output json`.
 * Keeps "no anomalies among N resources" distinct from "not run".
 */
export function formatAnomaliesSection(report?: AnomalyReport, maxRows?: number): string {
  if (!report) {
    return '';
  }

  const considered = report.considered;
  const resourceLabel = considered === 1 ? 'resource' : 'resources';
  const footnote =
    '*Thresholds are set by finfocus (10% run-rate drift; robust z-score 3.5 over at least 14 days).*';

  if (report.anomalies.length === 0) {
    return `

<details>
<summary><strong>🚨 Cost Anomalies</strong> (none among ${considered} ${resourceLabel})</summary>

No anomalies among ${considered} ${resourceLabel}.

${footnote}

</details>
`;
  }

  const limit = maxRows === 0 ? report.anomalies.length : (maxRows ?? 10);
  const displayRows = report.anomalies.slice(0, limit);
  const truncated = report.anomalies.length > limit ? report.anomalies.length - limit : 0;

  const rows = displayRows
    .map((row) => {
      const cell = markdownTableCell;
      const resourceShort = cell(row.resource.split('::').pop() || row.resource);
      const driftPercent =
        row.method === 'robust-median' && row.baseline === 0
          ? 'n/a'
          : typeof row.percentDrift === 'number'
            ? `${row.percentDrift >= 0 ? '+' : ''}${row.percentDrift.toFixed(1)}%`
            : 'n/a';
      return (
        `| ${resourceShort} | ${cell(row.type)} | ${cell(row.method)} | ` +
        `${row.baseline.toFixed(2)} | ${row.observed.toFixed(2)} | ` +
        `${row.deviation.toFixed(2)} | ${driftPercent} | ${cell(row.currency)} | ${cell(row.period)} |`
      );
    })
    .join('\n');

  const truncatedNote = truncated > 0 ? `\n\nand ${truncated} more` : '';

  return `

<details>
<summary><strong>🚨 Cost Anomalies</strong> (${report.anomalies.length} found among ${considered} ${resourceLabel})</summary>

| Resource | Type | Method | Baseline | Observed | Deviation | Drift % | Currency | Period |
| :--- | :--- | :--- | ---: | ---: | ---: | ---: | :--- | :--- |
${rows}${truncatedNote}

${footnote}

</details>
`;
}

/**
 * Assembles a markdown-formatted cloud cost comment combining cost, resource, budget, recommendation, actuals, anomalies, and sustainability data.
 *
 * @param report - Primary finfocus report containing summary, resources, diffs, and provider breakdown
 * @param config - Optional action configuration that controls formatting and which sections to show
 * @param sections - Optional report sections to render inside the comment body
 * @returns A markdown string containing the assembled comment body.
 */
export function formatCommentBody(
  report: FinfocusReport,
  config?: ActionConfiguration,
  sections?: CommentSections,
  prefix = '',
): string {
  const {
    recommendations: recommendationsReport,
    actualCosts: actualCostReport,
    sustainability: sustainabilityReport,
    budget: budgetStatus,
    estimate: estimateReport,
    cluster: clusterReport,
    stateOnly: stateOnlyReport,
    anomalies: anomalyReport,
    bypassBanner,
  } = sections ?? {};
  const totals = monthlyTotals(report);
  const currency = totals.currency;
  const totalMonthly = totals.displayed;
  const total = totalMonthly.toFixed(2);

  const monthlyCostChange = extractMonthlyCostChange(report.diff);
  const percentChange =
    totals.stack === undefined || totals.stackBefore === undefined
      ? extractPercentChange(report.diff)
      : percentOfStackBefore(totals.stack, totals.stackBefore);
  const diff = monthlyCostChange.toFixed(2);
  const percent = percentChange.toFixed(2);

  let diffText = `${diff} ${currency}`;
  if (report.diff) {
    if (monthlyCostChange > 0) {
      diffText = `📈 +${diffText}`;
    } else if (monthlyCostChange < 0) {
      diffText = `📉 ${diffText}`;
    }
    const beforeNote = unpricedBeforeNote(unpricedBeforeCounts(report));
    if (beforeNote) {
      diffText = `${diffText} (${beforeNote})`;
    }
  }

  const resources = report.resources ?? report.summary?.resources ?? [];
  let lifecycleResources = resources;
  let resourceTable = '';
  let providerBreakdown = '';
  const isDetailed = config?.detailedComment === true;

  if (config && usesDisplayControls(config)) {
    const displayed = formatDisplaySections(report, config, currency);
    lifecycleResources = displayed.filteredResources;
    resourceTable = displayed.resourceTable;
    providerBreakdown = displayed.groupTable;
  } else {
    if (resources.length > 0) {
      const sortedResources = [...resources].sort((a, b) => b.monthly - a.monthly);

      if (isDetailed) {
        // Detailed view: All resources with notes and breakdown
        const resourceRows = sortedResources
          .map((r) => {
            const name = r.resourceId.split('::').pop() || r.resourceId;
            const notes = r.notes ? `<br/>*${r.notes}*` : '';
            return `| ${name} | ${r.resourceType} | ${r.monthly.toFixed(2)} ${currency} | ${notes} |`;
          })
          .join('\n');

        resourceTable = `

<details>
<summary><strong>📋 Full Resource Breakdown</strong> (${sortedResources.length} resources)</summary>

| Resource | Type | Monthly Cost | Notes |
| :--- | :--- | ---: | :--- |
${resourceRows}

</details>
`;
      } else if (resources.length <= 20) {
        // Standard view: Top resources in collapsible section
        const topResources = sortedResources.filter((r) => r.monthly > 0).slice(0, 10);
        const resourceRows = topResources
          .map((r) => {
            const name = r.resourceId.split('::').pop() || r.resourceId;
            return `| ${name} | ${r.resourceType} | ${r.monthly.toFixed(2)} ${currency} |`;
          })
          .join('\n');

        if (resourceRows) {
          resourceTable = `

<details>
<summary><strong>📊 Top Resources</strong> (${topResources.length} of ${resources.length})</summary>

| Resource | Type | Monthly Cost |
| :--- | :--- | ---: |
${resourceRows}

</details>
`;
        }
      }
    }

    // Build provider breakdown only if multiple providers
    if (report.summary?.byProvider && Object.keys(report.summary.byProvider).length > 1) {
      const providerRows = Object.entries(report.summary.byProvider)
        .filter(([, cost]) => cost > 0)
        .sort(([, a], [, b]) => b - a)
        .map(([provider, cost]) => `| ${provider} | ${cost.toFixed(2)} ${currency} |`)
        .join('\n');

      if (providerRows) {
        providerBreakdown = `

<details>
<summary><strong>☁️ Cost by Provider</strong></summary>

| Provider | Monthly Cost |
| :--- | ---: |
${providerRows}

</details>
`;
      }
    }
  }

  // Build Actual Cost Section
  let actualCostSection = '';
  let actualCostRow = '';

  if (actualCostReport && actualCostReport.total > 0) {
    const actualTotal = actualCostReport.total.toFixed(2);
    actualCostRow = `| **Actual (${config?.actualCostsPeriod || '7d'})** | ${actualTotal} ${actualCostReport.currency} |`;

    // Actual Costs Breakdown Table (collapsible)
    if (actualCostReport.items.length > 0) {
      const actualRows = actualCostReport.items
        .sort((a, b) => b.cost - a.cost)
        .map((item) => `| ${item.name} | ${item.cost.toFixed(2)} ${item.currency} |`)
        .join('\n');

      actualCostSection = `

<details>
<summary><strong>💵 Actual Costs</strong> (${actualCostReport.startDate} to ${actualCostReport.endDate})</summary>

| ${config?.actualCostsGroupBy || 'Provider'} | Cost |
| :--- | ---: |
| **Total** | **${actualTotal} ${actualCostReport.currency}** |
${actualRows}

</details>
`;
    }
  }

  const detailNote = isDetailed ? '\n*Detailed breakdown enabled*' : '';

  const recommendationsSection = formatRecommendationsSection(recommendationsReport);
  const supportLifecycleSection = formatSupportLifecycleSection(
    lifecycleResources,
    config?.lifecycleWarningDays,
  );

  const sustainabilitySection = sustainabilityReport
    ? formatSustainabilitySection(sustainabilityReport, config, report)
    : '';

  const forecastSection = formatForecastSection(config?.forecast, currency);

  const estimateSection = estimateReport ? formatEstimateSection(estimateReport) : '';

  const unpricedResourcesSection = formatUnpricedResourcesSection(totals.errors);
  const declineSection = formatDeclineSection(report);
  const clusterSection = clusterReport ? formatClusterSection(clusterReport) : '';
  const stateOnlySection = stateOnlyReport ? formatStateOnlySection(stateOnlyReport) : '';
  const anomaliesSection = formatAnomaliesSection(anomalyReport, config?.maxResourcesDisplayed);

  const planTotal = `${totals.plan.toFixed(2)} ${currency}`;
  const stackDiffers = totals.stack !== undefined && totals.plan !== totals.stack;
  // Budget exit codes from finfocus use the plan total, not the stack total.
  const gateNote =
    config?.failOnBudgetBreach && config.budgetScope !== 'stack' && stackDiffers
      ? `\`fail-on-budget-breach\` checks the changed resources (${planTotal}), not the whole stack.`
      : undefined;
  // Basic budget status section (local math; finfocus has no budget status command)
  const budgetSection = formatBudgetSection(budgetStatus, gateNote);
  const changedRow = totals.stack !== undefined ? `| **Changed Resources** | ${planTotal} |\n` : '';
  const stackCount =
    totals.stackResources !== undefined ? ` (${totals.stackResources} resources)` : '';
  const stackNote =
    totals.stack !== undefined
      ? `\nProjected Monthly is the whole stack${stackCount}, unchanged deployed resources included. Changed Resources and Cost Diff cover what this change touches.\n`
      : '';

  // Calculate percent used for dashboard from budget status
  const percentUsed = budgetStatus?.percentUsed;

  // Calculate achievable savings for dashboard (max per resource+action_type group)
  // This avoids inflating the total by summing mutually exclusive options
  const achievableSavings =
    calculateAchievableSavings(recommendationsReport?.recommendations) || undefined;

  // Build dashboard summary row
  const dashboardSummary = formatDashboardSummary(
    totalMonthly,
    currency,
    percentUsed,
    achievableSavings,
  );

  const bypassSection = bypassBanner ? `${bypassBanner}\n\n` : '';

  const beforeLifecycle = `${prefix}## Cloud Cost Estimate

${bypassSection}${dashboardSummary}
${budgetSection}
<details>
<summary><strong>📈 Cost Details</strong></summary>

| Metric | Value |
| :--- | ---: |
| **Projected Monthly** | ${total} ${currency} |
${changedRow}${actualCostRow ? actualCostRow + '\n' : ''}| **Cost Diff** | ${diffText} |
| **% Change** | ${percent}% |
${stackNote}
</details>
${resourceTable}${providerBreakdown}${actualCostSection}${anomaliesSection}${unpricedResourcesSection}${declineSection}${clusterSection}${stateOnlySection}${recommendationsSection}`;
  const afterLifecycle = `${estimateSection}${forecastSection}${sustainabilitySection}${detailNote}

---
<sub>Estimates by [finfocus](https://github.com/rshade/finfocus)</sub>
`;
  // Keep the existing report intact if the optional table would exceed GitHub's limit.
  const fits =
    beforeLifecycle.length + supportLifecycleSection.length + afterLifecycle.length <= 65_536;
  return beforeLifecycle + (fits ? supportLifecycleSection : '') + afterLifecycle;
}

/**
 * Renders a scheduled/push/workflow_dispatch cost drift report from the current
 * run's sections and metadata. Omits PR-only diff / "Monthly change" rows and
 * never reads anything from a previous issue body.
 */
export function formatDriftReport(
  sections: CommentSections,
  meta: DriftReportMeta,
  report?: FinfocusReport,
  config?: ActionConfiguration,
): string {
  const {
    recommendations: recommendationsReport,
    actualCosts: actualCostReport,
    sustainability: sustainabilityReport,
    budget: budgetStatus,
    stateOnly: stateOnlyReport,
    anomalies: anomalyReport,
  } = sections;

  const metaLines: string[] = [`- **Key:** \`${meta.key}\``];
  if (meta.stack) {
    metaLines.push(`- **Stack:** \`${meta.stack}\``);
  }
  if (meta.sha) {
    metaLines.push(`- **Commit:** \`${meta.sha}\``);
  }
  if (meta.runUrl) {
    metaLines.push(`- **Run:** [View workflow run](${meta.runUrl})`);
  }
  metaLines.push(`- **Run time:** ${meta.runTime}`);

  const totals = report ? monthlyTotals(report) : undefined;
  const currency = stateOnlyReport?.summary.currency || totals?.currency || 'USD';
  const projectedMonthly = stateOnlyReport?.summary.projectedMonthly ?? totals?.displayed;

  const summaryRows: string[] = [];
  if (projectedMonthly !== undefined) {
    summaryRows.push(`| **Projected Monthly** | ${projectedMonthly.toFixed(2)} ${currency} |`);
  }
  if (actualCostReport) {
    summaryRows.push(
      `| **Actual (${config?.actualCostsPeriod || '7d'})** | ${actualCostReport.total.toFixed(2)} ${actualCostReport.currency} |`,
    );
  } else if (stateOnlyReport) {
    summaryRows.push(
      `| **Actual month-to-date** | ${stateOnlyReport.summary.totalActualMTD.toFixed(2)} ${currency} |`,
    );
  }

  const summaryTable =
    summaryRows.length > 0
      ? `\n\n| Metric | Value |\n| :--- | ---: |\n${summaryRows.join('\n')}\n`
      : '';

  let resourceTable = '';
  if (report) {
    const resources = report.resources ?? report.summary?.resources ?? [];
    if (resources.length > 0) {
      const sortedResources = [...resources].sort((a, b) => b.monthly - a.monthly);
      const isDetailed = config?.detailedComment === true;
      if (isDetailed) {
        const resourceRows = sortedResources
          .map((r) => {
            const name = r.resourceId.split('::').pop() || r.resourceId;
            const notes = r.notes ? `<br/>*${r.notes}*` : '';
            return `| ${name} | ${r.resourceType} | ${r.monthly.toFixed(2)} ${currency} | ${notes} |`;
          })
          .join('\n');
        resourceTable = `

<details>
<summary><strong>📋 Full Resource Breakdown</strong> (${sortedResources.length} resources)</summary>

| Resource | Type | Monthly Cost | Notes |
| :--- | :--- | ---: | :--- |
${resourceRows}

</details>
`;
      } else {
        const topResources = sortedResources.filter((r) => r.monthly > 0).slice(0, 10);
        if (topResources.length > 0) {
          const resourceRows = topResources
            .map((r) => {
              const name = r.resourceId.split('::').pop() || r.resourceId;
              return `| ${name} | ${r.resourceType} | ${r.monthly.toFixed(2)} ${currency} |`;
            })
            .join('\n');
          resourceTable = `

<details>
<summary><strong>📊 Top Resources</strong> (${topResources.length} of ${resources.length})</summary>

| Resource | Type | Monthly Cost |
| :--- | :--- | ---: |
${resourceRows}

</details>
`;
        }
      }
    }
  }

  let actualCostSection = '';
  if (actualCostReport && actualCostReport.items.length > 0) {
    const actualRows = [...actualCostReport.items]
      .sort((a, b) => b.cost - a.cost)
      .map((item) => `| ${item.name} | ${item.cost.toFixed(2)} ${item.currency} |`)
      .join('\n');
    actualCostSection = `

<details>
<summary><strong>💵 Actual Costs</strong> (${actualCostReport.startDate} to ${actualCostReport.endDate})</summary>

| ${config?.actualCostsGroupBy || 'Provider'} | Cost |
| :--- | ---: |
| **Total** | **${actualCostReport.total.toFixed(2)} ${actualCostReport.currency}** |
${actualRows}

</details>
`;
  }

  const anomaliesSection = meta.anomaliesUnavailableReason
    ? `\n\n### Cost Anomalies\n\n${meta.anomaliesUnavailableReason}\n`
    : formatAnomaliesSection(anomalyReport, config?.maxResourcesDisplayed);

  const budgetSection = formatBudgetSection(budgetStatus);
  const unpricedResourcesSection = totals ? formatUnpricedResourcesSection(totals.errors) : '';
  const stateOnlySection = stateOnlyReport ? formatStateOnlySection(stateOnlyReport) : '';
  const recommendationsSection = formatRecommendationsSection(recommendationsReport);
  const sustainabilitySection = sustainabilityReport
    ? formatSustainabilitySection(sustainabilityReport, config, report)
    : '';

  return `## Scheduled Cost Drift Report

${metaLines.join('\n')}${summaryTable}${budgetSection}${resourceTable}${actualCostSection}${anomaliesSection}${unpricedResourcesSection}${stateOnlySection}${recommendationsSection}${sustainabilitySection}

---
<sub>Estimates by [finfocus](https://github.com/rshade/finfocus)</sub>
`;
}
