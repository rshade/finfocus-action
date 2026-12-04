import { ActionConfiguration, FinfocusErrorEnvelope } from './types.js';
export type BehaviorOnError = 'fail' | 'warn' | 'silent';
/**
 * A guardrail the user turned on (fail-on-cost-increase, fail-on-budget-breach,
 * fail-on-carbon-increase) found a breach. It is a result, not an error, so it
 * fails the job whatever behavior-on-error says.
 */
export declare class GuardrailError extends Error {
    constructor(message: string);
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
export declare function parseBehaviorOnError(raw: string | undefined): BehaviorOnErrorInput;
/**
 * Reads behavior-on-error at startup and reports an unsupported value as a
 * warning, once.
 */
export declare function readBehaviorOnError(raw: string | undefined): BehaviorOnError;
export interface RunErrorContext {
    /**
     * Why behavior-on-error cannot tolerate this error: a guardrail is set and
     * the run stopped before it was checked, or the inputs could not be read.
     * When set, the error fails the job.
     */
    guardrailsUnchecked?: string;
}
export type GuardrailInputs = Pick<ActionConfiguration, 'threshold' | 'failOnBudgetBreach' | 'failOnCarbonIncrease'>;
/**
 * The guardrails this run checks once it reaches them. Analyzer mode and push
 * mode return before the guardrail checks, and the carbon check needs the
 * sustainability analysis, so a guardrail input those runs set is never
 * checked, even when they succeed.
 */
export declare function activeGuardrails(config: GuardrailInputs & Pick<ActionConfiguration, 'analyzerMode' | 'pushCosts' | 'includeSustainability'>): GuardrailInputs;
/**
 * Explains why an error that ended the run cannot be tolerated. The
 * guardrails (fail-on-cost-increase, fail-on-budget-breach,
 * fail-on-carbon-increase) run last, so an error stopped the run before every
 * set guardrail was checked. guardrails comes from activeGuardrails, and is
 * undefined only when the run failed before reading it. Returns undefined when no guardrail is set.
 */
export declare function guardrailsUnchecked(guardrails: GuardrailInputs | undefined): string | undefined;
/**
 * Reports an error that ended the run. behavior-on-error decides between
 * failing, warning and logging. A guardrail breach, an error that left a
 * guardrail unchecked, and a non-Error value always fail. A tolerated error
 * sets the tolerated-error output, since it leaves no report behind.
 */
export declare function reportRunError(error: unknown, behaviorRaw: string | undefined, context?: RunErrorContext): void;
/**
 * Parse the JSON error envelope finfocus prints on stderr for non-zero exits.
 * Handles a bare JSON document as well as log lines preceding the envelope.
 * Returns undefined when stderr does not contain a valid envelope.
 */
export declare function parseErrorEnvelope(stderr: string): FinfocusErrorEnvelope | undefined;
/**
 * Format an error envelope into an actionable error message.
 * `validation_error` is a configuration error; `internal_error` is a finfocus
 * tool failure. Neither is ever a budget result.
 */
export declare function formatEnvelopeError(envelope: FinfocusErrorEnvelope, exitCode: number): string;
/**
 * Returns a JSON.parse error message without the input V8 quotes in it (the
 * unexpected character and the excerpt), so a malformed state or plan never
 * reaches the job log. V8 quotes one UTF-16 code unit as the token, which the
 * non-unicode `[\s\S]` matches even for half of a surrogate pair.
 */
export declare function jsonErrorWithoutExcerpt(err: unknown): string;
