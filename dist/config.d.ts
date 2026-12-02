import { ActionConfiguration } from './types.js';
export interface IConfigManager {
    writeConfig(config: ActionConfiguration): Promise<void>;
    writeScoringConfig(config: ActionConfiguration, plugin: string): Promise<string | undefined>;
}
export declare class ConfigManager implements IConfigManager {
    writeConfig(config: ActionConfiguration): Promise<void>;
    /**
     * Opt in to recommendation scoring. finfocus reads `scoring.enabled` and
     * `scoring.plugin` from config.hujson, and `plugin` must be the name the
     * installed scoring plugin reports (`scorer` from v0.5.0, `jev` before). The
     * action does not write SCORER_API_KEY or TYPESAFE_API_KEY; the workflow
     * passes them in the environment. An existing scoring section is left
     * unchanged.
     *
     * @returns the plugin in effect: the one written, the existing section's
     *   `plugin`, or undefined when scoring is off or the section names none.
     */
    writeScoringConfig(config: ActionConfiguration, plugin: string): Promise<string | undefined>;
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
