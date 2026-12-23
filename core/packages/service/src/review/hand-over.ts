// V1 plan, item 4 (R3): the hand-over. One function says whether the factory is done with a change:
// still checking, ready for the owner's approval, or a decision only the owner can take, and why. Every
// door reads it (`needsYou`, the comments, `status`), so none says "ready" early. Stored rows only,
// never the forge, and no import of the review agent: `items/updates.ts` reads this and the agent's
// fix step reads that (no import cycle).
import {
  type EffectiveConfig,
  type HandOver,
  type LogEventData,
  opaqueIdOfActor,
  type Run,
  type RunLogEntry,
  type StoreQueries,
  type WorkItem,
} from '@asf/api';
import { plainOf, type Reader } from '../plain/plain.js';
import type { Facts } from '../plain/progress.js';
import type { DecisionWhy } from '../plain/table.js';
import { agentDone, agentGaveUp } from './agent-tries.js';
import { conflictNeedsYou } from './conflict-state.js';
import { mergeWaitOf } from './merge-wait.js';

type LogCtx = { store: Pick<StoreQueries, 'latestRunLog'> };
type Ctx = {
  store: Pick<StoreQueries, 'getRun' | 'latestRunLog' | 'listLog' | 'forgeIdOf'>;
  config: { owner: { id: number } };
};
type Item = Pick<WorkItem, 'state' | 'route' | 'reason'>;

/** What the run's log says about its head: the latest verify, and the review agent's tries. */
interface HeadFacts {
  verify: LogEventData<'verify.done'> | null;
  /** The tries that count (as `countedRows` in `agent.ts`): a lost fix or a retried verify opens the head again. */
  tries: LogEventData<'review.agent'>[];
  /** The agent asked for changes on this head. A second look never takes that back (`agentHoldsMerge`). */
  asked: boolean;
  /**
   * The service tried to merge this head on the owner's approval and was refused. With an approval the
   * poller does not run the review agent, so there is no agent to wait for.
   */
  refused: LogEventData<'merge.decision'>['check'] | null;
  /** The owner's last review approves this head: the factory merges it once its checks end. */
  approved: boolean;
  /** How many approvals of this head the owner took back: each one asks for a new approval. */
  withdrawn: number;
}

async function headFacts(ctx: Ctx, run: Run): Promise<HeadFacts> {
  const f: HeadFacts = { verify: null, tries: [], asked: false, refused: null, approved: false, withdrawn: 0 };
  // The owner's reviews that stand, by review ID.
  const stands = new Map<number, LogEventData<'review.received'>>();
  // The head under test: a `merge.decision` row names none, and the poller logs a refusal once per head
  // (so a retried verify must not drop it).
  let tested: string | null = null;
  let byAgent = false;
  let retried = false;
  let afterId: number | undefined;
  for (;;) {
    const page: RunLogEntry[] = await ctx.store.listLog({
      runId: run.id,
      ...(afterId !== undefined ? { afterId } : {}),
      limit: 1000,
    });
    for (const e of page) {
      if (e.event === 'review.agent' && e.data.headSha === run.headSha) {
        f.tries.push(e.data);
        f.asked ||= e.data.verdict === 'request-changes';
      } else if (e.event === 'review.received') {
        // As `reviewAction`: only the configured owner's latest review counts. The poller records an
        // approval that no longer stands (dismissed, or a later review of the owner's was) again as `commented`.
        const who = opaqueIdOfActor(e.actor);
        if (who === null || (await ctx.store.forgeIdOf(who)) !== ctx.config.owner.id) continue;
        if (e.data.state !== 'commented') stands.set(e.data.reviewId, e.data);
        else if (stands.delete(e.data.reviewId) && e.data.commitSha === run.headSha) f.withdrawn += 1;
      } else if (e.event === 'checks.finished') tested = e.data.headSha;
      else if (e.event === 'merge.decision') {
        // `head-mismatch` is a push the next poll takes up.
        if (tested === run.headSha && e.data.check !== 'head-mismatch') f.refused = e.data.check;
      } else if (e.event === 'fix.started') byAgent = e.data.by === 'agent';
      else if (e.event === 'fix.lost' && byAgent) f.tries = [];
      else if (e.event === 'verify.retry') retried = true;
      else if (e.event === 'verify.done') {
        // The review wait follows a verify of the current head, so the latest row is that head's.
        f.verify = e.data;
        if (retried && !e.data.diffTruncated && (e.data.open ?? []).length > 0) f.tries = [];
        retried = false;
      }
    }
    if (page.length < 1000) {
      const last = stands.get(Math.max(...stands.keys()));
      f.approved = last?.state === 'approved' && last.commitSha === run.headSha;
      return f;
    }
    afterId = page.at(-1)?.id;
  }
}

/** Why a head the factory is done with needs a decision, or `ready`. "Ready" needs every fact to say so. */
function judge(run: Run, f: HeadFacts, agentOn: boolean): 'ready' | DecisionWhy {
  if (run.verifyIncomplete || !f.verify) return 'check-unfinished';
  const { verdict, allMet, open, statusSet } = f.verify;
  if ((open ?? []).length > 0 || !allMet) return 'open-promise';
  if (agentOn && f.asked) return 'review-changes';
  if (agentOn && agentGaveUp(f.tries)) return 'review-failed';
  if (verdict !== 'pass') return 'risk';
  // Passed, but not recorded so: the diff was cut, the app has no tests that ran, or the write failed.
  return statusSet === 'success' ? 'ready' : 'check-unfinished';
}

/**
 * Whether the run's change is handed over on its current head: `ready`, the reason it needs a
 * decision, or null while the factory still has something to do (its tests, verify, the review agent
 * or a fix). The shape of `Facts.handOver`. No applied config: null (it cannot say whether the review
 * agent is still to come).
 */
export async function handOverOf(
  ctx: Ctx,
  config: EffectiveConfig | null,
  item: Pick<Item, 'route'>,
  run: Run,
): Promise<Facts['handOver']> {
  return (await handOverStateOf(ctx, config, item, run)).why;
}

/** `handOverOf`'s answer, and what the owner's approval of the head says. */
export interface HandOverState {
  why: Facts['handOver'];
  /** The owner approved the head and nothing refused it: the factory merges it. `why` is then null. */
  approved: boolean;
  /** The approvals of this head that were taken back. */
  withdrawn: number;
  /**
   * The approved merge was refused before a restart, and why is not known until the poller tries it
   * again. `why` then reads `merge-refused`, so the row and the sentence stay; a comment, which cannot
   * be taken back, waits for the reason.
   */
  unsure?: true;
}

export async function handOverStateOf(
  ctx: Ctx,
  config: EffectiveConfig | null,
  item: Pick<Item, 'route'>,
  run: Run,
): Promise<HandOverState> {
  const none: HandOverState = { why: null, approved: false, withdrawn: 0 };
  if (run.state !== 'waiting' || !config) return none;
  let why: HandOverState['why'] = null;
  let approved = false;
  let withdrawn = 0;
  let unsure = false;
  // A conflict no fix solved is handed over whatever the run waits for (mostly its tests).
  if (await conflictNeedsYou(ctx, run)) why = 'conflict';
  else if (run.waitKind !== 'review') return none;
  // Onboarding has no verify and no review agent: a person reads and merges both pull requests.
  else if (item.route === 'onboard') why = 'ready';
  else {
    const facts = await headFacts(ctx, run);
    withdrawn = facts.withdrawn;
    // As `reviewAgentPhase`: no review agent for a program's plan files.
    const agentOn = config.policy.reviewAgent !== undefined && item.route !== 'program';
    // First: the owner approved this head and it could not be merged, whatever the checks said of it.
    // With the approval gone nothing tries the merge again, so the head is judged as any other.
    const wait = mergeWaitOf(ctx, run);
    const clashes = facts.refused === 'not-mergeable' && wait?.refusal === 'conflict';
    if (clashes)
      why = 'conflict'; // also with the approval gone: the clash is still there
    else if (facts.approved && facts.refused === 'not-mergeable' && (!wait || wait.refusal)) {
      why = 'merge-refused';
      unsure = !wait; // after a restart, until the next poll tries the merge again
    } else if (facts.refused && facts.refused !== 'not-mergeable') why = 'check-unfinished';
    else if (facts.approved) approved = true;
    else if (!agentOn || agentDone(facts.tries)) why = judge(run, facts, agentOn);
    else return none;
  }
  // Read after the log: a fix or a push that landed meanwhile put the change back to work.
  const now = await ctx.store.getRun(run.id);
  const same = now?.state === 'waiting' && now.waitKind === run.waitKind && now.headSha === run.headSha;
  return same ? { why, approved, withdrawn, ...(unsure ? { unsure: true } : {}) } : none;
}

/** The hand-over's fixed sentence, as every door says it (`plain/table.ts`). */
export function handOverText(item: Item, run: Run, why: 'ready' | DecisionWhy, reader?: Reader): string {
  return plainOf({ item, run, step: null, handOver: why }, reader).text;
}

/** The hand-over as a `needsYou` row carries it. */
export function handOverField(item: Item, run: Run, why: 'ready' | DecisionWhy): HandOver {
  return { state: why === 'ready' ? 'ready' : 'decision', reason: handOverText(item, run, why) };
}

/** Why a request failed, as a fixed sentence; red tests with no fix left are named. */
export async function failedText(ctx: LogCtx, item: Item, run: Run | null, reader?: Reader): Promise<string> {
  const check = run && (await outOfFixes(ctx, run)) ? ('tests' as const) : null;
  return plainOf({ item, run, step: null, handOver: null, check }, reader).text;
}

/** Whether red tests ended the run: no fix started after them (a fix's own failure is another cause). */
async function outOfFixes(ctx: LogCtx, run: Run): Promise<boolean> {
  if (run.state !== 'failed' || run.reason !== 'checks') return false;
  const tests = await ctx.store.latestRunLog({ runId: run.id, event: 'checks.finished' });
  if (tests?.event !== 'checks.finished' || tests.data.failed === 0) return false;
  const fix = await ctx.store.latestRunLog({ runId: run.id, event: 'fix.started' });
  return fix === null || fix.id < tests.id;
}
