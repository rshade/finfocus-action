import * as fs from 'fs';
import * as path from 'path';
import * as core from '@actions/core';
import {
  parseErrorEnvelope,
  formatEnvelopeError,
  jsonErrorWithoutExcerpt,
  activeGuardrails,
  GuardrailError,
  guardrailsUnchecked,
  parseBehaviorOnError,
  readBehaviorOnError,
  reportRunError,
} from '../../src/errors.js';

jest.mock('@actions/core');

describe('parseErrorEnvelope', () => {
  const fixtureDir = path.join(__dirname, '..', 'fixtures', 'finfocus-v0.4.0');

  it('parses the v0.4.0 validation_error envelope fixture (exit 2)', () => {
    const stderr = fs.readFileSync(path.join(fixtureDir, 'exit2-validation-error.json'), 'utf8');
    const envelope = parseErrorEnvelope(stderr);

    expect(envelope).toBeDefined();
    expect(envelope?.error_code).toBe('validation_error');
    expect(envelope?.message).toContain('loading Pulumi plan: reading plan file');
  });

  it('parses the v0.4.0 internal_error envelope fixture (exit 1)', () => {
    const stderr = fs.readFileSync(path.join(fixtureDir, 'exit1-no-pulumi-project.json'), 'utf8');
    const envelope = parseErrorEnvelope(stderr);

    expect(envelope).toBeDefined();
    expect(envelope?.error_code).toBe('internal_error');
    expect(envelope?.message).toContain('no Pulumi project found');
  });

  it('parses an envelope printed after log lines on stderr', () => {
    const fixture = fs
      .readFileSync(path.join(fixtureDir, 'exit2-validation-error.json'), 'utf8')
      .trim();
    const envelope = parseErrorEnvelope(`some log line\n${fixture}\n`);

    expect(envelope?.error_code).toBe('validation_error');
  });

  it('returns undefined for empty stderr', () => {
    expect(parseErrorEnvelope('')).toBeUndefined();
    expect(parseErrorEnvelope('   \n')).toBeUndefined();
  });

  it('returns undefined for non-JSON stderr', () => {
    expect(parseErrorEnvelope('command failed')).toBeUndefined();
  });

  it('returns undefined for JSON without the envelope fields', () => {
    expect(parseErrorEnvelope('{"foo":"bar"}')).toBeUndefined();
  });
});

describe('formatEnvelopeError', () => {
  it('labels validation_error as a configuration error', () => {
    const message = formatEnvelopeError({ error_code: 'validation_error', message: 'bad plan' }, 2);
    expect(message).toContain('configuration error');
    expect(message).toContain('bad plan');
  });

  it('labels internal_error as a tool failure', () => {
    const message = formatEnvelopeError({ error_code: 'internal_error', message: 'boom' }, 1);
    expect(message).toContain('tool failure');
    expect(message).toContain('boom');
  });

  it('passes through unknown error codes', () => {
    const message = formatEnvelopeError({ error_code: 'weird', message: 'huh' }, 7);
    expect(message).toContain('weird');
    expect(message).toContain('huh');
  });
});

describe('jsonErrorWithoutExcerpt', () => {
  it.each([
    ['the whole input', 'hunter2'],
    ['a truncated head', 'hunter2-secret-value-that-is-long'],
    ['a slice from the middle', '{"aaaaaaaaaaaaaaaaaaaaaaa": 1, "b": hunter2-secret}'],
  ])('drops %s that V8 quotes', (_shape, input) => {
    let error: unknown;
    try {
      JSON.parse(input);
    } catch (err) {
      error = err;
    }
    expect((error as Error).message).toContain('hunter2'.slice(0, 5));
    const reason = jsonErrorWithoutExcerpt(error);
    expect(reason).not.toContain('hunter');
    expect(reason).toContain('input is not valid JSON');
  });

  it.each([
    ['a letter', 'hunter2 {}', 'h'],
    ['a quote', "'secret'", "'"],
    ['half of a surrogate pair', '\u{1F511}key', '\ud83d'],
  ])('drops the unexpected token when it is %s', (_kind, input, token) => {
    let error: unknown;
    try {
      JSON.parse(input);
    } catch (err) {
      error = err;
    }
    expect((error as Error).message).toContain(`Unexpected token '${token}'`);
    expect(jsonErrorWithoutExcerpt(error)).toBe('Unexpected token (input is not valid JSON)');
  });

  it('keeps a JSON error that quotes no input unchanged', () => {
    expect(jsonErrorWithoutExcerpt(new SyntaxError('Unexpected end of JSON input'))).toBe(
      'Unexpected end of JSON input',
    );
  });
});

describe('parseBehaviorOnError', () => {
  it.each([
    ['', 'fail'],
    [' warn ', 'warn'],
    ['silent', 'silent'],
    ['fail', 'fail'],
  ])('reads %p as %p', (raw, expected) => {
    expect(parseBehaviorOnError(raw)).toEqual({ behavior: expected });
  });

  // A value that is close to a supported one is reported, not matched to it.
  it.each(['warning', 'Warn', 'SILENT'])('reports %p and behaves as fail', (raw) => {
    expect(parseBehaviorOnError(raw)).toEqual({
      behavior: 'fail',
      problem: `behavior-on-error "${raw}" is not fail, warn or silent, so an error fails the job. Set it to one of those values.`,
    });
  });
});

describe('readBehaviorOnError', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reports an unsupported value once and behaves as fail', () => {
    expect(readBehaviorOnError('Warn')).toBe('fail');
    expect(core.warning).toHaveBeenCalledTimes(1);
    expect(core.warning).toHaveBeenCalledWith(
      'behavior-on-error "Warn" is not fail, warn or silent, so an error fails the job. Set it to one of those values.',
    );
  });

  it.each([
    ['', 'fail'],
    ['warn', 'warn'],
    ['silent', 'silent'],
  ])('reads %p as %p without a warning', (raw, expected) => {
    expect(readBehaviorOnError(raw)).toBe(expected);
    expect(core.warning).not.toHaveBeenCalled();
  });
});

describe('activeGuardrails', () => {
  const all = { threshold: '50USD', failOnBudgetBreach: true, failOnCarbonIncrease: '10%' };
  const none = { threshold: null, failOnBudgetBreach: false, failOnCarbonIncrease: null };
  const mode = { analyzerMode: false, pushCosts: false, includeSustainability: true };

  it('keeps every set guardrail in a plan run', () => {
    expect(activeGuardrails({ ...all, ...mode })).toEqual(all);
  });

  it.each([
    ['analyzer mode', { analyzerMode: true }],
    ['push mode', { pushCosts: true }],
  ])('drops every guardrail in %s, which returns before the checks', (_name, override) => {
    expect(activeGuardrails({ ...all, ...mode, ...override })).toEqual(none);
  });

  it('drops the carbon guardrail without the sustainability analysis', () => {
    expect(activeGuardrails({ ...all, ...mode, includeSustainability: false })).toEqual({
      ...all,
      failOnCarbonIncrease: null,
    });
  });
});

describe('guardrailsUnchecked', () => {
  const none = { threshold: null, failOnBudgetBreach: false, failOnCarbonIncrease: null };

  it('fails closed when the run failed before reading the guardrails', () => {
    expect(guardrailsUnchecked(undefined)).toBe('the guardrail inputs could not be read');
  });

  it('names the one set guardrail the run did not reach', () => {
    expect(guardrailsUnchecked({ ...none, failOnBudgetBreach: true })).toBe(
      'the run stopped before fail-on-budget-breach was checked',
    );
  });

  it('names every set guardrail the run did not reach', () => {
    const config = { threshold: '50USD', failOnBudgetBreach: true, failOnCarbonIncrease: '10%' };
    expect(guardrailsUnchecked(config)).toBe(
      'the run stopped before fail-on-cost-increase, fail-on-budget-breach, fail-on-carbon-increase were all checked',
    );
  });

  it('returns undefined when no guardrail is set', () => {
    expect(guardrailsUnchecked(none)).toBeUndefined();
  });
});

describe('reportRunError', () => {
  beforeEach(() => jest.clearAllMocks());

  it('fails the job by default', () => {
    reportRunError(new Error('finfocus crashed'), '');
    expect(core.setFailed).toHaveBeenCalledWith('❌ finfocus crashed');
  });

  it('turns an error into a warning with warn', () => {
    reportRunError(new Error('finfocus crashed'), 'warn');
    expect(core.warning).toHaveBeenCalledWith('⚠️ finfocus crashed');
    expect(core.setFailed).not.toHaveBeenCalled();
  });

  it('logs an error without failing with silent', () => {
    reportRunError(new Error('finfocus crashed'), 'silent');
    expect(core.info).toHaveBeenCalledWith('Silent error (not failing): finfocus crashed');
    expect(core.setFailed).not.toHaveBeenCalled();
    expect(core.warning).not.toHaveBeenCalled();
  });

  it('fails on an invalid behavior instead of guessing', () => {
    reportRunError(new Error('finfocus crashed'), 'Warn');
    expect(core.setFailed).toHaveBeenCalledWith('❌ finfocus crashed');
    expect(core.warning).not.toHaveBeenCalled();
  });

  it.each(['warn', 'silent'])('fails with %s when a guardrail was not checked', (behavior) => {
    reportRunError(new Error('Pulumi plan not found: plan.json'), behavior, {
      guardrailsUnchecked: 'the run stopped before fail-on-budget-breach was checked',
    });
    expect(core.setFailed).toHaveBeenCalledWith(
      `❌ Pulumi plan not found: plan.json (behavior-on-error "${behavior}" does not apply: the run stopped before fail-on-budget-breach was checked)`,
    );
    expect(core.warning).not.toHaveBeenCalled();
    expect(core.setOutput).not.toHaveBeenCalled();
  });

  it.each(['warn', 'silent'])('fails a guardrail breach even with %s', (behavior) => {
    reportRunError(new GuardrailError('Budget exceeded'), behavior);
    expect(core.setFailed).toHaveBeenCalledWith('❌ Budget exceeded');
    expect(core.warning).not.toHaveBeenCalled();
  });

  it('fails on a thrown non-Error value', () => {
    reportRunError('boom', 'warn');
    expect(core.setFailed).toHaveBeenCalledWith('❌ Unknown error: boom');
  });

  // action.yml skips the artifact upload on this output: a tolerated error
  // leaves no report to upload.
  it.each(['warn', 'silent'])('marks the run tolerated with %s', (behavior) => {
    reportRunError(new Error('finfocus crashed'), behavior);
    expect(core.setOutput).toHaveBeenCalledWith('tolerated-error', 'true');
  });

  it.each([
    ['a failed run', new Error('finfocus crashed'), 'fail'],
    ['a guardrail breach', new GuardrailError('Budget exceeded'), 'warn'],
  ])('does not mark %s tolerated', (_name, error, behavior) => {
    reportRunError(error, behavior);
    expect(core.setOutput).not.toHaveBeenCalled();
  });
});
