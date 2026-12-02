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
export declare function resolveProjectedInput(config: Pick<ActionConfiguration, 'pulumiPlanJsonPath' | 'terraformStatePath'>): ProjectedInput;
export declare function projectedInputArgs(input: ProjectedInput): string[];
