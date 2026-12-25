// AU-2 (docs/poc/plan-autonomy.md §3, §4.6; proposed decision 87): the factory talks like a
// developer on the item's issue. While `DeployConfig.tracker.updates` is set, a sweep reads the
// recent log and posts one status comment per item, kind and ref on the item's issue (its own
// tracker's: the app's or the control repo's): picked up (the brief's title and route), accepted (by
// whom, or which rule), needs you (why), handed over (ready or a decision), failed (a fixed reason).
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
// AU fixes C-L2: a change request handed over to a follow-up (`followup.created`, the run cancelled)
// is posted too. Its claim reuses the store's kind `failed` with a ref of its own (`handover-…`).
//
// V1 plan, item 4: the hand-over is the one message about a finished change ("Ready for you", or
// "Needs your decision" and why), in the words every door uses (`plain/table.ts`). It goes out once the
// factory is done with the head (`review/hand-over.ts`): never when the pull request opens or verify
// ends. One comment on the request's issue and one on the pull request, each claimed per head and answer
// (`reviewRef`, `pr:…`): a restart posts none, a new head gets its own, and a head gets a second one only
// when its answer changed (a conflict after "ready", or a retried verify that passed).
// It replaces the "ready for review", "stuck" and conflict comments.
// R5: when a push ended the owner's earlier approval, the hand-over of the new head says so and why
// (`endedApproval`), so nobody is asked twice without a reason.
//
// Whole-release review fixes (agent Q):
// - Q-M1, Q-M2: a change the service merges by itself (`review/merge-path.ts`: an auto-merge candidate
//   within the risk limit) gets no comment when it is handed over; one a `merge.auto` refusal then
//   hands to a person gets it there. `/approve` is offered only where it can ship the change.
// - Q-L (first switch-on): the sweep posts only for rows at or after the start mark: the first
//   status claim ever made (`TrackerUpdateStore.firstUpdateAt`), or this process's first sweep when
//   there is none, less `START_GRACE_MS`. Switching updates on no longer posts a day of old events.
// - Q-L (Mermaid): `detailed` puts the fixed-shape status diagram (`mermaidBlockFor`: fixed words
//   only, no brief or agent text) in the details of the hand-over; "shipped" is today's
//   Merged comment, which carries it in `detailed` too (`markMerged`). `brief`: no diagram.
//
// Second review fixes (agent T):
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
  TrackerUpdateKind,
  TrackerUpdateMode,
  WaitKind,
  WorkItem,
} from '@asf/api';
import { effectiveRisk, mermaidBlockFor, opaqueIdOfActor, riskLine, riskWithin } from '@asf/api';
import type { ServiceContext } from '../context.js';
import { autoMergeModeOf, reviewsOptional } from '../gates/auto-merge.js';
// AU-16
import { unshownField } from '../intake/accept.js';
import { autoAcceptRuleFor } from '../intake/auto-accept.js';
import { displayLine, prUrl, repoOf } from '../intake/common.js';
// Issue #69
import { pastQuestionBackstop, QUESTION_ROUNDS_BACKSTOP } from '../intake/triage.js';
import { type DecisionWhy, type Fix, fixWhy } from '../plain/table.js';
import { postStampedComment } from '../publish/stamp.js';
// T-L3
import { conflictFixOn } from '../review/conflict.js';
// V1 plan, item 4
import { failedText, handOverStateOf, handOverText } from '../review/hand-over.js';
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
  'run.transition',
  'item.transition',
  // AU fixes C-L2
  'conflict.needs_you',
  'followup.created',
  // Q-M2: an auto-merge refused for a reason only a person clears; V1: the review agent's end.
  'merge.auto',
  'review.agent',
  // V1 plan, item 4: a merge on the owner's approval that was refused.
  'merge.decision',
  // An approval that was dismissed.
  'review.received',
] as const;

/** The rows after which a change may be handed over (`handOverUpdate`). */
const HAND_OVER_EVENTS: ReadonlySet<string> = new Set([
  'run.transition',
  'review.agent',
  'merge.auto',
  'merge.decision',
  'conflict.needs_you',
  'review.received',
]);

/** Fixed text per wait kind that needs a person (`ci` needs nobody, `review` is the hand-over). */
const WAIT_LINES: Readonly<Partial<Record<WaitKind, string>>> = {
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
      /** SW-3, `access.fromGitHub` on: an item with no requester, whose accept is the owner's alone. */
      ownerAccepts?: true;
    }
  | { kind: 'accepted'; ref: string; key: string; title: string | null; by: Accepter }
  | { kind: 'needs-you'; ref: string; key: string; title: string | null; why: WaitKind; url: string | null }
  | {
      /** V1 plan, item 4: the factory is done with this head of the change. */
      kind: 'hand-over';
      ref: string;
      key: string;
      title: string | null;
      why: 'ready' | DecisionWhy;
      /** The fixed sentence, for the readers of the request's issue. */
      text: string;
      url: string | null;
      /** AU-16, Q-M1: an `/approve` can ship it too (an auto-merge candidate above the risk limit). */
      approve?: boolean;
      /** Q-M1: why the factory does not merge it by itself although auto-merge is on. */
      person?: PersonWhy;
      /** Q-L: `detailed` adds the fixed-shape status diagram to the details. */
      diagram?: boolean;
      /**
       * The comment on the pull request, for the owner. Null: its repository is not known. `attempt`: the
       * same answer said again on this head, after an approval was dismissed.
       */
      pr: { repo: Repo; number: number; runId: string; headSha: string; text: string; attempt?: number } | null;
    }
  // Issue #69: the draft still has questions after the backstop's rounds; a person takes it.
  | { kind: 'asked-enough'; ref: string; key: string; title: string | null; route: ItemRoute; questions: number }
  /** `text`: the fixed sentence that says why. */
  | { kind: 'failed'; ref: string; key: string; title: string | null; text: string }
  // AU fixes C-L2
  | { kind: 'handed-over'; ref: string; key: string; title: string | null; followUp: string; url: string | null };

/** AU fixes S-L2: a rule is named by its index only (its control-repo commit stays off the issue). */
export type Accepter = { by: 'owner' } | { by: 'member' } | { by: 'rule'; index: number };

/**
 * AU fixes C-L2: the `tracker_updates` kind an update is claimed under. The store's kinds are claim
 * namespaces; the later updates reuse one each with refs no other update makes.
 */
export function claimKindOf(u: Update): TrackerUpdateKind {
  if (u.kind === 'hand-over' || u.kind === 'asked-enough') return 'needs-you';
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

/** A fixed sentence with its ending stop (the table's one-sentence texts have none). */
function stop(text: string): string {
  return text.endsWith('.') ? text : `${text}.`;
}

/** SW-3: the accept line of an item only the owner accepts. Fixed words only. */
function ownerAcceptLine(here: boolean, key: string): string {
  return here
    ? "This needs the owner's approval before the work starts: the owner comments `/accept` here, or accepts it with `factory accept`."
    : `This needs the owner's approval before the work starts: the owner accepts it with \`factory accept ${key}\`.`;
}

/** V1 plan, item 4: the hand-over's comment on the pull request. Fixed words only. */
export function renderPrHandOver(text: string, approve = false): string {
  return approve ? `${stop(text)}\n\nA comment \`/approve\` here works too.` : stop(text);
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
            ? `Next, ${u.ownerAccepts ? 'the owner' : 'someone'} approves the plan; then the work starts.`
            : u.ownerAccepts
              ? ownerAcceptLine(u.acceptHere !== false, u.key)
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
    case 'needs-you':
      tech.push(`- Waiting on: ${WAIT_LINES[u.why] ?? 'a person'}`);
      if (u.url) tech.push(`- Pull request: ${u.url}`);
      return `This needs someone before it can go on: ${what}.\n\n${details(tech)}`;
    // V1 plan, item 4
    case 'hand-over': {
      const lead = [stop(u.text), '', `- Request: ${u.title ?? u.key}`];
      if (u.url) lead.push(`- Change: ${u.url}`);
      if (u.approve) lead.push('', 'A comment `/approve` here or on the pull request works too.');
      if (u.person) tech.push(`- Why the factory does not merge it by itself: ${PERSON_WHY_LINES[u.person]}`);
      // Q-L: fixed words only (`mermaidBlockFor` takes no text), inside the folded details.
      if (u.diagram) tech.push('', mermaidBlockFor({ state: 'in_review' }));
      return `${lead.join('\n')}\n\n${details(tech)}`;
    }
    // Issue #69
    case 'asked-enough': {
      const n = `${u.questions} open question${u.questions === 1 ? '' : 's'}`;
      tech.push(`- Route: ${u.route}`, '- Waiting on: a person (the factory asks no more questions here)');
      return `This needs a person before it can go on: ${what}.\n\nWhy: after ${QUESTION_ROUNDS_BACKSTOP} rounds of answers the plan still has ${n}, and the factory asks no more. Read the plan with \`factory status ${u.key}\`, then accept it with \`factory accept ${u.key}\` or close this issue.\n\n${details(tech)}`;
    }
    case 'failed':
      return `${stop(u.text)}\n\n- Request: ${u.title ?? u.key}\n\n${details(tech)}`;
    // AU fixes C-L2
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
  const repo = repoOf(config, item.app);
  return repo ? prUrl(repo, pr) : null;
}

/** The forge ID of the person who asked; null: unknown. */
async function requesterOf(d: Pick<UpdatesDeps, 'store'>, item: WorkItem): Promise<number | null> {
  if (item.requesterId) return item.requesterId;
  return typeof item.requester === 'string' ? await d.store.forgeIdOf(item.requester).catch(() => null) : null;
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
 * itself, with the masked request as its text. Triage reads that text, the issue's comments and the
 * app's own notes, and nothing else (no tools, no checkout); a private app's notes are given only where
 * the issue is private too (`notes/`), so its questions hold no words a reader of the issue may not see.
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
    const requester = await requesterOf(d, item);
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
      // T-L4, and a draft with a part the issue does not show is accepted where it is shown, never here.
      const acceptHere = config?.policy?.acceptFromTracker === true && unshownField('issue', b.body) === null;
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
        ...(await followUpWaitOf(d, item, acceptHere)),
        acceptHere,
        ...(config?.policy?.access?.fromGitHub === true && item.requesterId === null ? { ownerAccepts: true } : {}),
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
    case 'run.transition': {
      const why = row.data.waitKind;
      if (row.data.to !== 'waiting' || why === null || row.runId === null) return null;
      if (why === 'review') return handOverUpdate(d, row.runId, item, mode, briefs);
      if (!WAIT_LINES[why]) return null;
      const run = await d.store.getRun(row.runId);
      const url = run?.prNumber ? repoUrl(config, item, run.prNumber) : null;
      const ref = `${why}:${row.runId}`;
      return { kind: 'needs-you', ref, key, title: titleOf(await briefs.latest(item)), why, url };
    }
    // V1 plan, item 4: the last thing the factory did with a head (the review agent's end, a conflict
    // it could not solve, a merge it may not make by itself or that was refused).
    case 'review.agent':
    case 'merge.decision':
    case 'conflict.needs_you':
      return row.runId === null ? null : handOverUpdate(d, row.runId, item, mode, briefs);
    // An approval of the head that was dismissed: the owner is asked again.
    case 'review.received':
      if (row.data.state !== 'commented' || !row.data.onHead || row.runId === null) return null;
      return handOverUpdate(d, row.runId, item, mode, briefs);
    case 'merge.auto':
      if (row.data.merged || row.runId === null) return null;
      return handOverUpdate(d, row.runId, item, mode, briefs, row.data);
    case 'item.transition': {
      if (row.data.to !== 'failed') return null;
      const title = titleOf(await briefs.latest(item));
      const [run] = await d.store.listRuns({ workItemId: item.id, limit: 1 });
      const ended = { state: 'failed' as const, route: item.route, reason: row.reason };
      const owner = (await requesterOf(d, item)) === d.config.owner.id;
      const text = await failedText(d, ended, run ?? null, { owner });
      return { kind: 'failed', ref: `failed-${row.id}`, key, title, text };
    }
    // AU fixes C-L2: a change request handed over to a follow-up item (the run is cancelled; one row
    // per run).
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
  /** T-L4: `/accept` on the issue works for this draft; else `factory accept <key>`. */
  acceptHere: boolean,
): Promise<{ followUpWait?: string }> {
  if (!d.forge) return {};
  const w = await followUpWaitsForPerson({ store: d.store, forge: d.forge, factory: d.factory }, item.id);
  return w ? { followUpWait: followUpWaitLine(w, { tracker: acceptHere, key: item.key }) } : {};
}

// ---- end AU-16 ----

// ---- V1 plan, item 4 ----
/**
 * The hand-over of the run's head as it is now, or null while the factory still has something to do
 * with it, the merge included: a change the service may merge by itself is a person's only once a
 * `merge.auto` row refused it for a reason a person clears (`refused`), for a conflict, or for a check
 * that did not finish (no auto-merge takes such a head, and a merge refused on the owner's approval logs
 * no `merge.auto` row).
 */
async function handOverUpdate(
  d: UpdatesDeps,
  runId: string,
  item: WorkItem,
  mode: TrackerUpdateMode,
  briefs: BriefReader,
  refused?: { headSha: string; refusals: readonly AutoMergeRefusal[] },
): Promise<Update | null> {
  const config = d.factory.current();
  const run = await d.store.getRun(runId);
  if (!run) return null;
  const hand = await handOverStateOf(d, config, item, run);
  let why = hand.why;
  // A comment stays: one that may name the wrong reason waits for the next poll.
  if (why === null || hand.unsure) return null;
  // T-L2: the tier report is written just after the review wait: read on a later sweep.
  if (await tierReportPending(d, run)) return null;
  const path = await reviewMergePath(d, { config, item, run });
  let person = path.kind === 'person' ? path.why : null;
  let approve = path.kind === 'approve';
  if (path.kind === 'auto' && !['conflict', 'check-unfinished', 'merge-refused'].includes(why)) {
    if (!refused || refused.headSha !== run.headSha) return null;
    // T-L3: no conflict fix is on, so nothing else says that it conflicts.
    const conflict = await conflictNow(d, config, item, run, refused.refusals);
    // Not ready: the approval the merge misses is the agent's request, or its missing verdict.
    person = personWhyOfRefusals(refused.refusals, why !== 'ready', conflict);
    approve = person === null && refused.refusals.includes('risk');
    if (person === null && !approve) return null;
    if (person === 'conflict') why = 'conflict';
  }
  const repo = repoOf(config, item.app);
  const owner = (await requesterOf(d, item)) === d.config.owner.id;
  const ended = await endedApproval(d, run);
  const say = (reader: { owner: boolean }) => {
    const text = handOverText(item, run, why, reader);
    return ended ? `${stop(text)}\n\n${endedText(ended, reader)}` : text;
  };
  return {
    kind: 'hand-over',
    ref: reviewRef(run.id, run.headSha, why, hand.withdrawn),
    key: item.key,
    title: titleOf(await briefs.latest(item)),
    why,
    // The issue's readers are not all the owner: "ready for you" only where the owner asked.
    text: say({ owner }),
    url: run.prNumber ? repoUrl(config, item, run.prNumber) : null,
    ...(why === 'ready' && approve ? { approve } : {}),
    ...(why === 'ready' && person !== null && person !== 'manual' ? { person } : {}),
    ...(mode === 'detailed' ? { diagram: true } : {}),
    pr:
      repo && run.prNumber !== null && run.headSha !== null
        ? {
            repo,
            number: run.prNumber,
            runId: run.id,
            headSha: run.headSha,
            text: say({ owner: true }),
            ...(why === 'ready' && hand.withdrawn > 0 ? { attempt: hand.withdrawn + 1 } : {}),
          }
        : null,
  };
}

/**
 * R5: the owner's last word on the change was an approval of an earlier head, which the push of a newer
 * one ended: the fix that replaced the approved head (null: another push, or not known). Null: no
 * approval ended. Stored rows only; only the configured owner's reviews count (`reviewAction`).
 */
async function endedApproval(d: UpdatesDeps, run: Run): Promise<{ fix: Fix | null } | null> {
  let last: { reviewId: number; state: string; commitSha: string } | null = null;
  let ended: { fix: Fix | null } | null = null;
  // The fix under way: an approval given while it runs is recorded after its start, before its push.
  let open: Fix | null = null;
  let afterId: number | undefined;
  for (;;) {
    const page = await d.store.listLog({ runId: run.id, ...(afterId !== undefined ? { afterId } : {}), limit: 1_000 });
    for (const r of page) {
      if (r.event === 'review.received') {
        // Dismissed on its own head: no push ended it.
        if (r.data.state === 'commented' && r.data.onHead && last?.reviewId === r.data.reviewId) last = null;
        if (r.data.state === 'commented' || (last && r.data.reviewId < last.reviewId)) continue;
        const who = opaqueIdOfActor(r.actor);
        if (who === null || (await d.store.forgeIdOf(who)) !== d.config.owner.id) continue;
        last = r.data;
        ended = null;
      } else if (r.event === 'fix.started') {
        open = r.data;
      } else if (r.event === 'fix.lost') {
        open = null;
      } else if (r.event === 'publish.done' || r.event === 'checks.finished') {
        // The first head after the approved one: what came later did not end the approval.
        const head = r.event === 'publish.done' ? r.data.commit : r.data.headSha;
        if (last && head !== last.commitSha) ended ??= { fix: open };
        open = null;
      }
    }
    if (page.length < 1_000) break;
    afterId = page.at(-1)?.id;
  }
  return last?.state === 'approved' && last.commitSha !== run.headSha ? (ended ?? { fix: open }) : null;
}

/** R5: why the owner is asked again, as a fixed sentence. */
function endedText({ fix }: { fix: Fix | null }, reader: { owner: boolean }): string {
  const whose = reader.owner ? 'Your' : "The owner's";
  const why = fix?.cause === 'conflict' ? 'it clashed with newer work' : fix && fixWhy(fix);
  return `${whose} earlier approval no longer counts, because the change was updated after it${why ? `: ${why}` : ''}.`;
}
// ---- end V1 plan, item 4 ----

// ---- T (second review) ----
/**
 * T-Ma: the hand-over's claim ref, per head and answer: the last comment is never an old answer. A
 * decision's names no run (a claim is the item's own, and a ref holds at most 64 characters).
 */
export function reviewRef(
  runId: string,
  headSha: string | null,
  why: 'ready' | DecisionWhy,
  /** The approvals of this head that were taken back: "ready" is then said again. */
  withdrawn = 0,
): string {
  const again = why === 'ready' && withdrawn > 0 ? `:${withdrawn}` : '';
  return `${why === 'ready' ? `review:${runId}` : why}:${(headSha ?? 'none').slice(0, 12)}${again}`;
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
  const repo = repoOf(config, item.app);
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
  const { tracker, forge } = d;
  if (!mode || !port || !tracker.comment) return report;
  const now = d.clock.now();
  const tried = new Set<string>();
  /** One comment, once: claimed before the post; a failed post gives the claim back for the next sweep. */
  const once = async (
    item: WorkItem,
    u: { kind: TrackerUpdateKind; ref: string },
    post: () => Promise<unknown>,
  ): Promise<void> => {
    const claim = { workItemId: item.id, kind: u.kind, ref: u.ref };
    const id = `${item.id}:${u.kind}:${u.ref}`;
    if (tried.has(id)) return; // several rows may ask for one hand-over
    tried.add(id);
    if (!(await port.claimUpdate({ ...claim, at: now }))) return;
    try {
      await post();
      report.posted += 1;
    } catch {
      report.failed += 1;
      d.log.warn('tracker.update_failed', { key: item.key, kind: u.kind });
      await port.releaseUpdate(claim).catch(() => undefined);
    }
  };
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
    if (!item) continue;
    // V1 plan, item 4: the comment on the pull request needs no issue and quotes no request text.
    const onIssue = mayComment(item);
    if (!onIssue && !HAND_OVER_EVENTS.has(row.event)) continue;
    const u = await updateOf(d, row, item, mode, reader);
    if (!u) continue;
    if (onIssue) {
      await once(item, { kind: claimKindOf(u), ref: u.ref }, async () =>
        tracker.comment?.(await trackerKeyOf(d.store, item), renderUpdate(u)),
      );
    }
    if (u.kind === 'hand-over' && u.pr && forge) {
      const { repo, number, runId, headSha, text, attempt } = u.pr;
      await once(item, { kind: 'needs-you', ref: `pr:${u.ref}` }, () =>
        postStampedComment({
          forge,
          ownComments: (r, n) => forge.ownComments(r, n),
          repo,
          prNumber: number,
          stamp: {
            purpose: u.why === 'ready' ? 'hand-over' : `hand-over-${u.why}`,
            runId,
            headSha,
            ...(attempt ? { attempt } : {}),
          },
          body: renderPrHandOver(text, u.approve),
        }),
      );
    }
  }
  return report;
}
