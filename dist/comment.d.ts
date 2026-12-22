import { ICommenter, FinfocusReport, ActionConfiguration, RecommendationsReport, ActualCostReport, SustainabilityReport, BudgetStatus, EstimateReport, ClusterReport, StateOnlyReport } from './types.js';
/**
 * Validates the `comment-tag` input. An empty tag keeps the default comment.
 * The tag goes inside an HTML comment, so only a safe character set is allowed.
 */
export declare function parseCommentTag(raw: string | undefined): string | undefined;
export declare class Commenter implements ICommenter {
    private readonly marker;
    private readonly tag?;
    /**
     * A tagged commenter owns its own PR comment, so jobs with different tags
     * post side by side. The tagged marker must not contain DEFAULT_MARKER, or
     * an untagged run would find and overwrite the tagged comment.
     */
    constructor(tag?: string);
    /**
     * Write the PR comment body without calling GitHub.
     * The contract job sets FINFOCUS_COMMENT_PATH so CI can assert the comment.
     */
    writeCommentFile(filePath: string, report: FinfocusReport, config?: ActionConfiguration, recommendationsReport?: RecommendationsReport, actualCostReport?: ActualCostReport, sustainabilityReport?: SustainabilityReport, budgetStatus?: BudgetStatus, estimateReport?: EstimateReport, clusterReport?: ClusterReport, stateOnlyReport?: StateOnlyReport, bypassBanner?: string): void;
    upsertComment(report: FinfocusReport, token: string, config?: ActionConfiguration, recommendationsReport?: RecommendationsReport, actualCostReport?: ActualCostReport, sustainabilityReport?: SustainabilityReport, budgetStatus?: BudgetStatus, estimateReport?: EstimateReport, clusterReport?: ClusterReport, stateOnlyReport?: StateOnlyReport, bypassBanner?: string): Promise<void>;
    private commentBody;
}
