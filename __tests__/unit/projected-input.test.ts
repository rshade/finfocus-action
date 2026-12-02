import {
  resolveProjectedInput,
  projectedInputArgs,
  validateProjectedInputs,
} from '../../src/projected-input.js';

describe('resolveProjectedInput', () => {
  it.each([
    [
      'a Pulumi plan when nothing else is set',
      { pulumiPlanJsonPath: 'plan.json' },
      { kind: 'pulumi-plan', flag: '--pulumi-json', path: 'plan.json' },
    ],
    [
      'an empty terraform-state as unset',
      { pulumiPlanJsonPath: 'plan.json', terraformStatePath: '' },
      { kind: 'pulumi-plan', flag: '--pulumi-json', path: 'plan.json' },
    ],
    [
      'the Terraform state over the Pulumi plan',
      { pulumiPlanJsonPath: 'plan.json', terraformStatePath: 'terraform.tfstate' },
      { kind: 'terraform-state', flag: '--terraform-state', path: 'terraform.tfstate' },
    ],
    [
      'the Terraform plan over the Pulumi plan',
      { pulumiPlanJsonPath: 'plan.json', terraformPlanJsonPath: 'tfplan.json' },
      { kind: 'terraform-plan', flag: '--terraform-plan', path: 'tfplan.json' },
    ],
  ])('uses %s', (_name, config, expected) => {
    expect(resolveProjectedInput(config)).toEqual(expected);
  });
});

describe('projectedInputArgs', () => {
  it('returns the flag followed by the path', () => {
    expect(
      projectedInputArgs({ kind: 'terraform-plan', flag: '--terraform-plan', path: 'tf.json' }),
    ).toEqual(['--terraform-plan', 'tf.json']);
  });
});

describe('validateProjectedInputs', () => {
  const base = { pulumiPlanJsonPath: 'plan.json', groupBy: 'resource' };

  it('accepts a Pulumi plan alone', () => {
    expect(validateProjectedInputs(base, true)).toEqual({ warnings: [], groupBy: 'resource' });
  });

  it('rejects terraform-plan-json together with terraform-state, naming both', () => {
    const result = validateProjectedInputs(
      { ...base, terraformPlanJsonPath: 'tfplan.json', terraformStatePath: 'terraform.tfstate' },
      false,
    );
    expect(result.error).toContain('terraform-plan-json');
    expect(result.error).toContain('terraform-state');
  });

  it('rejects analyzer-mode with terraform-plan-json', () => {
    expect(
      validateProjectedInputs(
        { ...base, terraformPlanJsonPath: 't.json', analyzerMode: true },
        false,
      ).error,
    ).toBe('analyzer-mode is Pulumi-only; remove terraform-plan-json or analyzer-mode.');
  });

  it('rejects state-only with terraform-plan-json', () => {
    expect(
      validateProjectedInputs({ ...base, terraformPlanJsonPath: 't.json', stateOnly: true }, false)
        .error,
    ).toContain('state-only reads a Pulumi state');
  });

  it('warns and uses the Terraform plan when a Pulumi plan file also exists', () => {
    const result = validateProjectedInputs({ ...base, terraformPlanJsonPath: 't.json' }, true);
    expect(result.error).toBeUndefined();
    expect(result.warnings).toEqual([expect.stringContaining('Using --terraform-plan')]);
  });

  it('does not warn about the default plan.json when it is not on disk', () => {
    expect(
      validateProjectedInputs({ ...base, terraformPlanJsonPath: 't.json' }, false).warnings,
    ).toEqual([]);
  });

  it('falls back to resource grouping for tag grouping with a Terraform plan', () => {
    const result = validateProjectedInputs(
      { ...base, terraformPlanJsonPath: 't.json', groupBy: 'tag:env' },
      false,
    );
    expect(result.groupBy).toBe('resource');
    expect(result.warnings).toEqual([expect.stringContaining('group-by tag:env')]);
  });

  it('keeps tag grouping for a Pulumi plan', () => {
    expect(validateProjectedInputs({ ...base, groupBy: 'tag:env' }, true).groupBy).toBe('tag:env');
  });
});
