import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as core from '@actions/core';

import { writeStepSummary } from '../../src/summary.js';

describe('writeStepSummary', () => {
  const originalSummary = process.env.GITHUB_STEP_SUMMARY;
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'finfocus-summary-'));
    core.summary.emptyBuffer();
  });

  afterEach(() => {
    if (originalSummary === undefined) {
      delete process.env.GITHUB_STEP_SUMMARY;
    } else {
      process.env.GITHUB_STEP_SUMMARY = originalSummary;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  it('writes markdown to GITHUB_STEP_SUMMARY when set', async () => {
    const summaryPath = path.join(tempDir, 'summary.md');
    fs.writeFileSync(summaryPath, '', 'utf8');
    process.env.GITHUB_STEP_SUMMARY = summaryPath;

    await writeStepSummary('## Scheduled Cost Drift Report\n\nAll good.');

    expect(fs.readFileSync(summaryPath, 'utf8')).toContain('## Scheduled Cost Drift Report');
    expect(fs.readFileSync(summaryPath, 'utf8')).toContain('All good.');
  });

  it('is a no-op with debug log when GITHUB_STEP_SUMMARY is unset', async () => {
    delete process.env.GITHUB_STEP_SUMMARY;
    const debugSpy = jest.spyOn(core, 'debug').mockImplementation(() => {});
    const writeSpy = jest.spyOn(core.summary, 'write');

    await writeStepSummary('## Ignored');

    expect(debugSpy).toHaveBeenCalledWith(expect.stringContaining('GITHUB_STEP_SUMMARY'));
    expect(writeSpy).not.toHaveBeenCalled();
  });
});
