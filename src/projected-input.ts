import { ActionConfiguration } from './types.js';

export type ProjectedInputKind = 'pulumi-plan' | 'terraform-state';

export interface ProjectedInput {
  kind: ProjectedInputKind;
  flag: '--pulumi-json' | '--terraform-state';
  path: string;
}

/**
 * Chooses the single input finfocus `cost projected` prices. finfocus treats
 * the input flags as mutually exclusive; a configured Terraform state wins
 * because the Pulumi plan path always has a default.
 */
export function resolveProjectedInput(
  config: Pick<ActionConfiguration, 'pulumiPlanJsonPath' | 'terraformStatePath'>,
): ProjectedInput {
  if (config.terraformStatePath) {
    return { kind: 'terraform-state', flag: '--terraform-state', path: config.terraformStatePath };
  }
  return { kind: 'pulumi-plan', flag: '--pulumi-json', path: config.pulumiPlanJsonPath };
}

export function projectedInputArgs(input: ProjectedInput): string[] {
  return [input.flag, input.path];
}
