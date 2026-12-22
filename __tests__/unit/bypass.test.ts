import * as core from '@actions/core';
import * as github from '@actions/github';
import {
  formatBypassBanner,
  formatBypassWarning,
  hasSufficientPermission,
  parseBypassMinPermission,
  verifyBypassLabel,
} from '../../src/bypass.js';
import { GateFailure } from '../../src/types.js';

jest.mock('@actions/github');
jest.mock('@actions/core');

const mockedGithub = github as jest.Mocked<typeof github>;
const mockedCore = core as jest.Mocked<typeof core>;

const sampleFailures: GateFailure[] = [
  {
    gate: 'fail-on-cost-increase',
    threshold: '100USD',
    observed: '250 USD',
    message: 'Cost increase of 250 USD exceeds threshold 100USD',
  },
  {
    gate: 'fail-on-carbon-increase',
    threshold: '10kg',
    observed: '25.00 kgCO2e',
    message: 'Carbon footprint increase of 25.00 kgCO2e exceeds threshold 10kg',
  },
];

function createMockOctokit(options: {
  labels?: Array<{ name: string }>;
  events?: Array<{
    event: string;
    label?: { name: string };
    actor?: { login?: string; type?: string } | null;
    created_at?: string;
  }>;
  permission?: string;
  labelsError?: Error;
  eventsError?: Error;
  permissionError?: Error;
}) {
  const octokit = {
    rest: {
      issues: {
        listLabelsOnIssue: options.labelsError
          ? jest.fn().mockRejectedValue(options.labelsError)
          : jest.fn().mockResolvedValue({ data: options.labels ?? [] }),
        removeLabel: jest.fn().mockResolvedValue({ data: [] }),
        listEvents: options.eventsError
          ? jest.fn().mockRejectedValue(options.eventsError)
          : jest.fn().mockResolvedValue({ data: options.events ?? [] }),
      },
      repos: {
        getCollaboratorPermissionLevel: options.permissionError
          ? jest.fn().mockRejectedValue(options.permissionError)
          : jest.fn().mockResolvedValue({ data: { permission: options.permission ?? 'write' } }),
      },
    },
  };
  mockedGithub.getOctokit.mockReturnValue(octokit as unknown as ReturnType<typeof github.getOctokit>);
  return octokit;
}

describe('bypass', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.assign(mockedGithub.context, {
      repo: { owner: 'owner', repo: 'repo' },
      payload: { pull_request: { number: 42 } },
    });
  });

  describe('parseBypassMinPermission', () => {
    it('defaults to write when empty or undefined', () => {
      expect(parseBypassMinPermission(undefined)).toBe('write');
      expect(parseBypassMinPermission('')).toBe('write');
      expect(parseBypassMinPermission('   ')).toBe('write');
    });

    it.each(['triage', 'write', 'maintain', 'admin'] as const)(
      'accepts valid permission %s',
      (perm) => {
        expect(parseBypassMinPermission(perm)).toBe(perm);
        expect(parseBypassMinPermission(`  ${perm.toUpperCase()} `)).toBe(perm);
      },
    );

    it.each(['read', 'none', 'owner', 'superadmin', 'invalid'])(
      'rejects invalid permission %s',
      (perm) => {
        expect(() => parseBypassMinPermission(perm)).toThrow('Invalid bypass-min-permission');
      },
    );
  });

  describe('hasSufficientPermission', () => {
    it('orders triage < write < maintain < admin', () => {
      expect(hasSufficientPermission('admin', 'maintain')).toBe(true);
      expect(hasSufficientPermission('maintain', 'write')).toBe(true);
      expect(hasSufficientPermission('write', 'triage')).toBe(true);
      expect(hasSufficientPermission('write', 'write')).toBe(true);
      expect(hasSufficientPermission('triage', 'write')).toBe(false);
      expect(hasSufficientPermission('read', 'triage')).toBe(false);
      expect(hasSufficientPermission('none', 'triage')).toBe(false);
      expect(hasSufficientPermission('unknown', 'triage')).toBe(false);
    });
  });

  describe('verifyBypassLabel', () => {
    it('returns not bypassed when bypass-label is unset', async () => {
      const result = await verifyBypassLabel('token', '', 'write');
      expect(result.bypassed).toBe(false);
      expect(mockedGithub.getOctokit).not.toHaveBeenCalled();
    });

    it('returns not bypassed when github token is missing', async () => {
      const result = await verifyBypassLabel('', 'cost-override', 'write');
      expect(result.bypassed).toBe(false);
      expect(mockedGithub.getOctokit).not.toHaveBeenCalled();
    });

    it('returns not bypassed when not running on a PR', async () => {
      Object.assign(mockedGithub.context, { payload: {} });
      const result = await verifyBypassLabel('token', 'cost-override', 'write');
      expect(result.bypassed).toBe(false);
      expect(mockedGithub.getOctokit).not.toHaveBeenCalled();
    });

    it('rejects a partial event history even when an earlier actor qualified', async () => {
      const label = { name: 'override' };
      createMockOctokit({
        labels: [label],
        events: Array(100).fill({ event: 'labeled', label, actor: { login: 'bob', type: 'User' } }),
      });
      const result = await verifyBypassLabel('token', label.name, 'write');
      expect(result.bypassed).toBe(false);
      expect(result.reason).toContain('incomplete');
    });

    it('fails closed when the label was removed after the labels were read', async () => {
      const label = { name: 'override' };
      const actor = { login: 'bob', type: 'User' };
      const octokit = createMockOctokit({
        labels: [label],
        events: [
          { event: 'labeled', label, actor, created_at: '2026-01-01T00:00:00Z' },
          { event: 'unlabeled', label, actor, created_at: '2026-01-02T00:00:00Z' },
        ],
      });

      const result = await verifyBypassLabel('token', label.name, 'write');

      expect(result.bypassed).toBe(false);
      expect(result.reason).toContain('removed');
      expect(octokit.rest.repos.getCollaboratorPermissionLevel).not.toHaveBeenCalled();
    });

    it('uses the built-in role and searches subsequent label pages', async () => {
      const label = { name: 'override' };
      const client = createMockOctokit({
        labels: [label],
        events: [{ event: 'labeled', label, actor: { login: 'bob', type: 'User' } }],
      });
      client.rest.issues.listLabelsOnIssue.mockResolvedValueOnce({ data: Array(100).fill({ name: 'other' }) });
      client.rest.repos.getCollaboratorPermissionLevel.mockResolvedValueOnce({
        data: { permission: 'write', role_name: 'maintain' },
      });
      expect((await verifyBypassLabel('token', label.name, 'maintain')).bypassed).toBe(true);
    });

    it('bypasses when label is present and human actor meets minimum permission', async () => {
      const octokit = createMockOctokit({
        labels: [{ name: 'cost-override' }],
        events: [
          {
            event: 'labeled',
            label: { name: 'cost-override' },
            actor: { login: 'alice', type: 'User' },
            created_at: '2026-01-01T00:00:00Z',
          },
          {
            event: 'labeled',
            label: { name: 'cost-override' },
            actor: { login: 'bob', type: 'User' },
            created_at: '2026-01-02T00:00:00Z',
          },
        ],
        permission: 'maintain',
      });

      const result = await verifyBypassLabel('token', 'cost-override', 'write');

      expect(result).toEqual({
        bypassed: true,
        actor: 'bob',
        label: 'cost-override',
        permission: 'maintain',
      });
      expect(octokit.rest.repos.getCollaboratorPermissionLevel).toHaveBeenCalledWith({
        owner: 'owner',
        repo: 'repo',
        username: 'bob',
      });
    });

    describe('approval after the pull request changes', () => {
      const label = { name: 'override' };
      const pushedAt = '2026-01-02T00:00:00Z';
      const approve = (action: string, labeledAt: string | undefined, updated_at?: string) => {
        Object.assign(mockedGithub.context, {
          payload: { action, pull_request: { number: 42, updated_at } },
        });
        return createMockOctokit({
          labels: [label],
          events: [
            { event: 'labeled', label, actor: { login: 'bob', type: 'User' }, created_at: labeledAt },
          ],
        });
      };

      it.each([
        ['synchronize', 'new commits were pushed'],
        ['reopened', 'the pull request was reopened'],
      ])('rejects and removes a label applied before %s', async (action, why) => {
        const octokit = approve(action, '2026-01-01T00:00:00Z', pushedAt);
        const result = await verifyBypassLabel('token', label.name, 'write');
        expect(result.bypassed).toBe(false);
        expect(result.reason).toContain(why);
        expect(octokit.rest.issues.removeLabel).toHaveBeenCalledWith({
          owner: 'owner', repo: 'repo', issue_number: 42, name: label.name,
        });
      });

      it('still rejects when the token cannot remove the label', async () => {
        const octokit = approve('synchronize', '2026-01-01T00:00:00Z', pushedAt);
        octokit.rest.issues.removeLabel.mockRejectedValueOnce(new Error('Resource not accessible'));
        const result = await verifyBypassLabel('token', label.name, 'write');
        expect(result.bypassed).toBe(false);
        expect(result.reason).toContain('Remove the label and apply it again');
        expect(mockedCore.warning).toHaveBeenCalledWith(expect.stringContaining('not accessible'));
      });

      it.each([
        ['a label applied again after the push', 'synchronize', '2026-01-03T00:00:00Z', pushedAt],
        ['unknown times', 'synchronize', undefined, undefined],
        ['a label applied again after a reopen', 'reopened', '2026-01-03T00:00:00Z', pushedAt],
      ])('rejects but keeps %s', async (_name, action, labeledAt, updatedAt) => {
        const octokit = approve(action, labeledAt, updatedAt);
        expect((await verifyBypassLabel('token', label.name, 'write')).bypassed).toBe(false);
        expect(octokit.rest.issues.removeLabel).not.toHaveBeenCalled();
      });

      it('accepts the run started by applying the label', async () => {
        approve('labeled', pushedAt, pushedAt);
        expect((await verifyBypassLabel('token', label.name, 'write')).bypassed).toBe(true);
      });
    });

    it.each([
      ['maintain', { push: true, maintain: true, triage: true }, 'write', 'maintain', true],
      ['triage', { push: false, triage: true }, 'read', 'triage', true],
      ['triage', { push: false, triage: true }, 'read', 'write', false],
    ] as const)(
      'ranks a custom role based on %s by its flags',
      async (_base, permissions, permission, minimum, allowed) => {
        const label = { name: 'override' };
        const client = createMockOctokit({
          labels: [label],
          events: [{ event: 'labeled', label, actor: { login: 'bob', type: 'User' } }],
        });
        client.rest.repos.getCollaboratorPermissionLevel.mockResolvedValueOnce({
          data: { permission, role_name: 'custom', user: { permissions } },
        });
        expect((await verifyBypassLabel('token', label.name, minimum)).bypassed).toBe(allowed);
      },
    );

    it('fails closed when label is absent from current PR labels', async () => {
      const octokit = createMockOctokit({
        labels: [{ name: 'other-label' }],
      });

      const result = await verifyBypassLabel('token', 'cost-override', 'write');

      expect(result.bypassed).toBe(false);
      expect(result.reason).toContain('not currently present');
      expect(octokit.rest.issues.listEvents).not.toHaveBeenCalled();
    });

    it('fails closed when actor permission is below minimum', async () => {
      createMockOctokit({
        labels: [{ name: 'cost-override' }],
        events: [
          {
            event: 'labeled',
            label: { name: 'cost-override' },
            actor: { login: 'junior-dev', type: 'User' },
            created_at: '2026-01-02T00:00:00Z',
          },
        ],
        permission: 'triage',
      });

      const result = await verifyBypassLabel('token', 'cost-override', 'write');

      expect(result.bypassed).toBe(false);
      expect(result.actor).toBe('junior-dev');
      expect(result.reason).toContain('below required');
    });

    it('fails closed when actor is a bot or app', async () => {
      createMockOctokit({
        labels: [{ name: 'cost-override' }],
        events: [
          {
            event: 'labeled',
            label: { name: 'cost-override' },
            actor: { login: 'dependabot[bot]', type: 'Bot' },
            created_at: '2026-01-02T00:00:00Z',
          },
        ],
        permission: 'admin',
      });

      const result = await verifyBypassLabel('token', 'cost-override', 'triage');

      expect(result.bypassed).toBe(false);
      expect(result.reason).toContain('non-human actor');
    });

    it('fails closed when no matching labeled event exists', async () => {
      createMockOctokit({
        labels: [{ name: 'cost-override' }],
        events: [
          {
            event: 'labeled',
            label: { name: 'different-label' },
            actor: { login: 'alice', type: 'User' },
          },
        ],
      });

      const result = await verifyBypassLabel('token', 'cost-override', 'write');

      expect(result.bypassed).toBe(false);
      expect(result.reason).toContain('no "labeled" event found');
    });

    it('fails closed when actor is missing or unknown', async () => {
      createMockOctokit({
        labels: [{ name: 'cost-override' }],
        events: [
          {
            event: 'labeled',
            label: { name: 'cost-override' },
            actor: null,
          },
        ],
      });

      const result = await verifyBypassLabel('token', 'cost-override', 'write');

      expect(result.bypassed).toBe(false);
      expect(result.reason).toContain('could not determine actor');
    });

    it('fails closed and warns on API error', async () => {
      createMockOctokit({
        labelsError: new Error('API rate limit exceeded'),
      });

      const result = await verifyBypassLabel('token', 'cost-override', 'write');

      expect(result.bypassed).toBe(false);
      expect(result.reason).toContain('API rate limit exceeded');
      expect(mockedCore.warning).toHaveBeenCalledWith(
        expect.stringContaining('API rate limit exceeded'),
      );
    });
  });

  describe('formatters', () => {
    const bypassedResult = {
      bypassed: true,
      actor: 'bob',
      label: 'cost-override',
      permission: 'write',
    };

    it('lists every failed gate in formatBypassWarning', () => {
      const warning = formatBypassWarning(bypassedResult, sampleFailures);
      expect(warning).toContain('Gate bypassed by bob via label "cost-override":');
      expect(warning).toContain('fail-on-cost-increase');
      expect(warning).toContain('Cost increase of 250 USD exceeds threshold 100USD');
      expect(warning).toContain('fail-on-carbon-increase');
      expect(warning).toContain('Carbon footprint increase of 25.00 kgCO2e exceeds threshold 10kg');
    });

    it('lists every failed gate in formatBypassBanner', () => {
      const banner = formatBypassBanner(bypassedResult, sampleFailures);
      expect(banner).toContain('> [!WARNING]');
      expect(banner).toContain('**@bob**');
      expect(banner).toContain('`cost-override`');
      expect(banner).toContain('`fail-on-cost-increase`');
      expect(banner).toContain('threshold: 100USD, observed: 250 USD');
      expect(banner).toContain('`fail-on-carbon-increase`');
      expect(banner).toContain('threshold: 10kg, observed: 25.00 kgCO2e');
    });
  });
});
