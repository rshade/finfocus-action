import { formatCommentBody } from '../../src/formatter.js';
import {
  DEFAULT_LIFECYCLE_WARNING_DAYS,
  formatSupportLifecycleSection,
  parseLifecycleWarningDays,
} from '../../src/lifecycle.js';
import { ActionConfiguration, FinfocusReport, FinfocusResource } from '../../src/types.js';

const standard = 'SUPPORT_PHASE_STANDARD';
const extended = 'SUPPORT_PHASE_EXTENDED';
const endOfLife = 'SUPPORT_PHASE_END_OF_LIFE';

function resource(id: string, lifecycle?: FinfocusResource['supportLifecycle']): FinfocusResource {
  return {
    resourceId: `urn:pulumi:test::project::aws:rds/instance:Instance::${id}`,
    resourceType: 'aws:rds/instance:Instance',
    adapter: 'aws-public',
    monthly: 30,
    hourly: 0.04,
    currency: 'USD',
    ...(lifecycle ? { supportLifecycle: lifecycle } : {}),
  };
}

function report(...resources: FinfocusResource[]): FinfocusReport {
  return { resources, summary: { totalMonthly: 30, totalHourly: 0.04, currency: 'USD' } };
}

describe('support lifecycle in the PR comment', () => {
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-08T00:00:00Z') }));
  afterEach(() => jest.useRealTimers());

  it('uses the next start as the exclusive end of an otherwise undated phase', () => {
    const db = resource('legacy', {
      phases: [{ phase: extended }, { phase: endOfLife, start: '2027-01-01T00:00:00Z' }],
    });
    expect(formatSupportLifecycleSection([db], 0)).toContain('Extended support');
    jest.setSystemTime(new Date('2027-01-01T00:00:00Z'));
    const section = formatSupportLifecycleSection([db], 0);
    expect(section).toContain('End of life');
    expect(section).not.toContain('Extended support');
  });

  it('shows offset timestamps on their UTC date', () => {
    const db = resource('db', {
      phases: [{ phase: extended, start: '2027-01-01T01:00:00+02:00' }],
    });
    expect(formatCommentBody(report(db))).toContain('Extended support | 2026-12-31');
  });

  it('respects the minimum cost when showing lifecycle details', () => {
    const db = resource('hidden', { currentPhase: extended });
    const config = { minCostThreshold: 31 } as ActionConfiguration;
    expect(formatCommentBody(report(db), config)).not.toContain('### Support lifecycle');
  });

  it('preserves the cost report when lifecycle details would exceed the comment limit', () => {
    const db = resource('db', { currentPhase: extended, version: 'v'.repeat(65536) });
    expect(formatCommentBody(report(db))).toBe(formatCommentBody(report(resource('db'))));
  });

  it('shows the active pricing tier and a later transition within the window', () => {
    const db = resource('database', {
      version: '13.7',
      currentPhase: extended,
      asOf: '2026-04-01T00:00:00Z',
      phases: [
        { phase: standard, monthlyCost: 30 },
        { phase: extended, start: '2026-05-01T00:00:00Z', monthlyCost: 60 },
        { phase: extended, start: '2026-11-01T00:00:00Z', monthlyCost: 90 },
        { phase: endOfLife, start: '2027-03-08T00:00:00Z' },
      ],
    });

    const comment = formatCommentBody(report(db));

    expect(comment).toContain('### Support lifecycle');
    expect(comment).toContain('| database | 13.7 | Extended support | 2026-11-01 | +30.00 USD |');
    expect(comment).toContain('| database | 13.7 | End of life | 2027-03-08 | — |');
    expect(comment).not.toContain('2026-05-01');
    expect(comment).toContain('| **Projected Monthly** | 30.00 USD |');
  });

  it('includes the boundary, preserves a zero fee, and skips transitions outside the window', () => {
    const boundary = resource('boundary', {
      version: '14',
      currentPhase: standard,
      phases: [
        { phase: standard, monthlyCost: 0 },
        { phase: extended, start: '2027-03-08T00:00:00Z', monthlyCost: 0 },
      ],
    });
    const later = resource('later', {
      version: '15',
      currentPhase: standard,
      phases: [{ phase: extended, start: '2027-03-08T00:00:00.000000001Z', monthlyCost: 10 }],
    });

    const comment = formatCommentBody(report(boundary, later));

    expect(comment).toContain('| boundary | 14 | Extended support | 2027-03-08 | 0.00 USD |');
    expect(comment).not.toContain('| later | 15 |');
  });

  it('keeps a current warning with sparse lifecycle data and a zero-day lookahead', () => {
    const db = resource('legacy', {
      currentPhase: extended,
      phases: [
        { phase: standard, monthlyCost: 30 },
        { phase: extended, end: '2026-12-08T12:00:00Z', monthlyCost: 60 },
        { phase: endOfLife, start: '2026-12-08T12:00:00Z' },
      ],
    });
    const config = { lifecycleWarningDays: 0 } as ActionConfiguration;

    const comment = formatCommentBody(report(db), config);

    expect(comment).toContain('| legacy | — | Extended support | — | — |');
    expect(comment).not.toContain('| legacy | — | End of life |');
  });

  it('does not report a fee change across a gap in support dates', () => {
    const db = resource('database', {
      version: '14',
      currentPhase: standard,
      phases: [
        { phase: standard, end: '2026-12-15T00:00:00Z', monthlyCost: 30 },
        { phase: extended, start: '2027-01-01T00:00:00Z', monthlyCost: 60 },
      ],
    });

    expect(formatCommentBody(report(db))).toContain(
      '| database | 14 | Extended support | 2027-01-01 | — |',
    );
  });

  it('uses a known current window when the plugin omits the current phase', () => {
    const db = resource('database', {
      version: '14',
      phases: [
        { phase: standard, monthlyCost: 30 },
        { phase: extended, start: '2026-12-01T00:00:00Z', monthlyCost: 60 },
      ],
    });
    const config = { lifecycleWarningDays: 0 } as ActionConfiguration;

    expect(formatCommentBody(report(db), config)).toContain(
      '| database | 14 | Extended support | 2026-12-01 | +30.00 USD |',
    );
  });

  it('leaves the comment unchanged when resources have no warnings', () => {
    const db = resource('database');
    const supported = {
      ...db,
      supportLifecycle: {
        version: '18',
        currentPhase: standard,
        phases: [{ phase: extended, start: '2031-03-01T00:00:00Z', monthlyCost: 50 }],
      },
    };

    const baseline = formatCommentBody(report(db));

    expect(baseline).not.toContain('Support lifecycle');
    expect(formatCommentBody(report(supported))).toBe(baseline);
  });

  it('limits lifecycle entries in the comment and counts omitted entries', () => {
    const resources = Array.from({ length: 100 }, (_, index) =>
      resource(`database-${index}`, { currentPhase: extended }),
    );

    const comment = formatCommentBody(report(...resources));

    expect(comment).toContain('| database-19 | — | Extended support |');
    expect(comment).not.toContain('| database-20 | — | Extended support |');
    expect(comment).toContain('and 80 more lifecycle warnings');
  });

  it('falls back to the default warning window for invalid programmatic values', () => {
    const db = resource('database', {
      version: '14',
      currentPhase: standard,
      phases: [{ phase: extended, start: '2027-03-08T00:00:00Z', monthlyCost: 60 }],
    });

    for (const invalid of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const section = formatSupportLifecycleSection([db], invalid);
      expect(section).toContain('| database | 14 | Extended support | 2027-03-08 |');
    }
  });
});

describe('parseLifecycleWarningDays', () => {
  it('returns the default without warning when empty', () => {
    expect(parseLifecycleWarningDays('')).toEqual({ days: DEFAULT_LIFECYCLE_WARNING_DAYS });
  });

  it.each([
    ['0', 0],
    ['30', 30],
    ['90', 90],
  ])('parses valid non-negative integer %s', (input, expected) => {
    expect(parseLifecycleWarningDays(input)).toEqual({ days: expected });
  });

  it.each(['-1', '1.5', 'abc', '90d', '999999999999999999999'])(
    'warns and falls back to default for invalid value %s',
    (input) => {
      const result = parseLifecycleWarningDays(input);
      expect(result.days).toBe(DEFAULT_LIFECYCLE_WARNING_DAYS);
      expect(result.warning).toBe(
        `lifecycle-warning-days must be a non-negative whole number. Using ${DEFAULT_LIFECYCLE_WARNING_DAYS}.`,
      );
    },
  );
});
