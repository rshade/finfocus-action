import * as fs from 'fs';
import * as path from 'path';
import {
  actualCostsSkipReason,
  dismissalPlanPath,
  prepareProjectedInput,
  projectedInputArgs,
  projectedInputDocumentError,
  resolveProjectedInput,
  validateProjectedInputs,
} from '../../src/projected-input.js';

const fixture = (name: string): unknown =>
  JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'finfocus-v0.5.11', name), 'utf8'),
  );
const pulumiPreview = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, '..', 'fixtures', 'finfocus-v0.4.1', 'aws-simple-plan-with-region.json'),
    'utf8',
  ),
);
const terraformPlan = {
  kind: 'terraform-plan',
  flag: '--terraform-plan',
  path: 'tf.json',
} as const;
const pulumiPlan = { kind: 'pulumi-plan', flag: '--pulumi-json', path: 'plan.json' } as const;
const terraformState = {
  kind: 'terraform-state',
  flag: '--terraform-state',
  path: 's.tfstate',
} as const;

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

describe('projectedInputDocumentError', () => {
  const plan = fixture('terraform-plan.json');
  const stateDump = fixture('terraform-show-state.json');

  it.each([
    ['a Terraform plan as terraform-plan-json', terraformPlan, plan],
    ['a no-change Terraform plan', terraformPlan, fixture('terraform-plan-no-changes.json')],
    ['a Pulumi preview as pulumi-plan-json', pulumiPlan, pulumiPreview],
  ])('accepts %s', (_name, input, document) => {
    expect(projectedInputDocumentError(input, document)).toBeUndefined();
  });

  it('rejects terraform show -json state output given as a plan, which prices at $0', () => {
    expect(projectedInputDocumentError(terraformPlan, stateDump)).toBe(
      'tf.json is Terraform state output, not a plan: it has no planned_values. Run ' +
        '`terraform show -json tfplan` on a saved plan, or pass the state with terraform-state.',
    );
  });

  it('points a Terraform plan given as pulumi-plan-json at terraform-plan-json', () => {
    expect(projectedInputDocumentError(pulumiPlan, plan)).toContain(
      'plan.json looks like a Terraform plan; use terraform-plan-json',
    );
  });

  it('points Terraform state output given as pulumi-plan-json at terraform-state', () => {
    expect(projectedInputDocumentError(pulumiPlan, stateDump)).toContain(
      'plan.json looks like Terraform state output; use terraform-state',
    );
  });
});

describe('prepareProjectedInput', () => {
  it('throws the validation error before anything runs', () => {
    expect(() =>
      prepareProjectedInput(
        { pulumiPlanJsonPath: 'plan.json', terraformPlanJsonPath: 't.json', analyzerMode: true },
        false,
        jest.fn(),
      ),
    ).toThrow('analyzer-mode is Pulumi-only');
  });

  it('reports warnings and returns the input with the grouping to use', () => {
    const warn = jest.fn();
    const prepared = prepareProjectedInput(
      { pulumiPlanJsonPath: 'plan.json', terraformPlanJsonPath: 't.json', groupBy: 'tag:env' },
      true,
      warn,
    );
    expect(prepared).toEqual({
      input: { kind: 'terraform-plan', flag: '--terraform-plan', path: 't.json' },
      groupBy: 'resource',
    });
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe('validateProjectedInputs with one file for both inputs', () => {
  it('does not warn when terraform-plan-json is the default plan.json', () => {
    expect(
      validateProjectedInputs(
        { pulumiPlanJsonPath: 'plan.json', terraformPlanJsonPath: './plan.json' },
        true,
      ).warnings,
    ).toEqual([]);
  });
});

describe('dismissalPlanPath', () => {
  it.each([
    ['a Pulumi plan on disk', pulumiPlan, true, 'plan.json'],
    ['a missing Pulumi plan', pulumiPlan, false, undefined],
    ['a Terraform plan, which dismiss rejects', terraformPlan, true, undefined],
    ['a Terraform state', terraformState, true, undefined],
  ])('uses %s', (_name, input, exists, expected) => {
    expect(dismissalPlanPath(input, exists)).toBe(expected);
  });
});

describe('actualCostsSkipReason', () => {
  it('skips cost actual for a Terraform plan only', () => {
    expect(actualCostsSkipReason(terraformPlan)).toContain('cost actual has no --terraform-plan');
    expect(actualCostsSkipReason(pulumiPlan)).toBeUndefined();
    expect(actualCostsSkipReason(terraformState)).toBeUndefined();
  });
});
