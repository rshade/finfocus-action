import { IAnalyzer, FinfocusReport, FinfocusResource, ActionConfiguration, RecommendationsReport, ActualCostReport, BudgetStatus, EstimateReport, ClusterReport, ForecastDocument, StateOnlyReport, AnomalyReport } from './types.js';
/**
 * Converts a carbon value to kilograms, mirroring finfocus core's NormalizeToKg.
 * Returns undefined for unrecognized units and for negative or non-finite values.
 */
export declare function normalizeCarbonToKg(value: number, unit: string | undefined): number | undefined;
/**
 * Sums the carbon footprint (in kgCO2e) across the given resources.
 * Resources without a carbon footprint (or with value 0) add nothing.
 * Unrecognized units or invalid values are skipped with a warning when `warn` is true.
 */
export declare function sumCarbonFootprint(resources: FinfocusResource[], warn?: boolean): number;
export declare class Analyzer implements IAnalyzer {
    runAnalysis(planPath: string, config?: ActionConfiguration): Promise<FinfocusReport>;
    calculateSustainabilityMetrics(report: FinfocusReport, supportsBefore?: boolean): {
        totalCO2e: number;
        totalCO2eDiff?: number;
        carbonIntensity: number;
    };
    runRecommendations(planPath: string, config?: ActionConfiguration): Promise<RecommendationsReport>;
    runCluster(config: ActionConfiguration): Promise<ClusterReport>;
    runStateOnly(config: ActionConfiguration): Promise<StateOnlyReport>;
    runForecast(planPath: string, config: ActionConfiguration, version: string): Promise<ForecastDocument>;
    runAnomalies(config: ActionConfiguration, installedVersion?: string): Promise<AnomalyReport | undefined>;
    applyRecommendationLifecycle(planPath: string | undefined, config: ActionConfiguration): Promise<void>;
    runActualCosts(config: ActionConfiguration): Promise<ActualCostReport>;
    runEstimate(config: ActionConfiguration): Promise<EstimateReport | undefined>;
    private parseEstimateSpec;
    private getDateRange;
    private isValidPeriodFormat;
    private parseAndValidateCustomDate;
    setupAnalyzerMode(config?: ActionConfiguration): Promise<void>;
    calculateBudgetStatus(config: ActionConfiguration, report: FinfocusReport): BudgetStatus | undefined;
    private policyPackEntries;
    private findBinary;
}
