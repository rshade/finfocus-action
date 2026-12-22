import { ActionConfiguration, BudgetScope } from './types.js';
export interface IConfigManager {
    writeConfig(config: ActionConfiguration): Promise<void>;
    writeScoringConfig(config: ActionConfiguration): Promise<string | undefined>;
}
/**
 * Parses the `budget-scope` input. Empty or omitted defaults to `'plan'`.
 * Throws on any value other than `'plan'` or `'stack'`.
 */
export declare function parseBudgetScope(value: string): BudgetScope;
/**
 * Rejects `budget-scope: stack` with inputs that do not report a Pulumi stack total.
 */
export declare function validateBudgetScope(config: ActionConfiguration): void;
export declare class ConfigManager implements IConfigManager {
    writeConfig(config: ActionConfiguration): Promise<void>;
    /**
     * Opt in to recommendation scoring with the scorer plugin. finfocus reads
     * `scoring.enabled` and `scoring.plugin` from config.hujson. The action does
     * not write SCORER_API_KEY; the workflow passes it in the environment. An
     * existing scoring section is left unchanged.
     *
     * @returns the plugin in effect: scorer when written, the existing section's
     *   `plugin`, or undefined when scoring is off or the section names none.
     */
    writeScoringConfig(config: ActionConfiguration): Promise<string | undefined>;
    /**
     * Directory finfocus reads, in the same order as ResolveConfigDir:
     * FINFOCUS_HOME, then $PULUMI_HOME/finfocus, then ~/.finfocus.
     */
    private configDir;
    private readDocument;
    private parseDocument;
    private mergeBudget;
    private writeDocument;
    private parseBudgetConfig;
    private validatePeriod;
}
