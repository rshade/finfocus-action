import * as core from '@actions/core';
import * as github from '@actions/github';
import { GateFailure } from './types.js';

export type BypassPermission = 'triage' | 'write' | 'maintain' | 'admin';

const PERMISSION_RANKS: Record<string, number> = {
  none: 0,
  read: 0,
  triage: 1,
  write: 2,
  maintain: 3,
  admin: 4,
};

const VALID_PERMISSIONS: readonly BypassPermission[] = ['triage', 'write', 'maintain', 'admin'];

const PAGE_SIZE = 100;
const MAX_EVENT_PAGES = 10;

export interface BypassVerificationResult {
  bypassed: boolean;
  actor: string;
  label: string;
  permission?: string;
  reason?: string;
}

/**
 * Validates the `bypass-min-permission` input. Empty defaults to `write`.
 * Any unknown value throws so a typo never weakens the gate.
 */
export function parseBypassMinPermission(raw: string | undefined): BypassPermission {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === '') {
    return 'write';
  }
  if ((VALID_PERMISSIONS as readonly string[]).includes(value)) {
    return value as BypassPermission;
  }
  throw new Error(
    `Invalid bypass-min-permission "${raw}". Must be one of: ${VALID_PERMISSIONS.join(', ')}.`,
  );
}

/**
 * Returns true when `actual` repository permission meets or exceeds `minimum`.
 */
export function hasSufficientPermission(actual: string, minimum: BypassPermission): boolean {
  const actualRank = PERMISSION_RANKS[actual.toLowerCase()] ?? 0;
  const minRank = PERMISSION_RANKS[minimum];
  return actualRank >= minRank;
}

interface LabelEvent {
  event?: string;
  label?: { name?: string };
  actor?: { login?: string; type?: string } | null;
  created_at?: string;
}

/** Pull request events after which an earlier approval no longer counts. */
const REAPPROVAL_ACTIONS: Record<string, string> = {
  synchronize: 'new commits were pushed',
  reopened: 'the pull request was reopened',
};

interface RolePermissions {
  admin?: boolean;
  maintain?: boolean;
  push?: boolean;
  triage?: boolean;
}

/**
 * The built-in role behind a collaborator permission response. A custom role
 * reports its own name, and the legacy `permission` field maps maintain to write
 * and triage to read, so the per-user flags are preferred.
 */
function baseRole(data: {
  permission: string;
  role_name?: string;
  user?: { permissions?: RolePermissions } | null;
}): string {
  const flags = data.user?.permissions;
  if (flags?.admin) return 'admin';
  if (flags?.maintain) return 'maintain';
  if (flags?.push) return 'write';
  if (flags?.triage) return 'triage';
  const role = data.role_name;
  return role === 'maintain' || role === 'triage' ? role : data.permission;
}

/**
 * Checks whether a PR currently carries `label` and whether the most recent
 * actor who applied it is a human user with at least `minPermission`.
 *
 * An approval covers the commit it was given for: a run started by a push or a
 * reopen never accepts the label, and removes one applied earlier so later runs
 * cannot reuse it. Applying the label again starts a run that can.
 *
 * Always fails closed on missing label, missing/bot/unknown actor, insufficient
 * permission, or any GitHub API error.
 */
export async function verifyBypassLabel(
  token: string,
  label: string,
  minPermission: BypassPermission,
): Promise<BypassVerificationResult> {
  const trimmedLabel = label.trim();
  const context = github.context;

  if (!trimmedLabel) {
    return { bypassed: false, actor: '', label: trimmedLabel, reason: 'bypass-label is not set' };
  }

  if (!token) {
    return {
      bypassed: false,
      actor: '',
      label: trimmedLabel,
      reason: 'github-token is required to verify bypass-label',
    };
  }

  const prNumber = context.payload.pull_request?.number;
  if (!prNumber) {
    return {
      bypassed: false,
      actor: '',
      label: trimmedLabel,
      reason: 'not running on a pull request event',
    };
  }

  const octokit = github.getOctokit(token);
  const { owner, repo } = context.repo;

  try {
    // Read live labels from the API rather than trusting the event payload.
    let hasLabel = false;
    for (let page = 1; page <= MAX_EVENT_PAGES; page++) {
      const { data } = await octokit.rest.issues.listLabelsOnIssue({
        owner,
        repo,
        issue_number: prNumber,
        per_page: PAGE_SIZE,
        page,
      });
      hasLabel = data.some((item) => item.name === trimmedLabel);
      if (hasLabel || data.length < PAGE_SIZE) break;
    }
    if (!hasLabel) {
      return {
        bypassed: false,
        actor: '',
        label: trimmedLabel,
        reason: `label "${trimmedLabel}" is not currently present on PR #${prNumber}`,
      };
    }

    // Find the latest `labeled` event for this label.
    const matchingEvents: LabelEvent[] = [];
    for (let page = 1; page <= MAX_EVENT_PAGES; page++) {
      const eventsResponse = await octokit.rest.issues.listEvents({
        owner,
        repo,
        issue_number: prNumber,
        per_page: PAGE_SIZE,
        page,
      });

      const events = eventsResponse.data as LabelEvent[];
      for (const event of events) {
        if (
          (event.event === 'labeled' || event.event === 'unlabeled') &&
          event.label?.name === trimmedLabel
        ) {
          matchingEvents.push(event);
        }
      }

      if (events.length === PAGE_SIZE && page === MAX_EVENT_PAGES) {
        return {
          bypassed: false,
          actor: '',
          label: trimmedLabel,
          reason: 'cannot verify the latest label event because the event history is incomplete',
        };
      }
      if (events.length < PAGE_SIZE) {
        break;
      }
    }

    if (matchingEvents.length === 0) {
      return {
        bypassed: false,
        actor: '',
        label: trimmedLabel,
        reason: `no "labeled" event found for label "${trimmedLabel}" on PR #${prNumber}`,
      };
    }

    const latestEvent = matchingEvents.reduce((latest, current) => {
      if (latest.created_at && current.created_at) {
        return current.created_at >= latest.created_at ? current : latest;
      }
      return current;
    });

    if (latestEvent.event !== 'labeled') {
      return { bypassed: false, actor: '', label: trimmedLabel, reason: 'label was removed' };
    }

    const staleReason = REAPPROVAL_ACTIONS[context.payload.action ?? ''];
    if (staleReason) {
      const removed =
        Date.parse(latestEvent.created_at ?? '') <
          Date.parse(context.payload.pull_request?.updated_at ?? '') &&
        (await removeStaleLabel(octokit, { owner, repo, issue_number: prNumber }, trimmedLabel));
      return {
        bypassed: false,
        actor: '',
        label: trimmedLabel,
        reason:
          `${staleReason}, so this run needs a new approval. ` +
          (removed
            ? 'The old label was removed; apply it again'
            : 'Remove the label and apply it again') +
          ' to approve the current commit',
      };
    }

    const actor = latestEvent.actor;
    if (!actor || !actor.login) {
      return {
        bypassed: false,
        actor: '',
        label: trimmedLabel,
        reason: `could not determine actor who applied label "${trimmedLabel}"`,
      };
    }

    if (actor.type !== 'User') {
      return {
        bypassed: false,
        actor: actor.login,
        label: trimmedLabel,
        reason: `label "${trimmedLabel}" was applied by non-human actor "${actor.login}" (type: ${actor.type ?? 'unknown'})`,
      };
    }

    const permResponse = await octokit.rest.repos.getCollaboratorPermissionLevel({
      owner,
      repo,
      username: actor.login,
    });

    const permission = baseRole(permResponse.data);
    if (!hasSufficientPermission(permission, minPermission)) {
      return {
        bypassed: false,
        actor: actor.login,
        label: trimmedLabel,
        permission,
        reason: `actor "${actor.login}" has permission "${permission}", below required "${minPermission}"`,
      };
    }

    return {
      bypassed: true,
      actor: actor.login,
      label: trimmedLabel,
      permission,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    core.warning(`Failed to verify bypass label "${trimmedLabel}": ${message}`);
    return {
      bypassed: false,
      actor: '',
      label: trimmedLabel,
      reason: `GitHub API error while verifying bypass label: ${message}`,
    };
  }
}

/** Fork PRs get a read-only token, so a failed removal is only a warning. */
async function removeStaleLabel(
  octokit: ReturnType<typeof github.getOctokit>,
  issue: { owner: string; repo: string; issue_number: number },
  label: string,
): Promise<boolean> {
  try {
    await octokit.rest.issues.removeLabel({ ...issue, name: label });
    return true;
  } catch (error) {
    core.warning(
      `Could not remove the outdated bypass label "${label}": ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  }
}

/**
 * Single formatter for the job-log warning emitted when policy gates are bypassed.
 */
export function formatBypassWarning(
  result: BypassVerificationResult,
  failures: GateFailure[],
): string {
  const details = failures.map((f) => `${f.gate} (${f.message})`).join('; ');
  return `Gate bypassed by ${result.actor} via label "${result.label}": ${details}`;
}

/**
 * Single formatter for the Markdown bypass marker used in both the job step
 * summary and the PR comment banner.
 */
export function formatBypassBanner(
  result: BypassVerificationResult,
  failures: GateFailure[],
): string {
  const items = failures
    .map(
      (f) => `> - \`${f.gate}\`: ${f.message} (threshold: ${f.threshold}, observed: ${f.observed})`,
    )
    .join('\n');
  return [
    '> [!WARNING]',
    `> **Policy gate bypassed** by **@${result.actor}** via label \`${result.label}\``,
    '>',
    items,
  ].join('\n');
}
