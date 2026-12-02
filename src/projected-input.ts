import { ActionConfiguration } from './types.js';

export type ProjectedInputKind = 'pulumi-plan' | 'terraform-plan' | 'terraform-state';

export interface ProjectedInput {
  kind: ProjectedInputKind;
  flag: '--pulumi-json' | '--terraform-plan' | '--terraform-state';
  path: string;
}

type InputPaths = Pick<
  ActionConfiguration,
  'pulumiPlanJsonPath' | 'terraformStatePath' | 'terraformPlanJsonPath'
>;

/**
 * Chooses the single input finfocus `cost projected` prices. finfocus treats
 * the input flags as mutually exclusive. A Terraform plan or state wins over
 * the Pulumi plan, whose path always has a default; `validateProjectedInputs`
 * rejects a Terraform plan and state together.
 */
export function resolveProjectedInput(config: InputPaths): ProjectedInput {
  if (config.terraformPlanJsonPath) {
    return { kind: 'terraform-plan', flag: '--terraform-plan', path: config.terraformPlanJsonPath };
  }
  if (config.terraformStatePath) {
    return { kind: 'terraform-state', flag: '--terraform-state', path: config.terraformStatePath };
  }
  return { kind: 'pulumi-plan', flag: '--pulumi-json', path: config.pulumiPlanJsonPath };
}

export function projectedInputArgs(input: ProjectedInput): string[] {
  return [input.flag, input.path];
}

export interface ProjectedInputValidation {
  /** Set when the inputs cannot be combined; the action must fail. */
  error?: string;
  warnings: string[];
  /** The comment grouping to use; tag grouping needs Pulumi plan tags. */
  groupBy: string | undefined;
}

/**
 * Checks the projected input against the other inputs before anything runs.
 * `pulumiPlanExists` says whether the `pulumi-plan-json` file is on disk.
 */
export function validateProjectedInputs(
  config: InputPaths & Partial<Pick<ActionConfiguration, 'analyzerMode' | 'stateOnly' | 'groupBy'>>,
  pulumiPlanExists: boolean,
): ProjectedInputValidation {
  const warnings: string[] = [];
  const groupBy = config.groupBy;
  if (!config.terraformPlanJsonPath) {
    return { warnings, groupBy };
  }
  if (config.terraformStatePath) {
    return {
      error:
        'terraform-plan-json and terraform-state are both set. One prices a plan diff and the ' +
        'other a deployed total; set only one.',
      warnings,
      groupBy,
    };
  }
  if (config.analyzerMode) {
    return {
      error: 'analyzer-mode is Pulumi-only; remove terraform-plan-json or analyzer-mode.',
      warnings,
      groupBy,
    };
  }
  if (config.stateOnly) {
    return {
      error:
        'state-only reads a Pulumi state (overview --state-only --pulumi-state); remove ' +
        'terraform-plan-json or state-only.',
      warnings,
      groupBy,
    };
  }
  if (pulumiPlanExists) {
    warnings.push(
      `Both pulumi-plan-json ("${config.pulumiPlanJsonPath}") and terraform-plan-json ` +
        `("${config.terraformPlanJsonPath}") are present; finfocus treats them as mutually ` +
        'exclusive. Using --terraform-plan.',
    );
  }
  if (groupBy?.startsWith('tag:')) {
    warnings.push(
      `group-by ${groupBy} reads tags from a Pulumi plan, which a Terraform plan input does not ` +
        'have. Grouping by resource instead.',
    );
    return { warnings, groupBy: 'resource' };
  }
  return { warnings, groupBy };
}
