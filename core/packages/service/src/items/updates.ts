// AU-2 (docs/poc/plan-autonomy.md §3, §4.6; proposed decision 87): the factory talks like a
// developer on the item's issue. While `DeployConfig.tracker.updates` is set, a sweep reads the
// recent log and posts one status comment per item, kind and ref on the item's issue (its own
// tracker's: the app's or the control repo's): picked up (the brief's title and route), accepted (by
// whom, or which rule), pull request opened (its link), needs you (why), failed (a fixed reason).
// Shipped is today's "Merged" label and comment (`review/tracker-merged.ts`), never a second one.
//
// What a comment may hold (§4.6): fixed text, links, keys and the brief's title (masked, one line,
// escaped so no markup, mention or link renders: `plainWords`). The owner's call for non-engineers
// (2026-12-05): each comment leads with what changes for users in plain words (the title), the
// technical detail (key, route, pull request, reason) below in a `<details>` block; the "picked up"
// comment also lists triage's open questions, to be answered in a comment (`answers.ts` re-triages).
// `detailed` adds the brief's intent and acceptance criteria (masked lines in a code block, inside
// the details). Never a comment on a gated item (a non-member's issue),
// an event item, or a private item. Each comment is claimed in `tracker_updates` before the post
// (at most once); a failed post gives the claim back, so the next sweep tries again.
//
// AU fixes S-L2: triage's questions are posted in `brief` mode only where the issue's own words
// already are: a private issue repository, or an issue its requester wrote (they asked it there);
// otherwise the comment says how many questions there are and where to read them. `detailed` posts
// them as before. A rule's control-repo commit is not posted (status and the review brief keep it).
// AU fixes C-L2: a conflict handed to a person (`conflict.needs_you`) and a change request handed
// over to a follow-up (`followup.created`, the run cancelled) are posted too. Their claims reuse the
// store's kinds (`needs-you`, `failed`) with refs of their own (`conflict:…`, `handover-…`).
// AU-16
import type {
  Brief,
  EffectiveConfig,
  ItemRoute,
  Repo,
  RunLogEntry,
  RunReason,
  Store,
  TrackerUpdateKind,
  TrackerUpdateMode,
  TrackerUpdateStore,
  WaitKind,
  WorkItem,
} from '@asf/api';
import { effectiveRisk, riskLine, riskWithin } from '@asf/api';
import type { ServiceContext } from '../context.js';
// AU-16
import { autoAcceptRuleFor } from '../intake/auto-accept.js';
import { displayLine, prUrl } from '../intake/common.js';
import { trackerKeyOf } from '../review/tracker-merged.js';
import { appTrackerRefs } from './app-trackers.js';

/** How far back each sweep reads the log *(ours)*: a restart within a day loses no comment. */
export const UPDATE_WINDOW_MS = 24 * 3_600_000;
/** At most this many log rows per sweep *(ours)*. */
const ROWS_PER_SWEEP = 2_000;
/** The brief's title in a comment, in code points *(ours)*. */
const TITLE_MAX = 120;
/** One open question in a comment, in code points *(ours)*. */
const QUESTION_MAX = 300;

const EVENTS = [
  'brief.drafted',
  'brief.accepted',
  'publish.done',
  'run.transition',
  'item.transition',
  // AU fixes C-L2
  'conflict.needs_you',
  'followup.created',
] as const;

/** The AU-2 store port of a store that has one (`PgStore.trackerUpdates`); null otherwise. */
export function trackerUpdatesOf(store: Store): TrackerUpdateStore | null {
  return (store as Store & { trackerUpdates?: TrackerUpdateStore }).trackerUpdates ?? null;
}

/** Fixed text per failure reason (`RUN_REASONS`): never a log line, a path or a title. */
export const FAILED_LINES: Readonly<Record<RunReason, string>> = {
  limit: 'a run limit was reached',
  preflight: 'a start check failed',
  checks: 'the checks stayed red after the fix steps',
  harness: 'the agent harness failed',
  'forbidden-path': 'the change touched a path the factory may not change',
  'hidden-text': 'the change held hidden text',
  interrupted: 'the run was interrupted',
  'ci-check': "the app's CI setup failed the factory's check",
  sandbox: 'the sandbox could not be used',
  expired: 'it waited too long and expired',
  killed: 'it was stopped by the kill switch',
  closed: 'the pull request was closed',
  'isolation-unavailable': 'the sandbox could not deliver isolation',
  'proxy-lost': "the run's proxy was lost",
  budget: 'it waited too long for budget',
  'route-changed': 'the model route changed',
  // autonomy AU-3
  review: 'the requested changes went past the fix budget',
};

/** Fixed text per wait kind that needs a person (`ci` needs nobody). */
const WAIT_LINES: Readonly<Partial<Record<WaitKind, string>>> = {
  review: 'the pull request waits for your review',
  answer: 'the run asked questions; answer them with `factory answer`',
  accept: 'the acceptance criteria changed; accept the new brief',
  level: 'the run waits for a person with the Build level',
};

/**
 * One status comment, before rendering. Pure data: no text from the tracker or the forge. `title` is
 * the brief's title (what changes for the app's users, in the requester's words as triage put them),
 * already made plain (`plainWords`); null when no brief is readable (the key stands in).
 */
export type Update =
  | {
      kind: 'picked-up';
      ref: string;
      key: string;
      title: string | null;
      route: ItemRoute;
      /** Triage's open questions, plain words: posted for the requester to answer in a comment. */
      questions: readonly string[];
      /**
       * AU fixes S-L2: open questions not posted here (`brief` mode on a public repository, an issue
       * its requester did not write): only their number is. Absent: 0.
       */
      unposted?: number;
      /** A re-triage after the requester's answer (brief version 2 and up). */
      again: boolean;
      detail: { intent: string; acceptance: readonly string[] } | null;
      /** AU-16: the effective risk line (fixed words), and whether the accept waits for a person. */
      risk?: { line: string; waits: boolean } | null;
    }
  | { kind: 'accepted'; ref: string; key: string; title: string | null; by: Accepter }
  | { kind: 'pr-opened'; ref: string; key: string; title: string | null; url: string }
  | {
      kind: 'needs-you';
      ref: string;
      key: string;
      title: string | null;
      why: WaitKind;
      url: string | null;
      /** AU-16: the merge waits for one approval (the brief's risk is above `autoMergeMaxRisk`). */
      approve?: boolean;
    }
  | { kind: 'failed'; ref: string; key: string; title: string | null; reason: RunReason | null }
  // AU fixes C-L2
  | { kind: 'conflict'; ref: string; key: string; title: string | null; url: string | null }
  | { kind: 'handed-over'; ref: string; key: string; title: string | null; followUp: string; url: string | null };

/** AU fixes S-L2: a rule is named by its index only (its control-repo commit stays off the issue). */
export type Accepter = { by: 'owner' } | { by: 'member' } | { by: 'rule'; index: number };

/**
 * AU fixes C-L2: the `tracker_updates` kind an update is claimed under. The store's kinds are claim
 * namespaces; the two later updates reuse one each with refs no other update makes.
 */
export function claimKindOf(u: Update): TrackerUpdateKind {
  if (u.kind === 'conflict') return 'needs-you';
  if (u.kind === 'handed-over') return 'failed';
  return u.kind;
}

/** One masked line, no backtick (it sits in a code span or block). */
function plain(text: string, max: number): string {
  return displayLine(text, max).replace(/`/g, "'");
}

/**
 * One masked line for the plain-words lead of a comment (the owner's call: non-engineers read these).
 * Nothing in it renders as anything but words: Markdown and HTML punctuation is escaped, a mention
 * (`@name`) and an issue reference (`#1`) are broken, and a link is replaced by "(link)".
 */
export function plainWords(text: string, max: number): string {
  return (
    displayLine(text, max)
      // AU fixes S-L1: `&` first, so a spelled entity (`&#64;x`, `&#35;1`, `http&#58;//`) stays text.
      .replace(/&/g, '&amp;')
      .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S*/gi, '(link)')
      .replace(/\bwww\.\S*/gi, '(link)')
      .replace(/[\\`*_[\]<>#|~!{}]/g, (c) => `\\${c}`)
      .replace(/@/g, '＠')
  );
}

function details(lines: readonly string[]): string {
  return ['<details><summary>Details</summary>', '', ...lines, '', '</details>'].join('\n');
}

/**
 * The comment's text (§4.6, and the owner's call for non-engineers): first what changes for users, in
 * plain words (the brief's title); then the technical detail (key, route, pull request, reason, the
 * status command) in a `<details>` block. Pure.
 */
export function renderUpdate(u: Update): string {
  const what = u.title ?? `request ${u.key}`;
  const tech = [`- Item: \`${u.key}\` (\`factory status ${u.key}\`)`];
  switch (u.kind) {
    case 'picked-up': {
      const lead = [u.again ? `Thanks, the plan is updated: ${what}.` : `We're looking at this: ${what}.`];
      if (u.questions.length > 0) {
        lead.push('', 'Before we start, a few questions:');
        u.questions.forEach((q, n) => {
          lead.push(`${n + 1}. ${q}`);
        });
        lead.push('', 'Reply in a comment here, in your own words; the plan is updated from your answer.');
      } else if ((u.unposted ?? 0) > 0) {
        // AU fixes S-L2: the questions stay off a public issue its requester did not write.
        const n = u.unposted ?? 0;
        lead.push(
          '',
          `Before we start, we have ${n} question${n === 1 ? '' : 's'}: see \`factory status ${u.key}\` or the console.`,
        );
      } else if (u.risk && !u.risk.waits) {
        // AU-16: a standing rule takes it (low risk under the autopilot).
        lead.push('', 'This is low risk: the work starts on its own.');
      } else {
        lead.push(
          '',
          u.risk
            ? 'This needs one approval before the work starts: comment `/accept` here, or accept it with `factory accept`.'
            : 'Next, someone approves the plan; then the work starts.',
        );
      }
      tech.push(`- Route: ${u.route}`);
      // AU-16
      if (u.risk) tech.push(`- Kind and risk: ${u.risk.line}`);
      if (u.detail) {
        tech.push('', '```text', `Intent: ${u.detail.intent}`, 'Acceptance:');
        for (const a of u.detail.acceptance) tech.push(`- ${a}`);
        tech.push('```');
      }
      return `${lead.join('\n')}\n\n${details(tech)}`;
    }
    case 'accepted': {
      const who =
        u.by.by === 'owner'
          ? 'the owner'
          : u.by.by === 'member'
            ? 'a member of the factory'
            : `standing rule ${u.by.index}`;
      tech.push(`- Accepted by ${who}`);
      return `Approved, the work is starting: ${what}.\n\n${details(tech)}`;
    }
    case 'pr-opened':
      tech.push(`- Pull request: ${u.url}`);
      return `A change is ready for review: ${what}.\n\n${details(tech)}`;
    case 'needs-you':
      tech.push(`- Waiting on: ${WAIT_LINES[u.why] ?? 'a person'}`);
      if (u.url) tech.push(`- Pull request: ${u.url}`);
      // AU-16: the one-tap approval of a risky change's merge.
      if (u.approve) {
        return `This is ready and needs one approval to ship: ${what}. Comment \`/approve\` here or on the pull request.\n\n${details(tech)}`;
      }
      return `This needs someone before it can go on: ${what}.\n\n${details(tech)}`;
    case 'failed':
      tech.push(`- Reason: ${u.reason ? FAILED_LINES[u.reason] : 'the work failed'}`);
      return `This stopped and nothing more happens on its own: ${what}.\n\n${details(tech)}`;
    // AU fixes C-L2
    case 'conflict':
      tech.push('- Waiting on: a person to resolve the merge conflict; a push to the branch lets it go on');
      if (u.url) tech.push(`- Pull request: ${u.url}`);
      return `This change clashes with newer work and needs someone to sort it out: ${what}.\n\n${details(tech)}`;
    case 'handed-over':
      tech.push(`- Continued in: \`${u.followUp}\` (\`factory status ${u.followUp}\`)`);
      if (u.url) tech.push(`- Pull request: ${u.url}`);
      return `The changes you asked for go on in a new request, ${u.followUp}: ${what}.\n\n${details(tech)}`;
  }
}

/** Whether an item's issue may carry status comments (§4.6): a member's tracker item, not private. */
export function mayComment(item: WorkItem): boolean {
  if (item.trackerId === undefined || item.trackerId === null) return false;
  if (item.gated === true) return false;
  if (item.eventKind !== undefined && item.eventKind !== null) return false;
  if (item.raise?.private === true) return false;
  return true;
}

export type UpdatesDeps = Pick<ServiceContext, 'tracker' | 'store' | 'clock' | 'log' | 'factory' | 'config'> &
  // AU fixes S-L2: the issue repository's visibility (absent: read as public).
  Partial<Pick<ServiceContext, 'forge'>>;

/** The accepter of a `brief.accepted` row: a rule (AU-1's `via`), the owner, or another member. */
async function accepterOf(d: UpdatesDeps, data: Record<string, unknown>): Promise<Accepter | null> {
  // AU-1 adds `via: 'rule' | 'tracker'` and `rule: { index, commit }`; read without assuming them.
  const rule = data.rule as { index?: unknown; commit?: unknown } | undefined;
  if (data.via === 'rule' && rule && typeof rule.index === 'number') {
    return { by: 'rule', index: rule.index };
  }
  const acceptor = data.acceptorId;
  if (acceptor === null || acceptor === undefined) return null;
  if (typeof acceptor === 'number') return { by: acceptor === d.config.owner.id ? 'owner' : 'member' };
  if (typeof acceptor !== 'string') return null;
  const forgeId = await d.store.forgeIdOf(acceptor).catch(() => null);
  return { by: forgeId === d.config.owner.id ? 'owner' : 'member' };
}

function repoUrl(config: EffectiveConfig | null, item: WorkItem, pr: number): string | null {
  const repo = config && Object.hasOwn(config.apps, item.app) ? config.apps[item.app]?.repo : undefined;
  return repo ? prUrl(repo, pr) : null;
}

/** Where `updateOf` reads briefs: one by ID, and the item's latest (for its title). */
export interface BriefReader {
  byId: (id: string) => Promise<Brief | null>;
  latest: (item: WorkItem) => Promise<Brief | null>;
}

/** The plain-words title of a brief, or null (none, or redacted). */
function titleOf(b: Brief | null): string | null {
  return b && !b.redactedAt ? plainWords(b.body.title, TITLE_MAX) : null;
}

/**
 * AU fixes S-L2: the repository that holds the item's issue: its app's, when the app has its own
 * tracker and the key is that tracker's; else the control tracker's (`DeployConfig.tracker.repo`).
 */
export function issueRepoOf(d: Pick<UpdatesDeps, 'tracker' | 'config' | 'factory'>, trackerKey: string): Repo | null {
  const base = d.config.deploy?.tracker?.repo;
  const prefix = trackerKey.includes('-') ? trackerKey.slice(0, trackerKey.lastIndexOf('-')) : '';
  const ref = appTrackerRefs(d.factory.current(), d.tracker.keyPrefix, base).find((r) => r.keyPrefix === prefix);
  return ref?.repo ?? base ?? null;
}

/**
 * AU fixes S-L2: whether triage's questions may be posted on the item's issue. `detailed`: yes (as
 * the brief's intent and criteria are). `brief`: only where the issue's words already are, so the
 * questions add nothing a stranger could not read there: the issue's repository is private (the
 * forge says so; unreadable is public), or the forge records the item's requester as the issue's
 * author (they asked it themselves, on that issue). Never throws: any failure is "no".
 */
export async function mayPostQuestions(d: UpdatesDeps, item: WorkItem, mode: TrackerUpdateMode): Promise<boolean> {
  if (mode === 'detailed') return true;
  const trackerKey = await trackerKeyOf(d.store, item);
  try {
    const repo = issueRepoOf(d, trackerKey);
    if (repo && d.forge && (await d.forge.installation(repo)).private === true) return true;
  } catch {
    // Unreadable visibility: read as public.
  }
  try {
    const author = await d.tracker.authorOf(trackerKey);
    if (author.reason !== 'user' || author.forgeId === null) return false;
    const requester =
      item.requesterId ??
      (typeof item.requester === 'string' ? await d.store.forgeIdOf(item.requester).catch(() => null) : null);
    return requester !== null && requester === author.forgeId;
  } catch {
    return false;
  }
}

/** The update a log row asks for, or null. */
export async function updateOf(
  d: UpdatesDeps,
  row: RunLogEntry,
  item: WorkItem,
  mode: TrackerUpdateMode,
  briefs: BriefReader,
): Promise<Update | null> {
  const key = item.key;
  const config = d.factory.current();
  switch (row.event) {
    case 'brief.drafted': {
      // The first draft, and each re-triage (a draft with no run: a run's changed criteria is `accept`).
      if (row.data.version !== 1 && row.runId !== null) return null;
      const b = await briefs.byId(row.data.briefId);
      if (!b || b.redactedAt) return null;
      // AU fixes S-L2: the questions only where they may be posted; else their number.
      const asked = b.body.questions.length;
      const post = asked > 0 && (await mayPostQuestions(d, item, mode));
      return {
        kind: 'picked-up',
        ref: `v${row.data.version}`,
        key,
        title: titleOf(b),
        route: row.data.route,
        questions: post ? b.body.questions.map((q) => plainWords(q, QUESTION_MAX)) : [],
        ...(asked > 0 && !post ? { unposted: asked } : {}),
        again: row.data.version !== 1,
        // AU-16: a classified draft's risk, and whether a standing rule may take it.
        risk: draftRisk(config, item, b, d.clock.now()),
        detail:
          mode === 'detailed'
            ? {
                intent: plain(b.body.intent, 400),
                acceptance: b.body.acceptance.map((a) => plain(a, 300)),
              }
            : null,
      };
    }
    case 'brief.accepted': {
      const by = await accepterOf(d, row.data as unknown as Record<string, unknown>);
      return by
        ? { kind: 'accepted', ref: `v${row.data.version}`, key, title: titleOf(await briefs.latest(item)), by }
        : null;
    }
    case 'publish.done': {
      const url = repoUrl(config, item, row.data.prNumber);
      return url
        ? { kind: 'pr-opened', ref: `pr-${row.data.prNumber}`, key, title: titleOf(await briefs.latest(item)), url }
        : null;
    }
    case 'run.transition': {
      const why = row.data.waitKind;
      if (row.data.to !== 'waiting' || why === null || !WAIT_LINES[why] || row.runId === null) return null;
      const run = await d.store.getRun(row.runId);
      const url = run?.prNumber ? repoUrl(config, item, run.prNumber) : null;
      const title = titleOf(await briefs.latest(item));
      // AU-16: a review wait on a change above the merge risk limit asks for `/approve`.
      const approve = why === 'review' && run !== null && (await mergeNeedsApproval(d, config, run.briefId));
      return { kind: 'needs-you', ref: `${why}:${row.runId}`, key, title, why, url, ...(approve ? { approve } : {}) };
    }
    case 'item.transition': {
      if (row.data.to !== 'failed') return null;
      const title = titleOf(await briefs.latest(item));
      return { kind: 'failed', ref: `failed-${row.id}`, key, title, reason: row.reason };
    }
    // AU fixes C-L2: a conflict handed to a person (one row per head), and a change request handed
    // over to a follow-up item (the run is cancelled; one row per run).
    case 'conflict.needs_you': {
      if (row.runId === null) return null;
      const run = await d.store.getRun(row.runId);
      const url = run?.prNumber ? repoUrl(config, item, run.prNumber) : null;
      const title = titleOf(await briefs.latest(item));
      return { kind: 'conflict', ref: `conflict:${row.data.headSha.slice(0, 12)}`, key, title, url };
    }
    case 'followup.created': {
      const url = repoUrl(config, item, row.data.prNumber);
      const title = titleOf(await briefs.latest(item));
      const ref = `handover-${row.data.prNumber}-${row.data.headSha.slice(0, 12)}`;
      return { kind: 'handed-over', ref, key, title, followUp: row.data.key, url };
    }
    default:
      return null;
  }
}

// ---- AU-16 ----
/** A classified draft's risk line, and whether it waits for a person's accept (no rule takes it). */
function draftRisk(
  config: EffectiveConfig | null,
  item: WorkItem,
  b: Brief,
  now: Date,
): { line: string; waits: boolean } | null {
  if (!config || b.body.risk === undefined) return null;
  const r = effectiveRisk(b.body, { areas: config.policy.areas, app: item.app });
  const rule = autoAcceptRuleFor({ brief: b, item, config, now });
  return { line: riskLine(r), waits: !('rule' in rule) };
}

/** Whether a run's merge waits for one approval: its brief's risk above `autoMergeMaxRisk`. */
async function mergeNeedsApproval(d: UpdatesDeps, config: EffectiveConfig | null, briefId: string): Promise<boolean> {
  const limit = config?.policy.autoMergeMaxRisk;
  if (!config || limit === undefined) return false;
  const b = await d.store.getBrief(briefId).catch(() => null);
  if (!b) return false;
  return !riskWithin(effectiveRisk(b.body, { areas: config.policy.areas }).risk, limit);
}
// ---- end AU-16 ----

export interface UpdatesReport {
  posted: number;
  failed: number;
}

/**
 * One sweep (see the header). Off (`tracker.updates` absent, no tracker comments, no store port):
 * nothing is read or written. Never throws for one item: a failed post is counted and retried.
 */
export async function postTrackerUpdates(d: UpdatesDeps): Promise<UpdatesReport> {
  const report: UpdatesReport = { posted: 0, failed: 0 };
  const mode = d.config.deploy?.tracker?.updates;
  const port = trackerUpdatesOf(d.store);
  if (!mode || !port || !d.tracker.comment) return report;
  const now = d.clock.now();
  const rows = await d.store.digestRows({
    from: new Date(now.getTime() - UPDATE_WINDOW_MS),
    to: new Date(now.getTime() + 1),
    events: EVENTS,
    limit: ROWS_PER_SWEEP,
  });
  const items = new Map<string, WorkItem | null>();
  const briefs = new Map<string, Brief | null>();
  const latest = new Map<string, Brief | null>();
  const reader: BriefReader = {
    byId: async (id) => {
      if (!briefs.has(id)) briefs.set(id, await d.store.getBrief(id));
      return briefs.get(id) ?? null;
    },
    latest: async (item) => {
      if (!latest.has(item.id)) latest.set(item.id, await d.store.getLatestBrief(item.id));
      return latest.get(item.id) ?? null;
    },
  };
  for (const row of [...rows].sort((a, b) => a.id - b.id)) {
    if (row.workItemId === null) continue;
    if (!items.has(row.workItemId)) items.set(row.workItemId, await d.store.getWorkItem(row.workItemId));
    const item = items.get(row.workItemId);
    if (!item || !mayComment(item)) continue;
    const u = await updateOf(d, row, item, mode, reader);
    if (!u) continue;
    const claim = { workItemId: item.id, kind: claimKindOf(u), ref: u.ref };
    if (!(await port.claimUpdate({ ...claim, at: now }))) continue;
    try {
      await d.tracker.comment(await trackerKeyOf(d.store, item), renderUpdate(u));
      report.posted += 1;
    } catch {
      report.failed += 1;
      d.log.warn('tracker.update_failed', { key: item.key, kind: u.kind });
      await port.releaseUpdate(claim).catch(() => undefined);
    }
  }
  return report;
}
