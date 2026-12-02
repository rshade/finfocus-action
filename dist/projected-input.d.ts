import { ActionConfiguration } from './types.js';
export type ProjectedInputKind = 'pulumi-plan' | 'terraform-plan' | 'terraform-state';
export interface ProjectedInput {
    kind: ProjectedInputKind;
    flag: '--pulumi-json' | '--terraform-plan' | '--terraform-state';
    path: string;
}
type InputPaths = Pick<ActionConfiguration, 'pulumiPlanJsonPath' | 'terraformStatePath' | 'terraformPlanJsonPath'>;
/**
 * Chooses the single input finfocus `cost projected` prices. finfocus treats
 * the input flags as mutually exclusive. A Terraform plan or state wins over
 * the Pulumi plan, whose path always has a default; `validateProjectedInputs`
 * rejects a Terraform plan and state together.
 */
export declare function resolveProjectedInput(config: InputPaths): ProjectedInput;
export declare function projectedInputArgs(input: ProjectedInput): string[];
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
export declare function validateProjectedInputs(config: InputPaths & Partial<Pick<ActionConfiguration, 'analyzerMode' | 'stateOnly' | 'groupBy'>>, pulumiPlanExists: boolean): ProjectedInputValidation;
/**
 * Validates the inputs, reports the warnings, and returns the input to price
 * with the comment grouping to use. Throws when the inputs cannot be combined,
 * so the action stops before it installs anything.
 */
export declare function prepareProjectedInput(config: Parameters<typeof validateProjectedInputs>[0], pulumiPlanExists: boolean, onWarning?: (message: string) => void): {
    input: ProjectedInput;
    groupBy: string | undefined;
};
/**
 * The error for an input file whose content does not match its input. finfocus
 * prices each of these mismatches at a silent $0, which every budget gate passes.
 */
export declare function projectedInputDocumentError(input: ProjectedInput, document: unknown): string | undefined;
/** The plan file dismiss and snooze may read. finfocus rejects --terraform-plan there. */
export declare function dismissalPlanPath(input: ProjectedInput, pulumiPlanExists: boolean): string | undefined;
/** Why `cost actual` cannot run for this input, or undefined when it can. */
export declare function actualCostsSkipReason(input: ProjectedInput): string | undefined;
export {};
