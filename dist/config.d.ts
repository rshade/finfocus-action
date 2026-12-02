import { ActionConfiguration } from './types.js';
export interface IConfigManager {
    writeConfig(config: ActionConfiguration): Promise<void>;
    writeScoringConfig(config: ActionConfiguration): Promise<string | undefined>;
}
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
    private parseAlerts;
}
