import * as os from 'os';
import * as tc from '@actions/tool-cache';
import * as core from '@actions/core';
import * as exec from '@actions/exec';
import * as fs from 'fs';
import {
  Installer,
  getFinfocusVersion,
  supportsExitCodes,
  supportsForecastCommand,
  supportsForecastStateFlag,
  supportsLanguageHost,
  isAtLeastVersion,
  inputVersionError,
  versionedInputsInUse,
} from '../../src/install.js';

jest.mock('os');
jest.mock('@actions/tool-cache');
jest.mock('@actions/core');
jest.mock('@actions/exec');
jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  statSync: jest.fn(),
  readdirSync: jest.fn(),
  existsSync: jest.fn(),
}));

global.fetch = jest.fn();

describe('Installer', () => {
  let installer: Installer;

  beforeEach(() => {
    installer = new Installer();
    jest.clearAllMocks();
    (tc.find as jest.Mock).mockReturnValue('');
    (exec.exec as jest.Mock).mockResolvedValue(0);
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({ tag_name: 'v0.1.3' }),
    });

    // Mock fs calls
    (fs.statSync as jest.Mock).mockReturnValue({ size: 1000 });
    (fs.readdirSync as jest.Mock).mockReturnValue(['finfocus']);
    (fs.existsSync as jest.Mock).mockReturnValue(true);
  });

  it('should detect linux x64 correctly', async () => {
    (os.platform as jest.Mock).mockReturnValue('linux');
    (os.arch as jest.Mock).mockReturnValue('x64');
    (tc.downloadTool as jest.Mock).mockResolvedValue('download-path');
    (tc.extractTar as jest.Mock).mockResolvedValue('extract-path');
    (tc.cacheDir as jest.Mock).mockResolvedValue('cached-path');

    await installer.install('1.0.0');

    expect(core.addPath).toHaveBeenCalledWith('cached-path');
    expect(tc.extractTar).toHaveBeenCalledWith('download-path');
    expect(exec.exec).toHaveBeenCalledWith('chmod', ['+x', 'cached-path/finfocus'], {
      silent: true,
    });
  });

  it('should detect win32 arm64 correctly and use zip', async () => {
    (os.platform as jest.Mock).mockReturnValue('win32');
    (os.arch as jest.Mock).mockReturnValue('arm64');
    (tc.downloadTool as jest.Mock).mockResolvedValue('download-path');
    (tc.extractZip as jest.Mock).mockResolvedValue('extract-path');
    (tc.cacheDir as jest.Mock).mockResolvedValue('cached-path');

    await installer.install('1.1.0');

    expect(tc.downloadTool).toHaveBeenCalledWith(
      'https://github.com/rshade/finfocus/releases/download/v1.1.0/finfocus-v1.1.0-windows-arm64.zip',
    );
    expect(tc.extractZip).toHaveBeenCalledWith('download-path');
    expect(exec.exec).not.toHaveBeenCalled();
  });

  it('should detect darwin x64 correctly', async () => {
    (os.platform as jest.Mock).mockReturnValue('darwin');
    (os.arch as jest.Mock).mockReturnValue('x64');
    (tc.downloadTool as jest.Mock).mockResolvedValue('download-path');
    (tc.extractTar as jest.Mock).mockResolvedValue('extract-path');
    (tc.cacheDir as jest.Mock).mockResolvedValue('cached-path');

    await installer.install('1.2.0');

    expect(tc.downloadTool).toHaveBeenCalledWith(
      'https://github.com/rshade/finfocus/releases/download/v1.2.0/finfocus-v1.2.0-macos-amd64.tar.gz',
    );
  });

  it('should resolve latest version by finding newest stable v* release', async () => {
    (os.platform as jest.Mock).mockReturnValue('linux');
    (os.arch as jest.Mock).mockReturnValue('x64');
    (tc.downloadTool as jest.Mock).mockResolvedValue('download-path');
    (tc.extractTar as jest.Mock).mockResolvedValue('extract-path');
    (tc.cacheDir as jest.Mock).mockResolvedValue('cached-path');

    const releasesList = [
      { tag_name: 'v0.5.9', prerelease: false, draft: false },
      { tag_name: 'v0.5.11', prerelease: false, draft: false },
      { tag_name: 'kubernetes-v0.1.3', prerelease: false, draft: false },
      { tag_name: 'scorer-v0.1.5', prerelease: false, draft: false },
      { tag_name: 'v0.4.6', prerelease: false, draft: false },
      { tag_name: 'v0.6.0-rc.1', prerelease: true, draft: false },
      { tag_name: 'v0.6.0', prerelease: false, draft: true },
    ];

    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => releasesList,
    });

    await installer.install('latest');

    expect(global.fetch).toHaveBeenCalledWith(
      'https://api.github.com/repos/rshade/finfocus/releases?per_page=100',
      expect.objectContaining({
        headers: expect.objectContaining({
          Accept: 'application/vnd.github.v3+json',
        }),
      }),
    );
    expect(tc.downloadTool).toHaveBeenCalledWith(
      'https://github.com/rshade/finfocus/releases/download/v0.5.11/finfocus-v0.5.11-linux-amd64.tar.gz',
    );
  });

  it('rejects a pinned finfocus older than v0.5.0 before using the cache or downloading', async () => {
    (os.platform as jest.Mock).mockReturnValue('linux');
    (os.arch as jest.Mock).mockReturnValue('x64');
    (tc.find as jest.Mock).mockReturnValue('/cached/finfocus');

    await expect(installer.install('v0.4.0')).rejects.toThrow(
      /finfocus 0\.4\.0 is not supported.*v0\.5\.0 or later/,
    );
    expect(tc.find).not.toHaveBeenCalled();
    expect(tc.downloadTool).not.toHaveBeenCalled();
  });

  it('accepts finfocus v0.5.0 exactly', async () => {
    (os.platform as jest.Mock).mockReturnValue('linux');
    (os.arch as jest.Mock).mockReturnValue('x64');
    (tc.find as jest.Mock).mockReturnValue('/cached/finfocus');

    await expect(installer.install('v0.5.0')).resolves.toBe('/cached/finfocus/finfocus');
    expect(tc.find).toHaveBeenCalledWith('finfocus', '0.5.0', 'amd64');
  });

  it('rejects latest when it resolves below v0.5.0', async () => {
    (os.platform as jest.Mock).mockReturnValue('linux');
    (os.arch as jest.Mock).mockReturnValue('x64');
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => [{ tag_name: 'v0.4.6', prerelease: false, draft: false }],
    });

    await expect(installer.install('latest')).rejects.toThrow(/finfocus 0\.4\.6 is not supported/);
    expect(tc.downloadTool).not.toHaveBeenCalled();
  });

  it('should throw error when no stable v* release is found', async () => {
    (os.platform as jest.Mock).mockReturnValue('linux');
    (os.arch as jest.Mock).mockReturnValue('x64');

    const releasesList = [
      { tag_name: 'kubernetes-v0.1.3', prerelease: false, draft: false },
      { tag_name: 'jev-v0.1.1', prerelease: false, draft: false },
      { tag_name: 'v0.5.0-rc.1', prerelease: true, draft: false },
    ];

    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => releasesList,
    });

    await expect(installer.install('latest')).rejects.toThrow(/No stable release found/);
  });

  it('should throw error when releases list is empty', async () => {
    (os.platform as jest.Mock).mockReturnValue('linux');
    (os.arch as jest.Mock).mockReturnValue('x64');

    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => [],
    });

    await expect(installer.install('latest')).rejects.toThrow(/No stable release found/);
  });

  it('should use cached version if available', async () => {
    (os.platform as jest.Mock).mockReturnValue('linux');
    (os.arch as jest.Mock).mockReturnValue('x64');
    (tc.find as jest.Mock).mockReturnValue('/cached/finfocus');

    const result = await installer.install('1.0.0');

    expect(tc.downloadTool).not.toHaveBeenCalled();
    expect(core.addPath).toHaveBeenCalledWith('/cached/finfocus');
    expect(result).toBe('/cached/finfocus/finfocus');
  });

  describe('resolveVersion GitHub API auth and retries', () => {
    const releaseOk = () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => [{ tag_name: 'v0.5.12', prerelease: false, draft: false }],
    });

    beforeEach(() => {
      (os.platform as jest.Mock).mockReturnValue('linux');
      (os.arch as jest.Mock).mockReturnValue('x64');
      (tc.find as jest.Mock).mockReturnValue('/cached/finfocus');
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('sends Authorization: Bearer header when githubToken is provided and never logs it', async () => {
      const secret = 'ghp_super_secret_token_value';
      (global.fetch as jest.Mock).mockResolvedValueOnce(releaseOk());

      await installer.install('latest', { githubToken: secret, debug: true } as any);

      expect(global.fetch).toHaveBeenCalledTimes(1);
      const headers = (global.fetch as jest.Mock).mock.calls[0][1].headers;
      expect(headers.Authorization).toBe(`Bearer ${secret}`);

      const logged = [
        ...(core.info as jest.Mock).mock.calls,
        ...(core.warning as jest.Mock).mock.calls,
        ...(core.error as jest.Mock).mock.calls,
        ...(core.debug as jest.Mock).mock.calls,
      ]
        .flat()
        .join('\n');
      expect(logged).not.toContain(secret);
    });

    it('omits Authorization header when no token is provided', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce(releaseOk());

      await installer.install('latest', { githubToken: '' } as any);

      expect(global.fetch).toHaveBeenCalledTimes(1);
      const headers = (global.fetch as jest.Mock).mock.calls[0][1].headers;
      expect(headers.Authorization).toBeUndefined();
    });

    it('retries once without Authorization header on 401 and succeeds', async () => {
      const secret = 'ghs_ghes_token';
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: false,
          status: 401,
          statusText: 'Unauthorized',
        })
        .mockResolvedValueOnce(releaseOk());

      await installer.install('latest', { githubToken: secret } as any);

      expect(global.fetch).toHaveBeenCalledTimes(2);
      expect((global.fetch as jest.Mock).mock.calls[0][1].headers.Authorization).toBe(
        `Bearer ${secret}`,
      );
      expect((global.fetch as jest.Mock).mock.calls[1][1].headers.Authorization).toBeUndefined();
      expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('401'));
    });

    it('stops after one anonymous retry when 401 persists', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
      });

      await expect(
        installer.install('latest', { githubToken: 'ghs_bad_token' } as any),
      ).rejects.toThrow(/github-token.*finfocus-version/i);
      expect(global.fetch).toHaveBeenCalledTimes(2);
    });

    it('retries 403 and 429 rate-limit responses and succeeds', async () => {
      jest.useFakeTimers();
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: false,
          status: 403,
          statusText: 'rate limit exceeded',
          headers: new Headers(),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          statusText: 'Too Many Requests',
          headers: new Headers({ 'retry-after': '2' }),
        })
        .mockResolvedValueOnce(releaseOk());

      const installPromise = installer.install('latest');
      await jest.runAllTimersAsync();
      await installPromise;

      expect(global.fetch).toHaveBeenCalledTimes(3);
      expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('in 1000ms'));
      expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('in 2000ms'));
    });

    it('caps retry-after header delay at 10000ms', async () => {
      jest.useFakeTimers();
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          statusText: 'Too Many Requests',
          headers: new Headers({ 'retry-after': '120' }),
        })
        .mockResolvedValueOnce(releaseOk());

      const installPromise = installer.install('latest');
      await jest.runAllTimersAsync();
      await installPromise;

      expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('in 10000ms'));
    });

    it('fails with both workarounds after exhausting rate-limit retries', async () => {
      jest.useFakeTimers();
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: false,
        status: 403,
        statusText: 'rate limit exceeded',
        headers: new Headers(),
      });

      const installPromise = installer.install('latest');
      const assertion = expect(installPromise).rejects.toThrow(
        /github-token[\s\S]*finfocus-version/,
      );
      await jest.runAllTimersAsync();
      await assertion;

      // 1 initial attempt + 3 retries
      expect(global.fetch).toHaveBeenCalledTimes(4);
    });
  });
});

describe('getFinfocusVersion', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should parse version from "finfocus v0.2.5" format', async () => {
    (exec.getExecOutput as jest.Mock).mockResolvedValue({
      exitCode: 0,
      stdout: 'finfocus v0.2.5',
      stderr: '',
    });

    const version = await getFinfocusVersion();
    expect(version).toBe('0.2.5');
  });

  it('should parse version from "finfocus 0.2.5" format (no v prefix)', async () => {
    (exec.getExecOutput as jest.Mock).mockResolvedValue({
      exitCode: 0,
      stdout: 'finfocus 0.2.5',
      stderr: '',
    });

    const version = await getFinfocusVersion();
    expect(version).toBe('0.2.5');
  });

  it('should return 0.0.0 when version cannot be parsed', async () => {
    (exec.getExecOutput as jest.Mock).mockResolvedValue({
      exitCode: 0,
      stdout: 'finfocus unknown version',
      stderr: '',
    });

    const version = await getFinfocusVersion();
    expect(version).toBe('0.0.0');
  });

  it('should return 0.0.0 when command fails', async () => {
    (exec.getExecOutput as jest.Mock).mockRejectedValue(new Error('Command not found'));

    const version = await getFinfocusVersion();
    expect(version).toBe('0.0.0');
  });

  it('should handle multi-line output', async () => {
    (exec.getExecOutput as jest.Mock).mockResolvedValue({
      exitCode: 0,
      stdout: 'finfocus version 0.3.0\nbuilt at 2026-02-02',
      stderr: '',
    });

    const version = await getFinfocusVersion();
    expect(version).toBe('0.3.0');
  });
});

describe('supportsExitCodes', () => {
  it('should return true for version 0.2.5', () => {
    expect(supportsExitCodes('0.2.5')).toBe(true);
  });

  it('should return true for version 0.2.6 (newer patch)', () => {
    expect(supportsExitCodes('0.2.6')).toBe(true);
  });

  it('should return true for version 0.3.0 (newer minor)', () => {
    expect(supportsExitCodes('0.3.0')).toBe(true);
  });

  it('should return true for version 1.0.0 (newer major)', () => {
    expect(supportsExitCodes('1.0.0')).toBe(true);
  });

  it('should return false for version 0.2.4 (older patch)', () => {
    expect(supportsExitCodes('0.2.4')).toBe(false);
  });

  it('should return false for version 0.1.9 (older minor)', () => {
    expect(supportsExitCodes('0.1.9')).toBe(false);
  });

  it('should return false for version 0.0.0 (fallback version)', () => {
    expect(supportsExitCodes('0.0.0')).toBe(false);
  });
});

describe('inputVersionError', () => {
  it.each([
    ['terraform-plan-json', '0.5.3', false],
    ['terraform-plan-json', '0.5.4', true],
    ['terraform-plan-json', 'v0.5.11', true],
    ['push-costs', '0.5.11', false],
    ['push-costs', '0.5.12', true],
    ['push-costs', 'v0.6.0', true],
  ] as const)('%s on finfocus %s passes: %s', (input, version, passes) => {
    expect(inputVersionError(input, version) === undefined).toBe(passes);
  });

  it('says the version is unknown when finfocus --version cannot be read', () => {
    expect(inputVersionError('terraform-plan-json', '0.0.0')).toBe(
      'terraform-plan-json needs finfocus v0.5.4 or later, and the installed finfocus ' +
        'version could not be read. Set finfocus-version to latest or v0.5.4+.',
    );
  });

  it('names the input, the installed version and the minimum when the CLI is too old', () => {
    expect(inputVersionError('push-costs', '0.5.11')).toBe(
      'push-costs needs finfocus v0.5.12 or later (installed v0.5.11). ' +
        'Set finfocus-version to latest or v0.5.12+.',
    );
  });
});

describe('versionedInputsInUse', () => {
  it.each([
    ['no newer input', {}, []],
    ['a Terraform plan', { terraformPlanJsonPath: 'tf.json' }, ['terraform-plan-json']],
    ['cost push', { pushCosts: true }, ['push-costs']],
    ['a stack budget', { budgetScope: 'stack' as const }, ['budget-scope']],
    ['a plan budget', { budgetScope: 'plan' as const }, []],
  ])('lists %s', (_name, config, expected) => {
    expect(versionedInputsInUse(config)).toEqual(expected);
  });
});

describe('isAtLeastVersion', () => {
  it.each([
    ['0.5.11', '0.5.11', true],
    ['v0.5.11', '0.5.11', true],
    ['0.5.12', '0.5.11', true],
    ['0.6.0', '0.5.11', true],
    ['0.5.10', '0.5.11', false],
    ['0.0.0', '0.5.11', false],
    ['not-a-version', '0.5.11', false],
  ])('%s >= %s is %s', (version, min, expected) => {
    expect(isAtLeastVersion(version, min)).toBe(expected);
  });
});

describe('supportsLanguageHost', () => {
  it.each([
    ['0.5.4', true],
    ['v0.5.4', true],
    ['0.5.11', true],
    ['1.0.0', true],
    ['v1.0.0', true],
    ['0.5.3', false],
    ['v0.4.9', false],
    ['0.0.0', false],
  ])('returns %s -> %s', (version, expected) => {
    expect(supportsLanguageHost(version)).toBe(expected);
  });
});

describe('supportsForecastCommand', () => {
  it.each([
    ['0.4.4', false],
    ['v0.4.4', false],
    ['0.4.5', true],
    ['v0.4.5', true],
    ['0.5.3', true],
    ['0.5.4', true],
    ['0.0.0', false],
    ['invalid', false],
  ])('returns %s -> %s', (version, expected) => {
    expect(supportsForecastCommand(version)).toBe(expected);
  });
});

describe('supportsForecastStateFlag', () => {
  it.each([
    ['0.4.4', false],
    ['0.4.5', false],
    ['0.5.3', false],
    ['v0.5.3', false],
    ['0.5.4', true],
    ['v0.5.4', true],
    ['0.5.9', true],
    ['0.0.0', false],
  ])('returns %s -> %s', (version, expected) => {
    expect(supportsForecastStateFlag(version)).toBe(expected);
  });
});
