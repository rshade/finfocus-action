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
export {};
