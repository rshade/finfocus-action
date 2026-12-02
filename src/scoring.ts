import { compareVersions } from './install.js';
import { RecommendationsReport } from './types.js';

/**
 * finfocus v0.5.0 renamed the scoring plugin from `jev` to `scorer`. The CLI
 * matches `scoring.plugin` against the name a plugin reports, with no alias.
 */
const SCORER_MIN_VERSION = '0.5.0';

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

function pluginNames(installPlugins: string[]): string[] {
  return installPlugins.map((plugin) => plugin.split('@')[0]);
}

function supportsScorer(version: string): boolean {
  return compareVersions(version, SCORER_MIN_VERSION) >= 0;
}

/**
 * The plugin to write as `scoring.plugin`: a listed `scorer` or `jev` wins,
 * otherwise `scorer` from finfocus v0.5.0 and `jev` below that or when the
 * version is unknown.
 */
export function resolveScoringPlugin(installPlugins: string[], version: string): string {
  const names = pluginNames(installPlugins);
  if (names.includes('scorer')) return 'scorer';
  if (names.includes('jev')) return 'jev';
  return supportsScorer(version) ? 'scorer' : 'jev';
}

/**
 * Setup problems that leave recommendations unscored. Only checks whether
 * credential variables are present; never reads their values.
 */
export function scoringWarnings({
  plugin,
  requested,
  version,
  installPlugins,
  env,
}: ScoringWarningInput): string[] {
  if (plugin !== 'scorer' && plugin !== 'jev') {
    return [];
  }
  if (plugin !== requested) {
    return [
      `config.hujson already has a scoring section naming ${plugin}, but install-plugins and ` +
        `finfocus ${version} call for ${requested}. The action leaves that section unchanged, ` +
        `so finfocus looks for ${plugin}. Change its plugin to ${requested} or remove the section.`,
    ];
  }

  const warnings: string[] = [];
  if (plugin === 'scorer') {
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
  } else {
    if (supportsScorer(version)) {
      warnings.push(
        `The jev scoring plugin is deprecated on finfocus ${version}. Install scorer instead ` +
          '(install-plugins: scorer) and set SCORER_API_KEY in place of TYPESAFE_API_KEY.',
      );
    }
    if (!env.TYPESAFE_API_KEY) {
      warnings.push(
        'enable-jev-scoring uses the jev plugin, but TYPESAFE_API_KEY is not in the ' +
          'environment. The jev plugin returns UNAUTHENTICATED and recommendations stay unscored.',
      );
    }
  }

  if (!pluginNames(installPlugins).includes(plugin)) {
    warnings.push(
      `enable-jev-scoring uses the ${plugin} plugin. Add ${plugin} to install-plugins ` +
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
