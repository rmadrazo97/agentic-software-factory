// GitHub sign-in, plan item 11 (decision github-signin §5.5, §5.6): with `access.fromGitHub` on, the
// poller counts the approvals GitHub's ruleset counts, not only the configured owner's. Off (the
// default), nothing here is called: `reviewAction` (`rules.ts`) keeps the owner as the only person
// whose approval merges and whose request for changes starts a fix.
//
// With the switch on, a review counts only when its author's role on the app's repository, read
// from GitHub, is write or above (`roleFor`, plan item 6), and each person's latest approve or
// request-changes review is theirs. A dismissed review is neither, and a person whose latest decision
// was dismissed has none: an earlier review of theirs does not count again (as GitHub counts).
// - A request for changes by such a person starts one fix (once per review). While one stands (its
//   fix done, not yet withdrawn by an approval), no approval merges: the fail-closed reading,
//   whatever the ruleset says. A request whose author's role cannot be read holds everything for the
//   tick, and the poller records no review then, so the request is read again on the next.
// - An approval counts only on the head, and (guard 1, PRD §5.3 kept in §5.5) never by the person
//   who asked for the item, unless they are an admin of the repository, so a one-person install
//   works. The person who asked is the item's `requester` (a door's item names the configured
//   owner in `requesterId` whoever asked); both are read, and either one names the requester. A
//   `requester` that cannot be resolved counts as possibly the approver: only an admin's approval
//   then counts.
// - The ruleset of the base branch is read (`branchRules`), never trusted to GitHub at merge time:
//   at least `max(1, required approvals)` counted approvals, and where it asks for code owner review,
//   every changed file that CODEOWNERS (at the default branch head, never the pull request's own)
//   gives an owner has a counted approval by one of its owners. An owner resolves only as the
//   configured owner's `@login` or a team of the repository's organisation (`Forge.teams`): the
//   forge has no login lookup, so any other `@login`, an e-mail, or a team elsewhere is nobody.
//   Unreadable rules, CODEOWNERS or teams, a base branch other than the default, or a file list at
//   GitHub's cap count nothing (fail closed).
// - Roles are read from the 60 s cache to scan the reviews; the persons the outcome rests on (the
//   approvers counted, the request a fix acts on) are then read live (§5.6: a change reads the role
//   at that moment) and the outcome is decided again on those readings.
import { opaqueIdOfActor, type Repo, type Run, roleAtLeast, type WorkItem } from '@asf/api';
import { type Pr, PULL_FILES_MAX, type Review } from '@asf/seams';
import type { ServiceContext } from '../context.js';
import { codeownersPatternMatches, parseCodeownersRules } from '../gates/codeowners.js';
import { roleReaderOf } from '../intake/decision-role.js';
import type { RoleReading } from '../people/roles.js';

/** The roles whose approval and request for changes count: GitHub's write and above. */
export type ApproverRole = 'write' | 'maintain' | 'admin';

/** The person whose approval of the head a merge on the `approval` basis rests on. */
export interface Approver {
  forgeId: number;
  role: ApproverRole;
  reviewId: number;
}

/**
 * What the reviews of the head ask for, with the switch on. `merge` names one counted approver;
 * `fix` the request for changes it acts on.
 */
export type PersonAction =
  | { kind: 'merge'; review: Review; approver: Approver }
  | { kind: 'fix'; review: Review }
  | {
      kind: 'none';
      why:
        | 'no-approval'
        | 'not-head'
        | 'handled'
        | 'role-unreadable'
        | 'own-item'
        | 'rules-unreadable'
        | 'too-few'
        | 'no-code-owner';
    };

/**
 * The forge IDs that name the item's requester (empty: an event or agent item, nobody), or `unknown`
 * when the person who asked cannot be resolved.
 */
export type Requester = ReadonlySet<number> | 'unknown';

/** The ruleset facts an approval is counted against (null: unreadable). */
export interface RulesFacts {
  /** Required approvals on the base branch (0: none required; the factory still needs one). */
  approvals: number;
  /**
   * Null: no code owner review asked for. Otherwise, for each changed file CODEOWNERS gives an owner,
   * the forge IDs its owners resolve to (possibly none), or null when they could not be read.
   */
  codeOwners: readonly ReadonlySet<number>[] | null | 'not-required';
}

interface Counted {
  review: Review;
  role: ApproverRole;
}

const RANK: Readonly<Record<ApproverRole, number>> = { write: 0, maintain: 1, admin: 2 };

function approverRole(r: RoleReading | undefined): ApproverRole | null {
  if (r?.kind !== 'role' || !roleAtLeast(r.role, 'write')) return null;
  return r.role as ApproverRole;
}

/**
 * Each author's latest approve or request-changes review, oldest author first; none for an author
 * whose latest one was dismissed. Pure.
 */
export function latestByAuthor(reviews: readonly Review[]): Review[] {
  const latest = new Map<number, Review>();
  for (const r of [...reviews].sort((a, b) => a.id - b.id)) {
    if (r.state === 'dismissed') latest.delete(r.authorId);
    else if (r.state !== 'commented') latest.set(r.authorId, r);
  }
  return [...latest.values()];
}

export type Classified =
  | { kind: 'fix'; review: Review }
  | { kind: 'none'; why: Extract<PersonAction, { kind: 'none' }>['why'] }
  | { kind: 'approvals'; counted: Counted[] };

/**
 * The reviews read against the persons' roles, before the ruleset: a fix, a hold, or the approvals
 * of the head that count (guard 1 applied). Pure.
 */
export function classify(i: {
  reviews: readonly Review[];
  roles: ReadonlyMap<number, RoleReading>;
  headSha: string;
  handled: Pick<ReadonlySet<number>, 'has'>;
  requester: Requester;
}): Classified {
  const fixes: Review[] = [];
  const approvals: Counted[] = [];
  let standing = false;
  let unreadable = false;
  let stale = false;
  for (const r of latestByAuthor(i.reviews)) {
    const reading = i.roles.get(r.authorId);
    const role = approverRole(reading);
    if (r.state === 'changes_requested') {
      // A request whose author's role is unknown may be a write person's: it holds the merge.
      if (reading === undefined || reading.kind === 'unreadable') unreadable = true;
      else if (role !== null) {
        if (i.handled.has(r.id)) standing = true;
        else fixes.push(r);
      }
      continue;
    }
    if (role === null || r.state !== 'approved') continue;
    if (r.commitSha !== i.headSha) stale = true;
    else approvals.push({ review: r, role });
  }
  // First: a request read now as no one's must not be recorded as acted on (the poller then writes
  // nothing this tick), or it would hold every merge without ever getting its fix.
  if (unreadable) return { kind: 'none', why: 'role-unreadable' };
  const fix = fixes.sort((a, b) => b.id - a.id)[0];
  if (fix) return { kind: 'fix', review: fix };
  if (standing) return { kind: 'none', why: 'handled' };
  // Guard 1: the requester's own approval counts only when they are an admin.
  const counted = approvals.filter(
    (a) => a.role === 'admin' || (i.requester !== 'unknown' && !i.requester.has(a.review.authorId)),
  );
  if (counted.length > 0) return { kind: 'approvals', counted };
  if (approvals.length > 0) return { kind: 'none', why: 'own-item' };
  return { kind: 'none', why: stale ? 'not-head' : 'no-approval' };
}

/** Whether the counted approvals meet the ruleset, and which approver the merge names. Pure. */
export function judgeApprovals(counted: readonly Counted[], rules: RulesFacts | null): PersonAction {
  if (rules === null || rules.codeOwners === null) return { kind: 'none', why: 'rules-unreadable' };
  if (counted.length < Math.max(1, rules.approvals)) return { kind: 'none', why: 'too-few' };
  const ids = new Set(counted.map((c) => c.review.authorId));
  let named = [...counted];
  if (rules.codeOwners !== 'not-required') {
    for (const owners of rules.codeOwners) {
      if (![...ids].some((id) => owners.has(id))) return { kind: 'none', why: 'no-code-owner' };
    }
    // The merge names a code owner when one approved: their review is the one the ruleset asked for.
    const all = rules.codeOwners;
    const owning = named.filter((c) => all.some((o) => o.has(c.review.authorId)));
    if (owning.length > 0) named = owning;
  }
  const best = named.sort((a, b) => RANK[b.role] - RANK[a.role] || b.review.id - a.review.id)[0];
  if (!best) return { kind: 'none', why: 'too-few' };
  return {
    kind: 'merge',
    review: best.review,
    approver: { forgeId: best.review.authorId, role: best.role, reviewId: best.review.id },
  };
}

/**
 * For each of `files` that CODEOWNERS `text` gives an owner (the last matching rule, as on GitHub),
 * its owners' tokens. Files with no rule, or a rule with no owner, ask for no code owner. Pure.
 */
export function ownedFiles(text: string, files: readonly string[]): string[][] {
  const rules = parseCodeownersRules(text).filter((r) => !r.pattern.startsWith('!'));
  const out: string[][] = [];
  for (const f of files) {
    let last: (typeof rules)[number] | undefined;
    for (const r of rules) if (codeownersPatternMatches(r.pattern, f)) last = r;
    if (last && last.owners.length > 0) out.push(last.owners);
  }
  return out;
}

type Ctx = Pick<ServiceContext, 'forge' | 'store' | 'config' | 'log'>;

/**
 * The item's requester (`Requester`): the forge ID in `requesterId` and the one the opaque
 * `requester` resolves to. A door's item holds the configured owner's forge ID in `requesterId`
 * whoever asked, so the person who asked is read from `requester`.
 */
export async function requesterOf(
  ctx: Pick<ServiceContext, 'store'>,
  item: Pick<WorkItem, 'requesterId' | 'requester' | 'eventKind'>,
): Promise<Requester> {
  if (item.eventKind) return new Set();
  const ids = new Set<number>();
  if (typeof item.requesterId === 'number') ids.add(item.requesterId);
  if (!item.requester) return ids;
  try {
    const id = await ctx.store.forgeIdOf(item.requester);
    if (id === null) return 'unknown';
    ids.add(id);
    return ids;
  } catch {
    return 'unknown';
  }
}

/**
 * The ruleset facts of `pr`'s base, read now; null when anything cannot be read. RV-6: the review
 * card reads them too, to say what an approval would lead to.
 */
export async function readRules(ctx: Ctx, repo: Repo, pr: Pick<Pr, 'files' | 'baseRef'>): Promise<RulesFacts | null> {
  try {
    const head = await ctx.forge.defaultBranch(repo);
    if (pr.baseRef !== undefined && pr.baseRef !== head.name) return null;
    const rules = await ctx.forge.branchRules(repo, head.name);
    if (!Number.isSafeInteger(rules.approvals) || rules.approvals < 0) return null;
    if (rules.codeOwnerReview !== true) {
      // A rule that cannot say whether it asks for code owners reads as asking (fail closed).
      if (rules.codeOwnerReview !== false) return null;
      return { approvals: rules.approvals, codeOwners: 'not-required' };
    }
    if (pr.files.length >= PULL_FILES_MAX) return { approvals: rules.approvals, codeOwners: null };
    const text = await ctx.forge.codeowners(repo, head.sha);
    if (text === null) return { approvals: rules.approvals, codeOwners: null };
    return { approvals: rules.approvals, codeOwners: await resolveOwners(ctx, repo, ownedFiles(text, pr.files)) };
  } catch {
    return null;
  }
}

/** Each file's owner tokens as forge IDs (see the head of this file). Throws when a team cannot be read. */
async function resolveOwners(ctx: Ctx, repo: Repo, owned: readonly string[][]): Promise<ReadonlySet<number>[]> {
  const ownerLogin = `@${ctx.config.owner.login}`.toLowerCase();
  const org = repo.owner.toLowerCase();
  const slugOf = (token: string): string | null => {
    const m = /^@([^/\s]+)\/([^/\s]+)$/.exec(token);
    return m && m[1]?.toLowerCase() === org ? (m[2]?.toLowerCase() ?? null) : null;
  };
  const slugs = [
    ...new Set(
      owned
        .flat()
        .map(slugOf)
        .filter((s): s is string => s !== null),
    ),
  ];
  const members = new Map<string, readonly number[]>();
  if (slugs.length > 0) {
    const roster = await ctx.forge.teams(repo.owner, slugs);
    for (const t of roster.teams) members.set(t.slug.toLowerCase(), t.memberIds);
  }
  return owned.map((tokens) => {
    const ids = new Set<number>();
    for (const t of tokens) {
      if (t.toLowerCase() === ownerLogin) ids.add(ctx.config.owner.id);
      const slug = slugOf(t);
      if (slug !== null) for (const id of members.get(slug) ?? []) ids.add(id);
    }
    return ids;
  });
}

/**
 * What the reviews of `pr`'s head ask for, with `access.fromGitHub` on (see the head of this file).
 * Never throws for a fact it cannot read: that counts as no approval, or holds the merge.
 */
export async function personAction(
  ctx: Ctx,
  f: {
    item: Pick<WorkItem, 'requesterId' | 'requester' | 'eventKind'>;
    pr: Pick<Pr, 'headSha' | 'files' | 'baseRef'>;
    repo: Repo;
    reviews: readonly Review[];
    handled: Pick<ReadonlySet<number>, 'has'>;
  },
): Promise<PersonAction> {
  const reader = roleReaderOf(ctx);
  const roles = new Map<number, RoleReading>();
  const read = async (id: number, cached: boolean): Promise<RoleReading> => {
    try {
      return await reader.roleFor(id, f.repo, { cached });
    } catch {
      return { kind: 'unreadable' };
    }
  };
  for (const r of latestByAuthor(f.reviews)) roles.set(r.authorId, await read(r.authorId, true));
  const requester = await requesterOf(ctx, f.item);
  const decide = () => classify({ reviews: f.reviews, roles, headSha: f.pr.headSha, handled: f.handled, requester });
  // §5.6: the persons a change rests on (the approvers counted, the request a fix acts on) are read
  // at that moment, and the outcome decided again, until it rests only on live readings.
  const live = new Set<number>();
  let c = decide();
  for (;;) {
    const rest =
      c.kind === 'fix' ? [c.review.authorId] : c.kind === 'approvals' ? c.counted.map((a) => a.review.authorId) : [];
    const stale = rest.filter((id) => !live.has(id));
    if (stale.length === 0) break;
    for (const id of stale) {
      live.add(id);
      roles.set(id, await read(id, false));
    }
    c = decide();
  }
  if (c.kind !== 'approvals') return c;
  return judgeApprovals(c.counted, await readRules(ctx, f.repo, f.pr));
}

/**
 * Guard 2 of §5.5 (PRD §5.3): whether a fix round on the item was started by a request for changes
 * from a person who is not an admin of the app's repository, which ends auto-merge for the item. Read
 * from the item's log (every run of it, so a restart forgets nothing): each person's `fix.started`
 * (cause `review`, not the review agent's) leads by its `reviewId` to the `review.received` row and
 * its person, whose role is read live. A row, a person or a role that cannot be read counts as a
 * non-admin's (fail closed). Only with `access.fromGitHub` on: before it, only the owner's request
 * for changes ever started a fix.
 */
export async function fixByNonAdmin(
  ctx: Pick<ServiceContext, 'forge' | 'store' | 'log'>,
  workItemId: string,
  repo: Repo,
): Promise<boolean> {
  try {
    const fixReviews = new Set<number>();
    const reviewer = new Map<number, string | null>();
    let afterId: number | undefined;
    for (;;) {
      const page = await ctx.store.listLog({ workItemId, ...(afterId !== undefined ? { afterId } : {}), limit: 1000 });
      for (const e of page) {
        if (e.event === 'fix.started' && e.data.cause === 'review' && e.data.by !== 'agent') {
          if (e.data.reviewId === undefined) return true;
          fixReviews.add(e.data.reviewId);
        } else if (e.event === 'review.received') reviewer.set(e.data.reviewId, opaqueIdOfActor(e.actor));
      }
      if (page.length < 1000) break;
      afterId = page[page.length - 1]?.id;
    }
    const persons = new Set<string>();
    for (const id of fixReviews) {
      const p = reviewer.get(id);
      if (!p) return true;
      persons.add(p);
    }
    const reader = roleReaderOf(ctx);
    for (const p of persons) {
      const forgeId = await ctx.store.forgeIdOf(p);
      if (forgeId === null) return true;
      const r = await reader.roleFor(forgeId, repo);
      if (r.kind !== 'role' || r.role !== 'admin') return true;
    }
    return false;
  } catch {
    return true;
  }
}

/** Whether everyone who shaped the plan of a run could also merge its change (`planWriters`). */
export type PlanWriters = 'writers' | 'non-writer' | 'unreadable';

/**
 * Decision 103: with `access.fromGitHub` on, a person with only `triage` may accept or adjust a plan,
 * and never cause a merge by it. Whether everyone who accepted a version of the item's plan (unless the
 * configured owner, whom a standing rule also accepts as) and everyone who adjusted it hold `write` or more on the
 * app's repository, read live. The adjusts count whoever accepted: a rule accepts a reworked plan as
 * the owner's. The accepts are read from the log too: a later
 * version supersedes a brief, and forgetting a person clears its `acceptedBy`. A person who cannot be
 * named is a non-writer; a read that fails is `unreadable`, which
 * merges nothing either. A brief nobody accepted (an event item's) is judged by its adjusts alone.
 */
export async function planWriters(
  ctx: Pick<ServiceContext, 'forge' | 'store' | 'log' | 'config'>,
  run: Pick<Run, 'briefId' | 'workItemId'>,
  repo: Repo,
): Promise<PlanWriters> {
  try {
    const owner = ctx.config.owner.id;
    const brief = await ctx.store.getBrief(run.briefId);
    if (!brief) return 'unreadable';
    const people = new Set<number>();
    if (brief.acceptedBy !== null) people.add(brief.acceptedBy);
    let afterId: number | undefined;
    for (;;) {
      const page = await ctx.store.listLog({
        workItemId: run.workItemId,
        ...(afterId !== undefined ? { afterId } : {}),
        limit: 1000,
      });
      for (const e of page) {
        let who: string | number | null;
        if (e.event === 'brief.accepted') {
          who = e.data.acceptorId;
          if (who === null) continue; // An event item's brief: nobody accepts it.
        } else if (e.event === 'brief.adjusted') {
          if (e.actor.startsWith(`owner:${owner}@`)) continue;
          who = opaqueIdOfActor(e.actor);
        } else continue;
        const id = typeof who === 'string' ? await ctx.store.forgeIdOf(who) : who;
        if (id === null) return 'non-writer';
        people.add(id);
      }
      if (page.length < 1000) break;
      afterId = page[page.length - 1]?.id;
    }
    people.delete(owner);
    const reader = roleReaderOf(ctx);
    for (const id of people) {
      const r = await reader.roleFor(id, repo);
      if (r.kind === 'unreadable' || r.kind === 'off') return 'unreadable';
      if (r.kind !== 'role' || !roleAtLeast(r.role, 'write')) return 'non-writer';
    }
    return 'writers';
  } catch {
    return 'unreadable';
  }
}
