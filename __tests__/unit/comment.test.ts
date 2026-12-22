import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as github from '@actions/github';
import { Commenter, parseCommentTag } from '../../src/comment.js';

jest.mock('@actions/github');
jest.mock('@actions/core');

const mockedGithub = github as jest.Mocked<typeof github>;

describe('Commenter', () => {
  let commenter: Commenter;

  beforeEach(() => {
    jest.clearAllMocks();
    commenter = new Commenter();
    // Set up the mocked context
    Object.assign(mockedGithub.context, {
      repo: {
        owner: 'owner',
        repo: 'repo',
      },
      payload: {
        pull_request: {
          number: 123,
        },
      },
    });
  });

  it('should create new comment if none exists', async () => {
    const octokit = {
      rest: {
        issues: {
          listComments: jest.fn().mockResolvedValue({ data: [] }),
          createComment: jest.fn().mockResolvedValue({}),
        },
      },
    };
    mockedGithub.getOctokit.mockReturnValue(octokit as any);

    await commenter.upsertComment({ projected_monthly_cost: 100, currency: 'USD' }, 'token');

    expect(octokit.rest.issues.createComment).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.stringContaining('<!-- finfocus-action-comment -->'),
      }),
    );
  });

  it('should update existing comment if found', async () => {
    const octokit = {
      rest: {
        issues: {
          listComments: jest.fn().mockResolvedValue({
            data: [
              { id: 1, body: 'other comment' },
              { id: 2, body: '<!-- finfocus-action-comment --> existing table' },
            ],
          }),
          updateComment: jest.fn().mockResolvedValue({}),
        },
      },
    };
    mockedGithub.getOctokit.mockReturnValue(octokit as any);

    await commenter.upsertComment({ projected_monthly_cost: 100, currency: 'USD' }, 'token');

    expect(octokit.rest.issues.updateComment).toHaveBeenCalledWith(
      expect.objectContaining({
        comment_id: 2,
      }),
    );
  });

  it('should include the what-if estimate section when an estimate report is provided', async () => {
    const octokit = {
      rest: {
        issues: {
          listComments: jest.fn().mockResolvedValue({ data: [] }),
          createComment: jest.fn().mockResolvedValue({}),
        },
      },
    };
    mockedGithub.getOctokit.mockReturnValue(octokit as any);

    const estimateReport = {
      resource: {
        type: 'aws:ec2/instance:Instance',
        id: 'estimate-resource',
        provider: 'aws',
        properties: { region: 'us-east-1' },
      },
      baseline: {
        resourceType: 'aws:ec2/instance:Instance',
        resourceId: 'estimate-resource',
        adapter: '',
        currency: 'USD',
        monthly: 0,
        hourly: 0,
      },
      modified: {
        resourceType: 'aws:ec2/instance:Instance',
        resourceId: 'estimate-resource',
        adapter: '',
        currency: 'USD',
        monthly: 70.08,
        hourly: 0.096,
      },
      totalChange: 70.08,
      deltas: [
        { property: 'instanceType', originalValue: '', newValue: 'm5.large', costChange: 70.08 },
      ],
    };

    await commenter.upsertComment(
      { projected_monthly_cost: 100, currency: 'USD' },
      'token',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      estimateReport,
    );

    expect(octokit.rest.issues.createComment).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.stringContaining('What-If Cost Estimate'),
      }),
    );
  });

  it('writes the comment body to a file without calling GitHub', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finfocus-comment-'));
    const file = path.join(dir, 'comment.md');

    commenter.writeCommentFile(file, { projected_monthly_cost: 12.5, currency: 'USD' });

    const body = fs.readFileSync(file, 'utf8');
    expect(body).toContain('<!-- finfocus-action-comment -->');
    expect(body).toContain('12.50');
    expect(mockedGithub.getOctokit).not.toHaveBeenCalled();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('includes the bypass banner when provided', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finfocus-comment-'));
    const file = path.join(dir, 'comment.md');
    const banner =
      '> [!WARNING]\n> **Policy gate bypassed** by **@bob** via label `cost-override`';

    commenter.writeCommentFile(
      file,
      { projected_monthly_cost: 12.5, currency: 'USD' },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      banner,
    );

    const body = fs.readFileSync(file, 'utf8');
    expect(body).toContain(banner);
    expect(body.indexOf(banner)).toBeLessThan(body.indexOf('Monthly Cost'));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  describe('comment tag', () => {
    const report = { projected_monthly_cost: 100, currency: 'USD' };
    const untagged = { id: 1, body: '<!-- finfocus-action-comment -->\nrelease table' };
    const tagged = { id: 2, body: '<!-- finfocus-action-comment:action-main -->\nmain table' };

    function octokitWith(existing: Array<{ id: number; body: string }>) {
      const octokit = {
        rest: {
          issues: {
            listComments: jest.fn().mockResolvedValue({ data: existing }),
            createComment: jest.fn().mockResolvedValue({}),
            updateComment: jest.fn().mockResolvedValue({}),
          },
        },
      };
      mockedGithub.getOctokit.mockReturnValue(octokit as any);
      return octokit.rest.issues;
    }

    it('creates its own labeled comment beside the untagged one', async () => {
      const issues = octokitWith([untagged]);

      await new Commenter('action-main').upsertComment(report, 'token');

      expect(issues.updateComment).not.toHaveBeenCalled();
      const body: string = issues.createComment.mock.calls[0][0].body;
      expect(body.startsWith('<!-- finfocus-action-comment:action-main -->\n')).toBe(true);
      expect(body).toContain('`action-main`');
      expect(body).not.toContain('<!-- finfocus-action-comment -->');
    });

    it('updates the comment with the same tag', async () => {
      const issues = octokitWith([untagged, tagged]);

      await new Commenter('action-main').upsertComment(report, 'token');

      expect(issues.updateComment).toHaveBeenCalledWith(expect.objectContaining({ comment_id: 2 }));
      expect(issues.createComment).not.toHaveBeenCalled();
    });

    it('leaves a tagged comment alone when untagged', async () => {
      const issues = octokitWith([tagged]);

      await commenter.upsertComment(report, 'token');

      expect(issues.updateComment).not.toHaveBeenCalled();
      expect(issues.createComment).toHaveBeenCalledTimes(1);
    });

    it('leaves a comment with another tag alone', async () => {
      const issues = octokitWith([tagged]);

      await new Commenter('nightly').upsertComment(report, 'token');

      expect(issues.updateComment).not.toHaveBeenCalled();
      expect(issues.createComment).toHaveBeenCalledTimes(1);
    });

    it('accepts an empty or valid tag', () => {
      expect(parseCommentTag(undefined)).toBeUndefined();
      expect(parseCommentTag('  ')).toBeUndefined();
      expect(parseCommentTag(' action-main ')).toBe('action-main');
      expect(parseCommentTag('v3.1_rc-1')).toBe('v3.1_rc-1');
      expect(parseCommentTag('a'.repeat(64))).toBe('a'.repeat(64));
    });

    it.each(['a-->b', 'two words', 'a'.repeat(65), 'tag:x'])('rejects the tag %p', (raw) => {
      expect(() => parseCommentTag(raw)).toThrow('Invalid comment-tag');
    });
  });
});
