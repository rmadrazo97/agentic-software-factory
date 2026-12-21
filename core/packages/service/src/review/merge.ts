// Merge by the App (plan §12 "Merge"; D12): only on an approval whose author is the configured
// owner and whose commit is the head, with checks green and the pull request mergeable. The
// forge's `merge` also takes the expected head, so a push in between refuses it. The run row is
// locked across the merge, so a kill or expiry either lands first (nothing is merged) or waits
// and finds the run done.
//
// v0.3, the merge hook: an onboarding pull request is never merged here (§3.4 step 5; the
// poller sends those runs to `onboarding.ts` and this refuses them too). A Program run's merge
// spawns its children (§3.2) through `Programs.spawn`, before the run is recorded `done`: the
// forge's merged state is the durable record, so a spawn that fails is retried on the next tick
// (the poller finds the pull request merged and calls `finishMerged`), and `spawn` is idempotent.
//
// v0.5 (3.6, inv-43): the auto-merge report is made again at merge (`reportAtMerge`), after the
// merge, from the facts it was taken on. Report only: the forge's merge is called from `tryMerge`
// alone (inv-43, `merge-site.test.ts`), on the owner's approval of the head (`reviewAction`) or,
// with decision 68's switch on, on the auto basis.
//
// v0.8 (3.2, 3.4): the at-merge report gains `non-member`, `below-ship` and `no-owner`
// (`judgeHead`), and a merged tracker item is marked "Merged" (`tracker-merged.ts`).
//
// Decision 68: `tryMerge` has a second basis, `auto` (the auto-merge switch, `auto-merge.ts`), for
// a low-risk run whose facts were just read again. It is still the one call site of the forge's
// merge, behind the same run lock, head and mergeable checks; with the switch off nothing reaches it.
import {
  type Actor,
  CONTEXT_AUTO_MERGE_SETTING,
  CURATOR_AGENT,
  type EffectiveConfig,
  type LogEventData,
  maskLine,
  personActor,
  type Repo,
  type Run,
  StoreConflictError,
  type StoreQueries,
  type WorkItem,
} from '@asf/api';
import { ForgeError, type Pr } from '@asf/seams';
import { type AutoMergeReport, notBuiltAutoMergeReport, type ServiceContext, type TierDecision } from '../context.js';
import { joinReports } from '../gates/automerge.js';
import { ProgramRefused } from '../program/index.js';
import { takeBackMergeMessage } from '../publish/message.js';
import type { Approver } from './approvals.js';
import { readDiff } from './diff.js';
import { type Check, ciState } from './rules.js';
import { errorName, runRow, SERVICE } from './steps.js';
import { markMerged } from './tracker-merged.js';
import { judgeHead, launchFacts, originOf, storeAutoMergeReport } from './verify.js';

type MergeCheck = LogEventData<'merge.decision'>['check'];
/** Sign-in plan item 10: the fields of `merge.decision` that name the basis and the approving person. */
type BasisFields = Pick<LogEventData<'merge.decision'>, 'basis' | 'approverId' | 'reviewId' | 'approverRole'>;

export interface MergeRequest {
  run: Run;
  item: WorkItem;
  pr: Pr;
  repo: Repo;
  /** The repo's own CI checks on the head (without `factory/verify`). */
  checks: readonly Check[];
  /** v0.5: the applied config the merge was decided under (the at-merge report); absent: the current one. */
  config?: EffectiveConfig;
}

/**
 * Checks at merge: green, as §12 says: at least one check, all finished, none failed. A repo with
 * no CI at all is never merged by the service (no checks is never green); the owner merges it by
 * hand after full review, and the poller records that merge (`finishMerged`).
 */
export function checksAllowMerge(checks: readonly Check[]): boolean {
  return ciState(checks).kind === 'green';
}

/** The squash title: the masked brief title and the key (§12). */
export function mergeTitle(title: string, key: string): string {
  return `${maskLine(title, 200)} (${key})`;
}

/**
 * Why the service merges (decision 68). `owner`: the configured owner's approval of the head
 * (v0.1; the merge row is the owner's act). `auto`: the auto-merge switch, on a low-risk run whose
 * facts `review/auto-merge.ts` just read again; `stillClear` is asked once more under the run lock,
 * right before the forge's merge (a pause or an app kill that landed meanwhile refuses it), and
 * the merge row is the service's, with its `merge.auto` row in the same transaction.
 * `approval` (GitHub sign-in, plan item 11; only with `access.fromGitHub` on): one approval of the
 * head that the poller counted against the person's GitHub role and the base branch's ruleset
 * (`approvals.ts`); the merge row is the approver's act and names them (plan item 10's fields).
 * With the switch off nothing builds it, and the owner basis writes the row as before.
 */
export type MergeBasis =
  | { by: 'owner' }
  | { by: 'approval'; approver: Approver }
  | {
      by: 'auto';
      stillClear: () => Promise<boolean>;
      onKilled?: () => Promise<void>;
      /** Autonomy AU-5: the switch's mode in force (absent: `low-risk`, as before). */
      autoMode?: 'low-risk' | 'agent-reviewed';
    };

/** Returns the decision taken; `merged` only when the forge merged and the run is done. */
export async function tryMerge(
  ctx: ServiceContext,
  m: MergeRequest,
  logOnce: (check: MergeCheck) => boolean,
  basis: MergeBasis = { by: 'owner' },
): Promise<MergeCheck | 'waiting'> {
  const { run, pr } = m;
  // Plan item 11: the approving person, by the opaque ID made when their review was received. One
  // that cannot be made merges nothing (the row must name them).
  let named: { actor: Actor; fields: BasisFields } | undefined;
  if (basis.by === 'approval') {
    named = await approvalNamed(ctx, basis.approver);
    if (named === undefined) return 'waiting';
  }
  const log = async (check: MergeCheck, mergeSha: string | null = null) => {
    // Decision 68: an auto attempt's refusals are its `merge.auto` rows (the caller's), not these.
    if (check !== 'merged' && (basis.by === 'auto' || !logOnce(check))) return;
    await ctx.store.appendLog({
      ...runRow(run),
      event: 'merge.decision',
      data: { tier: run.tier ?? 'full-review', merged: check === 'merged', check, mergeSha, ...named?.fields },
      decision: check === 'merged' ? 'ok' : 'refused',
    });
  };
  // The approval stands and the next polls merge once the checks end: nothing is refused yet.
  if (basis.by !== 'auto' && ciState(m.checks).kind === 'pending') return 'waiting';
  if (!checksAllowMerge(m.checks)) {
    await log('checks-not-green');
    return 'checks-not-green';
  }
  if (pr.mergeable === null) return 'waiting'; // GitHub is still computing it
  if (pr.mergeable !== true) {
    await log('not-mergeable');
    return 'not-mergeable';
  }
  // Invariant 26: the service merges no onboarding pull request, whoever approved it.
  if (neverMerged(m.item)) return 'waiting';
  const brief = await ctx.store.getBrief(run.briefId);
  if (!brief) return 'waiting';
  const title = mergeTitle(brief.body.title, m.item.key);
  // A take-back's squash body is sent as it is (its revert line, which the digest counts); any
  // other merge sends none and GitHub writes its default body, as before.
  const undo = brief.body.undo;
  const message =
    undo?.kind === 'take-back'
      ? takeBackMergeMessage({ key: m.item.key, runId: run.id, reverts: [undo.commit] })
      : null;
  const hooked = hasMergeHook(m.item);
  // v0.8 (3.4, inv-75): on the owner basis the service merges on the configured owner's approval of
  // the head, so the merge row is that person's act (by the opaque ID made at start), which the
  // no-owner rule counts. Decision 68: an auto merge is nobody's act (actor `service`).
  const approver = basis.by === 'owner' ? await ownerPersonActor(ctx) : named?.actor;
  type Outcome = { kind: 'merged'; sha: string } | { kind: 'ended' | 'killed' | 'head-mismatch' | 'not-mergeable' };
  const outcome = await ctx.store.tx(async (q): Promise<Outcome> => {
    // m1: a kill or expiry that landed while the facts were read is seen here; one that lands
    // now waits on this lock, then finds the run done.
    const cur = await q.lockRun(run.id);
    if (cur?.state !== 'waiting' || cur.waitKind !== 'review' || cur.headSha !== pr.headSha) return { kind: 'ended' };
    // Decision 68: a pause or kill read once more, right before the merge (fail closed).
    if (basis.by === 'auto' && !(await basis.stillClear().catch(() => false))) return { kind: 'killed' };
    let sha: string;
    try {
      ({ sha } = await forgeMerge(ctx, m.repo, pr, title, message ?? undefined));
    } catch (err) {
      if (err instanceof ForgeError && (err.code === 'head-mismatch' || err.code === 'not-mergeable')) {
        return { kind: err.code };
      }
      throw err;
    }
    // A run with a merge hook is recorded after the hook, outside this lock (below).
    if (!hooked) await recordMerged(q, run, m.item, sha, approver, named?.fields);
    if (basis.by === 'auto') {
      await q.appendLog({
        ...runRow(run),
        event: 'merge.auto',
        data: {
          mode: basis.autoMode ?? 'low-risk',
          merged: true,
          headSha: pr.headSha,
          refusals: [],
          blockers: [],
          mergeSha: sha,
        },
        decision: 'ok',
      });
    }
    return { kind: 'merged', sha };
  });
  if (outcome.kind === 'ended') return 'waiting';
  if (outcome.kind === 'killed') {
    if (basis.by === 'auto') await basis.onKilled?.();
    return 'waiting';
  }
  if (outcome.kind !== 'merged') {
    await log(outcome.kind);
    return outcome.kind;
  }
  // A hooked run whose hook failed is finished (and reported) by a later tick.
  if (hooked && !(await finishMerged(ctx, run, m.item, outcome.sha, named))) return 'waiting';
  await reportAtMerge(ctx, m);
  // v0.8 (3.2): the tracker item reads "Merged", never completed (inv-73).
  await markMerged(ctx, m.item, m.repo, pr.number);
  return 'merged';
}

/**
 * The one call of the forge's merge in the service (inv-43, `merge-site.test.ts`): `tryMerge` and
 * `mergeContextPr` both reach it here. The expected head goes with it, so a push in between refuses.
 */
function forgeMerge(
  ctx: Pick<ServiceContext, 'forge'>,
  repo: Repo,
  pr: Pick<Pr, 'number' | 'headSha'>,
  title: string,
  message: string | undefined,
): Promise<{ sha: string }> {
  return ctx.forge.merge(repo, pr.number, pr.headSha, title, message);
}

// ---- context auto-merge (owner's request 2026-12-19) ----
/** What `mergeContextPr` merges: the curator's own pull request and the curator run that published it. */
export interface ContextMergeRequest {
  /** The curator run that pushed this head (its `merge.auto` row is written on it). */
  run: Run;
  repo: Repo;
  /** The pull request as just read: its head is the one every fact was checked on. */
  pr: Pick<Pr, 'number' | 'headSha'>;
  /** The squash title: the curator's own commit subject (not the pull request's editable title). */
  title: string;
}

export type ContextMergeOutcome = 'merged' | 'killed' | 'head-mismatch' | 'not-mergeable';

/**
 * Context auto-merge: the service's merge of the curator's own context pull request under
 * `policy.spec.context.autoMerge` (`context/merge.ts` decides; every fact is read there first). Not
 * a run's merge: there is no item, brief or review wait, so nothing of `tryMerge`'s run lock
 * applies. A pause or kill is read once more right before the merge (fail closed); the forge's
 * merge takes the expected head. The merge is nobody's act (actor `service`): one `merge.auto` row,
 * mode `context`, naming the agent, the setting and the pull request.
 */
export async function mergeContextPr(
  ctx: Pick<ServiceContext, 'forge' | 'store' | 'log'>,
  m: ContextMergeRequest,
  stillClear: () => Promise<boolean>,
): Promise<ContextMergeOutcome> {
  if (!(await stillClear().catch(() => false))) return 'killed';
  let sha: string;
  try {
    ({ sha } = await forgeMerge(ctx, m.repo, m.pr, maskLine(m.title, 200), undefined));
  } catch (err) {
    if (err instanceof ForgeError && (err.code === 'head-mismatch' || err.code === 'not-mergeable')) return err.code;
    throw err;
  }
  try {
    await ctx.store.appendLog({
      // A curator run has no item: the store reads its null `work_item_id` back as ''.
      ...runRow(m.run),
      workItemId: m.run.workItemId === '' ? null : m.run.workItemId,
      event: 'merge.auto',
      data: {
        mode: 'context',
        merged: true,
        headSha: m.pr.headSha,
        refusals: [],
        blockers: [],
        mergeSha: sha,
        agent: CURATOR_AGENT,
        setting: CONTEXT_AUTO_MERGE_SETTING,
        pr: m.pr.number,
      },
      decision: 'ok',
    });
  } catch (err) {
    // Review hardening: the merge is done (the forge's merged state is its durable record), but its
    // audit row is missing: an error event, never silence. `tryMerge` writes its row in the merge's
    // transaction; here there is no run lock to share, so the merge stands and the gap is raised.
    ctx.log.error('context.merge_audit_failed', {
      runId: m.run.id,
      pr: m.pr.number,
      headSha: m.pr.headSha,
      mergeSha: sha,
      error: errorName(err),
    });
  }
  return 'merged';
}
// ---- end context auto-merge ----

/** The run's stored tier as a floor for the at-merge report; none recorded reads as full review. */
export function storedTier(run: Run): TierDecision {
  return run.tier === 'approve-merge'
    ? { tier: 'approve-merge', reasons: [] }
    : { tier: 'full-review', reasons: run.tier === null ? ['data-unavailable'] : [] };
}

/**
 * v0.5 3.6: the auto-merge report at merge (`at: merge`), for a run pull request the owner's
 * approval merged (by the service or by hand). It reads the head's checks and statuses again
 * (`factory/verify` among them) and the diff, and judges them as at the tier, with the run's
 * stored tier as a floor: the report never sees a lower tier than the one recorded. Unreadable
 * facts add `data-unavailable`. Never throws: the merge is done whatever the report says.
 */
export async function reportAtMerge(
  ctx: ServiceContext,
  m: Pick<MergeRequest, 'run' | 'item' | 'pr' | 'repo' | 'config'>,
): Promise<AutoMergeReport> {
  let report: AutoMergeReport;
  try {
    report = await judgeAtMerge(ctx, m);
  } catch (err) {
    ctx.log.warn('automerge.merge_facts_failed', { runId: m.run.id, error: errorName(err) });
    report = notBuiltAutoMergeReport();
  }
  await storeAutoMergeReport(ctx, m.run.id, report, 'merge');
  return report;
}

async function judgeAtMerge(
  ctx: ServiceContext,
  m: Pick<MergeRequest, 'run' | 'item' | 'pr' | 'repo' | 'config'>,
): Promise<AutoMergeReport> {
  const config = m.config ?? ctx.factory.current();
  if (!config) return notBuiltAutoMergeReport();
  const unreadable: AutoMergeReport[] = [];
  const checks = await ctx.forge.checks(m.repo, m.pr.headSha).catch(() => {
    unreadable.push(notBuiltAutoMergeReport());
    return [];
  });
  let truncated = true;
  try {
    const { gitDir } = await ctx.forge.mirror(m.repo);
    ({ truncated } = await readDiff(gitDir, m.pr.baseSha, m.pr.headSha));
  } catch {
    unreadable.push(notBuiltAutoMergeReport());
  }
  const { autoMerge } = await judgeHead(
    ctx,
    {
      app: m.run.app,
      pr: m.pr,
      repo: m.repo,
      config,
      route: m.item.route,
      origin: originOf(m.item),
      isRun: true,
      runId: m.run.id,
      launch: launchFacts(m.item),
    },
    checks,
    truncated,
    storedTier(m.run),
  );
  return joinReports([autoMerge, ...unreadable]);
}

/** Invariant 26 (v0.3 §3.4): a pull request of an onboarding run is merged by a person only. */
export function neverMerged(item: Pick<WorkItem, 'route'>): boolean {
  return item.route === 'onboard';
}

/** Whether a merge of this item's run calls the merge hook first (v0.3 §3.2: a Program). */
export function hasMergeHook(item: Pick<WorkItem, 'route'>): boolean {
  return item.route === 'program';
}

/**
 * The merge hook: a Program run's children (`Programs.spawn`, idempotent per run), from the merged
 * spec files at `mergeSha`. False when it failed for now: the run is left waiting and the next
 * tick tries again. A permanent refusal (lifecycle review M4: no child can ever be made) is
 * recorded as `program.spawn_refused` and the merge is recorded as usual: never retried forever.
 */
async function runMergeHook(ctx: ServiceContext, run: Run, item: WorkItem, mergeSha: string | null): Promise<boolean> {
  if (!hasMergeHook(item)) return true;
  try {
    const { keys } = await ctx.programs.spawn(run.id, mergeSha);
    ctx.log.info('review.program_spawned', { runId: run.id, children: keys.length });
    return true;
  } catch (err) {
    if (err instanceof ProgramRefused && err.permanent && isSpawnRefusal(err.check)) {
      ctx.log.error('review.spawn_refused', { runId: run.id, check: err.check });
      await ctx.store.appendLog({
        ...runRow(run),
        event: 'program.spawn_refused',
        data: { check: err.check },
        decision: 'refused',
      });
      return true;
    }
    ctx.log.warn('review.spawn_failed', { runId: run.id, error: errorName(err) });
    return false;
  }
}

function isSpawnRefusal(check: string): check is LogEventData<'program.spawn_refused'>['check'] {
  return check === 'no-specs' || check === 'invalid-specs' || check === 'hidden-text';
}

/** The merge row, item through `in_review` if needed, run `done`, item `merged`. Inside a `tx`. */
export async function recordMerged(
  q: StoreQueries,
  run: Run,
  item: WorkItem,
  mergeSha: string | null,
  /** v0.8: the person whose approval the service merged on; absent (a merge seen afterwards): `service`. */
  approver?: Actor,
  /** Plan item 11: the `approval` basis and its person (absent: the row as before item 10). */
  basis?: BasisFields,
): Promise<void> {
  await q.appendLog({
    ...runRow(run),
    ...(approver ? { actor: approver } : {}),
    event: 'merge.decision',
    data: { tier: run.tier ?? 'full-review', merged: true, check: 'merged', mergeSha, ...basis },
    decision: 'ok',
  });
  // A PR merged by hand while the run still waited on CI: the item passes through review.
  if (item.state === 'running') await q.moveItem(item.id, { from: 'running', to: 'in_review', actor: SERVICE });
  await q.moveRun(run.id, {
    from: 'waiting',
    to: 'done',
    actor: SERVICE,
    item: { from: 'in_review', to: 'merged' },
  });
}

/** Plan item 11: the approving person's actor and the row's basis fields; undefined when no opaque ID can be made. */
async function approvalNamed(
  ctx: ServiceContext,
  a: Approver,
): Promise<{ actor: Actor; fields: BasisFields } | undefined> {
  try {
    const { id } = await ctx.store.personId(a.forgeId);
    return {
      actor: personActor(id),
      fields: { basis: 'approval', approverId: id, reviewId: a.reviewId, approverRole: a.role },
    };
  } catch (err) {
    ctx.log.warn('merge.approver_unreadable', { error: errorName(err) });
    return undefined;
  }
}

/** The configured owner's stored actor (`person:<uuid>`); `service` when no link can be read. */
async function ownerPersonActor(ctx: ServiceContext): Promise<Actor> {
  try {
    return personActor((await ctx.store.personId(ctx.config.owner.id)).id);
  } catch {
    return SERVICE;
  }
}

/**
 * A merged pull request: the merge hook first (v0.3), then run `done`, item `merged`, with the
 * merge row, in one transaction. False when the hook failed and nothing was recorded. `mergeSha`: the
 * commit on the default branch, merged by the service or by hand; null when the forge names none.
 */
export async function finishMerged(
  ctx: ServiceContext,
  run: Run,
  item: WorkItem,
  mergeSha: string | null,
  /** Plan item 11: a hooked run the service merged on the `approval` basis (absent: as before). */
  named?: { actor: Actor; fields: BasisFields },
): Promise<boolean> {
  if (!(await runMergeHook(ctx, run, item, mergeSha))) return false;
  try {
    await ctx.store.tx((q) => recordMerged(q, run, item, mergeSha, named?.actor, named?.fields));
  } catch (err) {
    if (!(err instanceof StoreConflictError)) throw err;
    // The run ended (a kill) before the forge's merge was recorded: say so, never silently.
    ctx.log.error('merge.record_failed', { runId: run.id, code: err.code });
  }
  return true;
}
