import { resolveProjectedInput, projectedInputArgs } from '../../src/projected-input.js';

describe('resolveProjectedInput', () => {
  it('uses the Pulumi plan when no Terraform state is configured', () => {
    expect(resolveProjectedInput({ pulumiPlanJsonPath: 'plan.json' })).toEqual({
      kind: 'pulumi-plan',
      flag: '--pulumi-json',
      path: 'plan.json',
    });
  });

  it('treats an empty terraform-state as unset', () => {
    expect(
      resolveProjectedInput({ pulumiPlanJsonPath: 'plan.json', terraformStatePath: '' }).kind,
    ).toBe('pulumi-plan');
  });

  it('prefers the Terraform state over the Pulumi plan', () => {
    expect(
      resolveProjectedInput({
        pulumiPlanJsonPath: 'plan.json',
        terraformStatePath: 'terraform.tfstate',
      }),
    ).toEqual({
      kind: 'terraform-state',
      flag: '--terraform-state',
      path: 'terraform.tfstate',
    });
  });
});

describe('projectedInputArgs', () => {
  it('returns the flag followed by the path', () => {
    expect(
      projectedInputArgs({ kind: 'terraform-state', flag: '--terraform-state', path: 's.tfstate' }),
    ).toEqual(['--terraform-state', 's.tfstate']);
  });
});
