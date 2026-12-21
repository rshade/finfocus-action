import { markdownTableCell, resourceName } from './display.js';
import { FinfocusResource } from './types.js';

export const DEFAULT_LIFECYCLE_WARNING_DAYS = 90;
const MAX_LIFECYCLE_ROWS = 20;
const NANOS_PER_MILLISECOND = 1_000_000n;
const NANOS_PER_DAY = 24n * 60n * 60n * 1000n * NANOS_PER_MILLISECOND;
const PROTO_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d{1,9}))?(?:Z|[+-]\d{2}:\d{2})$/;

function warningPhaseLabel(phase: unknown): string | undefined {
  switch (phase) {
    case 'SUPPORT_PHASE_EXTENDED':
      return 'Extended support';
    case 'SUPPORT_PHASE_END_OF_LIFE':
      return 'End of life';
    default:
      return undefined;
  }
}

function timestamp(value: unknown): bigint | undefined {
  if (typeof value !== 'string') return undefined;
  const match = PROTO_TIMESTAMP.exec(value);
  const milliseconds = Date.parse(value);
  if (!match || !Number.isFinite(milliseconds)) return undefined;
  // Date.parse drops the fractional digits after milliseconds.
  const remainder = BigInt((match[1] ?? '').padEnd(9, '0').slice(3));
  return BigInt(milliseconds) * NANOS_PER_MILLISECOND + remainder;
}

function monthlyPrice(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function feeChange(
  current: number | undefined,
  previous: number | undefined,
  currency: string,
): string {
  if (current === undefined || previous === undefined || !currency) return '—';
  const change = current - previous;
  return `${change > 0 ? '+' : ''}${change.toFixed(2)} ${markdownTableCell(currency)}`;
}

export function parseLifecycleWarningDays(value: string): { days: number; warning?: string } {
  if (!value) return { days: DEFAULT_LIFECYCLE_WARNING_DAYS };
  const days = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(days)) {
    return {
      days: DEFAULT_LIFECYCLE_WARNING_DAYS,
      warning: `lifecycle-warning-days must be a non-negative whole number. Using ${DEFAULT_LIFECYCLE_WARNING_DAYS}.`,
    };
  }
  return { days };
}

export function formatSupportLifecycleSection(
  resources: FinfocusResource[],
  warningDays = DEFAULT_LIFECYCLE_WARNING_DAYS,
): string {
  const safeWarningDays =
    Number.isSafeInteger(warningDays) && warningDays >= 0
      ? warningDays
      : DEFAULT_LIFECYCLE_WARNING_DAYS;
  const now = BigInt(Date.now()) * NANOS_PER_MILLISECOND;
  const warningEnd = now + BigInt(safeWarningDays) * NANOS_PER_DAY;
  const rows = resources.flatMap((resource) => {
    const lifecycle = resource.supportLifecycle;
    if (!lifecycle) return [];

    const windows = Array.isArray(lifecycle.phases)
      ? lifecycle.phases.map((window) => ({
          phase: window?.phase,
          start: timestamp(window?.start),
          end: timestamp(window?.end),
          monthlyCost: monthlyPrice(window?.monthlyCost),
        }))
      : [];
    const name = markdownTableCell(resourceName(resource.resourceId));
    const version =
      typeof lifecycle.version === 'string' && lifecycle.version
        ? markdownTableCell(lifecycle.version)
        : '—';
    const currency = typeof resource.currency === 'string' ? resource.currency : '';
    const row = (phase: string, index?: number): string => {
      const window = index === undefined ? undefined : windows[index];
      const previous = index === undefined ? undefined : windows[index - 1];
      const date =
        window?.start === undefined
          ? '—'
          : new Date(Number(window.start / NANOS_PER_MILLISECOND)).toISOString().slice(0, 10);
      const previousPrice =
        window?.start !== undefined &&
        (previous?.end === undefined || previous.end === window.start)
          ? previous?.monthlyCost
          : undefined;
      const fee = feeChange(window?.monthlyCost, previousPrice, currency);
      return `| ${name} | ${version} | ${phase} | ${date} | ${fee} |`;
    };

    const active = windows.flatMap((window, index) => {
      const end = window.end ?? windows[index + 1]?.start;
      const hasDates = window.start !== undefined || end !== undefined;
      const endIsKnown = end !== undefined || index === windows.length - 1;
      const containsNow =
        hasDates &&
        endIsKnown &&
        (window.start === undefined || window.start <= now) &&
        (end === undefined || now < end);
      return containsNow ? [index] : [];
    });
    const activeIndex = active.length === 1 ? active[0] : undefined;
    const calendarPhase = activeIndex === undefined ? undefined : windows[activeIndex].phase;
    const reportedPhase = lifecycle.currentPhase;
    const currentPhase =
      reportedPhase && reportedPhase !== 'SUPPORT_PHASE_UNSPECIFIED'
        ? reportedPhase
        : calendarPhase;

    const warnings: string[] = [];
    const current = warningPhaseLabel(currentPhase);
    if (current) {
      warnings.push(row(current, currentPhase === calendarPhase ? activeIndex : undefined));
    }

    for (const [index, window] of windows.entries()) {
      const phase = warningPhaseLabel(window.phase);
      if (phase && window.start !== undefined && window.start > now && window.start <= warningEnd) {
        warnings.push(row(phase, index));
      }
    }
    return warnings;
  });

  if (rows.length === 0) return '';
  const omitted = rows.length - MAX_LIFECYCLE_ROWS;
  const more = omitted > 0 ? `\n\nand ${omitted} more lifecycle warnings` : '';
  return `

### Support lifecycle

| Resource | Version | Phase | Change date (UTC) | Monthly fee change |
| :--- | :--- | :--- | :--- | ---: |
${rows.slice(0, MAX_LIFECYCLE_ROWS).join('\n')}${more}
`;
}
