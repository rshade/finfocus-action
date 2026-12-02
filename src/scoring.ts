import { RecommendationsReport } from './types.js';

/**
 * The only scoring plugin the action configures. finfocus v0.5.0 renamed the
 * deprecated `jev` plugin to `scorer`, and the CLI matches `scoring.plugin`
 * against the name a plugin reports, with no alias.
 */
export const SCORING_PLUGIN = 'scorer';

export interface ScoringWarningInput {
  /** The plugin `scoring.plugin` names: scorer, or an existing section's plugin. */
  plugin: string;
  installPlugins: string[];
  env: Record<string, string | undefined>;
}

function pluginNames(installPlugins: string[]): string[] {
  return installPlugins.map((plugin) => plugin.split('@')[0]);
}

/**
 * Setup problems that leave recommendations unscored. Only checks whether
 * credential variables are present; never reads their values.
 */
export function scoringWarnings({ plugin, installPlugins, env }: ScoringWarningInput): string[] {
  const names = pluginNames(installPlugins);
  const warnings: string[] = [];

  if (names.includes('jev')) {
    warnings.push(
      'install-plugins lists jev, which finfocus deprecated in favor of scorer. The action ' +
        'configures scorer, so jev is not used. Replace jev with scorer.',
    );
  }

  if (plugin === 'jev') {
    return [
      ...warnings,
      'config.hujson already has a scoring section naming the deprecated jev plugin. The ' +
        'action leaves that section unchanged, so finfocus looks for jev. Change its plugin ' +
        'to scorer or remove the section.',
    ];
  }
  if (plugin !== SCORING_PLUGIN) {
    return warnings;
  }

  if (!env.SCORER_API_KEY) {
    warnings.push(
      env.TYPESAFE_API_KEY
        ? 'Rename TYPESAFE_API_KEY to SCORER_API_KEY. The scorer plugin does not read ' +
            'TYPESAFE_API_KEY, so recommendations stay unscored.'
        : 'enable-jev-scoring uses the scorer plugin, but SCORER_API_KEY is not in the ' +
            'environment. The scorer returns UNAUTHENTICATED and recommendations stay unscored.',
    );
  }
  if (env.SCORER_BACKEND === 'clef' && !env.SCORER_CLEF_ACCOUNT_ID) {
    warnings.push(
      'SCORER_BACKEND is clef but SCORER_CLEF_ACCOUNT_ID is not in the environment. ' +
        'The scorer cannot call the clef backend.',
    );
  }
  if (!names.includes(SCORING_PLUGIN)) {
    warnings.push(
      'enable-jev-scoring uses the scorer plugin. Add scorer to install-plugins ' +
        'if it is not already installed.',
    );
  }
  return warnings;
}

/** finfocus scoring warnings worth an annotation: scoring was requested and nothing was scored. */
export function failedScoringWarnings(report: RecommendationsReport): string[] {
  const scoring = report.scoring;
  if (!scoring || scoring.requested <= 0 || scoring.scored !== 0) {
    return [];
  }
  return scoring.warnings ?? [];
}
