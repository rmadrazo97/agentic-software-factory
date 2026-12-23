// The attended slice's rows in "Needs you" (plan §10; attended lane "One view"): the owner's own
// open pull requests not on `factory/**`, and the owner's pushed branches with no pull request
// (issue #64: none open, and none merged at the branch's head), built on read from the forge. Nothing about a session is stored. Overlap is a hint: the file
// names a pull request shares with the app's other open pull requests.
// v0.2: the `session` lane's slots and review briefs are merged into these rows by `lane-rows.ts`.
import {
  BranchNameSchema,
  isFactoryBranch,
  isFactoryStatusContext,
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
 * reviewer counts (none when it was dismissed); an approval counts only on the current head. The
 * service's own `factory/*` statuses (review slot, verify) are not checks here (v0.2 §3.2 step 4): a
 * pending slot or a failing review brief never reads as red CI.
 */
export function sessionStates(
  pr: Pick<Pr, 'draft' | 'headSha' | 'mergeable' | 'authorId'>,
  reviews: readonly Review[],
  allChecks: readonly { name: string; status: ForgeCheckStatus }[],
): SessionState[] {
  const checks = allChecks.filter((c) => !isFactoryStatusContext(c.name));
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
  /** Each row's head SHA as read with it, by pull request number (not on the wire row). */
  heads: ReadonlyMap<number, string>;
}

/** Most (repo, branch, head) answers remembered per forge; the least recently used is dropped first. */
export const MERGED_HEADS_MAX = 2000;
/** How long a "not merged at this head" answer is reused: a merge can happen at any time. */
export const NOT_MERGED_TTL_MS = 5 * 60_000;
/** The owner's own pull requests whose reviews and checks are read at the same time. */
const OWN_PR_READS = 4;
type PrReads = readonly [Review[], { name: string; status: ForgeCheckStatus }[]];

/**
 * Issue #64 review: whether a merged pull request has head `sha` on `branch`. "Merged" never
 * changes for a given head, so it is kept for good (bounded LRU); "not merged" for
 * `NOT_MERGED_TTL_MS`. A failed lookup is not kept.
 */
export class MergedHeads {
  private readonly m = new Map<string, { merged: boolean; at: number }>();
  constructor(private readonly max = MERGED_HEADS_MAX) {}

  get(k: string, now: number): boolean | undefined {
    const e = this.m.get(k);
    if (!e) return undefined;
    if (!e.merged && now - e.at >= NOT_MERGED_TTL_MS) {
      this.m.delete(k);
      return undefined;
    }
    this.m.delete(k);
    this.m.set(k, e);
    return e.merged;
  }

  set(k: string, merged: boolean, now: number): void {
    this.m.delete(k);
    this.m.set(k, { merged, at: now });
    while (this.m.size > this.max) {
      const oldest = this.m.keys().next().value;
      if (oldest === undefined) break;
      this.m.delete(oldest);
    }
  }
}

/** One cache per forge object, so each service (and each test world) keeps its own. */
const mergedHeadsByForge = new WeakMap<object, MergedHeads>();
function mergedHeadsOf(forge: object): MergedHeads {
  let c = mergedHeadsByForge.get(forge);
  if (!c) {
    c = new MergedHeads();
    mergedHeadsByForge.set(forge, c);
  }
  return c;
}

/** Reads one app's session rows. Throws on any forge failure (the caller marks the rows missing). */
export async function readSessionRows(
  forge: Pick<Forge, 'defaultBranch' | 'reviews' | 'checks' | 'closedPRs'>,
  app: string,
  repo: Repo,
  ownerId: number,
  /** Review M3: the open pull requests and branches, shared with the lane snapshot of the same answer. */
  reads: Pick<Forge, 'listOpenPRs' | 'listBranches'> = forge as Forge,
  /** The service clock, in ms (the cache's "not merged" answers expire by it). */
  now: () => number = Date.now,
): Promise<AppSessionRows> {
  const [open, branches, def] = await Promise.all([
    reads.listOpenPRs(repo),
    reads.listBranches(repo),
    forge.defaultBranch(repo),
  ]);
  const own = open
    .filter((p) => p.state === 'open' && p.authorId === ownerId && !isFactoryBranch(p.headRef) && named(p.headRef))
    .sort((a, b) => a.number - b.number);
  const heads = new Map<number, string>();
  for (const p of own) heads.set(p.number, p.headSha);
  // Each pull request's reviews and checks, `OWN_PR_READS` pull requests at a time (each read was one
  // after another, about half a second per open pull request); rows keep the number order of `own`.
  // After a failed read no worker takes another pull request: the answer is thrown away anyway.
  const read = new Array<PrReads>(own.length);
  let next = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed && next < own.length) {
      const at = next++;
      const p = own[at] as Pr;
      try {
        read[at] = await Promise.all([forge.reviews(repo, p.number), forge.checks(repo, p.headSha)]);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(OWN_PR_READS, own.length) }, worker));
  const prs: SessionPrRow[] = own.map((p, at) => {
    const [reviews, checks] = read[at] as PrReads;
    return {
      kind: 'session-pr',
      id: `session-pr:${app}:${p.number}`,
      app,
      key: keyFromBranch(p.headRef),
      prNumber: p.number,
      prUrl: prUrl(repo, p.number),
      branch: p.headRef,
      title: displayLine(p.title),
      states: sessionStates(p, reviews, checks),
      sharedFiles: sharedFiles(p, open),
    };
  });
  const withPr = new Set(open.map((p) => p.headRef));
  const candidates = branches.filter(
    (b) =>
      b.authorId === ownerId && b.name !== def.name && !isFactoryBranch(b.name) && !withPr.has(b.name) && named(b.name),
  );
  // Issue #64: a squash merge leaves the branch head outside the default branch's history, so a
  // branch whose pull request was merged at its current head is done, not "no pull request". A
  // branch pushed to after its merge (a different head) is new work and stays a row, and so does
  // one whose pull request was closed unmerged. Only the candidates are looked up.
  // `needsYou` is polled (every 15 s by the Slack notifier), so the answer is cached per head.
  const cache = mergedHeadsOf(forge);
  const at = now();
  const repoKey = `${repo.owner}/${repo.name}`.toLowerCase();
  const merged = await Promise.all(
    candidates.map(async (b) => {
      const k = `${repoKey}\n${b.name}\n${b.sha}`;
      const known = cache.get(k, at);
      if (known !== undefined) return known;
      const yes = (await forge.closedPRs(repo, b.name)).some((p) => p.merged && p.headSha === b.sha);
      cache.set(k, yes, at);
      return yes;
    }),
  );
  const rows: SessionBranchRow[] = candidates
    .filter((_, i) => !merged[i])
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((b) => ({
      kind: 'session-branch',
      id: `session-branch:${app}:${b.name}`,
      app,
      key: keyFromBranch(b.name),
      branch: b.name,
      branchUrl: branchUrl(repo, b.name),
    }));
  return { prs, branches: rows, heads };
}
