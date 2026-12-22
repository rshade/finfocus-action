import * as exec from '@actions/exec';
import * as core from '@actions/core';
import * as fs from 'fs';
import { PluginManager } from '../../src/plugins.js';

jest.mock('@actions/exec');
jest.mock('@actions/core');
jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  existsSync: jest.fn(),
  readdirSync: jest.fn(),
  statSync: jest.fn(),
}));

const registryStdout = JSON.stringify([
  { name: 'aws-public' },
  { name: 'kubernetes' },
  { name: 'jev' },
  { name: 'kubecost' },
]);

describe('PluginManager', () => {
  let pluginManager: PluginManager;

  beforeEach(() => {
    pluginManager = new PluginManager();
    jest.clearAllMocks();
    (exec.getExecOutput as jest.Mock).mockImplementation(async (_cmd: string, args: string[]) => {
      if (args.includes('--available')) {
        return { exitCode: 0, stdout: registryStdout, stderr: '' };
      }
      return { exitCode: 0, stdout: 'installed', stderr: '' };
    });
    (fs.existsSync as jest.Mock).mockReturnValue(true);
    (fs.readdirSync as jest.Mock).mockReturnValue(['aws-plugin']);
    (fs.statSync as jest.Mock).mockReturnValue({ isDirectory: () => false, size: 100 });
  });

  it('should skip if no plugins provided', async () => {
    await pluginManager.installPlugins([]);
    expect(exec.getExecOutput).not.toHaveBeenCalledWith(
      'finfocus',
      expect.arrayContaining(['plugin', 'install']),
      expect.anything(),
    );
  });

  it('should install plugins correctly', async () => {
    await pluginManager.installPlugins(['aws-public', ' kubecost ']);

    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'finfocus',
      ['plugin', 'install', 'aws-public'],
      expect.objectContaining({ silent: true, ignoreReturnCode: true }),
    );
    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'finfocus',
      ['plugin', 'install', 'kubecost'],
      expect.objectContaining({ silent: true, ignoreReturnCode: true }),
    );
  });

  it('should accept kubernetes and jev registry names', async () => {
    await pluginManager.installPlugins(['kubernetes', 'jev@v1.2.3']);

    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'finfocus',
      ['plugin', 'install', 'kubernetes'],
      expect.anything(),
    );
    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'finfocus',
      ['plugin', 'install', 'jev@v1.2.3'],
      expect.anything(),
    );
  });

  it('should accept a github.com specifier that is not in the registry', async () => {
    await pluginManager.installPlugins(['github.com/rshade/finfocus-plugin-aws-public']);

    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'finfocus',
      ['plugin', 'install', 'github.com/rshade/finfocus-plugin-aws-public'],
      expect.anything(),
    );
  });

  it('should reject a name that is not in the registry', async () => {
    await expect(pluginManager.installPlugins(['not-a-plugin'])).rejects.toThrow(
      'not in the finfocus registry',
    );
    expect(exec.getExecOutput).not.toHaveBeenCalledWith(
      'finfocus',
      ['plugin', 'install', 'not-a-plugin'],
      expect.anything(),
    );
  });

  it('should skip empty strings', async () => {
    await pluginManager.installPlugins(['', '  ']);

    const installCalls = (exec.getExecOutput as jest.Mock).mock.calls.filter(
      (call: unknown[]) => Array.isArray(call[1]) && call[1].includes('install'),
    );
    expect(installCalls).toHaveLength(0);
  });

  it('should throw error if plugin install fails', async () => {
    (exec.getExecOutput as jest.Mock).mockImplementation(async (_cmd: string, args: string[]) => {
      if (args.includes('--available')) {
        return { exitCode: 0, stdout: registryStdout, stderr: '' };
      }
      return { exitCode: 1, stdout: '', stderr: 'plugin not found' };
    });

    await expect(pluginManager.installPlugins(['aws-public'])).rejects.toThrow(
      'Failed to install plugin aws-public',
    );
  });

  it('should list installed plugins after installation', async () => {
    await pluginManager.installPlugins(['aws-public'], { debug: true } as any);

    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'finfocus',
      ['plugin', 'list'],
      expect.objectContaining({ silent: false, ignoreReturnCode: true }),
    );
  });

  describe('GITHUB_TOKEN env propagation', () => {
    const originalEnvToken = process.env.GITHUB_TOKEN;

    afterEach(() => {
      if (originalEnvToken === undefined) {
        delete process.env.GITHUB_TOKEN;
      } else {
        process.env.GITHUB_TOKEN = originalEnvToken;
      }
    });

    it('passes github-token as GITHUB_TOKEN only to finfocus plugin install', async () => {
      delete process.env.GITHUB_TOKEN;
      const secret = 'ghp_plugin_install_secret';

      await pluginManager.installPlugins(['aws-public'], {
        githubToken: secret,
        debug: true,
      } as any);

      const calls = (exec.getExecOutput as jest.Mock).mock.calls;
      const listAvailableCall = calls.find((c: unknown[]) =>
        (c[1] as string[]).includes('--available'),
      );
      const installCall = calls.find((c: unknown[]) => (c[1] as string[]).includes('install'));
      const listInstalledCall = calls.find(
        (c: unknown[]) => (c[1] as string[]).join(' ') === 'plugin list',
      );

      expect(listAvailableCall[2].env).toBeUndefined();
      expect(listInstalledCall[2].env).toBeUndefined();
      expect(installCall[2].env).toEqual(expect.objectContaining({ GITHUB_TOKEN: secret }));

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

    const rejectInstallsWithToken = (stderr: string) => {
      const list = (exec.getExecOutput as jest.Mock).getMockImplementation();
      (exec.getExecOutput as jest.Mock).mockImplementation(async (cmd, args, options) =>
        args.includes('install') && options?.env
          ? { exitCode: 1, stdout: '', stderr }
          : list
            ? list(cmd, args, options)
            : { exitCode: 0, stdout: '', stderr: '' },
      );
    };
    const installCalls = () =>
      (exec.getExecOutput as jest.Mock).mock.calls.filter((c: unknown[]) =>
        (c[1] as string[]).includes('install'),
      );

    it('retries without the token after a 401 and drops it for later plugins', async () => {
      delete process.env.GITHUB_TOKEN;
      rejectInstallsWithToken('failed to get release: unexpected status: 401');

      await pluginManager.installPlugins(['aws-public', 'aws-public'], {
        githubToken: 'ghs_enterprise',
      } as any);

      expect(installCalls().map((c) => Boolean(c[2].env))).toEqual([true, false, false]);
      expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('HTTP 401'));
    });

    it('does not retry a failure that is not a rejected token', async () => {
      delete process.env.GITHUB_TOKEN;
      rejectInstallsWithToken('unexpected status: 500');

      await expect(
        pluginManager.installPlugins(['aws-public'], { githubToken: 'ghs_x' } as any),
      ).rejects.toThrow('unexpected status: 500');
      expect(installCalls()).toHaveLength(1);
    });

    it('does not overwrite an existing non-empty GITHUB_TOKEN in process.env', async () => {
      process.env.GITHUB_TOKEN = 'ghp_existing_workflow_token';

      await pluginManager.installPlugins(['aws-public'], {
        githubToken: 'ghp_action_input_token',
      } as any);

      const installCall = (exec.getExecOutput as jest.Mock).mock.calls.find((c: unknown[]) =>
        (c[1] as string[]).includes('install'),
      );
      expect(installCall[2].env).toBeUndefined();
    });

    it('does not set env override when github-token is empty or whitespace', async () => {
      delete process.env.GITHUB_TOKEN;

      await pluginManager.installPlugins(['aws-public'], { githubToken: '   ' } as any);

      const installCall = (exec.getExecOutput as jest.Mock).mock.calls.find((c: unknown[]) =>
        (c[1] as string[]).includes('install'),
      );
      expect(installCall[2].env).toBeUndefined();
    });
  });
});
