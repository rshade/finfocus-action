import * as core from '@actions/core';
import * as exec from '@actions/exec';
import * as fs from 'fs';
import {
  costPushArgs,
  costPushCoverageWarning,
  costPushLines,
  parseCostPushResult,
  runCostPush,
  validateCostPushInputs,
} from '../../src/cost-push.js';
import { CostPushResult } from '../../src/types.js';

jest.mock('@actions/exec');
jest.mock('@actions/core');
jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  existsSync: jest.fn(),
}));

// The shape and numbers of `finfocus cost push --dry-run --output json` from
// finfocus v0.5.12 on a 7-resource stack; only the stack path is made up.
const dryRun: CostPushResult = {
  stack: 'acme/demo/dev',
  stackUpdateVersion: 6,
  dryRun: true,
  usageProfile: 'default',
  currency: 'USD',
  annotationBytes: 1630,
  projectedCoverage: { priced: 7, unpriced: 0 },
  actualCoverage: { priced: 7, unpriced: 0 },
  tags: {
    'finfocus:mtd': '0.29 USD as of 2026-12-02',
    'finfocus:projected': '21.66 USD',
    'finfocus:unpriced': '0',
  },
  outcomes: [
    { target: 'finfocus:projected', kind: 'tag', status: 'skipped', value: '21.66 USD' },
    {
      target: 'finfocus:mtd',
      kind: 'tag',
      status: 'skipped',
      value: '0.29 USD as of 2026-12-02',
    },
    { target: 'finfocus:unpriced', kind: 'tag', status: 'skipped', value: '0' },
    { target: 'finfocus-cost', kind: 'annotation', status: 'skipped', sizeBytes: 1630 },
  ],
};

const partialFailure: CostPushResult = {
  ...dryRun,
  dryRun: false,
  outcomes: [
    { target: 'finfocus:projected', kind: 'tag', status: 'written', value: '21.66 USD' },
    {
      target: 'finfocus:mtd',
      kind: 'tag',
      status: 'failed',
      value: '0.29 USD as of 2026-12-02',
      reason: 'HTTP 403: stack write permission required',
    },
    { target: 'finfocus:unpriced', kind: 'tag', status: 'written', value: '0' },
    { target: 'finfocus-cost', kind: 'annotation', status: 'written', sizeBytes: 1630 },
  ],
};

describe('validateCostPushInputs', () => {
  it('accepts push-costs alone and ignores everything when it is off', () => {
    expect(validateCostPushInputs({ pushCosts: true })).toEqual({ warnings: [] });
    expect(validateCostPushInputs({ terraformStatePath: 's.tfstate' })).toEqual({
      warnings: [],
    });
  });

  it('names every input that cannot run with push-costs', () => {
    expect(
      validateCostPushInputs({
        pushCosts: true,
        analyzerMode: true,
        stateOnly: true,
        terraformPlanJsonPath: 'tf.json',
        terraformStatePath: 's.tfstate',
        generateArtifact: true,
      }).error,
    ).toBe(
      'push-costs publishes a deployed Pulumi Cloud stack instead of analyzing a plan; ' +
        'remove analyzer-mode, state-only, terraform-plan-json, terraform-state, ' +
        'generate-artifact or push-costs.',
    );
  });

  it.each([
    ['push-dry-run', { pushDryRun: true }],
    ['pulumi-stack', { pulumiStack: 'prod' }],
    ['pulumi-project-dir', { pulumiProjectDir: 'infra' }],
  ])('warns that %s does nothing without push-costs', (input, config) => {
    expect(validateCostPushInputs(config).warnings).toEqual([
      `${input} has no effect unless push-costs is true.`,
    ]);
  });
});

describe('costPushArgs', () => {
  it('always asks for JSON and passes the dry run and stack through', () => {
    expect(costPushArgs({})).toEqual(['cost', 'push', '--output', 'json']);
    expect(costPushArgs({ pushDryRun: true, pulumiStack: 'prod' })).toEqual([
      'cost',
      'push',
      '--output',
      'json',
      '--dry-run',
      '--stack',
      'prod',
    ]);
  });
});

describe('parseCostPushResult', () => {
  it('reads the unwrapped v0.5.12 result and a finfocus-wrapped one', () => {
    expect(parseCostPushResult(JSON.stringify(dryRun, null, 2))).toEqual(dryRun);
    expect(parseCostPushResult(JSON.stringify({ finfocus: dryRun }))).toEqual(dryRun);
  });

  it.each([
    ['empty output', ''],
    ['text output', 'Stack: acme/demo/dev'],
    ['an error envelope', '{"error_code":"validation_error","message":"x"}'],
    ['a result without outcomes', '{"stack":"acme/demo/dev"}'],
  ])('returns undefined for %s', (_name, stdout) => {
    expect(parseCostPushResult(stdout)).toBeUndefined();
  });
});

describe('costPushLines', () => {
  it('summarizes the stack, coverage and each outcome', () => {
    expect(costPushLines(dryRun)).toEqual([
      'Stack: acme/demo/dev (update version 6, USD, dry run: nothing written)',
      'Coverage: projected 7 priced, 0 unpriced; month-to-date 7 priced, 0 unpriced',
      '  finfocus:projected skipped 21.66 USD',
      '  finfocus:mtd skipped 0.29 USD as of 2026-12-02',
      '  finfocus:unpriced skipped 0',
      '  finfocus-cost skipped 1630 bytes',
    ]);
  });

  it('shows the reason for an outcome without a value', () => {
    const removal = {
      target: 'finfocus:mtd',
      kind: 'tag',
      status: 'skipped',
      reason: 'dry-run: earlier tag would be removed if present (total unavailable)',
    };
    expect(costPushLines({ ...dryRun, outcomes: [removal] })[2]).toBe(
      '  finfocus:mtd skipped (dry-run: earlier tag would be removed if present (total unavailable))',
    );
  });

  it('shows the reason for a failed write', () => {
    expect(costPushLines(partialFailure)[3]).toBe(
      '  finfocus:mtd failed 0.29 USD as of 2026-12-02 (HTTP 403: stack write permission required)',
    );
  });
});

// finfocus v0.5.12 with no pricing plugin installed: nothing priced, exit 0,
// and the earlier projected and month-to-date tags are removed.
const nothingPriced: CostPushResult = {
  ...dryRun,
  dryRun: false,
  projectedCoverage: { priced: 0, unpriced: 7 },
  actualCoverage: { priced: 0, unpriced: 7 },
  tags: { 'finfocus:unpriced': '7' },
  outcomes: [
    { target: 'finfocus:projected', kind: 'tag', status: 'removed' },
    { target: 'finfocus:mtd', kind: 'tag', status: 'removed' },
    { target: 'finfocus:unpriced', kind: 'tag', status: 'written', value: '7' },
    { target: 'finfocus-cost', kind: 'annotation', status: 'written', sizeBytes: 512 },
  ],
};

describe('costPushCoverageWarning', () => {
  const hint =
    'Check that install-plugins installs a plugin that prices this stack, such as aws-public.';

  it('names both tags when finfocus priced nothing', () => {
    expect(costPushCoverageWarning(nothingPriced)).toBe(
      'finfocus cost push has no total for finfocus:projected (none of 7 resources priced) ' +
        'and finfocus:mtd (none of 7 resources priced) in acme/demo/dev, so the stack is left ' +
        `without those tags. ${hint}`,
    );
  });

  it('names only finfocus:projected when month-to-date has nothing to price', () => {
    // Newly created resources: finfocus writes finfocus:mtd as 0.00 USD.
    const createdOnly = {
      ...nothingPriced,
      projectedCoverage: { priced: 0, unpriced: 2 },
      actualCoverage: { priced: 0, unpriced: 0 },
    };
    expect(costPushCoverageWarning(createdOnly)).toBe(
      'finfocus cost push has no total for finfocus:projected (none of 2 resources priced) in ' +
        `acme/demo/dev, so the stack is left without that tag. ${hint}`,
    );
  });

  it('names only finfocus:mtd when the projected cost is priced, even if it was already absent', () => {
    // A stack that never had finfocus:mtd: finfocus reports already_absent, not removed.
    const noActuals: CostPushResult = {
      ...dryRun,
      dryRun: false,
      actualCoverage: { priced: 0, unpriced: 7 },
      outcomes: [
        { target: 'finfocus:projected', kind: 'tag', status: 'written', value: '21.66 USD' },
        { target: 'finfocus:mtd', kind: 'tag', status: 'already_absent' },
        { target: 'finfocus:unpriced', kind: 'tag', status: 'written', value: '0' },
        { target: 'finfocus-cost', kind: 'annotation', status: 'written', sizeBytes: 1630 },
      ],
    };
    expect(costPushCoverageWarning(noActuals)).toBe(
      'finfocus cost push has no total for finfocus:mtd (none of 7 resources priced) in ' +
        `acme/demo/dev, so the stack is left without that tag. ${hint}`,
    );
  });

  it('says what a live push would leave on a dry run', () => {
    expect(costPushCoverageWarning({ ...nothingPriced, dryRun: true })).toContain(
      'in acme/demo/dev, so a live push would leave the stack without those tags.',
    );
  });

  it('leaves out a tag whose removal failed, since the step fails with its reason', () => {
    const failedRemoval = {
      ...nothingPriced,
      outcomes: nothingPriced.outcomes.map((outcome) =>
        outcome.target === 'finfocus:mtd' ? { ...outcome, status: 'failed' } : outcome,
      ),
    };
    expect(costPushCoverageWarning(failedRemoval)).toBe(
      'finfocus cost push has no total for finfocus:projected (none of 7 resources priced) in ' +
        `acme/demo/dev, so the stack is left without that tag. ${hint}`,
    );
  });

  it.each([
    ['a priced stack', dryRun],
    [
      'a partly priced stack',
      {
        ...dryRun,
        projectedCoverage: { priced: 5, unpriced: 2 },
        actualCoverage: { priced: 5, unpriced: 2 },
      },
    ],
    [
      'an empty stack',
      {
        ...dryRun,
        projectedCoverage: { priced: 0, unpriced: 0 },
        actualCoverage: { priced: 0, unpriced: 0 },
        outcomes: [],
      },
    ],
  ])('stays quiet for %s', (_name, result) => {
    expect(costPushCoverageWarning(result)).toBeUndefined();
  });
});

describe('runCostPush', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (fs.existsSync as jest.Mock).mockReturnValue(true);
  });

  const execResult = (exitCode: number, stdout: string, stderr = ''): void => {
    (exec.getExecOutput as jest.Mock).mockResolvedValue({ exitCode, stdout, stderr });
  };

  it('runs in the Pulumi project directory, sets the output and logs each outcome', async () => {
    execResult(0, JSON.stringify(dryRun));

    const result = await runCostPush({
      pushCosts: true,
      pushDryRun: true,
      pulumiProjectDir: 'infra',
    });

    expect(result).toEqual(dryRun);
    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'finfocus',
      ['cost', 'push', '--output', 'json', '--dry-run'],
      expect.objectContaining({ cwd: 'infra', ignoreReturnCode: true }),
    );
    expect(core.setOutput).toHaveBeenCalledWith('cost-push-result', JSON.stringify(dryRun));
    expect(core.info).toHaveBeenCalledWith('  finfocus-cost skipped 1630 bytes');
  });

  it('stops before finfocus when pulumi-project-dir does not exist', async () => {
    (fs.existsSync as jest.Mock).mockReturnValue(false);

    await expect(runCostPush({ pushCosts: true, pulumiProjectDir: 'infra' })).rejects.toThrow(
      'pulumi-project-dir "infra" does not exist.',
    );
    expect(exec.getExecOutput).not.toHaveBeenCalled();
  });

  it('fails naming each write that failed, after setting the output', async () => {
    execResult(
      1,
      JSON.stringify(partialFailure),
      '{"error_code":"internal_error","message":"1 of 4 writes failed"}',
    );

    await expect(runCostPush({ pushCosts: true })).rejects.toThrow(
      'finfocus cost push could not write finfocus:mtd (HTTP 403: stack write permission required).',
    );
    expect(core.setOutput).toHaveBeenCalledWith('cost-push-result', JSON.stringify(partialFailure));
  });

  it('surfaces the finfocus error envelope when there is no result', async () => {
    execResult(
      2,
      '',
      '{"error_code":"validation_error","message":"cost push requires a Pulumi Cloud login and organization (not_logged_in): run pulumi login or set PULUMI_ACCESS_TOKEN"}',
    );

    await expect(runCostPush({ pushCosts: true })).rejects.toThrow(
      'finfocus configuration error (exit 2): cost push requires a Pulumi Cloud login',
    );
    expect(core.setOutput).not.toHaveBeenCalled();
  });

  it('warns when nothing was priced', async () => {
    execResult(0, JSON.stringify(nothingPriced));

    await runCostPush({ pushCosts: true });

    expect(core.warning).toHaveBeenCalledWith(costPushCoverageWarning(nothingPriced));
  });

  it('falls back to the first stderr line when there is no envelope', async () => {
    execResult(2, '', 'Error: unknown flag: --dry-run\nUsage: finfocus cost push');

    await expect(runCostPush({ pushCosts: true })).rejects.toThrow(
      'finfocus cost push failed (exit 2): Error: unknown flag: --dry-run',
    );
  });

  it('fails when finfocus exits 0 without a JSON result', async () => {
    execResult(0, 'Stack: acme/demo/dev');

    await expect(runCostPush({ pushCosts: true })).rejects.toThrow(
      'finfocus cost push exited 0 without a JSON result',
    );
  });
});
