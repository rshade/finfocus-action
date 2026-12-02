import { RecommendationsReport } from './types.js';
/**
 * The only scoring plugin the action configures. finfocus v0.5.0 renamed the
 * deprecated `jev` plugin to `scorer`, and the CLI matches `scoring.plugin`
 * against the name a plugin reports, with no alias.
 */
export declare const SCORING_PLUGIN = "scorer";
export interface ScoringWarningInput {
    /** The plugin `scoring.plugin` names: scorer, or an existing section's plugin. */
    plugin: string;
    installPlugins: string[];
    env: Record<string, string | undefined>;
}
/**
 * Setup problems that leave recommendations unscored. Only checks whether
 * credential variables are present; never reads their values.
 */
export declare function scoringWarnings({ plugin, installPlugins, env }: ScoringWarningInput): string[];
/** finfocus scoring warnings worth an annotation: scoring was requested and nothing was scored. */
export declare function failedScoringWarnings(report: RecommendationsReport): string[];
