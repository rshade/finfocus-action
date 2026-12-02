import { IAnalyzer, FinfocusReport, ActionConfiguration, RecommendationsReport, ActualCostReport, BudgetStatus, EstimateReport, ClusterReport, StateOnlyReport } from './types.js';
/**
 * Converts a carbon value to kilograms, mirroring finfocus core's NormalizeToKg.
 * Returns undefined for unrecognized units and for negative or non-finite values.
 */
export declare function normalizeCarbonToKg(value: number, unit: string | undefined): number | undefined;
/**
 * Returns a JSON.parse error message without the input excerpt V8 quotes in
 * it, so a malformed state or plan never reaches the job log.
 */
export declare function jsonErrorWithoutExcerpt(err: unknown): string;
export declare class Analyzer implements IAnalyzer {
    runAnalysis(planPath: string, config?: ActionConfiguration): Promise<FinfocusReport>;
    calculateSustainabilityMetrics(report: FinfocusReport): {
        totalCO2e: number;
        totalCO2eDiff?: number;
        carbonIntensity: number;
    };
    runRecommendations(planPath: string, config?: ActionConfiguration): Promise<RecommendationsReport>;
    runCluster(config: ActionConfiguration): Promise<ClusterReport>;
    runStateOnly(config: ActionConfiguration): Promise<StateOnlyReport>;
    applyRecommendationLifecycle(planPath: string | undefined, config: ActionConfiguration): Promise<void>;
    runActualCosts(config: ActionConfiguration): Promise<ActualCostReport>;
    runEstimate(config: ActionConfiguration): Promise<EstimateReport | undefined>;
    private parseEstimateSpec;
    private getDateRange;
    private isValidPeriodFormat;
    private parseAndValidateCustomDate;
    setupAnalyzerMode(config?: ActionConfiguration): Promise<void>;
    calculateBudgetStatus(config: ActionConfiguration, report: FinfocusReport): BudgetStatus | undefined;
    private parseAlerts;
    private policyPackEntries;
    private findBinary;
}
