import { failedScoringWarnings, scoringWarnings } from '../../src/scoring.js';
import { RecommendationsReport } from '../../src/types.js';

describe('scoringWarnings', () => {
  it('asks for SCORER_API_KEY when scorer has no key', () => {
    const warnings = scoringWarnings({ plugin: 'scorer', installPlugins: ['scorer'], env: {} });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('SCORER_API_KEY is not in the environment');
    expect(warnings[0]).not.toContain('TYPESAFE_API_KEY');
  });

  it('says to rename TYPESAFE_API_KEY', () => {
    expect(
      scoringWarnings({
        plugin: 'scorer',
        installPlugins: ['scorer'],
        env: { TYPESAFE_API_KEY: 'x' },
      }),
    ).toEqual([expect.stringContaining('Rename TYPESAFE_API_KEY to SCORER_API_KEY')]);
  });

  it('is quiet for scorer with a key and the plugin listed', () => {
    expect(
      scoringWarnings({
        plugin: 'scorer',
        installPlugins: ['aws-public', 'scorer@v0.1.5'],
        env: { SCORER_API_KEY: 'x' },
      }),
    ).toEqual([]);
  });

  it('asks for SCORER_CLEF_ACCOUNT_ID on the clef backend', () => {
    const env = { SCORER_API_KEY: 'x', SCORER_BACKEND: 'clef' };
    expect(scoringWarnings({ plugin: 'scorer', installPlugins: ['scorer'], env })).toEqual([
      expect.stringContaining('SCORER_CLEF_ACCOUNT_ID'),
    ]);
    expect(
      scoringWarnings({
        plugin: 'scorer',
        installPlugins: ['scorer'],
        env: { ...env, SCORER_CLEF_ACCOUNT_ID: 'acct' },
      }),
    ).toEqual([]);
  });

  it('asks for scorer in install-plugins when it is not listed', () => {
    expect(
      scoringWarnings({
        plugin: 'scorer',
        installPlugins: ['aws-public'],
        env: { SCORER_API_KEY: 'x' },
      }),
    ).toEqual([expect.stringContaining('Add scorer to install-plugins')]);
  });

  it('says a listed jev is deprecated and unused', () => {
    const warnings = scoringWarnings({
      plugin: 'scorer',
      installPlugins: ['aws-public', 'jev'],
      env: { SCORER_API_KEY: 'x' },
    });
    expect(warnings).toEqual([
      expect.stringMatching(/jev.*deprecated.*Replace jev with scorer/),
      expect.stringContaining('Add scorer to install-plugins'),
    ]);
  });

  it('names a stale jev scoring section instead of steering back to jev', () => {
    const warnings = scoringWarnings({
      plugin: 'jev',
      installPlugins: ['aws-public', 'scorer'],
      env: { SCORER_API_KEY: 'x' },
    });
    expect(warnings).toEqual([
      expect.stringMatching(/config\.hujson.*scoring section.*jev.*Change its plugin to scorer/),
    ]);
    expect(warnings[0]).not.toContain('TYPESAFE_API_KEY');
  });

  it('gives only the stale-section warning when jev is listed and kept in config.hujson', () => {
    expect(
      scoringWarnings({
        plugin: 'jev',
        installPlugins: ['aws-public', 'jev'],
        env: { TYPESAFE_API_KEY: 'x' },
      }),
    ).toEqual([expect.stringMatching(/config\.hujson.*scoring section.*jev/)]);
  });

  it('does not check the environment for a plugin it does not know', () => {
    expect(scoringWarnings({ plugin: 'custom', installPlugins: ['jev'], env: {} })).toEqual([]);
  });
});

describe('failedScoringWarnings', () => {
  const report = (scoring?: RecommendationsReport['scoring']): RecommendationsReport => ({
    summary: { total_count: 2, total_savings: 0, currency: 'USD', count_by_action_type: {} },
    recommendations: [],
    scoring,
  });
  const notFound = 'scoring plugin "scorer" not found; recommendations are unscored';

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
