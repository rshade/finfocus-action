import * as core from '@actions/core';
import * as path from 'path';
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
  if (
    pulumiPlanExists &&
    path.resolve(config.pulumiPlanJsonPath) !== path.resolve(config.terraformPlanJsonPath)
  ) {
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

/**
 * Validates the inputs, reports the warnings, and returns the input to price
 * with the comment grouping to use. Throws when the inputs cannot be combined,
 * so the action stops before it installs anything.
 */
export function prepareProjectedInput(
  config: Parameters<typeof validateProjectedInputs>[0],
  pulumiPlanExists: boolean,
  onWarning: (message: string) => void = core.warning,
): { input: ProjectedInput; groupBy: string | undefined } {
  const check = validateProjectedInputs(config, pulumiPlanExists);
  if (check.error) {
    throw new Error(check.error);
  }
  check.warnings.forEach((warning) => onWarning(warning));
  return { input: resolveProjectedInput(config), groupBy: check.groupBy };
}

/**
 * `terraform show -json` output: a saved plan has `planned_values`, while
 * `terraform show -json` without a plan file prints the state, which has
 * `values` instead. OpenTofu writes the same keys.
 */
function terraformDocumentKind(document: unknown): 'plan' | 'state' | undefined {
  if (typeof document !== 'object' || document === null) {
    return undefined;
  }
  const record = document as Record<string, unknown>;
  if (typeof record.format_version !== 'string' || typeof record.terraform_version !== 'string') {
    return undefined;
  }
  return typeof record.planned_values === 'object' && record.planned_values !== null
    ? 'plan'
    : 'state';
}

/**
 * The error for an input file whose content does not match its input. finfocus
 * prices each of these mismatches at a silent $0, which every budget gate passes.
 */
export function projectedInputDocumentError(
  input: ProjectedInput,
  document: unknown,
): string | undefined {
  const kind = terraformDocumentKind(document);
  if (input.kind === 'terraform-plan' && kind === 'state') {
    return (
      `${input.path} is Terraform state output, not a plan: it has no planned_values. Run ` +
      '`terraform show -json tfplan` on a saved plan, or pass the state with terraform-state.'
    );
  }
  if (input.kind === 'pulumi-plan' && kind === 'plan') {
    return (
      `${input.path} looks like a Terraform plan; use terraform-plan-json instead of ` +
      'pulumi-plan-json. As a Pulumi plan it would price at $0.'
    );
  }
  if (input.kind === 'pulumi-plan' && kind === 'state') {
    return (
      `${input.path} looks like Terraform state output; use terraform-state instead of ` +
      'pulumi-plan-json. As a Pulumi plan it would price at $0.'
    );
  }
  return undefined;
}

/** The plan file dismiss and snooze may read. finfocus rejects --terraform-plan there. */
export function dismissalPlanPath(
  input: ProjectedInput,
  pulumiPlanExists: boolean,
): string | undefined {
  return input.kind === 'pulumi-plan' && pulumiPlanExists ? input.path : undefined;
}

/** Why `cost actual` cannot run for this input, or undefined when it can. */
export function actualCostsSkipReason(input: ProjectedInput): string | undefined {
  return input.kind === 'terraform-plan'
    ? 'cost actual has no --terraform-plan; actual costs are not available for a Terraform plan input.'
    : undefined;
}
