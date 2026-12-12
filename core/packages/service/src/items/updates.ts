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
// them as before. Issue #63: also an issue the factory filed itself for the request (a CLI request,
// an export, a follow-up: the issue's text is the masked request the factory posted there), so the
// requester answers the numbered questions inline instead of leaving GitHub to read them. A rule's control-repo commit is not posted (status and the review brief keep it).
// AU fixes C-L2: a conflict handed to a person (`conflict.needs_you`) and a change request handed
// over to a follow-up (`followup.created`, the run cancelled) are posted too. Their claims reuse the
// store's kinds (`needs-you`, `failed`) with refs of their own (`conflict:…`, `handover-…`).
//
// Whole-release review fixes (agent Q):
// - Q-M1, Q-M2: a review wait says who ships the change (`review/merge-path.ts`). One the service
//   merges by itself (an auto-merge candidate within the risk limit) gets no "needs you" at the
//   wait; one a `merge.auto` refusal later hands to a person gets it then (same ref, so at most one
//   per run). `/approve` is offered only where it can ship the change; otherwise one plain line
//   says why a person must, and that they approve and merge it on GitHub (the link).
// - Q-M6: "stuck, needs you" (claim kind `needs-you`, ref `stuck:<run>:<head>`): the review agent
//   gave up on a head (`REVIEW_AGENT_TRIES` tries with no verdict) while its approval is what the
//   merge waits for, or it asked for changes past the fix budget. Fixed text: why, the link, the
//   one thing to do.
// - Q-L (first switch-on): the sweep posts only for rows at or after the start mark: the first
//   status claim ever made (`TrackerUpdateStore.firstUpdateAt`), or this process's first sweep when
//   there is none, less `START_GRACE_MS`. Switching updates on no longer posts a day of old events.
// - Q-L (Mermaid): `detailed` puts the fixed-shape status diagram (`mermaidBlockFor`: fixed words
//   only, no brief or agent text) in the details of "pull request opened"; "shipped" is today's
//   Merged comment, which carries it in `detailed` too (`markMerged`). `brief`: no diagram.
//
// Second review fixes (agent T):
// - T-Ma: the review wait's comment and a later `merge.auto` "needs you" are claimed per run and
//   head (`review:<run>:<head12>`), as `stuck:` is: a new head (a fix, so an `/approve` of the old
//   head is stale) gets its own comment; one head still gets at most one.
// - T-L1: a `merge.auto` held by the review agent's change request past the fix budget is covered
//   by the "stuck" comment of that head (`fix-budget`): no second comment.
// - T-L2: a review wait whose tier report (`automerge.report`, at `tier`) is not written yet is
//   read on a later sweep (verify writes it just after the move), unless `TIER_REPORT_GRACE_MS` passed.
// - T-L3: with conflict fixes off, a `merge.auto` refused `not-mergeable` on a pull request the
//   forge says conflicts is a person's ("the change conflicts with the main branch").
// - T-L4: `/approve` and `/accept` are offered only where they work: otherwise "a person approves
//   and merges the pull request", or `factory accept <key>`.
//
// Issue #69 (the service's backstop on question rounds): a re-triage after the
// `QUESTION_ROUNDS_BACKSTOP`th answer whose draft still has questions posts no questions, only their
// number, in a "needs you" instead (`asked-enough`, claimed as `needs-you`, ref `questions:v<n>`),
// saying a person decides. The owner's needs-you list already shows the draft (a `brief` row).
// AU-16
import type {
  AutoMergeRefusal,
  Brief,
  EffectiveConfig,
  ItemRoute,
  Repo,
  Run,
  RunLogEntry,
  RunReason,
  TrackerUpdateKind,
  TrackerUpdateMode,
  WaitKind,
  WorkItem,
} from '@asf/api';
import { effectiveRisk, mermaidBlockFor, REVIEW_FIX_ON_DEFAULT, riskLine, riskWithin } from '@asf/api';
import type { ServiceContext } from '../context.js';
import { autoMergeModeOf, reviewsOptional } from '../gates/auto-merge.js';
// AU-16
import { autoAcceptRuleFor } from '../intake/auto-accept.js';
import { displayLine, prUrl } from '../intake/common.js';
// Issue #69
import { pastQuestionBackstop, QUESTION_ROUNDS_BACKSTOP } from '../intake/triage.js';
// Q-M6
import { agentGaveUp } from '../review/agent-tries.js';
// T-L3
import { conflictFixOn } from '../review/conflict.js';
// Q-M1, Q-M2
import { PERSON_WHY_LINES, type PersonWhy, personWhyOfRefusals, reviewMergePath } from '../review/merge-path.js';
import { trackerKeyOf } from '../review/tracker-merged.js';
import { appTrackerRefs } from './app-trackers.js';
import { followUpWaitLine, followUpWaitsForPerson } from './follow-up-parent.js';
import { trackerUpdatesOf } from './updates-port.js';

export { trackerUpdatesOf };

/** How far back each sweep reads the log *(ours)*: a restart within a day loses no comment. */
export const UPDATE_WINDOW_MS = 24 * 3_600_000;
/**
 * Q-L: rows this long before the start mark are still posted *(ours)*: events written just before
 * the switch was first seen, or a post that failed before the first claim was made.
 */
export const START_GRACE_MS = 15 * 60_000;
/** At most this many log rows per sweep *(ours)*. */
const ROWS_PER_SWEEP = 2_000;
/** The brief's title in a comment, in code points *(ours)*. */
const TITLE_MAX = 120;
/** One open question in a comment, in code points *(ours)*. */
const QUESTION_MAX = 300;
/**
 * T-L2: a review wait whose tier report is still missing this long after `tier.chosen` is read as it
 * is *(ours)*: a report write that failed (logged only) never holds a comment back for good.
 */
export const TIER_REPORT_GRACE_MS = 10 * 60_000;

const EVENTS = [
  'brief.drafted',
  'brief.accepted',
  'publish.done',
  'run.transition',
  'item.transition',
  // AU fixes C-L2
  'conflict.needs_you',
  'followup.created',
  // Q-M2: an auto-merge refused for a reason only a person clears; Q-M6: the review agent stuck.
  'merge.auto',
  'review.agent',
] as const;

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
  // GH-105
  'no-change': 'the agent made no change, so there was nothing to review',
  'blocked-prerequisite': 'the agent made no change: the request depends on work not yet merged',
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
      risk?: { line: string; waits: boolean; mergeWaits?: boolean; approveShips?: boolean } | null;
      /** R-M3 (c): a follow-up that waits for a person's `/accept`, in one fixed line. */
      followUpWait?: string;
      /** T-L4: `/accept` on the issue works (`acceptFromTracker`). Absent: yes (as before). */
      acceptHere?: boolean;
    }
  | { kind: 'accepted'; ref: string; key: string; title: string | null; by: Accepter }
  | {
      kind: 'pr-opened';
      ref: string;
      key: string;
      title: string | null;
      url: string;
      /** Q-L: `detailed` adds the fixed-shape status diagram to the details. */
      diagram?: boolean;
    }
  | {
      kind: 'needs-you';
      ref: string;
      key: string;
      title: string | null;
      why: WaitKind;
      url: string | null;
      /**
       * AU-16: the merge waits for one approval (the brief's risk is above `autoMergeMaxRisk`).
       * Q-M1: set only where an `/approve` can ship it (an auto-merge candidate).
       */
      approve?: boolean;
      /** Q-M1: a review wait only a person can end (approve and merge on GitHub), and why. */
      person?: PersonWhy;
    }
  // Q-M6: the run is stuck on the review agent and waits for a person.
  | { kind: 'stuck'; ref: string; key: string; title: string | null; why: StuckWhy; url: string | null }
  // Issue #69: the draft still has questions after the backstop's rounds; a person takes it.
  | { kind: 'asked-enough'; ref: string; key: string; title: string | null; route: ItemRoute; questions: number }
  | { kind: 'failed'; ref: string; key: string; title: string | null; reason: RunReason | null }
  // AU fixes C-L2
  | { kind: 'conflict'; ref: string; key: string; title: string | null; url: string | null }
  | { kind: 'handed-over'; ref: string; key: string; title: string | null; followUp: string; url: string | null };

/** Q-M6: why a run is stuck: the review agent gave up on the head, or its fixes went past the budget. */
export type StuckWhy = 'agent-failed' | 'fix-budget';

/** Q-M6: one plain line per stuck reason, and the one thing to do (fixed words). */
const STUCK_LINES: Readonly<Record<StuckWhy, { why: string; todo: string }>> = {
  'agent-failed': {
    why: 'the review agent could not review this version of the change (it was tried twice)',
    todo: 'Review the pull request yourself and merge it on GitHub',
  },
  'fix-budget': {
    why: 'the review agent asked for changes and the factory used all its fix attempts',
    todo: "Read the agent's review on the pull request and decide there: fix, merge or close it",
  },
};

/** AU fixes S-L2: a rule is named by its index only (its control-repo commit stays off the issue). */
export type Accepter = { by: 'owner' } | { by: 'member' } | { by: 'rule'; index: number };

/**
 * AU fixes C-L2: the `tracker_updates` kind an update is claimed under. The store's kinds are claim
 * namespaces; the two later updates reuse one each with refs no other update makes.
 */
export function claimKindOf(u: Update): TrackerUpdateKind {
  if (u.kind === 'conflict' || u.kind === 'stuck' || u.kind === 'asked-enough') return 'needs-you';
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

/** Q-M1: where a person approves and merges: the pull request's link, or GitHub. */
function onGitHub(url: string | null): string {
  return url ? `on GitHub: ${url}` : 'on GitHub.';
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
      } else if (u.followUpWait) {
        // R-M3 (c): a follow-up on unmerged work: a person starts it, whatever the rules say.
        lead.push('', u.followUpWait);
      } else if (u.risk && !u.risk.waits) {
        // AU-16: a standing rule takes it. R-L: medium starts on its own and waits once, at the merge.
        // T-L4: `/approve` only where it can merge (auto-merge on, a review-optional repo).
        lead.push(
          '',
          !u.risk.mergeWaits
            ? 'This is low risk: the work starts on its own.'
            : u.risk.approveShips === false
              ? 'This starts on its own; the change then waits for a person to approve and merge the pull request.'
              : 'This starts on its own; the change waits for one `/approve` before it is merged.',
        );
      } else {
        // T-L4: `/accept` on the issue only with `acceptFromTracker`.
        lead.push(
          '',
          !u.risk
            ? 'Next, someone approves the plan; then the work starts.'
            : u.acceptHere === false
              ? `This needs one approval before the work starts: accept it with \`factory accept ${u.key}\`.`
              : 'This needs one approval before the work starts: comment `/accept` here, or accept it with `factory accept`.',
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
      // Q-L: fixed words only (`mermaidBlockFor` takes no text), inside the folded details.
      if (u.diagram) tech.push('', mermaidBlockFor({ state: 'in_review' }));
      return `A change is ready for review: ${what}.\n\n${details(tech)}`;
    case 'needs-you':
      // Q-M1: a review wait a person ends on GitHub says why, and where.
      if (u.person) {
        tech.push('- Waiting on: a person to approve and merge the pull request');
        if (u.url) tech.push(`- Pull request: ${u.url}`);
        return `This is ready and needs a person to approve and merge it: ${what}.\n\nWhy: ${PERSON_WHY_LINES[u.person]}. Approve and merge the pull request ${onGitHub(u.url)}\n\n${details(tech)}`;
      }
      tech.push(`- Waiting on: ${WAIT_LINES[u.why] ?? 'a person'}`);
      if (u.url) tech.push(`- Pull request: ${u.url}`);
      // AU-16: the one-tap approval of a risky change's merge.
      if (u.approve) {
        return `This is ready and needs one approval to ship: ${what}. Comment \`/approve\` here or on the pull request.\n\n${details(tech)}`;
      }
      return `This needs someone before it can go on: ${what}.\n\n${details(tech)}`;
    // Q-M6
    case 'stuck': {
      const line = STUCK_LINES[u.why];
      tech.push('- Waiting on: a person (the factory does not try again on this version)');
      if (u.url) tech.push(`- Pull request: ${u.url}`);
      return `This is stuck and needs you: ${what}.\n\nWhy: ${line.why}. ${line.todo}${u.url ? `: ${u.url}` : '.'}\n\n${details(tech)}`;
    }
    // Issue #69
    case 'asked-enough': {
      const n = `${u.questions} open question${u.questions === 1 ? '' : 's'}`;
      tech.push(`- Route: ${u.route}`, '- Waiting on: a person (the factory asks no more questions here)');
      return `This needs a person before it can go on: ${what}.\n\nWhy: after ${QUESTION_ROUNDS_BACKSTOP} rounds of answers the plan still has ${n}, and the factory asks no more. Read the plan with \`factory status ${u.key}\`, then accept it with \`factory accept ${u.key}\` or close this issue.\n\n${details(tech)}`;
    }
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
 * author (they asked it themselves, on that issue), or (issue #63) the issue was made through an
 * App and the item is not gated. A polled issue no person wrote is gated for good (`gate.ts`; the
 * database keeps it so), so a commentable item whose issue an App made is one the factory filed
 * itself, with the masked request as its text. Triage reads that text and the issue's comments and
 * nothing else (no tools, no checkout), so its questions hold no words the issue does not.
 * Still "no": a public issue a person other than the requester wrote, or an unreadable author.
 * Never throws: any failure is "no".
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
    // Issue #63: an issue the factory filed (see above); `mayComment` already refused a gated item.
    if (author.reason === 'app' && mayComment(item)) return true;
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
      // Issue #69: past the backstop, no question is posted: a person takes the item (rounds counted from the log).
      if (asked > 0 && row.runId === null && row.data.version > QUESTION_ROUNDS_BACKSTOP) {
        const log = await d.store.listLog({ workItemId: item.id, limit: 500 });
        if (pastQuestionBackstop(log, row.data.version)) {
          const ref = `questions:v${row.data.version}`;
          return { kind: 'asked-enough', ref, key, title: titleOf(b), route: row.data.route, questions: asked };
        }
      }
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
        ...(await followUpWaitOf(d, item, config, b.body.network !== undefined)),
        // T-L4
        // GH-121 spec 2: a draft with network sources is accepted where they are shown, never here.
        acceptHere: config?.policy?.acceptFromTracker === true && b.body.network === undefined,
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
      if (!url) return null;
      const title = titleOf(await briefs.latest(item));
      // Q-L: the status diagram in `detailed` only.
      return { kind: 'pr-opened', ref: `pr-${row.data.prNumber}`, key, title, url, diagram: mode === 'detailed' };
    }
    case 'run.transition': {
      const why = row.data.waitKind;
      if (row.data.to !== 'waiting' || why === null || !WAIT_LINES[why] || row.runId === null) return null;
      const run = await d.store.getRun(row.runId);
      const url = run?.prNumber ? repoUrl(config, item, run.prNumber) : null;
      if (why !== 'review' || run === null) {
        const ref = `${why}:${row.runId}`;
        return { kind: 'needs-you', ref, key, title: titleOf(await briefs.latest(item)), why, url };
      }
      // Q-M1, Q-M2: who ships it. The service itself: no "needs you" now (a refusal only a person
      // clears posts it later, `merge.auto`); one `/approve`: the hint; else why, and GitHub. A run
      // no longer waiting for review (merged, or back on CI after a push) has nothing to say.
      if (run.state !== 'waiting' || run.waitKind !== 'review') return null;
      // T-L2: the tier report is written just after this move: read the run on a later sweep.
      if (await tierReportPending(d, run)) return null;
      // T-Ma: per head (the head the run waits on now).
      const ref = reviewRef(run.id, run.headSha);
      const path = await reviewMergePath(d, { config, item, run });
      if (path.kind === 'auto') return null;
      const title = titleOf(await briefs.latest(item));
      const merge = path.kind === 'approve' ? { approve: true } : { person: path.why };
      return { kind: 'needs-you', ref, key, title, why, url, ...merge };
    }
    // Q-M2: an auto-merge refused for a reason only a person clears (or `risk` alone: `/approve`).
    // T-Ma: same ref as the review wait's for that head, so a head gets at most one such comment.
    case 'merge.auto': {
      if (row.data.merged || row.runId === null) return null;
      const refusals = row.data.refusals as readonly AutoMergeRefusal[];
      const latestAgent = refusals.includes('agent-review-missing')
        ? (await agentRows(d, row.runId, row.data.headSha, row.id))?.at(-1)
        : undefined;
      const agentChanges = latestAgent?.verdict === 'request-changes';
      // T-L1: the agent's change request past the fix budget has its own "stuck" comment.
      if (latestAgent && fixBudgetUsed(config, latestAgent)) return null;
      const run = await d.store.getRun(row.runId);
      // Only while the run still waits on that head.
      if (run?.state !== 'waiting' || run.headSha !== row.data.headSha) return null;
      const conflict = await conflictNow(d, config, item, run, refusals);
      const person = personWhyOfRefusals(refusals, agentChanges, conflict);
      if (person === null && !refusals.includes('risk')) return null;
      const url = run.prNumber ? repoUrl(config, item, run.prNumber) : null;
      const title = titleOf(await briefs.latest(item));
      const merge = person !== null ? { person } : { approve: true };
      const ref = reviewRef(row.runId, row.data.headSha);
      return { kind: 'needs-you', ref, key, title, why: 'review', url, ...merge };
    }
    // Q-M6: the review agent gave up on a head, or asked for changes past the fix budget.
    case 'review.agent': {
      if (row.runId === null) return null;
      const why = await stuckWhy(d, config, row);
      if (why === null) return null;
      const run = await d.store.getRun(row.runId);
      // Only while the run still waits on that head (a merge, a new head or an end since: nothing to say).
      if (run?.state !== 'waiting' || run.headSha !== row.data.headSha) return null;
      // T-L2: the tier report not written yet: read on a later sweep.
      if (await tierReportPending(d, run)) return null;
      // A run a person ships anyway was already told so (its review wait's comment).
      if ((await reviewMergePath(d, { config, item, run })).kind === 'person') return null;
      const url = run.prNumber ? repoUrl(config, item, run.prNumber) : null;
      const title = titleOf(await briefs.latest(item));
      return { kind: 'stuck', ref: `stuck:${row.runId}:${row.data.headSha.slice(0, 12)}`, key, title, why, url };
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
): { line: string; waits: boolean; mergeWaits?: boolean; approveShips?: boolean } | null {
  if (!config || b.body.risk === undefined) return null;
  const r = effectiveRisk(b.body, { areas: config.policy.areas, app: item.app });
  const rule = autoAcceptRuleFor({ brief: b, item, config, now });
  const limit = config.policy.autoMergeMaxRisk;
  // R-L: above the merge limit, the merge waits for one `/approve` even when a rule starts the work.
  const mergeWaits = limit !== undefined && !riskWithin(r.risk, limit);
  // T-L4: an `/approve` ships it only with auto-merge on and a review-optional repo (never onboarding
  // or a program): else a person approves and merges the pull request.
  const approveShips =
    autoMergeModeOf([config]) !== null &&
    reviewsOptional([config], item.app) &&
    item.route !== 'onboard' &&
    item.route !== 'program';
  return {
    line: riskLine(r),
    waits: !('rule' in rule),
    ...(mergeWaits ? { mergeWaits: true, approveShips } : {}),
  };
}

/** R-M3 (c): the fixed line for a follow-up that waits for a person's accept; nothing otherwise. */
async function followUpWaitOf(
  d: UpdatesDeps,
  item: WorkItem,
  config: EffectiveConfig | null,
  /** GH-121 spec 2: the draft lists network sources, which the issue does not show: never `/accept`. */
  network = false,
): Promise<{ followUpWait?: string }> {
  if (!d.forge) return {};
  const w = await followUpWaitsForPerson({ store: d.store, forge: d.forge, factory: d.factory }, item.id);
  // T-L4: `/accept` on the issue only with `acceptFromTracker`; else `factory accept <key>`.
  const how = { tracker: config?.policy?.acceptFromTracker === true && !network, key: item.key };
  return w ? { followUpWait: followUpWaitLine(w, how) } : {};
}

// ---- end AU-16 ----

// ---- Q-M6 ----
type AgentRowData = Extract<RunLogEntry, { event: 'review.agent' }>['data'];

/** The `review.agent` rows of a run for one head, up to and including row `uptoId`; null: unreadable. */
async function agentRows(
  d: Pick<UpdatesDeps, 'store'>,
  runId: string,
  headSha: string,
  uptoId: number,
): Promise<AgentRowData[] | null> {
  try {
    const rows = await d.store.listLog({ runId, limit: 5000 });
    return rows
      .filter((r) => r.id <= uptoId)
      .flatMap((r) => (r.event === 'review.agent' && r.data.headSha === headSha ? [r.data] : []));
  } catch {
    return null;
  }
}

/**
 * Why a `review.agent` row leaves the run stuck, or null. `agent-failed`: this row is the last try
 * with no verdict, and the merge waits for the agent's approval (`agent-reviewed`; under `low-risk`
 * a missing verdict holds nothing). `fix-budget`: it asked for changes in `fixOn` and no fix started
 * (the budget was used; `agentHoldsMerge` holds the merge in any mode).
 */
async function stuckWhy(
  d: Pick<UpdatesDeps, 'store'>,
  config: EffectiveConfig | null,
  row: Extract<RunLogEntry, { event: 'review.agent' }>,
): Promise<StuckWhy | null> {
  if (!config || row.runId === null) return null;
  const v = row.data;
  if (v.verdict === null) {
    if (autoMergeModeOf([config]) !== 'agent-reviewed') return null;
    const rows = await agentRows(d, row.runId, v.headSha, row.id);
    return rows && agentGaveUp(rows) ? 'agent-failed' : null;
  }
  return fixBudgetUsed(config, v) ? 'fix-budget' : null;
}

/** Q-M6, T-L1: the agent asked for changes in `fixOn` on this head and no fix started (budget used). */
function fixBudgetUsed(config: EffectiveConfig | null, v: AgentRowData): boolean {
  if (!config || v.verdict !== 'request-changes' || v.fix) return false;
  const set = config.policy.reviewAgent?.fixOn;
  const fixOn = set && set.length > 0 ? set : REVIEW_FIX_ON_DEFAULT;
  return fixOn.some((s) => v[s] > 0);
}
// ---- end Q-M6 ----

// ---- T (second review) ----
/** T-Ma: the review comment's claim ref, per run and head (`stuck:` and `conflict:` are per head too). */
export function reviewRef(runId: string, headSha: string | null): string {
  return `review:${runId}:${(headSha ?? 'none').slice(0, 12)}`;
}

/**
 * T-L2: whether the run's latest `tier.chosen` has no `automerge.report` (at `tier`) after it yet,
 * and was written less than `TIER_REPORT_GRACE_MS` ago. Verify moves the run to its review wait and
 * then writes the report: a sweep in between would read the old report (not the lowest tier). An
 * unreadable log: pending (the next sweep reads it again).
 */
async function tierReportPending(
  d: Pick<UpdatesDeps, 'store' | 'clock'>,
  run: Pick<Run, 'id' | 'verifyIncomplete'>,
): Promise<boolean> {
  // GH-104: a run parked by an incomplete verify gets no tier report: nothing to wait for.
  if (run.verifyIncomplete !== null && run.verifyIncomplete !== undefined) return false;
  const runId = run.id;
  let chosen: RunLogEntry | null = null;
  let reported = 0;
  try {
    let afterId: number | undefined;
    for (;;) {
      const page = await d.store.listLog({ runId, ...(afterId !== undefined ? { afterId } : {}), limit: 1_000 });
      for (const r of page) {
        if (r.event === 'tier.chosen') chosen = r;
        else if (r.event === 'automerge.report' && r.data.at === 'tier') reported = r.id;
      }
      const last = page.at(-1)?.id;
      if (page.length < 1_000 || last === undefined || last === afterId) break;
      afterId = last;
    }
  } catch {
    return true;
  }
  if (chosen === null || reported > chosen.id) return false;
  return d.clock.now().getTime() - chosen.at.getTime() < TIER_REPORT_GRACE_MS;
}

/**
 * T-L3: with conflict fixes off (so no conflict comment comes), whether a `not-mergeable` refusal is
 * a conflict now: the forge says the open pull request is `mergeable: false` (null is "still
 * computing": not yet). Anything unreadable: no (nothing is posted; the next sweep reads again).
 */
async function conflictNow(
  d: UpdatesDeps,
  config: EffectiveConfig | null,
  item: WorkItem,
  run: { prNumber: number | null },
  refusals: readonly AutoMergeRefusal[],
): Promise<boolean> {
  if (!refusals.includes('not-mergeable') || !config || conflictFixOn(config.policy)) return false;
  const repo = Object.hasOwn(config.apps, item.app) ? config.apps[item.app]?.repo : undefined;
  if (!d.forge || !repo || run.prNumber === null) return false;
  try {
    const pr = await d.forge.getPR(repo, run.prNumber);
    return pr.state === 'open' && pr.mergeable === false;
  } catch {
    return false;
  }
}
// ---- end T ----

export interface UpdatesReport {
  posted: number;
  failed: number;
}

// ---- Q-L (first switch-on) ----
/** Per store: when this process first swept with updates on (the mark while no claim exists). */
const firstSweeps = new WeakMap<object, Date>();

/**
 * Q-L: the earliest log time a sweep posts for: the first status claim ever made (so a restart
 * loses nothing), else this process's first sweep (the switch just went on), less
 * `START_GRACE_MS`. Unreadable: this process's mark (a missed old event, never a burst of them).
 */
export async function startMarkOf(d: Pick<UpdatesDeps, 'store'>, now: Date): Promise<Date> {
  const first = firstSweeps.get(d.store) ?? now;
  firstSweeps.set(d.store, first);
  const port = trackerUpdatesOf(d.store);
  const claimed = port?.firstUpdateAt ? await port.firstUpdateAt().catch(() => null) : null;
  const mark = claimed !== null && claimed.getTime() < first.getTime() ? claimed : first;
  return new Date(mark.getTime() - START_GRACE_MS);
}
// ---- end Q-L ----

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
  // Q-L: never before the start mark (switching updates on posts no backlog).
  const mark = await startMarkOf(d, now);
  const rows = await d.store.digestRows({
    from: new Date(Math.max(now.getTime() - UPDATE_WINDOW_MS, mark.getTime())),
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
