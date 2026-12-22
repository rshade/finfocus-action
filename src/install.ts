import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import * as core from '@actions/core';
import * as tc from '@actions/tool-cache';
import * as exec from '@actions/exec';
import { IInstaller, ActionConfiguration } from './types.js';

const REPO_OWNER = 'rshade';
const REPO_NAME = 'finfocus';

const MAX_RATE_LIMIT_RETRIES = 3;
const BASE_RETRY_DELAY_MS = 1000;
const MAX_RETRY_DELAY_MS = 10_000;

const RELEASE_LOOKUP_WORKAROUNDS =
  'Set github-token to authenticate the GitHub API request, ' +
  'or pin finfocus-version (for example, v0.5.12) to skip the release lookup.';

function getRetryDelayMs(response: Response, attempt: number): number {
  const retryAfter = response.headers?.get?.('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter.trim());
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(Math.ceil(seconds * 1000), MAX_RETRY_DELAY_MS);
    }
    const retryDateMs = Date.parse(retryAfter);
    if (!Number.isNaN(retryDateMs)) {
      const deltaMs = Math.max(0, retryDateMs - Date.now());
      return Math.min(deltaMs, MAX_RETRY_DELAY_MS);
    }
  }
  return Math.min(BASE_RETRY_DELAY_MS * Math.pow(2, attempt), MAX_RETRY_DELAY_MS);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Oldest finfocus release the action installs. v0.5.0 renamed the scoring
 * plugin to scorer, and the action configures only scorer.
 */
export const MIN_FINFOCUS_VERSION = '0.5.0';

/**
 * Minimum finfocus version that supports exit codes for budget threshold checks.
 */
const EXIT_CODE_MIN_VERSION = '0.2.5';

/**
 * Minimum finfocus version that ships `cost forecast`.
 */
const FORECAST_MIN_VERSION = '0.4.5';

/**
 * Minimum finfocus version that supports `--pulumi-state` and `--terraform-plan`
 * on `cost forecast`.
 */
const FORECAST_STATE_FLAG_MIN_VERSION = '0.5.4';

/**
 * Minimum finfocus version that answers as `pulumi-language-finfocus`, the language host
 * Pulumi 3.270+ launches for policy packs (rshade/finfocus#1917).
 */
const LANGUAGE_HOST_MIN_VERSION = '0.5.4';

/** finfocus versions that inputs newer than the v0.5.0 floor need. */
const INPUT_MIN_VERSIONS = {
  /**
   * `cost projected --terraform-plan`. The flag exists from v0.5.2, but v0.5.2 and
   * v0.5.3 print plain text instead of JSON for a plan with no changes.
   */
  'terraform-plan-json': '0.5.4',
  /** The `stack` block of `cost projected`. */
  'budget-scope': '0.5.3',
  /** `cost push` (rshade/finfocus#2360). */
  'push-costs': '0.5.12',
} as const;

export type VersionedInput = keyof typeof INPUT_MIN_VERSIONS;

/** What `getFinfocusVersion` returns when `finfocus --version` cannot be read. */
const UNKNOWN_VERSION = '0.0.0';

/**
 * Get the installed finfocus version by running `finfocus --version`.
 * Returns '0.0.0' if version cannot be determined.
 */
export async function getFinfocusVersion(): Promise<string> {
  try {
    const output = await exec.getExecOutput('finfocus', ['--version'], {
      ignoreReturnCode: true,
      silent: true,
    });
    // Parse "finfocus v0.2.5" or "finfocus 0.2.5" format
    const match = output.stdout.match(/v?(\d+\.\d+\.\d+)/);
    return match ? match[1] : UNKNOWN_VERSION;
  } catch {
    return UNKNOWN_VERSION;
  }
}

/**
 * Check if the given version supports exit codes for budget threshold checks.
 * Requires finfocus v0.2.5 or higher.
 */
export function supportsExitCodes(version: string): boolean {
  return compareVersions(version, EXIT_CODE_MIN_VERSION) >= 0;
}

/**
 * Check if the given version ships `finfocus cost forecast`.
 * Requires finfocus v0.4.5 or higher. Accepts an optional leading "v".
 */
export function supportsForecastCommand(version: string): boolean {
  return isAtLeastVersion(version, FORECAST_MIN_VERSION);
}

/**
 * Check if the given version supports `--pulumi-state` and `--terraform-plan`
 * on `finfocus cost forecast`. Requires finfocus v0.5.4 or higher.
 */
export function supportsForecastStateFlag(version: string): boolean {
  return isAtLeastVersion(version, FORECAST_STATE_FLAG_MIN_VERSION);
}

/**
 * Check if the given version can serve as the `pulumi-language-finfocus` language host.
 * Older binaries fail when Pulumi launches them under that name, so the policy pack
 * must not contain the entry for them. Accepts an optional leading "v".
 */
export function supportsLanguageHost(version: string): boolean {
  return isAtLeastVersion(version, LANGUAGE_HOST_MIN_VERSION);
}

/** The inputs in use that need a finfocus release newer than the v0.5.0 floor. */
export function versionedInputsInUse(
  config: Pick<ActionConfiguration, 'terraformPlanJsonPath' | 'pushCosts' | 'budgetScope'>,
): VersionedInput[] {
  const inputs: VersionedInput[] = [];
  if (config.terraformPlanJsonPath) {
    inputs.push('terraform-plan-json');
  }
  if (config.pushCosts) {
    inputs.push('push-costs');
  }
  if (config.budgetScope === 'stack') {
    inputs.push('budget-scope');
  }
  return inputs;
}

/** The error for an input the installed finfocus is too old for, or undefined. */
export function inputVersionError(input: VersionedInput, version: string): string | undefined {
  const minimum = INPUT_MIN_VERSIONS[input];
  if (isAtLeastVersion(version, minimum)) {
    return undefined;
  }
  const installed = version.replace(/^v/, '');
  const found =
    installed === UNKNOWN_VERSION
      ? ', and the installed finfocus version could not be read.'
      : ` (installed v${installed}).`;
  return (
    `${input} needs finfocus v${minimum} or later${found} ` +
    `Set finfocus-version to latest or v${minimum}+.`
  );
}

/**
 * Whether `version` (as `getFinfocusVersion` returns it, optionally with a
 * leading "v") is `min` or later. A version that does not parse is never at
 * least `min`, so callers treat an unknown binary as the oldest supported one.
 */
export function isAtLeastVersion(version: string, min: string): boolean {
  const normalized = version.replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(normalized)) {
    return false;
  }
  return compareVersions(normalized, min) >= 0;
}

/**
 * Compare two semantic versions.
 * @returns -1 if a < b, 0 if a == b, 1 if a > b
 */
export function compareVersions(a: string, b: string): number {
  const [aMajor, aMinor, aPatch] = a.split('.').map(Number);
  const [bMajor, bMinor, bPatch] = b.split('.').map(Number);

  if (aMajor > bMajor) return 1;
  if (aMajor < bMajor) return -1;
  if (aMinor > bMinor) return 1;
  if (aMinor < bMinor) return -1;
  if (aPatch > bPatch) return 1;
  if (aPatch < bPatch) return -1;
  return 0;
}

/**
 * Check if a tag name matches the stable CLI release pattern (v<major>.<minor>.<patch>).
 * Excludes prefixed tags like kubernetes-v*, scorer-v*, and other non-CLI tags.
 */
function isStableCliRelease(tagName: string): boolean {
  return /^v\d+\.\d+\.\d+$/.test(tagName);
}

export class Installer implements IInstaller {
  async install(version: string, config?: ActionConfiguration): Promise<string> {
    const debug = config?.debug === true;
    const platform = this.getPlatform();
    const arch = this.getArch();

    if (debug) {
      core.info(`=== Installer: Starting installation ===`);
      core.info(`  Requested version: ${version}`);
      core.info(`  Detected OS platform: ${os.platform()}`);
      core.info(`  Detected OS arch: ${os.arch()}`);
      core.info(`  Mapped platform: ${platform}`);
      core.info(`  Mapped arch: ${arch}`);
    } else {
      core.info(`Installing finfocus (${version})...`);
    }

    const token = config?.githubToken?.trim() || undefined;
    const resolvedVersion = await this.resolveVersion(version, debug, token);
    if (debug) core.info(`  Resolved version: ${resolvedVersion}`);
    if (compareVersions(resolvedVersion, MIN_FINFOCUS_VERSION) < 0) {
      throw new Error(
        `finfocus ${resolvedVersion} is not supported. finfocus-action needs finfocus ` +
          `v${MIN_FINFOCUS_VERSION} or later; set finfocus-version to latest or a newer release.`,
      );
    }

    if (debug) core.info(`=== Checking tool cache ===`);
    const cached = tc.find('finfocus', resolvedVersion, arch);
    if (cached) {
      if (debug) {
        core.info(`  Cache HIT: Found finfocus at ${cached}`);
        core.info(`  Binary path: ${path.join(cached, this.getBinaryName())}`);
      }
      core.addPath(cached);
      await this.verifyInstallation(debug);
      return path.join(cached, this.getBinaryName());
    }
    if (debug) core.info(`  Cache MISS: Will download`);

    const ext = platform === 'windows' ? 'zip' : 'tar.gz';
    const assetName = `finfocus-v${resolvedVersion}-${platform}-${arch}.${ext}`;
    const downloadUrl = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/download/v${resolvedVersion}/${assetName}`;

    if (debug) {
      core.info(`=== Download Details ===`);
      core.info(`  Asset name: ${assetName}`);
      core.info(`  Download URL: ${downloadUrl}`);
    }

    let downloadPath: string;
    try {
      if (debug) core.info(`  Starting download...`);
      const downloadStart = Date.now();
      downloadPath = await tc.downloadTool(downloadUrl);
      if (debug) {
        core.info(`  Download completed in ${Date.now() - downloadStart}ms`);
        core.info(`  Downloaded to: ${downloadPath}`);
        const downloadStats = fs.statSync(downloadPath);
        core.info(`  Downloaded file size: ${downloadStats.size} bytes`);
      }
    } catch (err) {
      core.error(`  Download FAILED`);
      throw new Error(
        `Failed to download finfocus from ${downloadUrl}. ` +
          `Check if version ${resolvedVersion} exists and has ${assetName} asset. ` +
          `Error: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }

    let extractPath: string;
    try {
      if (debug) {
        core.info(`=== Extracting archive ===`);
        core.info(`  Archive type: ${ext}`);
      }
      const extractStart = Date.now();

      if (platform === 'windows') {
        extractPath = await tc.extractZip(downloadPath);
      } else {
        extractPath = await tc.extractTar(downloadPath);
      }

      if (debug) {
        core.info(`  Extraction completed in ${Date.now() - extractStart}ms`);
        core.info(`  Extracted to: ${extractPath}`);
        const extractedFiles = fs.readdirSync(extractPath);
        core.info(`  Extracted files: ${extractedFiles.join(', ')}`);
      }
    } catch (err) {
      core.error(`  Extraction FAILED`);
      throw new Error(
        `Failed to extract finfocus archive. Error: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }

    if (debug) core.info(`=== Caching binary ===`);
    const cachedPath = await tc.cacheDir(extractPath, 'finfocus', resolvedVersion, arch);
    core.addPath(cachedPath);

    const binaryPath = path.join(cachedPath, this.getBinaryName());

    if (platform !== 'windows') {
      await exec.exec('chmod', ['+x', binaryPath], { silent: !debug });
    }

    await this.verifyInstallation(debug);

    if (debug) {
      core.info(`=== Installation complete ===`);
      core.info(`  Final binary path: ${binaryPath}`);
    }
    return binaryPath;
  }

  private async verifyInstallation(debug: boolean): Promise<void> {
    if (debug) core.info(`=== Verifying installation ===`);
    try {
      if (debug) core.info(`  Running: finfocus --version`);
      const output = await exec.getExecOutput('finfocus', ['--version'], {
        silent: !debug,
        ignoreReturnCode: true,
      });
      if (debug) {
        core.info(`  Exit code: ${output.exitCode}`);
        core.info(`  Stdout: ${output.stdout.trim()}`);
      }

      if (output.exitCode !== 0) {
        core.warning(`  finfocus --version returned non-zero exit code: ${output.exitCode}`);
      } else if (debug) {
        core.info(`  Verification successful`);
      }
    } catch (err) {
      if (debug)
        core.warning(`  Verification FAILED: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (debug) {
      core.info(`  Checking PATH for finfocus...`);
      try {
        const whichOutput = await exec.getExecOutput('which', ['finfocus'], {
          silent: true,
          ignoreReturnCode: true,
        });
        core.info(`  which finfocus: ${whichOutput.stdout.trim() || '(not found)'}`);
      } catch {
        core.info(`  which command failed`);
      }
    }
  }

  private async resolveVersion(
    version: string,
    debug: boolean,
    githubToken?: string,
  ): Promise<string> {
    if (version !== 'latest') {
      return version.replace(/^v/, '');
    }

    if (debug) core.info(`=== Resolving 'latest' version ===`);
    const apiUrl = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases?per_page=100`;

    let useAuth = Boolean(githubToken);
    let didFallbackAnonymous = false;
    let rateLimitRetries = 0;

    if (debug) {
      core.info(`  github-token: ${useAuth ? '[PROVIDED]' : '[EMPTY]'}`);
    }

    let response: Response;
    for (;;) {
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'finfocus-action',
      };
      if (useAuth && githubToken) {
        headers.Authorization = `Bearer ${githubToken}`;
      }

      response = await fetch(apiUrl, { headers });

      if (response.status === 401 && useAuth && !didFallbackAnonymous) {
        core.warning(
          'GitHub API returned 401 for the configured github-token; retrying release lookup without authentication.',
        );
        useAuth = false;
        didFallbackAnonymous = true;
        continue;
      }

      if (
        (response.status === 403 || response.status === 429) &&
        rateLimitRetries < MAX_RATE_LIMIT_RETRIES
      ) {
        const delayMs = getRetryDelayMs(response, rateLimitRetries);
        rateLimitRetries += 1;
        core.warning(
          `GitHub API returned ${response.status} (${response.statusText}); retrying release lookup ` +
            `(${rateLimitRetries}/${MAX_RATE_LIMIT_RETRIES}) in ${delayMs}ms.`,
        );
        await sleep(delayMs);
        continue;
      }

      break;
    }

    if (!response.ok) {
      throw new Error(
        `Failed to fetch releases: ${response.status} ${response.statusText}. ${RELEASE_LOOKUP_WORKAROUNDS}`,
      );
    }

    const releases = (await response.json()) as Array<{
      tag_name: string;
      prerelease: boolean;
      draft: boolean;
    }>;

    if (debug) {
      core.info(`  Total releases fetched: ${releases.length}`);
    }

    // Filter to stable CLI releases (not prefixed, not prerelease/draft)
    const stableReleases = releases.filter(
      (r) => isStableCliRelease(r.tag_name) && !r.prerelease && !r.draft,
    );

    if (stableReleases.length === 0) {
      throw new Error(
        `No stable release found matching v<major>.<minor>.<patch> pattern in the first 100 releases`,
      );
    }

    // Sort by semantic version (descending) to get the highest version
    stableReleases.sort((a, b) => {
      const aVersion = a.tag_name.replace(/^v/, '');
      const bVersion = b.tag_name.replace(/^v/, '');
      return compareVersions(bVersion, aVersion); // b - a for descending order
    });

    const latestRelease = stableReleases[0];
    if (debug) {
      core.info(`  Stable releases found: ${stableReleases.length}`);
      core.info(`  Selected tag_name: ${latestRelease.tag_name}`);
    }

    return latestRelease.tag_name.replace(/^v/, '');
  }

  private getPlatform(): string {
    const p = os.platform();
    if (p === 'win32') return 'windows';
    if (p === 'darwin') return 'macos';
    return p;
  }

  private getArch(): string {
    const a = os.arch();
    if (a === 'x64') return 'amd64';
    if (a === 'arm64') return 'arm64';
    return a;
  }

  protected getBinaryName(): string {
    return os.platform() === 'win32' ? 'finfocus.exe' : 'finfocus';
  }
}
