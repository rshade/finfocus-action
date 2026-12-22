import * as core from '@actions/core';
import * as github from '@actions/github';
import * as fs from 'fs';
import * as os from 'os';
import {
  ActionConfiguration,
  RecommendationsReport,
  ActualCostReport,
  SustainabilityReport,
  EstimateReport,
  ClusterReport,
  StateOnlyReport,
  AnomalyReport,
  CommentSections,
  BudgetStatus,
  GateFailure,
  isV041Diff,
} from './types.js';
import {
  formatBypassBanner,
  formatBypassWarning,
  parseBypassMinPermission,
  verifyBypassLabel,
} from './bypass.js';
import { reportFromStateOnly } from './v04.js';
import { readVendorBudgets, vendorBudgetStatuses } from './vendor-budgets.js';
import {
  Installer,
  getFinfocusVersion,
  inputVersionError,
  isAtLeastVersion,
  supportsForecastCommand,
  supportsForecastStateFlag,
  versionedInputsInUse,
} from './install.js';
import { ANOMALIES_MIN_VERSION, stackFromState } from './anomalies.js';
import { runCostPush, validateCostPushInputs } from './cost-push.js';
import {
  actualCostsSkipReason,
  dismissalPlanPath,
  prepareProjectedInput,
} from './projected-input.js';
import { forecastedAlertWarning, parseBudgetAlerts } from './budget-alerts.js';
import { scoringWarnings } from './scoring.js';
import { PluginManager } from './plugins.js';
import { Analyzer, sumCarbonFootprint } from './analyze.js';
import { writeReportJson, writeReportNdjson } from './report-output.js';
import { parseLifecycleWarningDays } from './lifecycle.js';
import { extractForecastSeries, parseForecastGrowthRate, projectMonthlyCost } from './forecast.js';
import { carbonOutputs, monthlyTotals, totalOutputs } from './totals.js';
import { calculateAchievableSavings, formatDriftReport } from './formatter.js';
import { Commenter, parseCommentTag } from './comment.js';
import { writeStepSummary } from './summary.js';
import {
  IssueReporter,
  buildDriftReportMeta,
  isPullRequestEvent,
  resolveDriftReportKey,
} from './report-issue.js';
import {
  activeGuardrails,
  GuardrailError,
  GuardrailInputs,
  guardrailsUnchecked,
  readBehaviorOnError,
  reportRunError,
} from './errors.js';
import { ConfigManager, parseBudgetScope, validateBudgetScope } from './config.js';
import {
  annotateReportForComment,
  parseGroupBy,
  parseMaxResourcesDisplayed,
  parseMinCostThreshold,
  parseResourceFilters,
  parseSortBy,
} from './display.js';

function parseBoolean(value: string, defaultValue: boolean): boolean {
  if (!value || value.trim() === '') return defaultValue;
  const normalized = value.toLowerCase().trim();
  return normalized === 'true' || normalized === 'yes' || normalized === '1';
}

function parseForecastMonths(value: string): number {
  if (!value || value.trim() === '') return 3;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 12) {
    core.warning(`forecast-months "${value}" is not an integer from 1 to 12. Using 3.`);
    return 3;
  }
  return parsed;
}

function readLifecycleWarningDays(value: string): number {
  const { days, warning } = parseLifecycleWarningDays(value);
  if (warning) core.warning(warning);
  return days;
}

function parseGrowthModel(value: string): 'linear' | 'exponential' | 'average' {
  if (value === 'exponential' || value === 'average' || value === 'linear' || value === '') {
    return value === '' ? 'linear' : value;
  }
  core.warning(`growth-model "${value}" is not linear, exponential, or average. Using linear.`);
  return 'linear';
}

function logEnvironment(): void {
  core.info('=== Environment Diagnostics ===');
  core.info(`Node version: ${process.version}`);
  core.info(`Platform: ${process.platform}`);
  core.info(`Architecture: ${process.arch}`);
  core.info(`CWD: ${process.cwd()}`);
  core.info(`HOME: ${process.env.HOME || process.env.USERPROFILE || 'unknown'}`);
  core.info(`PATH: ${process.env.PATH?.split(':').slice(0, 5).join(':') || 'unknown'}...`);

  const relevantEnvVars = Object.keys(process.env)
    .filter((k) => k.startsWith('INPUT_') || k.startsWith('GITHUB_') || k.startsWith('RUNNER_'))
    .sort();

  core.info('=== Relevant Environment Variables ===');
  for (const key of relevantEnvVars) {
    const value = process.env[key];
    if (key.includes('TOKEN') || key.includes('SECRET')) {
      core.info(`  ${key}: [REDACTED]`);
    } else {
      core.info(`  ${key}: ${value}`);
    }
  }
}

function logInputs(): void {
  core.info('=== Action Inputs (raw) ===');
  const inputs = [
    'pulumi_plan_json',
    'terraform_plan_json',
    'push_costs',
    'push_dry_run',
    'pulumi_stack',
    'pulumi_project_dir',
    'terraform_state',
    'github_token',
    'finfocus_version',
    'install_plugins',
    'behavior_on_error',
    'post_comment',
    'comment_tag',
    'fail_on_cost_increase',
    'analyzer_mode',
    'detailed_comment',
    'include_recommendations',
    'debug',
    'include_actual_costs',
    'actual_costs_period',
    'pulumi_state_json',
    'actual_costs_group_by',
  ];

  for (const input of inputs) {
    const value = core.getInput(input);
    if (input === 'github_token') {
      core.info(`  ${input}: ${value ? '[PROVIDED]' : '[EMPTY]'}`);
    } else {
      core.info(`  ${input}: "${value}"`);
    }
  }
}

function logAnalyzerOutput(): void {
  const logPath = '/tmp/finfocus-analyzer.log';
  if (fs.existsSync(logPath)) {
    core.startGroup('🔍 Finfocus Analyzer Logs');
    try {
      const logs = fs.readFileSync(logPath, 'utf8');
      core.info(logs);
    } catch (err) {
      core.info(`Failed to read analyzer logs: ${err}`);
    }
    core.endGroup();
  }
}

/**
 * Orchestrates the GitHub Action: installs finfocus (and optional plugins), runs cost/sustainability/recommendation/actual-cost analyses, evaluates budget thresholds, enforces guardrails, sets action outputs, and optionally posts or updates a PR comment.
 *
 * This function reads action inputs to build its configuration, performs installation and analysis steps, emits outputs for costs, sustainability, recommendations, actuals and budget metrics, and applies configured guardrails that may cause the action to fail or warn depending on settings.
 *
 * @throws Error if configured guardrails fail (for example cost threshold or carbon increase checks) or other unrecoverable conditions occur.
 */
function setBudgetOutputs(status: BudgetStatus): void {
  core.setOutput('budget-spent', status.spent?.toString() || '0');
  core.setOutput('budget-remaining', status.remaining?.toString() || '0');
  core.setOutput('budget-percent-used', status.percentUsed?.toString() || '0');
}

async function run(): Promise<void> {
  const startTime = Date.now();
  let config: ActionConfiguration | undefined;
  let guardrails: GuardrailInputs | undefined;
  // Runs that stop before the gates still report valid values.
  core.setOutput('gate-failures', '[]');
  core.setOutput('gate-bypassed', 'false');
  core.setOutput('gate-bypass-actor', '');

  try {
    core.info('🚀 Starting finfocus-action');

    // Read before any input that can throw, so the error handler knows which
    // guardrails this run checks.
    const threshold = core.getInput('fail_on_cost_increase') || null;
    const failOnBudgetBreach = parseBoolean(core.getInput('fail_on_budget_breach'), false);
    const failOnCarbonIncrease = core.getInput('fail_on_carbon_increase') || null;
    const analyzerModeRaw = core.getInput('analyzer_mode');
    const analyzerMode = parseBoolean(analyzerModeRaw, false);
    const pushCosts = parseBoolean(core.getInput('push_costs'), false);
    const includeSustainabilityRaw = core.getInput('include_sustainability');
    const includeSustainability = parseBoolean(includeSustainabilityRaw, true);
    guardrails = activeGuardrails({
      threshold,
      failOnBudgetBreach,
      failOnCarbonIncrease,
      analyzerMode,
      pushCosts,
      includeSustainability,
    });

    // Parse config first to know if we are in debug mode
    const pulumiPlanJsonPath = core.getInput('pulumi_plan_json') || 'plan.json';
    const githubToken = core.getInput('github_token');
    const finfocusVersion = core.getInput('finfocus_version') || 'latest';
    const installPluginsRaw = core.getInput('install_plugins') || '';
    const installPlugins = installPluginsRaw
      .split(',')
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
    const behaviorOnError = readBehaviorOnError(core.getInput('behavior_on_error'));
    const postCommentRaw = core.getInput('post_comment');
    const postComment = parseBoolean(postCommentRaw, true);
    const commentTag = parseCommentTag(core.getInput('comment_tag'));
    const bypassLabel = (core.getInput('bypass_label') || '').trim();
    const bypassMinPermission = parseBypassMinPermission(core.getInput('bypass_min_permission'));
    const detailedCommentRaw = core.getInput('detailed_comment');
    const detailedComment = parseBoolean(detailedCommentRaw, false);
    const includeRecommendationsRaw = core.getInput('include_recommendations');
    const includeRecommendations = parseBoolean(includeRecommendationsRaw, true);
    const logLevel = core.getInput('log_level') || 'error';
    const debugRaw = core.getInput('debug');
    const debug = parseBoolean(debugRaw, false);

    const includeActualCostsRaw = core.getInput('include_actual_costs');
    const includeActualCosts = parseBoolean(includeActualCostsRaw, false);
    const includeAnomalies = parseBoolean(core.getInput('include_anomalies'), false);
    const anomalyDailyBackfill = parseBoolean(core.getInput('anomaly_daily_backfill'), false);
    const driftReport = parseBoolean(core.getInput('drift_report'), false);
    const driftReportKey = core.getInput('drift_report_key') || '';
    const driftReportLabel = core.getInput('drift_report_label') || 'finfocus-drift-report';
    const driftReportIssue = parseBoolean(core.getInput('drift_report_issue'), true);
    const actualCostsPeriod = core.getInput('actual_costs_period') || '7d';
    const pulumiStateJsonPath = core.getInput('pulumi_state_json') || '';
    const terraformStatePath = core.getInput('terraform_state') || '';
    const terraformPlanJsonPath = core.getInput('terraform_plan_json') || '';
    const pushDryRun = parseBoolean(core.getInput('push_dry_run'), false);
    const pulumiStack = core.getInput('pulumi_stack') || '';
    const pulumiProjectDir = core.getInput('pulumi_project_dir') || '';
    const actualCostsGroupBy = core.getInput('actual_costs_group_by') || 'provider';

    const utilizationRate = core.getInput('utilization_rate') || '1.0';
    const sustainabilityEquivalentsRaw = core.getInput('sustainability_equivalents');
    const sustainabilityEquivalents = parseBoolean(sustainabilityEquivalentsRaw, true);

    const budgetAmountRaw = core.getInput('budget_amount');
    const budgetAmount = budgetAmountRaw ? parseFloat(budgetAmountRaw) : undefined;
    const budgetCurrency = core.getInput('budget_currency') || 'USD';
    const budgetPeriod = core.getInput('budget_period') || 'monthly';
    const budgetAlerts = core.getInput('budget_alerts') || '';
    const budgetScope = parseBudgetScope(core.getInput('budget_scope'));

    const estimateSpec = core.getInput('estimate_spec') || '';

    const includeClusterCosts = parseBoolean(core.getInput('include_cluster_costs'), false);
    const clusterGroupBy = core.getInput('cluster_group_by') || 'namespace';
    const clusterNamespace = core.getInput('cluster_namespace') || '';
    const clusterContext = core.getInput('cluster_context') || '';
    const clusterSelector = core.getInput('cluster_selector') || '';
    const enableJevScoring = parseBoolean(core.getInput('enable_jev_scoring'), false);
    const includeDismissedRecommendations = parseBoolean(
      core.getInput('include_dismissed_recommendations'),
      false,
    );
    const dismissRecommendations = core.getInput('dismiss_recommendations') || '';
    const snoozeRecommendations = core.getInput('snooze_recommendations') || '';
    const stateOnly = parseBoolean(core.getInput('state_only'), false);
    const resourceFilters = parseResourceFilters(core.getInput('resource_filter'));
    const groupBy = parseGroupBy(core.getInput('group_by'));
    const minCostThreshold = parseMinCostThreshold(core.getInput('min_cost_threshold'));
    const maxResourcesDisplayed = parseMaxResourcesDisplayed(
      core.getInput('max_resources_displayed'),
    );
    const showOnlyChanges = parseBoolean(core.getInput('show_only_changes'), false);
    const sortBy = parseSortBy(core.getInput('sort_by'));
    const generateArtifact = parseBoolean(core.getInput('generate_artifact'), false);
    const artifactName = core.getInput('artifact_name') || 'cost-report';
    const outputFormatInput = core.getInput('output_format') || 'json';
    const outputFormat = outputFormatInput === 'ndjson' ? 'ndjson' : 'json';
    const includeForecast = parseBoolean(core.getInput('include_forecast'), false);
    const forecastMonths = parseForecastMonths(core.getInput('forecast_months'));
    const lifecycleWarningDays = readLifecycleWarningDays(core.getInput('lifecycle_warning_days'));
    const forecastGrowthRate = parseForecastGrowthRate(core.getInput('forecast_growth_rate'));
    const growthModelRaw = core.getInput('growth_model');
    if (growthModelRaw && growthModelRaw.trim() !== '' && growthModelRaw.trim() !== 'linear') {
      core.warning('growth-model is deprecated and ignored; set forecast-growth-rate.');
    }
    const growthModel = parseGrowthModel(growthModelRaw);
    if (outputFormatInput !== 'json' && outputFormatInput !== 'ndjson') {
      core.warning(`output-format "${outputFormatInput}" is not json or ndjson. Using json.`);
    }

    config = {
      pulumiPlanJsonPath,
      githubToken,
      finfocusVersion,
      installPlugins,
      behaviorOnError,
      postComment,
      commentTag,
      threshold,
      failOnBudgetBreach,
      bypassLabel,
      bypassMinPermission,
      analyzerMode,
      detailedComment,
      includeRecommendations,
      logLevel,
      debug,
      includeActualCosts,
      includeAnomalies,
      anomalyDailyBackfill,
      driftReport,
      driftReportKey,
      driftReportLabel,
      driftReportIssue,
      actualCostsPeriod,
      pulumiStateJsonPath,
      terraformStatePath,
      terraformPlanJsonPath,
      pushCosts,
      pushDryRun,
      pulumiStack,
      pulumiProjectDir,
      actualCostsGroupBy,
      includeSustainability,
      utilizationRate,
      sustainabilityEquivalents,
      failOnCarbonIncrease,
      budgetAmount,
      budgetCurrency,
      budgetPeriod,
      budgetAlerts,
      budgetScope,
      estimateSpec,
      includeClusterCosts,
      clusterGroupBy,
      clusterNamespace,
      clusterContext,
      clusterSelector,
      enableJevScoring,
      includeDismissedRecommendations,
      dismissRecommendations,
      snoozeRecommendations,
      stateOnly,
      resourceFilters,
      groupBy,
      minCostThreshold,
      maxResourcesDisplayed,
      showOnlyChanges,
      sortBy,
      generateArtifact,
      artifactName,
      outputFormat,
      includeForecast,
      forecastMonths,
      forecastGrowthRate,
      growthModel,
      lifecycleWarningDays,
    };

    if (config.debug) {
      core.info(`Timestamp: ${new Date().toISOString()}`);
      logEnvironment();
      logInputs();
      core.info('=== Parsing Configuration ===');
      core.info(`  pulumi-plan-json resolved to: "${pulumiPlanJsonPath}"`);
      core.info(`  github-token: ${githubToken ? '[PROVIDED]' : '[EMPTY]'}`);
      core.info(`  finfocus-version resolved to: "${finfocusVersion}"`);
      core.info(`  install-plugins raw: "${installPluginsRaw}"`);
      core.info(`  install-plugins parsed: [${installPlugins.map((p) => `"${p}"`).join(', ')}]`);
      core.info(`  behavior-on-error: "${behaviorOnError}"`);
      core.info(`  post-comment raw: "${postCommentRaw}" -> parsed: ${postComment}`);
      core.info(`  comment-tag: "${commentTag ?? ''}"`);
      core.info(`  fail-on-cost-increase: "${threshold}"`);
      core.info(`  fail-on-budget-breach: ${failOnBudgetBreach}`);
      core.info(`  budget-scope: "${budgetScope}"`);
      core.info(`  analyzer-mode raw: "${analyzerModeRaw}" -> parsed: ${analyzerMode}`);
      core.info(`  detailed-comment raw: "${detailedCommentRaw}" -> parsed: ${detailedComment}`);
      core.info(
        `  include-recommendations raw: "${includeRecommendationsRaw}" -> parsed: ${includeRecommendations}`,
      );
      core.info(`  log-level: "${logLevel}"`);
      core.info(`  debug raw: "${debugRaw}" -> parsed: ${debug}`);
      core.info(
        `  include-actual-costs raw: "${includeActualCostsRaw}" -> parsed: ${includeActualCosts}`,
      );
      core.info(`  actual-costs-period: "${actualCostsPeriod}"`);
      core.info(`  pulumi-state-json: "${pulumiStateJsonPath}"`);
      core.info(`  actual-costs-group-by: "${actualCostsGroupBy}"`);
      core.info(
        `  include-sustainability raw: "${includeSustainabilityRaw}" -> parsed: ${includeSustainability}`,
      );
      core.info(`  utilization-rate: "${utilizationRate}"`);
      core.info(
        `  sustainability-equivalents raw: "${sustainabilityEquivalentsRaw}" -> parsed: ${sustainabilityEquivalents}`,
      );
      core.info(`  fail-on-carbon-increase: "${failOnCarbonIncrease}"`);
    }

    if (config.debug) {
      core.info('=== Checking Plan File ===');
      if (fs.existsSync(config.pulumiPlanJsonPath)) {
        const stats = fs.statSync(config.pulumiPlanJsonPath);
        core.info(`  Plan file exists: ${config.pulumiPlanJsonPath}`);
        core.info(`  Plan file size: ${stats.size} bytes`);

        if (stats.size === 0) {
          core.warning('  Plan file is EMPTY!');
        }
      } else {
        core.warning(`  Plan file NOT FOUND: ${config.pulumiPlanJsonPath}`);
        core.info(`  Current directory contents:`);
        const files = fs.readdirSync('.');
        for (const file of files) {
          const stat = fs.statSync(file);
          core.info(`    ${file} (${stat.isDirectory() ? 'dir' : stat.size + ' bytes'})`);
        }
      }
    }

    validateBudgetScope(config);
    const driftReportActive =
      Boolean(config.driftReport) &&
      !isPullRequestEvent(github.context.eventName, github.context.payload);
    if (config.driftReport && !driftReportActive) {
      core.info('drift-report is ignored on pull request events.');
    }
    if (driftReportActive) {
      if (!config.stateOnly) {
        throw new Error(
          'drift-report requires state-only: true and pulumi-state-json. Export the stack state with `pulumi stack export > state.json`.',
        );
      }
      if (!config.pulumiStateJsonPath || !fs.existsSync(config.pulumiStateJsonPath)) {
        throw new Error(
          `drift-report requires an existing pulumi-state-json file (got "${config.pulumiStateJsonPath || '(empty)'}"). Export the stack state with \`pulumi stack export > state.json\`.`,
        );
      }
      config.includeAnomalies = true;
    }
    const pushCheck = validateCostPushInputs(config);
    if (pushCheck.error) {
      throw new Error(pushCheck.error);
    }
    pushCheck.warnings.forEach((warning) => core.warning(warning));
    const prepared = prepareProjectedInput(config, fs.existsSync(config.pulumiPlanJsonPath));
    config.groupBy = prepared.groupBy;
    const projectedInput = prepared.input;

    const installer = new Installer();
    const pluginManager = new PluginManager();
    const analyzer = new Analyzer();
    const commenter = new Commenter(config.commentTag);

    core.info('');
    core.startGroup('📦 Installing finfocus');
    const installStartTime = Date.now();
    const binaryPath = await installer.install(config.finfocusVersion, config);
    if (config.debug) {
      core.info(`Installed finfocus at: ${binaryPath}`);
      core.info(`Installation took: ${Date.now() - installStartTime}ms`);
    }
    core.endGroup();

    let installedVersion: string | undefined;
    const versionedInputs = versionedInputsInUse(config);
    if (versionedInputs.length > 0) {
      installedVersion = await getFinfocusVersion();
      for (const input of versionedInputs) {
        const versionError = inputVersionError(input, installedVersion);
        if (versionError) {
          throw new Error(versionError);
        }
      }
    }

    if (config.installPlugins.length > 0) {
      core.info('');
      core.startGroup('🔌 Installing plugins');
      const pluginStartTime = Date.now();
      await pluginManager.installPlugins(config.installPlugins, config);
      if (config.debug) {
        core.info(`Plugin installation took: ${Date.now() - pluginStartTime}ms`);
      }
      core.endGroup();
    } else {
      if (config.debug) core.info('No plugins to install (install-plugins is empty)');
    }

    // Setup budget configuration if budget amount is provided
    const configManager = new ConfigManager();
    if (config.budgetAmount && config.budgetAmount > 0) {
      core.info('');
      core.startGroup('📊 Setting up budget configuration');
      await configManager.writeConfig(config);
      core.endGroup();
    }

    if (config.enableJevScoring) {
      core.info('');
      core.startGroup('🧮 Enabling recommendation scoring');
      const plugin = await configManager.writeScoringConfig(config);
      if (plugin) {
        const warnings = scoringWarnings({
          plugin,
          installPlugins: config.installPlugins,
          env: process.env,
        });
        for (const warning of warnings) {
          core.warning(warning);
        }
      }
      core.endGroup();
    }

    if (config.analyzerMode) {
      core.info('');
      core.startGroup('🔍 Setting up Analyzer Mode');
      await analyzer.setupAnalyzerMode(config);
      core.endGroup();
      core.info('✅ Analyzer mode configured. Run "pulumi preview" to see cost estimates.');
      if (config.debug) core.info(`Total execution time: ${Date.now() - startTime}ms`);
      return;
    }

    if (config.pushCosts) {
      core.info('');
      core.startGroup('☁️ Pushing deployed stack costs to Pulumi Cloud');
      try {
        await runCostPush(config);
      } finally {
        core.endGroup();
      }
      if (config.debug) core.info(`Total execution time: ${Date.now() - startTime}ms`);
      return;
    }

    let stateOnlyReport: StateOnlyReport | undefined;
    if (config.stateOnly) {
      core.info('');
      core.startGroup('📋 Running state-only overview');
      stateOnlyReport = await analyzer.runStateOnly(config);
      core.info(
        `📋 State-only projected monthly: ${stateOnlyReport.summary.projectedMonthly} ${stateOnlyReport.summary.currency}`,
      );
      core.setOutput(
        'state-projected-monthly',
        stateOnlyReport.summary.projectedMonthly.toString(),
      );
      core.endGroup();
    }

    const planFileExists = fs.existsSync(config.pulumiPlanJsonPath);
    const runProjected =
      projectedInput.kind !== 'pulumi-plan' || planFileExists || !config.stateOnly;

    core.info('');
    core.startGroup('💰 Running cost analysis');
    const analysisStartTime = Date.now();
    let report;
    if (runProjected) {
      report = await analyzer.runAnalysis(config.pulumiPlanJsonPath, config);
    } else if (stateOnlyReport) {
      core.info(
        'No Pulumi plan or Terraform state file is present. Using the state-only overview as the cost total.',
      );
      report = reportFromStateOnly(stateOnlyReport);
    } else {
      throw new Error('state-only did not produce an overview report.');
    }
    if (config.debug) {
      core.info(`Analysis took: ${Date.now() - analysisStartTime}ms`);
    }

    const totals = monthlyTotals(report);
    const totalMonthlyCost = totals.plan;
    const currency = totals.currency;

    if (config.debug) {
      const resourceCount = report.resources?.length ?? report.summary?.resources?.length ?? 0;
      core.info(`Analysis result summary:`);
      core.info(`  totalMonthly: ${totalMonthlyCost}`);
      core.info(
        `  stack: ${report.stack ? JSON.stringify({ ...report.stack, unchanged: undefined }) : 'null'}`,
      );
      core.info(`  currency: ${currency}`);
      core.info(`  resourceCount: ${resourceCount}`);
      if (report.summary?.byProvider) {
        core.info(`  byProvider: ${JSON.stringify(report.summary.byProvider)}`);
      }
      if (report.summary?.byService) {
        core.info(`  byService: ${JSON.stringify(report.summary.byService)}`);
      }
      core.info(`  diff: ${report.diff ? JSON.stringify(report.diff) : 'null'}`);
    }
    core.endGroup();

    for (const [name, value] of Object.entries(totalOutputs(totals))) {
      core.setOutput(name, value);
    }
    core.setOutput('currency', currency);
    if (config.includeForecast) {
      const months = config.forecastMonths ?? 3;
      const model = config.growthModel ?? 'linear';
      const version = (installedVersion ??= await getFinfocusVersion());
      const useFallback = (fallbackReason: string): void => {
        if (config!.forecastGrowthRate !== undefined) {
          core.warning(
            'forecast-growth-rate is ignored during fallback because the action does not apply growth rates per resource.',
          );
        }
        const projected = projectMonthlyCost(totals.displayed, 0, months, 'linear');
        config!.forecast = {
          source: 'fallback',
          months,
          model,
          growthRate: 0,
          projected,
          currency,
          fallbackReason,
        };
        core.setOutput('monthly-growth-rate', '0');
        core.setOutput('forecast-monthly', projected.toFixed(2));
        core.info(
          `Forecast holds ${projected.toFixed(2)} ${currency} for ${months} months (${fallbackReason}).`,
        );
      };

      if (!supportsForecastCommand(version)) {
        const reason = `finfocus v0.4.5 or later required (installed v${version.replace(/^v/, '')})`;
        core.warning(`cost forecast needs ${reason}. Holding the current monthly total.`);
        useFallback(reason);
      } else if (
        !config.terraformPlanJsonPath &&
        !planFileExists &&
        !config.terraformStatePath &&
        config.pulumiStateJsonPath &&
        !supportsForecastStateFlag(version)
      ) {
        const reason = `finfocus v0.5.4 or later required for --pulumi-state (installed v${version.replace(/^v/, '')})`;
        core.warning(`cost forecast skipped: ${reason}. Holding the current monthly total.`);
        useFallback(reason);
      } else if (config.terraformPlanJsonPath && !supportsForecastStateFlag(version)) {
        const reason = `finfocus v0.5.4 or later required for --terraform-plan (installed v${version.replace(/^v/, '')})`;
        core.warning(`cost forecast skipped: ${reason}. Holding the current monthly total.`);
        useFallback(reason);
      } else {
        try {
          const doc = await analyzer.runForecast(config.pulumiPlanJsonPath, config, version);
          const forecastSeries = extractForecastSeries(doc);
          if (!forecastSeries || forecastSeries.points.length === 0) {
            throw new Error('finfocus cost forecast JSON is missing the "forecast" series.');
          }
          const lastPoint = forecastSeries.points[forecastSeries.points.length - 1];
          const growthRate = config.forecastGrowthRate ?? 0;
          config.forecast = {
            source: 'cli',
            months: doc.months,
            model,
            growthRate,
            projected: lastPoint.value,
            currency: doc.currency || currency,
            points: forecastSeries.points,
            series: doc.series,
            warnings: doc.warnings,
            budget: doc.budget,
            cliModel: doc.model,
          };
          core.setOutput('monthly-growth-rate', String(growthRate));
          core.setOutput('forecast-monthly', lastPoint.value.toFixed(2));
          core.info(
            `Forecast from finfocus cost forecast: ${lastPoint.value.toFixed(2)} ${doc.currency || currency} at month ${doc.months} (growth rate ${growthRate}).`,
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          core.warning(
            `finfocus cost forecast failed (${message}). Falling back to the current monthly total.`,
          );
          // The message can hold raw CLI output, so it stays in the log and out of the comment.
          useFallback('finfocus cost forecast failed; see the action log');
        }
      }
    }
    const resourceCount = report.resources?.length ?? report.summary?.resources?.length ?? 0;
    core.setOutput('total-resources', resourceCount.toString());
    if (config.generateArtifact) {
      const directory = process.env.RUNNER_TEMP || os.tmpdir();
      const artifact = config.artifactName || 'cost-report';
      const reportPath = writeReportJson(report, directory, artifact);
      core.setOutput('report-json-path', reportPath);
      core.info(`Wrote cost report JSON to ${reportPath}`);
      if (config.outputFormat === 'ndjson') {
        const ndjsonPath = writeReportNdjson(report, directory, artifact);
        const ndjson = fs.readFileSync(ndjsonPath, 'utf8');
        core.setOutput('report-ndjson', ndjson.length > 50000 ? ndjsonPath : ndjson);
        core.info(`Wrote cost report NDJSON to ${ndjsonPath}`);
      }
    }
    core.info(`📊 Projected monthly cost: ${totals.displayed} ${currency}`);
    if (totals.stack !== undefined) {
      core.info(`   Whole stack; the changed resources total ${totalMonthlyCost} ${currency}`);
    }

    // Set unpriced resource count (v0.4.1)
    const unpricedCount = totals.errors.length;
    core.setOutput('unpriced-resource-count', unpricedCount.toString());
    if (unpricedCount > 0) {
      core.info(`⚠️  ${unpricedCount} resource(s) could not be priced`);
    }

    if (report.diff) {
      // Handle both new v0.4.1 format and legacy format using type guard
      let monthlyChange: number;
      if (isV041Diff(report.diff)) {
        monthlyChange = report.diff.totalDelta;
      } else {
        monthlyChange = (report.diff as any).monthly_cost_change ?? 0;
      }
      core.setOutput('cost-diff', monthlyChange.toString());
      core.info(`📈 Cost change: ${monthlyChange} ${currency}`);
    }

    let sustainabilityReport: SustainabilityReport | undefined;
    if (config.includeSustainability) {
      core.info('');
      core.startGroup('🌱 Running sustainability analysis');
      const { totalCO2e, totalCO2eDiff, carbonIntensity } = analyzer.calculateSustainabilityMetrics(
        report,
        isAtLeastVersion((installedVersion ??= await getFinfocusVersion()), '0.5.16'),
      );

      sustainabilityReport = {
        totalCO2e,
        totalCO2eDiff,
        carbonIntensity,
      };

      const planCO2e =
        totals.stack !== undefined
          ? sumCarbonFootprint(report.resources ?? report.summary?.resources ?? [], false)
          : totalCO2e;
      for (const [name, value] of Object.entries(
        carbonOutputs(totals, planCO2e, totalCO2e, carbonIntensity),
      )) {
        core.setOutput(name, value);
      }

      core.info(`🌱 Total Carbon Footprint: ${totalCO2e.toFixed(2)} kgCO2e/month`);
      core.info(`🌱 Carbon Intensity: ${carbonIntensity.toFixed(2)} gCO2e/USD`);
      core.endGroup();
    }

    let clusterReport: ClusterReport | undefined;
    if (config.includeClusterCosts) {
      const kubernetesRequested = config.installPlugins.some(
        (plugin) => plugin.split('@')[0] === 'kubernetes',
      );
      if (!kubernetesRequested) {
        core.warning(
          'include-cluster-costs needs the kubernetes plugin and a kubeconfig on the runner. ' +
            'Add kubernetes to install-plugins if it is not already installed.',
        );
      }
      core.info('');
      core.startGroup('☸️ Running cluster cost allocation');
      clusterReport = await analyzer.runCluster(config);
      core.setOutput('cluster-total-cost', clusterReport.total.toString());
      core.info(
        `☸️ Cluster cost (${clusterReport.group_by}): ${clusterReport.total} ${clusterReport.currency}`,
      );
      core.endGroup();
    }

    let recommendationsReport: RecommendationsReport | undefined;
    if (config.dismissRecommendations || config.snoozeRecommendations) {
      core.info('');
      core.startGroup('🙈 Applying recommendation dismissals');
      const planForDismissal = dismissalPlanPath(projectedInput, planFileExists);
      await analyzer.applyRecommendationLifecycle(planForDismissal, config);
      core.endGroup();
    }
    if (config.includeRecommendations && projectedInput.kind === 'terraform-state') {
      core.info(
        'Skipping cost recommendations: the action runs them on a Pulumi plan, and terraform-state is the priced input.',
      );
    } else if (
      config.includeRecommendations &&
      (projectedInput.kind === 'terraform-plan' || planFileExists || !config.stateOnly)
    ) {
      core.info('');
      core.startGroup('💡 Running cost recommendations');
      const recommendationsStartTime = Date.now();
      recommendationsReport = await analyzer.runRecommendations(config.pulumiPlanJsonPath, config);
      if (config.debug) {
        core.info(`Recommendations took: ${Date.now() - recommendationsStartTime}ms`);
      }

      const achievableSavings = calculateAchievableSavings(recommendationsReport.recommendations);
      if (achievableSavings === undefined) {
        core.info('💰 Potential savings span several currencies; total-savings is not set');
      } else {
        core.setOutput('total-savings', achievableSavings.toString());
        core.info(
          `💰 Potential monthly savings: ${achievableSavings} ${recommendationsReport.summary.currency}`,
        );
      }
      core.setOutput('recommendation-count', recommendationsReport.summary.total_count.toString());
      core.endGroup();
    } else if (config.includeRecommendations && config.stateOnly && !planFileExists) {
      core.info(
        'Skipping recommendations: state-only mode has no Pulumi plan, and cost recommendations requires --pulumi-json.',
      );
    }

    let estimateReport: EstimateReport | undefined;
    if (config.estimateSpec) {
      core.info('');
      core.startGroup('🔮 Running what-if cost estimate');
      const estimateStartTime = Date.now();
      estimateReport = await analyzer.runEstimate(config);
      if (config.debug) {
        core.info(`Estimate took: ${Date.now() - estimateStartTime}ms`);
      }
      if (estimateReport) {
        core.info(
          `🔮 What-if estimate change: ${estimateReport.totalChange} ${estimateReport.modified.currency}`,
        );
      }
      core.endGroup();
    }

    let actualCostReport: ActualCostReport | undefined;
    const actualCostsSkip = actualCostsSkipReason(projectedInput);
    if (config.includeActualCosts && actualCostsSkip) {
      core.warning(actualCostsSkip);
    } else if (config.includeActualCosts) {
      core.info('');
      core.startGroup('📉 Running actual cost analysis');
      const actualStart = Date.now();
      actualCostReport = await analyzer.runActualCosts(config);
      if (config.debug) {
        core.info(`Actual costs took: ${Date.now() - actualStart}ms`);
      }
      core.setOutput('actual-total-cost', actualCostReport.total.toString());
      core.setOutput(
        'actual-cost-period',
        `${actualCostReport.startDate} to ${actualCostReport.endDate}`,
      );
      core.info(
        `📉 Actual Cost (${actualCostReport.startDate} to ${actualCostReport.endDate}): ${actualCostReport.total} ${actualCostReport.currency}`,
      );
      core.endGroup();
    }

    let anomalyReport: AnomalyReport | undefined;
    let anomaliesUnavailableReason: string | undefined;
    if (config.includeAnomalies) {
      core.info('');
      core.startGroup('🚨 Running cost anomaly detection');
      const version = installedVersion ?? (await getFinfocusVersion());
      if (driftReportActive && !isAtLeastVersion(version, ANOMALIES_MIN_VERSION)) {
        anomaliesUnavailableReason = `Cost anomalies require finfocus v${ANOMALIES_MIN_VERSION} or later.`;
        core.warning(`include-anomalies needs finfocus v${ANOMALIES_MIN_VERSION} or later`);
      } else {
        anomalyReport = await analyzer.runAnomalies(config, version);
        if (anomalyReport) {
          core.setOutput('anomaly-count', anomalyReport.anomalies.length.toString());
          core.setOutput('anomalies-considered', anomalyReport.considered.toString());
          core.info(
            `🚨 Anomalies: ${anomalyReport.anomalies.length} found among ${anomalyReport.considered} resources`,
          );
        }
      }
      core.endGroup();
    }

    // Calculate budget status if budget is configured
    let budgetStatus;
    let pluginBudgetStatuses: BudgetStatus[] = [];
    let pluginGateStatuses: BudgetStatus[] = [];
    let pluginBudgetCurrencies: string[] = [];
    if (config.budgetAmount && config.budgetAmount > 0) {
      core.info('');
      core.startGroup('📊 Calculating budget status');
      budgetStatus = analyzer.calculateBudgetStatus(config, report);
      if (config.debug && budgetStatus) {
        core.info(`📊 Budget status calculated: ${JSON.stringify(budgetStatus)}`);
      }
      if (budgetStatus) {
        setBudgetOutputs(budgetStatus);
        core.info(
          `📊 Budget: ${budgetStatus.spent?.toFixed(2)}/${budgetStatus.amount?.toFixed(2)} ${budgetStatus.currency} (${budgetStatus.percentUsed?.toFixed(1)}%)`,
        );
      }
      core.endGroup();
    } else {
      core.info('');
      core.startGroup('📊 Reading plugin budgets');
      const alerts = parseBudgetAlerts(config.budgetAlerts);
      const pluginBudgets = await readVendorBudgets(config);
      pluginBudgetCurrencies = pluginBudgets.map((budget) => budget.currency);
      pluginBudgetStatuses = vendorBudgetStatuses(
        pluginBudgets,
        totals.displayed,
        totals.currency,
        alerts,
      );
      if (config.failOnBudgetBreach) {
        if (config.budgetScope === 'stack') {
          if (totals.stack !== undefined) {
            pluginGateStatuses = vendorBudgetStatuses(
              pluginBudgets,
              totals.stack,
              totals.currency,
              alerts,
              () => {},
            );
          }
        } else {
          const planCurrency = report.summary?.currency ?? report.currency ?? 'USD';
          pluginGateStatuses = vendorBudgetStatuses(
            pluginBudgets,
            totals.plan,
            planCurrency,
            alerts,
            () => {},
          );
        }
      }
      budgetStatus = pluginBudgetStatuses[0];
      if (budgetStatus) {
        setBudgetOutputs(budgetStatus);
        core.setOutput('budget-source', budgetStatus.source ?? '');
        pluginBudgetStatuses.forEach((status) =>
          core.info(
            `📊 Budget (${status.source}): ${status.spent?.toFixed(2)}/${status.amount?.toFixed(2)} ${status.currency} (${status.percentUsed?.toFixed(1)}%)`,
          ),
        );
      }
      core.endGroup();
    }

    const gateFailures: GateFailure[] = [];
    // An error while evaluating a gate is never bypassed, and is thrown after the comment is written.
    let gateError: unknown;

    if (config.threshold) {
      core.info('');
      core.startGroup('🛡️ Checking cost increase');
      if (!report.diff) {
        core.warning(
          'fail-on-cost-increase is set but the report has no cost diff. Skipping the cost increase check.',
        );
      } else {
        const { checkBudgetThreshold } = await import('./guardrails.js');
        const thresholdResult = checkBudgetThreshold(config, report);

        if (!thresholdResult.passed) {
          const costChange = isV041Diff(report.diff)
            ? report.diff.totalDelta
            : ((report.diff as { monthly_cost_change?: number }).monthly_cost_change ?? 0);
          const reportCurrency = report.summary?.currency ?? report.currency ?? 'USD';
          gateFailures.push({
            gate: 'fail-on-cost-increase',
            threshold: config.threshold,
            observed: `${costChange} ${reportCurrency}`,
            message: thresholdResult.message,
          });
        } else if (!thresholdResult.skipped) {
          core.info(`✅ Cost increase within ${config.threshold}`);
        }
      }
      core.endGroup();
    }

    if (config.failOnBudgetBreach) {
      core.info('');
      core.startGroup('🛡️ Checking budget breach');
      try {
        const {
          checkBudgetThresholdWithExitCodes,
          checkPluginBudgets,
          checkStackBudget,
          pluginStackCurrencyError,
          stackTotalError,
        } = await import('./guardrails.js');
        if (config.budgetScope === 'stack') {
          const missingStack = stackTotalError(report);
          if (missingStack) {
            throw new GuardrailError(missingStack);
          }
        }
        if (!config.budgetAmount || config.budgetAmount <= 0) {
          const currencyError =
            config.budgetScope === 'stack'
              ? pluginStackCurrencyError(pluginBudgetCurrencies, totals.currency)
              : undefined;
          if (currencyError) {
            throw new GuardrailError(currencyError);
          }
          if (pluginGateStatuses.length === 0) {
            core.warning(
              'fail-on-budget-breach is set but neither budget-amount nor a comparable plugin budget is available. The budget check was skipped.',
            );
          } else {
            const pluginResult = checkPluginBudgets(pluginGateStatuses);
            if (!pluginResult.passed) {
              const breached = pluginGateStatuses.filter((status) =>
                status.alerts?.some((alert) => alert.triggered),
              );
              gateFailures.push({
                gate: 'fail-on-budget-breach',
                threshold: breached
                  .map((status) => `${status.source} (${status.amount} ${status.currency})`)
                  .join(', '),
                observed: breached
                  .map((status) => `${status.spent ?? 0} ${status.currency ?? ''}`.trim())
                  .join(', '),
                message: pluginResult.message,
              });
            } else {
              const scopeLabel = config.budgetScope === 'stack' ? 'Stack' : 'Projected';
              core.info(`✅ ${scopeLabel} cost is within every plugin budget`);
            }
          }
        } else if (config.budgetScope === 'stack') {
          const budgetResult = checkStackBudget(config, report);
          if (!budgetResult.passed) {
            const currency = config.budgetCurrency || 'USD';
            if (totals.currency !== currency) {
              throw new GuardrailError(budgetResult.message);
            }
            gateFailures.push({
              gate: 'fail-on-budget-breach',
              threshold: `${config.budgetAmount} ${currency}`,
              observed: `${totals.stack} ${currency}`,
              message: budgetResult.message,
            });
          } else {
            core.info('✅ Stack cost is within the configured budget');
          }
        } else {
          const forecastedWarning = forecastedAlertWarning(
            parseBudgetAlerts(config.budgetAlerts, () => {}),
            true,
            await getFinfocusVersion(),
          );
          if (forecastedWarning) {
            core.warning(forecastedWarning);
          }
          const budgetResult = await checkBudgetThresholdWithExitCodes(config);
          if (!budgetResult.passed) {
            if (budgetResult.details) {
              core.info(budgetResult.details);
            }
            const budgetCurr = config.budgetCurrency || 'USD';
            gateFailures.push({
              gate: 'fail-on-budget-breach',
              threshold: `${config.budgetAmount} ${budgetCurr}`,
              observed: `${totals.plan} ${report.summary?.currency ?? report.currency ?? 'USD'}`,
              message: budgetResult.message,
            });
          } else {
            core.info('✅ Budget within the configured amount');
          }
        }
      } catch (error) {
        gateError = error;
      }
      core.endGroup();
    }

    if (config.failOnCarbonIncrease && sustainabilityReport) {
      core.info('');
      core.startGroup('🌱 Checking sustainability guardrails');
      if (sustainabilityReport.totalCO2eDiff === undefined) {
        core.warning(
          'fail-on-carbon-increase is set, but finfocus did not report a carbon diff. The carbon guardrail was skipped.',
        );
      } else {
        const { carbonPercentHasNoBaseline, checkCarbonThreshold, isCarbonThreshold } =
          await import('./guardrails.js');
        const baseTotal = sustainabilityReport.totalCO2e - sustainabilityReport.totalCO2eDiff;
        const failed = checkCarbonThreshold(
          config.failOnCarbonIncrease,
          sustainabilityReport.totalCO2eDiff,
          baseTotal,
        );

        if (failed) {
          gateFailures.push({
            gate: 'fail-on-carbon-increase',
            threshold: config.failOnCarbonIncrease,
            observed: `${sustainabilityReport.totalCO2eDiff.toFixed(2)} kgCO2e`,
            message: `Carbon footprint increase of ${sustainabilityReport.totalCO2eDiff.toFixed(2)} kgCO2e exceeds threshold ${config.failOnCarbonIncrease}`,
          });
        } else if (
          carbonPercentHasNoBaseline(
            config.failOnCarbonIncrease,
            sustainabilityReport.totalCO2eDiff,
            baseTotal,
          )
        ) {
          core.warning(
            `fail-on-carbon-increase is ${config.failOnCarbonIncrease}, but there is no carbon before this change to compare with. The carbon guardrail was skipped; use an absolute threshold such as 10kg to gate new stacks.`,
          );
        } else if (isCarbonThreshold(config.failOnCarbonIncrease)) {
          core.info(`✅ Carbon footprint within threshold: ${config.failOnCarbonIncrease}`);
        }
      }
      core.endGroup();
    }

    core.setOutput('gate-failures', JSON.stringify(gateFailures));

    let gateBypassed = false;
    let bypassActor = '';
    let bypassBanner: string | undefined;

    if (gateFailures.length > 0 && config.bypassLabel && !gateError) {
      core.info('');
      core.startGroup(`🔓 Checking bypass label "${config.bypassLabel}"`);
      const verification = await verifyBypassLabel(
        config.githubToken,
        config.bypassLabel,
        config.bypassMinPermission ?? 'write',
      );
      if (verification.bypassed) {
        gateBypassed = true;
        bypassActor = verification.actor;
        bypassBanner = formatBypassBanner(verification, gateFailures);
        core.warning(formatBypassWarning(verification, gateFailures));
        await writeStepSummary(bypassBanner);
      } else {
        core.warning(
          `Bypass label "${config.bypassLabel}" did not authorize a bypass: ${verification.reason}`,
        );
      }
      core.endGroup();
    }

    // Reporting errors may be tolerated only after every gate passed or was bypassed.
    if (!gateError && (gateFailures.length === 0 || gateBypassed)) {
      guardrails = { threshold: null, failOnCarbonIncrease: null, failOnBudgetBreach: false };
    }

    core.setOutput('gate-bypassed', gateBypassed ? 'true' : 'false');
    core.setOutput('gate-bypass-actor', bypassActor);

    const commentSections: CommentSections = {
      recommendations: recommendationsReport,
      actualCosts: actualCostReport,
      sustainability: sustainabilityReport,
      budget: budgetStatus,
      estimate: estimateReport,
      cluster: clusterReport,
      stateOnly: stateOnlyReport,
      anomalies: anomalyReport,
      bypassBanner,
    };
    const commentPath = process.env.FINFOCUS_COMMENT_PATH?.trim();
    const shouldPost = config.postComment && Boolean(config.githubToken);
    if (commentPath || shouldPost) {
      const commentReport = annotateReportForComment(report, projectedInput, config);
      if (commentPath) {
        core.info('');
        core.startGroup('💬 Writing PR comment body');
        commenter.writeCommentFile(commentPath, commentReport, config, commentSections);
        core.info(`Wrote PR comment body to ${commentPath}`);
        core.endGroup();
      }
      if (shouldPost) {
        core.info('');
        core.startGroup('💬 Posting PR comment');
        const commentStartTime = Date.now();
        await commenter.upsertComment(commentReport, config.githubToken, config, commentSections);
        if (config.debug) {
          core.info(`Comment posting took: ${Date.now() - commentStartTime}ms`);
        }
        core.endGroup();
      } else if (config.postComment) {
        core.info('post-comment is set but github-token is empty. Skipping the GitHub comment.');
      }
    }

    if (driftReportActive) {
      const driftKey = resolveDriftReportKey(config);
      const driftStack = config.pulumiStack?.trim() || stackFromState(config.pulumiStateJsonPath);
      const driftMeta = buildDriftReportMeta(driftKey, {
        stack: driftStack,
        anomaliesUnavailableReason,
      });

      core.info('');
      core.startGroup('📝 Writing drift report step summary');
      const driftMarkdown = formatDriftReport(commentSections, driftMeta, report, config);
      await writeStepSummary(driftMarkdown);
      core.endGroup();

      core.setOutput('drift-report-issue-number', '');
      core.setOutput('drift-report-issue-url', '');
      if (config.driftReportIssue) {
        core.info('');
        core.startGroup('📌 Upserting drift report tracking issue');
        const issueReporter = new IssueReporter();
        const issueResult = await issueReporter.upsertIssue(
          report,
          config.githubToken,
          driftMeta,
          config,
          commentSections,
        );
        if (issueResult) {
          core.setOutput('drift-report-issue-number', String(issueResult.number));
          core.setOutput('drift-report-issue-url', issueResult.url);
        }
        core.endGroup();
      }
    }

    if (!gateBypassed) {
      // The thrown error is logged on its own; name every other breach too.
      for (const failure of gateError ? gateFailures : gateFailures.slice(1)) {
        core.error(`❌ ${failure.message}`);
      }
    }
    if (gateError) {
      throw gateError;
    }
    if (gateFailures.length > 0 && !gateBypassed) {
      throw new GuardrailError(gateFailures[0].message);
    }

    core.info('');
    core.info('✅ finfocus-action completed successfully');
    if (config.debug) core.info(`Total execution time: ${Date.now() - startTime}ms`);
  } catch (error) {
    // config is unset when an input fails to parse, so read the raw input.
    const behavior = config?.behaviorOnError ?? core.getInput('behavior_on_error');
    if (config?.debug) {
      core.info('');
      core.info('=== ERROR OCCURRED ===');
      core.info(`Total execution time before error: ${Date.now() - startTime}ms`);
      core.info(`Error behavior setting: ${behavior}`);
      if (error instanceof Error) {
        core.info(`Error name: ${error.name}`);
        core.info(`Error message: ${error.message}`);
        core.info(`Error stack:\n${error.stack}`);
      } else {
        core.info(`Unknown error type: ${typeof error}`);
        core.info(`Error value: ${String(error)}`);
      }
    }
    reportRunError(error, behavior, {
      guardrailsUnchecked: guardrailsUnchecked(guardrails),
    });
  } finally {
    if (config?.debug) logAnalyzerOutput();
  }
}

run();
