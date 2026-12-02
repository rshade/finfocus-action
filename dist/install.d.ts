import { IInstaller, ActionConfiguration } from './types.js';
/**
 * Oldest finfocus release the action installs. v0.5.0 renamed the scoring
 * plugin to scorer, and the action configures only scorer.
 */
export declare const MIN_FINFOCUS_VERSION = "0.5.0";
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
 * Check if the given version can serve as the `pulumi-language-finfocus` language host.
 * Older binaries fail when Pulumi launches them under that name, so the policy pack
 * must not contain the entry for them. Accepts an optional leading "v".
 */
export declare function supportsLanguageHost(version: string): boolean;
export declare function supportsTerraformPlan(version: string): boolean;
export declare function terraformPlanVersionError(version: string): string;
/**
 * Whether `version` (as `getFinfocusVersion` returns it, optionally with a
 * leading "v") is `min` or later. A version that does not parse is never at
 * least `min`, so callers treat an unknown binary as the oldest supported one.
 */
export declare function isAtLeastVersion(version: string, min: string): boolean;
export declare class Installer implements IInstaller {
    install(version: string, config?: ActionConfiguration): Promise<string>;
    private verifyInstallation;
    private resolveVersion;
    private getPlatform;
    private getArch;
    protected getBinaryName(): string;
}
