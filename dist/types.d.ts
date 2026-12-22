export interface ActionConfiguration {
    pulumiPlanJsonPath: string;
    githubToken: string;
    finfocusVersion: string;
    installPlugins: string[];
    behaviorOnError: 'fail' | 'warn' | 'silent';
    postComment: boolean;
    /** Tag that gives this job its own PR comment; undefined uses the shared comment. */
    commentTag?: string;
    threshold: string | null;
    /** Fail the job when finfocus reports a budget breach (exit code 10). */
    failOnBudgetBreach?: boolean;
    /** PR label name that bypasses fail-on-* policy gates when applied by an authorized human actor. */
    bypassLabel?: string;
    /** Minimum repository permission required for the actor who applied bypass-label. */
    bypassMinPermission?: 'triage' | 'write' | 'maintain' | 'admin';
    analyzerMode: boolean;
    detailedComment: boolean;
    includeRecommendations: boolean;
    logLevel: string;
    debug: boolean;
    includeActualCosts: boolean;
    actualCostsPeriod: string;
    pulumiStateJsonPath: string;
    actualCostsGroupBy: string;
    /** Path to a Terraform state file for cost projected (mutually exclusive with the Pulumi plan) */
    terraformStatePath?: string;
    /** Path to `terraform show -json` (or `tofu show -json`) output for a saved plan */
    terraformPlanJsonPath?: string;
    /** Run `finfocus cost push` for the deployed Pulumi Cloud stack instead of analyzing a plan */
    pushCosts?: boolean;
    /** Pass `--dry-run` to `finfocus cost push`: report the tags without writing them */
    pushDryRun?: boolean;
    /** Stack for `finfocus cost push --stack`; empty uses the selected stack */
    pulumiStack?: string;
    /** Directory `finfocus cost push` runs in; it must hold the Pulumi project */
    pulumiProjectDir?: string;
    includeSustainability: boolean;
    utilizationRate: string;
    sustainabilityEquivalents: boolean;
    failOnCarbonIncrease: string | null;
    budgetAmount?: number;
    budgetCurrency?: string;
    budgetPeriod?: string;
    budgetAlerts?: string;
    /** Which total fail-on-budget-breach compares budgets against: plan (default) or stack. */
    budgetScope?: BudgetScope;
    estimateSpec?: string;
    /** Opt-in `finfocus cost cluster` (v0.4.0+). Needs the kubernetes plugin and a kubeconfig. */
    includeClusterCosts?: boolean;
    /** `cost cluster --group-by`. Default namespace. */
    clusterGroupBy?: string;
    clusterNamespace?: string;
    clusterContext?: string;
    /** Comma-separated `key=value` pairs passed as repeatable `--selector`. */
    clusterSelector?: string;
    /**
     * Opt-in recommendation scoring with the scorer plugin (finfocus v0.5.0+, SCORER_API_KEY).
     * Writes `scoring.enabled` and `scoring.plugin: scorer`. Off on older finfocus releases.
     */
    enableJevScoring?: boolean;
    /** Pass `cost recommendations --include-dismissed`. Default false, so dismissals stay out of the comment. */
    includeDismissedRecommendations?: boolean;
    /** JSON array of `{id, reason, note?}` applied with `cost recommendations dismiss` before the comment. */
    dismissRecommendations?: string;
    /** JSON array of `{id, until, reason?, note?}` applied with `cost recommendations snooze`. */
    snoozeRecommendations?: string;
    /**
     * Run `finfocus overview --state-only --pulumi-state`. The flag skips pulumi preview.
     * It is an overview flag, not a `cost projected` flag.
     */
    stateOnly?: boolean;
    /** finfocus `--filter` expressions (`type=ec2`, `tag:env=prod`). Passed to cost projected and cost actual. */
    resourceFilters?: string[];
    /** Comment grouping: resource, type, provider, service, or tag:<key>. */
    groupBy?: string;
    /** Hide resources whose monthly cost is below this amount. 0 keeps them. */
    minCostThreshold?: number;
    /** Maximum resource rows in the comment. 0 shows every row. */
    maxResourcesDisplayed?: number;
    /** Limit the resource table to resources whose Pulumi plan op is a change. */
    showOnlyChanges?: boolean;
    /** Resource table sort: cost, name, type, or change. */
    sortBy?: 'cost' | 'name' | 'type' | 'change';
    /** Write the full projected report as JSON for actions/upload-artifact. */
    generateArtifact?: boolean;
    artifactName?: string;
    /** json writes one document. ndjson writes one resource per line. */
    outputFormat?: 'json' | 'ndjson';
    includeForecast?: boolean;
    forecastMonths?: number;
    /** Monthly growth rate fraction passed to `finfocus cost forecast --growth-rate`. */
    forecastGrowthRate?: number;
    /** @deprecated Ignored; plugins determine growth type. */
    growthModel?: 'linear' | 'exponential' | 'average';
    /** Days ahead to show support lifecycle changes in the PR comment. */
    lifecycleWarningDays?: number;
    /** Opt-in `finfocus cost anomalies` section (finfocus v0.5.4+). */
    includeAnomalies?: boolean;
    /** Backfill a fresh run-scoped daily cost store via `cost history collect-daily` (finfocus v0.5.5+). */
    anomalyDailyBackfill?: boolean;
    /** Write a scheduled/push/workflow_dispatch drift report to step summary and optional tracking issue. */
    driftReport?: boolean;
    /** Key naming the drift report tracking issue; defaults to pulumi-stack, state URN stack, or 'default'. */
    driftReportKey?: string;
    /** Label applied to the drift report tracking issue. */
    driftReportLabel?: string;
    /** Upsert one open tracking issue for the drift report (true/false). */
    driftReportIssue?: boolean;
    /** Filled after analysis. */
    forecast?: {
        source: 'cli' | 'fallback';
        months: number;
        model: 'linear' | 'exponential' | 'average';
        growthRate: number;
        projected: number;
        currency?: string;
        points?: ForecastPoint[];
        series?: ForecastSeries[];
        warnings?: string[];
        budget?: ForecastBudget;
        fallbackReason?: string;
        cliModel?: string;
    };
}
export interface ForecastPoint {
    time: string;
    value: number;
}
export interface ForecastSeries {
    name: string;
    points: ForecastPoint[];
}
export interface ForecastBudget {
    limit?: number;
    amount?: number;
    currency?: string;
    period?: string;
    exceeded?: boolean;
    exceededAt?: string;
    [key: string]: unknown;
}
export interface ForecastDocument {
    currency: string;
    months: number;
    model?: string;
    modelOrder?: number[];
    confidence?: number;
    budget?: ForecastBudget;
    series: ForecastSeries[];
    warnings?: string[];
}
export type BudgetScope = 'plan' | 'stack';
export interface BudgetAlert {
    threshold: number;
    type: 'actual' | 'forecasted';
}
export interface BudgetConfiguration {
    amount: number;
    currency: string;
    period: 'monthly' | 'quarterly' | 'yearly';
    alerts: BudgetAlert[];
}
export interface BudgetStatus {
    configured: boolean;
    amount?: number;
    currency?: string;
    period?: string;
    /** Where the limit came from, for example "from plugin: cloudzero". Unset for budget-amount. */
    source?: string;
    /** Health the plugin reported for its budget, for example OK or CRITICAL. */
    health?: string;
    spent?: number;
    remaining?: number;
    percentUsed?: number;
    alerts?: Array<{
        threshold: number;
        type: string;
        triggered: boolean;
    }>;
}
/** One budget from `finfocus overview --output json` `budgets`: a plugin's budget or the config fallback. */
export interface VendorBudget {
    budgetID: string;
    budgetName: string;
    provider: string;
    health: string;
    utilization: number;
    forecasted: number;
    currency: string;
    limit: number;
    currentSpend: number;
}
export interface ActualCostItem {
    name: string;
    cost: number;
    currency: string;
}
export interface ActualCostReport {
    total: number;
    currency: string;
    startDate: string;
    endDate: string;
    items: ActualCostItem[];
}
export interface FinfocusSustainabilityMetric {
    value: number;
    unit: string;
}
export interface FinfocusSustainabilityData {
    gCO2e: FinfocusSustainabilityMetric;
    carbon_footprint: FinfocusSustainabilityMetric;
}
export type SupportPhase = 'SUPPORT_PHASE_UNSPECIFIED' | 'SUPPORT_PHASE_STANDARD' | 'SUPPORT_PHASE_EXTENDED' | 'SUPPORT_PHASE_END_OF_LIFE';
export interface ISupportPhaseWindow {
    phase: SupportPhase;
    start?: string;
    end?: string;
    /** Whole-resource monthly price in this phase, in the resource currency. */
    monthlyCost?: number;
}
export interface ISupportLifecycle {
    product?: string;
    version?: string;
    currentPhase?: SupportPhase;
    phases?: ISupportPhaseWindow[];
    asOf?: string;
}
export interface FinfocusResourceError {
    code?: string;
    message: string;
    resourceType?: string;
}
export interface FinfocusResource {
    resourceType: string;
    resourceId: string;
    adapter: string;
    currency: string;
    monthly: number;
    hourly: number;
    notes?: string;
    /** Error pricing this resource (after/current side). */
    error?: FinfocusResourceError;
    /** Error pricing the old side of an `update` or `delete` resource (finfocus#2607). */
    beforeError?: FinfocusResourceError;
    /** finfocus plan operation for a Terraform plan: create, update, delete, replace, or same */
    operation?: string;
    /** Pulumi plan op joined by resource urn. Set only for comment display. */
    change?: string;
    /** Pulumi plan tags joined by resource urn. Set only for comment display. */
    tags?: Record<string, string>;
    breakdown?: unknown;
    startDate?: string;
    endDate?: string;
    sustainability?: FinfocusSustainabilityData;
    supportLifecycle?: ISupportLifecycle;
    /** Before-side sustainability metrics for `update` or `delete` resources (finfocus v0.5.16+, #2492). */
    beforeSustainability?: Record<string, FinfocusSustainabilityMetric>;
}
export interface EquivalencyMetrics {
    trees: number;
    milesDriven: number;
    homeElectricityDays: number;
}
export interface SustainabilityReport {
    totalCO2e: number;
    /** Set only when finfocus provides a carbon diff. Absent is not a zero change. */
    totalCO2eDiff?: number;
    carbonIntensity: number;
    equivalents?: EquivalencyMetrics;
}
export interface FinfocusSummary {
    totalMonthly: number;
    totalHourly: number;
    currency: string;
    byProvider?: Record<string, number>;
    byService?: Record<string, number>;
    byAdapter?: Record<string, number>;
    resources?: FinfocusResource[];
}
export interface FinfocusReportError {
    resourceType: string;
    resourceId: string;
    pluginName: string;
    message: string;
}
export interface FinfocusReportDiff {
    totalBefore: number;
    totalAfter: number;
    totalDelta: number;
    currency: string;
    creates: number;
    updates: number;
    deletes: number;
    unchanged: number;
}
/**
 * Type guard to detect finfocus v0.4.1 diff format vs legacy v0.4.0 format.
 * v0.4.1: { totalBefore, totalAfter, totalDelta, currency, creates, updates, deletes, unchanged }
 * v0.4.0: { monthly_cost_change, percent_change }
 */
export declare function isV041Diff(diff: any): diff is FinfocusReportDiff;
/**
 * finfocus v0.5.3+ Pulumi stack total: the whole stack after the change,
 * unchanged deployed resources included. When `complete` is false the state
 * was not read and the total equals the plan total.
 */
export interface FinfocusReportStack {
    totalMonthly: number;
    currency?: string;
    resources?: number;
    complete: boolean;
    incompleteReason?: string;
    omittedUnchanged?: number;
    /** Unchanged deployed resources, priced; listed only when `complete`. */
    unchanged?: FinfocusResource[];
    /** Unchanged deployed resources finfocus could not price. */
    errors?: FinfocusReportError[] | null;
}
export interface FinfocusReport {
    summary: FinfocusSummary;
    resources?: FinfocusResource[];
    stack?: FinfocusReportStack;
    emptyPlan?: boolean;
    errors?: FinfocusReportError[] | null;
    diff?: FinfocusReportDiff | {
        monthly_cost_change: number;
        percent_change: number;
    };
    projected_monthly_cost?: number;
    currency?: string;
}
export interface CostAssessment {
    totalMonthlyCost: number;
    monthlyCostDiff: number;
    currency: string;
    reportPath: string;
    failedThreshold: boolean;
    totalCarbonFootprint?: number;
    carbonIntensity?: number;
    failedCarbonThreshold?: boolean;
}
export interface IInstaller {
    install(version: string, config?: ActionConfiguration): Promise<string>;
}
export interface IPluginManager {
    installPlugins(plugins: string[], config?: ActionConfiguration): Promise<void>;
}
export interface IAnalyzer {
    runAnalysis(planPath: string, config?: ActionConfiguration): Promise<FinfocusReport>;
    runRecommendations(planPath: string, config?: ActionConfiguration): Promise<RecommendationsReport>;
    runActualCosts(config: ActionConfiguration): Promise<ActualCostReport>;
    runEstimate(config: ActionConfiguration): Promise<EstimateReport | undefined>;
    runCluster(config: ActionConfiguration): Promise<ClusterReport>;
    runStateOnly(config: ActionConfiguration): Promise<StateOnlyReport>;
    runForecast(planPath: string, config: ActionConfiguration, version: string): Promise<ForecastDocument>;
    runAnomalies(config: ActionConfiguration, installedVersion?: string): Promise<AnomalyReport | undefined>;
    applyRecommendationLifecycle(planPath: string | undefined, config: ActionConfiguration): Promise<void>;
    setupAnalyzerMode(config?: ActionConfiguration): Promise<void>;
    calculateSustainabilityMetrics(report: FinfocusReport, supportsBefore?: boolean): {
        totalCO2e: number;
        totalCO2eDiff?: number;
        carbonIntensity: number;
    };
    calculateBudgetStatus(config: ActionConfiguration, report: FinfocusReport): BudgetStatus | undefined;
}
export interface RecommendationsSummary {
    total_count: number;
    total_savings: number;
    currency: string;
    count_by_action_type: Record<string, number>;
}
export interface RecommendationScores {
    risk?: number;
    false_positive?: number;
    worth_acting?: number;
    priority?: number;
    insufficient_evidence?: number;
    duplicate_group_id?: string;
    needs_review?: boolean;
}
export interface ScoringSummary {
    scorer?: string;
    model?: string;
    calibration?: string;
    requested: number;
    scored: number;
    unscored?: number;
    warnings?: string[];
}
export interface Recommendation {
    resource_id: string;
    action_type: string;
    description: string;
    /** Monthly savings. finfocus omits the field when the savings are zero. */
    estimated_savings?: number;
    currency: string;
    /** finfocus recommendation id, used by dismiss and snooze. */
    id?: string;
    /** Active, Dismissed, or Snoozed. */
    status?: string;
    scores?: RecommendationScores;
}
export interface RecommendationsReport {
    summary: RecommendationsSummary;
    recommendations: Recommendation[];
    scoring?: ScoringSummary;
}
/** JSON output of `finfocus cost cluster --output json` (finfocus v0.4.0+). */
export interface ClusterGroup {
    key: string;
    cpu_cost: number;
    mem_cost: number;
    total_cost: number;
    rows: number;
    notes?: string[];
}
export interface ClusterReport {
    mode: string;
    period: string;
    currency: string;
    group_by: string;
    total: number;
    idle?: number;
    namespace_scoped: boolean;
    incomplete: boolean;
    groups: ClusterGroup[];
    warnings?: string[];
}
/** Summary of `finfocus overview --output json`. */
export interface StateOnlyReport {
    summary: {
        totalActualMTD: number;
        projectedMonthly: number;
        projectedDelta: number;
        potentialSavings: number;
        currency: string;
    };
}
/**
 * Parsed `estimate-spec` action input: a single-resource what-if estimate
 * for `finfocus cost estimate` (single-resource mode).
 */
export interface EstimateSpec {
    provider: string;
    resource_type: string;
    properties?: Record<string, string>;
    region?: string;
}
export interface EstimateDelta {
    property: string;
    originalValue: string;
    newValue: string;
    costChange: number;
}
export interface EstimateCostData {
    resourceType: string;
    resourceId: string;
    adapter: string;
    currency: string;
    monthly: number;
    hourly: number;
    notes?: string;
}
/**
 * JSON output of `finfocus cost estimate ... --output json` (finfocus v0.4.0).
 */
export interface EstimateReport {
    resource: {
        type: string;
        id: string;
        provider: string;
        properties?: Record<string, unknown>;
    };
    baseline: EstimateCostData;
    modified: EstimateCostData;
    totalChange: number;
    deltas: EstimateDelta[];
}
/**
 * One anomaly row from `finfocus cost anomalies --output json` (finfocus v0.5.4+).
 * `percentDrift` is omitted by v0.5.5+ for some `robust-median` rows (e.g. baseline 0);
 * `baselineWindow` exists from v0.5.5+.
 */
export interface Anomaly {
    resource: string;
    type: string;
    period: string;
    baseline: number;
    observed: number;
    deviation: number;
    percentDrift?: number;
    severity: string;
    method: string;
    currency: string;
    baselineWindow?: string;
}
/**
 * JSON output of `finfocus cost anomalies --output json` (finfocus v0.5.4+).
 */
export interface AnomalyReport {
    considered: number;
    anomalies: Anomaly[];
}
/**
 * Optional report sections rendered inside a PR comment body.
 */
export interface CommentSections {
    recommendations?: RecommendationsReport;
    actualCosts?: ActualCostReport;
    sustainability?: SustainabilityReport;
    budget?: BudgetStatus;
    estimate?: EstimateReport;
    cluster?: ClusterReport;
    stateOnly?: StateOnlyReport;
    anomalies?: AnomalyReport;
    bypassBanner?: string;
}
export interface GateFailure {
    gate: 'fail-on-cost-increase' | 'fail-on-budget-breach' | 'fail-on-carbon-increase';
    threshold: string;
    observed: string;
    message: string;
}
export interface ICommenter {
    upsertComment(report: FinfocusReport, token: string, config?: ActionConfiguration, sections?: CommentSections): Promise<void>;
}
/**
 * Header metadata for a scheduled/push/workflow_dispatch drift report,
 * built solely from the current run's `github.context`.
 */
export interface DriftReportMeta {
    key: string;
    stack?: string;
    sha: string;
    runUrl: string;
    runTime: string;
    /** Set when finfocus < v0.5.4 prevented running cost anomalies. */
    anomaliesUnavailableReason?: string;
}
export interface DriftIssueResult {
    number: number;
    url: string;
    created: boolean;
}
export interface IIssueReporter {
    upsertIssue(report: FinfocusReport, token: string, meta: DriftReportMeta, config?: ActionConfiguration, sections?: CommentSections): Promise<DriftIssueResult | undefined>;
}
/**
 * Exit codes the action uses when checking budget thresholds.
 *
 * finfocus v0.4.0 reserves 0 (success), 1 (internal_error) and 2
 * (validation_error). The action passes `--exit-code 10` with
 * `--exit-on-threshold`, so THRESHOLD_BREACH is owned by the action and cannot
 * be confused with a finfocus error exit.
 */
export declare enum BudgetExitCode {
    /** All thresholds passed */
    PASS = 0,
    /** Budget threshold breached (action-owned code passed via --exit-code) */
    THRESHOLD_BREACH = 10
}
/**
 * JSON error envelope printed by finfocus on stderr for non-zero exits (v0.4.0).
 * See __tests__/fixtures/finfocus-v0.4.0/exit2-validation-error.json.
 */
export interface FinfocusErrorEnvelope {
    error_code: string;
    message: string;
    trace_id?: string;
    tool?: string;
    version?: string;
    schema_version?: string;
}
/**
 * Result of a budget threshold check.
 */
export interface BudgetThresholdResult {
    /** Whether the threshold check passed */
    passed: boolean;
    /** A warning was emitted because the threshold could not be evaluated. */
    skipped?: boolean;
    /** Severity level if threshold was breached */
    severity: 'none' | 'warning' | 'critical' | 'exceeded';
    /** The exit code returned by finfocus (if exit code method used) */
    exitCode?: number;
    /** Human-readable message for the result */
    message: string;
    /** finfocus output that explains a breach (its BUDGET STATUS block) */
    details?: string;
}
/** One tag or annotation `finfocus cost push` wrote, removed, skipped, or failed to write. */
export interface CostPushOutcome {
    target: string;
    kind: string;
    /** written, removed, already_absent, skipped (dry run), or failed */
    status: string;
    value?: string;
    sizeBytes?: number;
    reason?: string;
}
/** The `finfocus cost push --output json` result (finfocus v0.5.12). */
export interface CostPushResult {
    stack: string;
    stackUpdateVersion: number;
    dryRun: boolean;
    usageProfile?: string;
    currency: string;
    annotationBytes: number;
    projectedCoverage: {
        priced: number;
        unpriced: number;
    };
    actualCoverage: {
        priced: number;
        unpriced: number;
    };
    tags?: Record<string, string>;
    outcomes: CostPushOutcome[];
}
