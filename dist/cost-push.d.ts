import { ActionConfiguration, CostPushResult } from './types.js';
type PushConfig = Partial<Pick<ActionConfiguration, 'pushCosts' | 'pushDryRun' | 'pulumiStack' | 'pulumiProjectDir' | 'analyzerMode' | 'stateOnly' | 'terraformPlanJsonPath' | 'terraformStatePath' | 'generateArtifact' | 'debug'>>;
export interface CostPushValidation {
    /** Set when push-costs cannot run with the other inputs; the action must fail. */
    error?: string;
    warnings: string[];
}
/**
 * Checks the push inputs before anything is installed. `finfocus cost push`
 * reads a deployed Pulumi Cloud stack, so push mode replaces the plan analysis
 * and cannot run with the inputs that pick another mode or input, or with
 * generate-artifact, whose upload step needs the report push mode never writes.
 */
export declare function validateCostPushInputs(config: PushConfig): CostPushValidation;
export declare function costPushArgs(config: PushConfig): string[];
/** Reads the JSON result, wrapped in a `finfocus` key or not; undefined for anything else. */
export declare function parseCostPushResult(stdout: string): CostPushResult | undefined;
export declare function costPushLines(result: CostPushResult): string[];
/**
 * finfocus v0.5.12 decides each cost tag from its own coverage: a basis with
 * no priced resource and at least one unpriced one has no total, and a live
 * push leaves the stack without that tag (removed or already absent) and still
 * exits 0, as on a runner with no pricing plugin. A tag whose removal failed is
 * left out: the step fails with its reason.
 */
export declare function costPushCoverageWarning(result: CostPushResult): string | undefined;
/**
 * Runs `finfocus cost push` in the Pulumi project directory. finfocus v0.5.12
 * finds the project in its working directory and ignores `--project-dir`, so
 * the directory is the process working directory. The result is set as the
 * `cost-push-result` output, also when a write failed.
 */
export declare function runCostPush(config: PushConfig): Promise<CostPushResult>;
export {};
