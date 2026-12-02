import * as core from '@actions/core';
import {
  DEFAULT_BUDGET_ALERTS,
  parseBudgetAlerts,
  forecastedAlertWarning,
} from '../../src/budget-alerts.js';

jest.mock('@actions/core');

describe('parseBudgetAlerts', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('defaults to one alert at 100% of the budget', () => {
    expect(DEFAULT_BUDGET_ALERTS).toEqual([{ threshold: 100, type: 'actual' }]);
  });

  it.each([
    ['unset', undefined, undefined],
    ['empty', '   ', undefined],
    ['invalid JSON', 'not json', 'Failed to parse budget alerts JSON'],
    ['a non-array', '{"threshold": 80, "type": "actual"}', 'must be an array'],
    [
      'all-invalid entries',
      JSON.stringify([
        { threshold: -10, type: 'actual' },
        { threshold: 50, type: 'later' },
      ]),
      'No valid alerts found',
    ],
  ])('returns the default for %s input', (_name, input, warning) => {
    expect(parseBudgetAlerts(input)).toEqual(DEFAULT_BUDGET_ALERTS);
    if (warning) {
      expect(core.warning).toHaveBeenCalledWith(expect.stringContaining(warning));
    } else {
      expect(core.warning).not.toHaveBeenCalled();
    }
  });

  it('passes valid entries through and drops invalid ones', () => {
    expect(
      parseBudgetAlerts(
        JSON.stringify([
          { threshold: 80, type: 'actual' },
          { threshold: 0, type: 'actual' },
          { threshold: 100, type: 'forecasted' },
        ]),
      ),
    ).toEqual([
      { threshold: 80, type: 'actual' },
      { threshold: 100, type: 'forecasted' },
    ]);
  });

  it('returns a copy, so callers cannot change the default', () => {
    const alerts = parseBudgetAlerts(undefined);
    alerts.push({ threshold: 50, type: 'actual' });
    expect(DEFAULT_BUDGET_ALERTS).toHaveLength(1);
  });
});

describe('forecastedAlertWarning', () => {
  const forecasted = [{ threshold: 100, type: 'forecasted' as const }];
  const actualOnly = [{ threshold: 100, type: 'actual' as const }];

  it('warns for a forecasted alert, the budget gate, and finfocus before v0.5.11', () => {
    const warning = forecastedAlertWarning(forecasted, true, '0.5.10');
    expect(warning).toContain('day of the month');
    expect(warning).toContain('v0.5.11');
  });

  it('warns when the finfocus version is unknown', () => {
    expect(forecastedAlertWarning(forecasted, true, '0.0.0')).toBeDefined();
  });

  it.each([
    ['finfocus v0.5.11', forecasted, true, '0.5.11'],
    ['a later finfocus', forecasted, true, 'v0.6.0'],
    ['no forecasted alert', actualOnly, true, '0.5.0'],
    ['no budget gate', forecasted, false, '0.5.0'],
  ])('is silent with %s', (_name, alerts, gate, version) => {
    expect(forecastedAlertWarning(alerts, gate, version)).toBeUndefined();
  });
});
