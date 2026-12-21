import * as core from '@actions/core';
import { ActionConfiguration, FinfocusErrorEnvelope } from './types.js';

export type BehaviorOnError = 'fail' | 'warn' | 'silent';

/**
 * A guardrail the user turned on (fail-on-cost-increase, fail-on-budget-breach,
 * fail-on-carbon-increase) found a breach. It is a result, not an error, so it
 * fails the job whatever behavior-on-error says.
 */
export class GuardrailError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GuardrailError';
  }
}

export interface BehaviorOnErrorInput {
  behavior: BehaviorOnError;
  /** Set when the input is not a supported value; report it as a warning. */
  problem?: string;
}

/**
 * Reads the behavior-on-error input. An empty value is 'fail'. Any other
 * unsupported value is reported, never matched to a supported one, and
 * behaves as 'fail', so a typo never hides an error.
 */
export function parseBehaviorOnError(raw: string | undefined): BehaviorOnErrorInput {
  const value = (raw ?? '').trim();
  if (value === '') {
    return { behavior: 'fail' };
  }
  if (value === 'fail' || value === 'warn' || value === 'silent') {
    return { behavior: value };
  }
  return {
    behavior: 'fail',
    problem: `behavior-on-error "${value}" is not fail, warn or silent, so an error fails the job. Set it to one of those values.`,
  };
}

/**
 * Reads behavior-on-error at startup and reports an unsupported value as a
 * warning, once.
 */
export function readBehaviorOnError(raw: string | undefined): BehaviorOnError {
  const { behavior, problem } = parseBehaviorOnError(raw);
  if (problem) {
    core.warning(problem);
  }
  return behavior;
}

export interface RunErrorContext {
  /**
   * Why behavior-on-error cannot tolerate this error: a guardrail is set and
   * the run stopped before it was checked, or the inputs could not be read.
   * When set, the error fails the job.
   */
  guardrailsUnchecked?: string;
}

export type GuardrailInputs = Pick<
  ActionConfiguration,
  'threshold' | 'failOnBudgetBreach' | 'failOnCarbonIncrease'
>;

/**
 * The guardrails this run checks once it reaches them. Analyzer mode and push
 * mode return before the guardrail checks, and the carbon check needs the
 * sustainability analysis, so a guardrail input those runs set is never
 * checked, even when they succeed.
 */
export function activeGuardrails(
  config: GuardrailInputs &
    Pick<ActionConfiguration, 'analyzerMode' | 'pushCosts' | 'includeSustainability'>,
): GuardrailInputs {
  if (config.analyzerMode || config.pushCosts) {
    return { threshold: null, failOnBudgetBreach: false, failOnCarbonIncrease: null };
  }
  return {
    threshold: config.threshold,
    failOnBudgetBreach: config.failOnBudgetBreach,
    failOnCarbonIncrease: config.includeSustainability ? config.failOnCarbonIncrease : null,
  };
}

/**
 * Explains why an error that ended the run cannot be tolerated. The
 * guardrails (fail-on-cost-increase, fail-on-budget-breach,
 * fail-on-carbon-increase) run last, so an error stopped the run before every
 * set guardrail was checked. guardrails comes from activeGuardrails, and is
 * undefined only when the run failed before reading it. Returns undefined when no guardrail is set.
 */
export function guardrailsUnchecked(guardrails: GuardrailInputs | undefined): string | undefined {
  if (!guardrails) {
    return 'the guardrail inputs could not be read';
  }
  const set = [
    guardrails.threshold ? 'fail-on-cost-increase' : '',
    guardrails.failOnBudgetBreach ? 'fail-on-budget-breach' : '',
    guardrails.failOnCarbonIncrease ? 'fail-on-carbon-increase' : '',
  ].filter(Boolean);
  if (set.length === 0) {
    return undefined;
  }
  return set.length === 1
    ? `the run stopped before ${set[0]} was checked`
    : `the run stopped before ${set.join(', ')} were all checked`;
}

/**
 * Reports an error that ended the run. behavior-on-error decides between
 * failing, warning and logging. A guardrail breach, an error that left a
 * guardrail unchecked, and a non-Error value always fail. A tolerated error
 * sets the tolerated-error output, since it leaves no report behind.
 */
export function reportRunError(
  error: unknown,
  behaviorRaw: string | undefined,
  context: RunErrorContext = {},
): void {
  if (!(error instanceof Error)) {
    core.setFailed(`❌ Unknown error: ${String(error)}`);
    return;
  }
  if (error instanceof GuardrailError) {
    core.setFailed(`❌ ${error.message}`);
    return;
  }
  const { behavior } = parseBehaviorOnError(behaviorRaw);
  if (behavior === 'fail') {
    core.setFailed(`❌ ${error.message}`);
    return;
  }
  if (context.guardrailsUnchecked) {
    core.setFailed(
      `❌ ${error.message} (behavior-on-error "${behavior}" does not apply: ${context.guardrailsUnchecked})`,
    );
    return;
  }
  if (behavior === 'warn') {
    core.warning(`⚠️ ${error.message}`);
  } else {
    core.info(`Silent error (not failing): ${error.message}`);
  }
  core.setOutput('tolerated-error', 'true');
}

/**
 * Parse the JSON error envelope finfocus prints on stderr for non-zero exits.
 * Handles a bare JSON document as well as log lines preceding the envelope.
 * Returns undefined when stderr does not contain a valid envelope.
 */
export function parseErrorEnvelope(stderr: string): FinfocusErrorEnvelope | undefined {
  const trimmed = stderr.trim();
  if (!trimmed) {
    return undefined;
  }

  const candidates = [trimmed];
  const lastLine = trimmed.split('\n').pop()?.trim();
  if (lastLine && lastLine !== trimmed) {
    candidates.push(lastLine);
  }

  for (const candidate of candidates) {
    if (!candidate.startsWith('{')) {
      continue;
    }
    try {
      const parsed = JSON.parse(candidate) as Partial<FinfocusErrorEnvelope>;
      if (typeof parsed.error_code === 'string' && typeof parsed.message === 'string') {
        return parsed as FinfocusErrorEnvelope;
      }
    } catch {
      // not JSON, try the next candidate
    }
  }
  return undefined;
}

/**
 * Format an error envelope into an actionable error message.
 * `validation_error` is a configuration error; `internal_error` is a finfocus
 * tool failure. Neither is ever a budget result.
 */
export function formatEnvelopeError(envelope: FinfocusErrorEnvelope, exitCode: number): string {
  let kind: string;
  if (envelope.error_code === 'validation_error') {
    kind = 'configuration error';
  } else if (envelope.error_code === 'internal_error') {
    kind = 'tool failure';
  } else {
    kind = `error (${envelope.error_code})`;
  }
  return `finfocus ${kind} (exit ${exitCode}): ${envelope.message}`;
}

/**
 * Returns a JSON.parse error message without the input V8 quotes in it (the
 * unexpected character and the excerpt), so a malformed state or plan never
 * reaches the job log. V8 quotes one UTF-16 code unit as the token, which the
 * non-unicode `[\s\S]` matches even for half of a surrogate pair.
 */
export function jsonErrorWithoutExcerpt(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message
    .replace(/^Unexpected token '[\s\S]'/, 'Unexpected token')
    .replace(/,\s*(?:\.\.\.)?".*is not valid JSON$/s, ' (input is not valid JSON)');
}
