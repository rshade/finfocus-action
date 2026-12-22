import { IInstaller, ActionConfiguration } from './types.js';
/**
 * Oldest finfocus release the action installs. v0.5.0 renamed the scoring
 * plugin to scorer, and the action configures only scorer.
 */
export declare const MIN_FINFOCUS_VERSION = "0.5.0";
/** finfocus versions that inputs newer than the v0.5.0 floor need. */
declare const INPUT_MIN_VERSIONS: {
    /**
     * `cost projected --terraform-plan`. The flag exists from v0.5.2, but v0.5.2 and
     * v0.5.3 print plain text instead of JSON for a plan with no changes.
     */
    readonly 'terraform-plan-json': "0.5.4";
    /** The `stack` block of `cost projected`. */
    readonly 'budget-scope': "0.5.3";
    /** `cost push` (rshade/finfocus#2360). */
    readonly 'push-costs': "0.5.12";
};
export type VersionedInput = keyof typeof INPUT_MIN_VERSIONS;
/**
 * Get the installed finfocus version by running `finfocus --version`.
 * Returns '0.0.0' if version cannot be determined.
 */
export declare function getFinfocusVersion(): Promise<string>;
/**
 * Check if the given version supports exit codes for budget threshold checks.
 * Requires finfocus v0.2.5 or higher.
 */
export declare function supportsExitCodes(version: string): boolean;
/**
 * Check if the given version ships `finfocus cost forecast`.
 * Requires finfocus v0.4.5 or higher. Accepts an optional leading "v".
 */
export declare function supportsForecastCommand(version: string): boolean;
/**
 * Check if the given version supports `--pulumi-state` and `--terraform-plan`
 * on `finfocus cost forecast`. Requires finfocus v0.5.4 or higher.
 */
export declare function supportsForecastStateFlag(version: string): boolean;
/**
 * Check if the given version can serve as the `pulumi-language-finfocus` language host.
 * Older binaries fail when Pulumi launches them under that name, so the policy pack
 * must not contain the entry for them. Accepts an optional leading "v".
 */
export declare function supportsLanguageHost(version: string): boolean;
/** The inputs in use that need a finfocus release newer than the v0.5.0 floor. */
export declare function versionedInputsInUse(config: Pick<ActionConfiguration, 'terraformPlanJsonPath' | 'pushCosts' | 'budgetScope'>): VersionedInput[];
/** The error for an input the installed finfocus is too old for, or undefined. */
export declare function inputVersionError(input: VersionedInput, version: string): string | undefined;
/**
 * Whether `version` (as `getFinfocusVersion` returns it, optionally with a
 * leading "v") is `min` or later. A version that does not parse is never at
 * least `min`, so callers treat an unknown binary as the oldest supported one.
 */
export declare function isAtLeastVersion(version: string, min: string): boolean;
/**
 * Compare two semantic versions.
 * @returns -1 if a < b, 0 if a == b, 1 if a > b
 */
export declare function compareVersions(a: string, b: string): number;
export declare class Installer implements IInstaller {
    install(version: string, config?: ActionConfiguration): Promise<string>;
    private verifyInstallation;
    private resolveVersion;
    private getPlatform;
    private getArch;
    protected getBinaryName(): string;
}
export {};
