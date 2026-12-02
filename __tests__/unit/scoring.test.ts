import { failedScoringWarnings, resolveScoringPlugin, scoringWarnings } from '../../src/scoring.js';
import { RecommendationsReport } from '../../src/types.js';

describe('resolveScoringPlugin', () => {
  const versions = ['0.4.0', '0.4.6', '0.5.0', '0.5.9', '0.0.0'];
  const byVersion = (onV05: string, belowOrUnknown: string) => ({
    '0.4.0': belowOrUnknown,
    '0.4.6': belowOrUnknown,
    '0.5.0': onV05,
    '0.5.9': onV05,
    '0.0.0': belowOrUnknown,
  });

  const cases: Array<[string, string[], Record<string, string>]> = [
    ['scorer listed', ['aws-public', 'scorer'], byVersion('scorer', 'scorer')],
    ['scorer listed with a version', ['scorer@v0.1.5'], byVersion('scorer', 'scorer')],
    ['jev listed', ['aws-public', 'jev'], byVersion('jev', 'jev')],
    ['jev and scorer listed', ['jev', 'scorer'], byVersion('scorer', 'scorer')],
    ['no scoring plugin listed', ['aws-public'], byVersion('scorer', 'jev')],
    ['nothing listed', [], byVersion('scorer', 'jev')],
    ['only a github specifier', ['github.com/acme/finfocus-scorer'], byVersion('scorer', 'jev')],
  ];

  it.each(cases)('%s', (_name, installPlugins, expected) => {
    for (const version of versions) {
      expect([version, resolveScoringPlugin(installPlugins, version)]).toEqual([
        version,
        expected[version],
      ]);
    }
  });
});

describe('scoringWarnings', () => {
  it('asks for SCORER_API_KEY when scorer has no key', () => {
    const warnings = scoringWarnings({
      plugin: 'scorer',
      requested: 'scorer',
      version: '0.5.9',
      installPlugins: ['scorer'],
      env: {},
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('SCORER_API_KEY is not in the environment');
    expect(warnings.join('\n')).not.toContain('TYPESAFE_API_KEY');
  });

  it('says to rename TYPESAFE_API_KEY when scorer is chosen', () => {
    const warnings = scoringWarnings({
      plugin: 'scorer',
      requested: 'scorer',
      version: '0.5.9',
      installPlugins: ['scorer'],
      env: { TYPESAFE_API_KEY: 'x' },
    });
    expect(warnings).toEqual([
      expect.stringContaining('Rename TYPESAFE_API_KEY to SCORER_API_KEY'),
    ]);
  });

  it('is quiet for scorer with a key and the plugin listed', () => {
    expect(
      scoringWarnings({
        plugin: 'scorer',
        requested: 'scorer',
        version: '0.5.9',
        installPlugins: ['aws-public', 'scorer'],
        env: { SCORER_API_KEY: 'x' },
      }),
    ).toEqual([]);
  });

  it('asks for SCORER_CLEF_ACCOUNT_ID on the clef backend', () => {
    const env = { SCORER_API_KEY: 'x', SCORER_BACKEND: 'clef' };
    expect(
      scoringWarnings({
        plugin: 'scorer',
        requested: 'scorer',
        version: '0.5.9',
        installPlugins: ['scorer'],
        env,
      }),
    ).toEqual([expect.stringContaining('SCORER_CLEF_ACCOUNT_ID')]);
    expect(
      scoringWarnings({
        plugin: 'scorer',
        requested: 'scorer',
        version: '0.5.9',
        installPlugins: ['scorer'],
        env: { ...env, SCORER_CLEF_ACCOUNT_ID: 'acct' },
      }),
    ).toEqual([]);
  });

  it('names the chosen plugin when it is not in install-plugins', () => {
    const warnings = scoringWarnings({
      plugin: 'scorer',
      requested: 'scorer',
      version: '0.5.9',
      installPlugins: ['aws-public'],
      env: { SCORER_API_KEY: 'x' },
    });
    expect(warnings).toEqual([expect.stringContaining('Add scorer to install-plugins')]);
    expect(warnings[0]).not.toContain('Add jev');
  });

  it('marks jev deprecated on 0.5.0 and later', () => {
    const warnings = scoringWarnings({
      plugin: 'jev',
      requested: 'jev',
      version: '0.5.0',
      installPlugins: ['jev'],
      env: { TYPESAFE_API_KEY: 'x' },
    });
    expect(warnings).toEqual([expect.stringMatching(/deprecated.*scorer.*SCORER_API_KEY/)]);
  });

  it('keeps the v0.4 jev checks', () => {
    expect(
      scoringWarnings({
        plugin: 'jev',
        requested: 'jev',
        version: '0.4.6',
        installPlugins: ['jev'],
        env: { TYPESAFE_API_KEY: 'x' },
      }),
    ).toEqual([]);

    const warnings = scoringWarnings({
      plugin: 'jev',
      requested: 'jev',
      version: '0.4.0',
      installPlugins: [],
      env: {},
    });
    expect(warnings).toEqual([
      expect.stringContaining('TYPESAFE_API_KEY is not in the environment'),
      expect.stringContaining('Add jev to install-plugins'),
    ]);
  });

  it('names a stale scoring section instead of steering back to it', () => {
    const warnings = scoringWarnings({
      plugin: 'jev',
      requested: 'scorer',
      version: '0.5.11',
      installPlugins: ['aws-public', 'scorer'],
      env: { SCORER_API_KEY: 'x' },
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/config\.hujson.*scoring section.*jev.*scorer/);
    expect(warnings[0]).not.toMatch(/TYPESAFE_API_KEY|Add jev/);
  });

  it('does not check the environment for a plugin it does not know', () => {
    expect(
      scoringWarnings({
        plugin: 'custom',
        requested: 'scorer',
        version: '0.5.9',
        installPlugins: [],
        env: {},
      }),
    ).toEqual([]);
  });
});

describe('failedScoringWarnings', () => {
  const report = (scoring?: RecommendationsReport['scoring']): RecommendationsReport => ({
    summary: { total_count: 2, total_savings: 0, currency: 'USD', count_by_action_type: {} },
    recommendations: [],
    scoring,
  });
  const notFound = 'scoring plugin "jev" not found; recommendations are unscored';

  it('returns the CLI warnings when nothing was scored', () => {
    expect(
      failedScoringWarnings(report({ requested: 2, scored: 0, warnings: [notFound] })),
    ).toEqual([notFound]);
  });

  it('returns nothing when some were scored, none were requested, or scoring is off', () => {
    expect(failedScoringWarnings(report({ requested: 2, scored: 1, warnings: ['x'] }))).toEqual([]);
    expect(failedScoringWarnings(report({ requested: 0, scored: 0, warnings: ['x'] }))).toEqual([]);
    expect(failedScoringWarnings(report())).toEqual([]);
  });
});
