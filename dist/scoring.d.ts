import { RecommendationsReport } from './types.js';
export interface ScoringWarningInput {
    /** The plugin `scoring.plugin` names. */
    plugin: string;
    /** The plugin the action resolved; differs from `plugin` when a scoring section already existed. */
    requested: string;
    /** finfocus CLI version, `0.0.0` when unknown. */
    version: string;
    installPlugins: string[];
    env: Record<string, string | undefined>;
}
/**
 * The plugin to write as `scoring.plugin`: a listed `scorer` or `jev` wins,
 * otherwise `scorer` from finfocus v0.5.0 and `jev` below that or when the
 * version is unknown.
 */
export declare function resolveScoringPlugin(installPlugins: string[], version: string): string;
/**
 * Setup problems that leave recommendations unscored. Only checks whether
 * credential variables are present; never reads their values.
 */
export declare function scoringWarnings({ plugin, requested, version, installPlugins, env, }: ScoringWarningInput): string[];
/** finfocus scoring warnings worth an annotation: scoring was requested and nothing was scored. */
export declare function failedScoringWarnings(report: RecommendationsReport): string[];
