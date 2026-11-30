// The attended slice's rows in "Needs you" (plan §10; attended lane "One view"): the owner's own
// open pull requests not on `factory/**`, and the owner's pushed branches with no pull request,
// built on read from the forge. Nothing about a session is stored. Overlap is a hint: the file
// names a pull request shares with the app's other open pull requests.
import {
  BranchNameSchema,
  isFactoryBranch,
  type NeedsYouRow,
  type Repo,
  SESSION_BRANCH_PREFIX,
  WorkItemKeySchema,
} from '@asf/api';
import type { Forge, ForgeCheckStatus, Pr, Review } from '@asf/seams';
import { branchUrl, displayLine, prUrl } from './common.js';

type SessionPrRow = Extract<NeedsYouRow, { kind: 'session-pr' }>;
type SessionBranchRow = Extract<NeedsYouRow, { kind: 'session-branch' }>;
type SessionState = SessionPrRow['states'][number];

/** `session/<key>` → the key, when the branch follows the convention. */
export function keyFromBranch(branch: string): string | null {
  if (!branch.startsWith(SESSION_BRANCH_PREFIX)) return null;
  const key = branch.slice(SESSION_BRANCH_PREFIX.length);
  return WorkItemKeySchema.safeParse(key).success ? key : null;
}

/**
 * A pull request's states. The first is where it stands (draft, in review, changes requested,
 * approved on the head); then flags (checks red, base conflict). Only a review's latest word per
 * reviewer counts; an approval counts only on the current head.
 */
export function sessionStates(
  pr: Pick<Pr, 'draft' | 'headSha' | 'mergeable' | 'authorId'>,
  reviews: readonly Review[],
  checks: readonly { status: ForgeCheckStatus }[],
): SessionState[] {
  const latest = new Map<number, Review>();
  for (const r of [...reviews].sort((a, b) => a.id - b.id)) {
    if (r.authorId === pr.authorId || r.state === 'commented') continue;
    latest.set(r.authorId, r);
  }
  const words = [...latest.values()];
  const out: SessionState[] = [];
  if (pr.draft) out.push('draft');
  else if (words.some((r) => r.state === 'changes_requested')) out.push('changes_requested');
  else if (words.some((r) => r.state === 'approved' && r.commitSha === pr.headSha)) out.push('approved');
  else out.push('in_review');
  if (checks.some((c) => c.status === 'failure')) out.push('checks_red');
  if (pr.mergeable === false) out.push('base_conflict');
  return out;
}

/** The files `pr` shares with each other open pull request, sorted by path. */
export function sharedFiles(
  pr: Pick<Pr, 'number' | 'files'>,
  others: readonly Pick<Pr, 'number' | 'files'>[],
): SessionPrRow['sharedFiles'] {
  const out: SessionPrRow['sharedFiles'] = [];
  for (const path of [...new Set(pr.files)].sort()) {
    const prNumbers = others
      .filter((o) => o.number !== pr.number && o.files.includes(path))
      .map((o) => o.number)
      .sort((a, b) => a - b);
    if (prNumbers.length > 0) out.push({ path, prNumbers });
  }
  return out;
}

/** A branch name the wire schema accepts; anything else is not shown (it could not be linked safely). */
function named(branch: string): boolean {
  return BranchNameSchema.safeParse(branch).success;
}

export interface AppSessionRows {
  prs: SessionPrRow[];
  branches: SessionBranchRow[];
}

/** Reads one app's session rows. Throws on any forge failure (the caller marks the rows missing). */
export async function readSessionRows(forge: Forge, app: string, repo: Repo, ownerId: number): Promise<AppSessionRows> {
  const [open, branches, def] = await Promise.all([
    forge.listOpenPRs(repo),
    forge.listBranches(repo),
    forge.defaultBranch(repo),
  ]);
  const own = open
    .filter((p) => p.state === 'open' && p.authorId === ownerId && !isFactoryBranch(p.headRef) && named(p.headRef))
    .sort((a, b) => a.number - b.number);
  const prs: SessionPrRow[] = [];
  for (const p of own) {
    const [reviews, checks] = await Promise.all([forge.reviews(repo, p.number), forge.checks(repo, p.headSha)]);
    prs.push({
      kind: 'session-pr',
      id: `session-pr:${app}:${p.number}`,
      app,
      key: keyFromBranch(p.headRef),
      prNumber: p.number,
      prUrl: prUrl(repo, p.number),
      branch: p.headRef,
      // `Pr` carries no title (request WP-11 #1); the branch name is the one safe label we have.
      title: displayLine(p.headRef),
      states: sessionStates(p, reviews, checks),
      sharedFiles: sharedFiles(p, open),
    });
  }
  const withPr = new Set(open.map((p) => p.headRef));
  const rows: SessionBranchRow[] = branches
    .filter(
      (b) =>
        b.authorId === ownerId &&
        b.name !== def.name &&
        !isFactoryBranch(b.name) &&
        !withPr.has(b.name) &&
        named(b.name),
    )
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((b) => ({
      kind: 'session-branch',
      id: `session-branch:${app}:${b.name}`,
      app,
      key: keyFromBranch(b.name),
      branch: b.name,
      branchUrl: branchUrl(repo, b.name),
    }));
  return { prs, branches: rows };
}
