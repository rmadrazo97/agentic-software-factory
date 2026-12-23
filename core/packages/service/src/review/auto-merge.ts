// The auto-merge switch at work (decision 68). With `mergeTiers.autoMerge.mode: low-risk` in every
// Policy the head is judged by, a run in the lowest-risk tier (approve-merge, "would" at the tier)
// that waits for review is merged by the service with no person's click, but only when every check
// and blocker passes on facts read again right now:
//   the report judged again (fresh checks, diff, owner, item and level blockers: `no-owner`,
//   `non-member`, `below-ship`, ...), green CI and `code-health` on the head SHA, no change to the
//   factory's own files, the branch's required reviews, the head unchanged since the checks were
//   read, mergeable, and no pause or kill of the factory or the app.
// Any read that fails refuses (fail closed). Each refusal is logged once per head and reason set
// as `merge.auto {merged: false, refusals, blockers}`; a merge as `merge.auto {merged: true}` beside
// its `merge.decision` row (actor `service`). With the switch off, nothing here runs and nothing is
// logged: report-only exactly as v0.5 (inv-43). Every other tier stays report-only.
// Decision 75: the switch acts only on a repo every judging Policy marks `apps.<name>.reviews:
// optional`. On any other repo a candidate stays report-only: one `merge.auto` refusal,
// `reviews-required` alone (expected, not an error), and no fact is read.
import {
  AUTO_MERGE_REFUSALS,
  type AutoMergeRefusal,
  type EffectiveConfig,
  type Run,
  VERIFY_STATUS_CONTEXT,
  type WorkItem,
} from '@asf/api';
import type { BranchRules, Pr, Repo, Review } from '@asf/seams';
// AU-16
import { approvalOfHead, riskGate } from '../autopilot/merge-gate.js';
import { type AutoMergeReport, notBuiltAutoMergeReport, type ServiceContext } from '../context.js';
import {
  type AgentReviewedFacts,
  type AutoMergeFacts,
  type AutoMergeOnMode,
  autoMergeModeOf,
  autoMergeRefusals,
  isLowestTier,
  reviewsOptional,
} from '../gates/auto-merge.js';
import { joinReports } from '../gates/automerge.js';
import { CODEOWNERS_PATHS, ownerPathTouchedOf, pickCodeowners } from '../gates/codeowners.js';
import { acceptedForAutoMerge } from '../intake/auto-accept.js';
import { prUrl } from '../intake/common.js';
import { mayComment } from '../items/updates.js';
import { trackerUpdatesOf } from '../items/updates-port.js';
import { agentHoldsMerge, latestAgentRow } from './agent.js';
import { fixByNonAdmin, planWriters } from './approvals.js';
import { conflictFixOn } from './conflict.js';
import { readDiff } from './diff.js';
import { reviewKitNoticeNow } from './kit-notice.js';
import { hasMergeHook, neverMerged, storedTier, tryMerge } from './merge.js';
import { approveReplyText, type PersonWhy, personWhyOfRefusals } from './merge-path.js';
import { needsPersonToMerge } from './needs-person.js';
import { type Check, ciChecks } from './rules.js';
import { errorName, runRow } from './steps.js';
import { trackerKeyOf } from './tracker-merged.js';
import { judgeHead, judgingConfigs, launchFacts, originOf } from './verify.js';

export interface AutoMergeRequest {
  run: Run;
  item: WorkItem;
  pr: Pr;
  repo: Repo;
  config: EffectiveConfig;
}

/** `off`: the switch is off; `not-candidate`: not the lowest-risk tier (report-only, nothing logged). */
export type AutoMergeOutcome = 'off' | 'not-candidate' | 'refused' | 'waiting' | 'merged';

/** Neither the factory nor the app is paused or killed now. Unreadable: no (fail closed). */
export async function stillClear(ctx: Pick<ServiceContext, 'control'>, app: string): Promise<boolean> {
  try {
    if (await ctx.control.paused()) return false;
    // A control without the app-kill reader cannot say the app is not killed.
    if (!ctx.control.appKilled) return false;
    return !(await ctx.control.appKilled(app));
  } catch {
    return false;
  }
}

/**
 * One auto-merge attempt for a run waiting for review with no owner approval of its head. Never
 * throws for a fact it cannot read (that is a refusal); a store failure while merging propagates
 * as `tryMerge`'s does.
 */
export async function tryAutoMerge(
  ctx: ServiceContext,
  m: AutoMergeRequest,
  logOnce: (key: string) => boolean,
): Promise<AutoMergeOutcome> {
  const { run, item, pr, repo, config } = m;
  // Q-M1: an authorized `/approve` that cannot ship the change gets one reply saying why.
  const cannotAct = (why: PersonWhy) => replyToApprove(ctx, m, why, logOnce);
  // Onboarding and Program runs are merged by a person only (their tier is full review anyway).
  if (neverMerged(item) || hasMergeHook(item)) {
    await cannotAct('never-auto');
    return 'not-candidate';
  }
  let configs: (EffectiveConfig | null)[];
  try {
    configs = await judgingConfigs(ctx, { app: run.app, pr, repo, config, route: item.route });
  } catch {
    return 'off';
  }
  // autonomy AU-5: `low-risk` or the stricter `agent-reviewed`; anything else is off.
  const mode = autoMergeModeOf(configs);
  if (mode === null) {
    await cannotAct('manual');
    return 'off';
  }
  if (!isLowestTier(run)) {
    await cannotAct('not-lowest-tier');
    return 'not-candidate';
  }
  if (!reviewsOptional(configs, run.app)) {
    await logRefused(ctx, run, pr.headSha, ['reviews-required'], notBuiltAutoMergeReport(), logOnce, mode);
    await cannotAct('reviews-required');
    return 'refused';
  }
  // Autonomy review fixes (S-M1): a follow-up of a change request, or a run started from a parent's
  // or session's head, is merged by a person only (the owner's approval of the head), in any mode.
  const needsPerson = await needsPersonToMerge(ctx, run);
  if (needsPerson !== null) {
    if (logOnce(`${run.id}:${pr.headSha}:needs-person`)) {
      ctx.log.warn('automerge.needs_person', { runId: run.id, why: needsPerson });
    }
    await logRefused(ctx, run, pr.headSha, ['reviews-required'], notBuiltAutoMergeReport(), logOnce, mode);
    await cannotAct(needsPerson === 'undo' ? 'manual' : 'builds-on-other-work');
    return 'refused';
  }
  // GitHub sign-in, plan item 11 (§5.5, guard 2): with `access.fromGitHub` on, a fix round started
  // by a non-admin's request for changes ends auto-merge for the item; a person's approval merges it.
  if (config.policy.access?.fromGitHub === true && (await fixByNonAdmin(ctx, item.id, repo))) {
    await logRefused(ctx, run, pr.headSha, ['fix-by-non-admin'], notBuiltAutoMergeReport(), logOnce, mode);
    return 'refused';
  }
  // Decision 103: a plan that someone without `write` accepted or adjusted is merged by a person only,
  // in any mode. An unreadable role holds the merge until it can be read.
  if (config.policy.access?.fromGitHub === true) {
    const plan = await planWriters(ctx, run, repo);
    if (plan !== 'writers') {
      // In `AUTO_MERGE_REFUSALS` order: the row's schema refuses any other.
      const why: AutoMergeRefusal[] = plan === 'unreadable' ? ['data-unavailable', 'not-accepted'] : ['not-accepted'];
      await logRefused(ctx, run, pr.headSha, why, notBuiltAutoMergeReport(), logOnce, mode);
      if (plan === 'non-writer') await cannotAct('plan-by-non-writer');
      return 'refused';
    }
  }
  // Autonomy review fixes (C-M2): with the review agent on, its request for changes on this head
  // (a finding in `fixOn`) holds the merge in any mode, budget used or not: the owner decides.
  const agentHold = await agentHoldsMerge(ctx, run.id, pr.headSha, configs);
  if (agentHold !== null) {
    if (logOnce(`${run.id}:${pr.headSha}:agent-hold`)) {
      ctx.log.warn('automerge.agent_changes_requested', { runId: run.id, why: agentHold });
    }
    await logRefused(ctx, run, pr.headSha, ['agent-review-missing'], notBuiltAutoMergeReport(), logOnce, mode);
    if (agentHold === 'changes-requested') await cannotAct('agent-changes');
    return 'refused';
  }

  const facts = await readFacts(ctx, m, mode);
  // AU-16: the risk limit (`autoMergeMaxRisk`) adds `risk` until a person approves this head.
  const gate = await riskGate(ctx, { run, item, pr, repo, config });
  const refusals = withRiskRefusal(autoMergeRefusals(facts), gate.hold);
  const refuse = (why: readonly AutoMergeRefusal[]) =>
    logRefused(ctx, run, facts.checkedSha, why, facts.report, logOnce, mode);
  if (refusals.length > 0 || !facts.prNow || !facts.ci) {
    // Autonomy review fixes (C-L5): `agent-reviewed` with no approval because the pack cannot run the
    // review agent at all says so (once per run and head), so the owner sees why nothing merges.
    if (
      mode === 'agent-reviewed' &&
      refusals.includes('agent-review-missing') &&
      logOnce(`${run.id}:${facts.checkedSha}:kit-notice`)
    ) {
      const notice = await reviewKitNoticeNow(ctx, config);
      if (notice) ctx.log.warn('automerge.review_agent_kit_missing', { runId: run.id, ...notice });
    }
    await refuse(refusals.length > 0 ? refusals : ['data-unavailable']);
    // Q-M1: an `/approve` lifted the risk hold, but something only a person clears still holds it.
    // T-L3: a conflict with conflict fixes off is a person's too (no conflict comment comes).
    const conflict = facts.prNow?.mergeable === false && !conflictFixOn(config.policy);
    const why = gate.approval !== null ? personWhyOfRefusals(refusals, false, conflict) : null;
    if (why !== null) await cannotAct(why);
    return 'refused';
  }
  const merged = await tryMerge(ctx, { run, item, pr: facts.prNow, repo, checks: facts.ci, config }, () => true, {
    by: 'auto',
    // autonomy AU-5
    autoMode: mode,
    stillClear: () => stillClear(ctx, run.app),
    onKilled: () => refuse(['killed']),
  });
  if (merged === 'merged') return 'merged';
  if (merged === 'waiting') return 'waiting';
  await refuse([REFUSAL_OF[merged]]);
  return 'refused';
}

// ---- Q-M1 (whole-release review) ----
/** How often an `/approve` that cannot act is looked for on one run and head *(ours)*. */
const APPROVE_LOOK_MS = 5 * 60_000;
/** Per store: when each run and head was last looked at (`Infinity`: answered). */
const approveLooks = new WeakMap<object, Map<string, number>>();
/**
 * T-L7: at most this many run and head entries per store *(ours)*; the oldest go first. Forgetting
 * one only means a later look: the reply itself is claimed in `tracker_updates` (or `logOnce`).
 */
const APPROVE_LOOKS_MAX = 500;

/** T-L7: notes a look (newest last), dropping the oldest entries past `APPROVE_LOOKS_MAX`. */
function noteLook(looks: Map<string, number>, key: string, at: number): void {
  looks.delete(key);
  looks.set(key, at);
  for (const k of looks.keys()) {
    if (looks.size <= APPROVE_LOOKS_MAX) break;
    looks.delete(k);
  }
}

/**
 * Q-M1: while the risk limit is on (`autoMergeMaxRisk`, the `/approve` switch), an authorized
 * person's `/approve` of the head (the risk gate's own reading) that the service cannot act on
 * gets one short reply where it was written: why, in fixed words, and that a person approves and
 * merges the pull request on GitHub (its link). Once per head: claimed in `tracker_updates` (ref
 * `reply-approve:<head>`) when the store has the port, else once per process. Looked for at most
 * every `APPROVE_LOOK_MS`. Never throws; a failed post gives the claim back.
 */
async function replyToApprove(
  ctx: ServiceContext,
  m: AutoMergeRequest,
  why: PersonWhy,
  logOnce: (key: string) => boolean,
): Promise<void> {
  const { run, item, pr, repo, config } = m;
  if (config.policy.autoMergeMaxRisk === undefined) return;
  const key = `${run.id}:${pr.headSha}:approve-reply`;
  const looks = approveLooks.get(ctx.store) ?? new Map<string, number>();
  approveLooks.set(ctx.store, looks);
  const now = ctx.clock.now().getTime();
  const last = looks.get(key);
  if (last !== undefined && now - last < APPROVE_LOOK_MS) return;
  noteLook(looks, key, now);
  const approval = await approvalOfHead(ctx, m).catch(() => null);
  if (approval === null) return;
  noteLook(looks, key, Number.POSITIVE_INFINITY);
  const port = trackerUpdatesOf(ctx.store);
  const claim = { workItemId: item.id, kind: 'needs-you' as const, ref: `reply-approve:${pr.headSha.slice(0, 12)}` };
  if (port) {
    if (!(await port.claimUpdate({ ...claim, at: ctx.clock.now() }).catch(() => false))) return;
  } else if (!logOnce(key)) return;
  const text = approveReplyText(why, prUrl(repo, pr.number));
  try {
    if (approval.source === 'issue' && ctx.tracker.comment && mayComment(item)) {
      await ctx.tracker.comment(await trackerKeyOf(ctx.store, item), text);
    } else {
      await ctx.forge.comment(repo, pr.number, text);
    }
    ctx.log.info('automerge.approve_cannot_act', { runId: run.id, why });
  } catch (err) {
    ctx.log.warn('automerge.approve_reply_failed', { runId: run.id, error: errorName(err) });
    looks.delete(key);
    if (port) await port.releaseUpdate(claim).catch(() => undefined);
  }
}
// ---- end Q-M1 ----

// ---- AU-16 ----
/** The refusals with `risk` added in its place when the risk gate holds. */
export function withRiskRefusal(refusals: readonly AutoMergeRefusal[], hold: boolean): AutoMergeRefusal[] {
  if (!hold) return [...refusals];
  return AUTO_MERGE_REFUSALS.filter((r) => r === 'risk' || refusals.includes(r));
}
// ---- end AU-16 ----

/** `tryMerge`'s own refusals, as the switch names them. */
const REFUSAL_OF = {
  'checks-not-green': 'checks-not-green',
  'not-mergeable': 'not-mergeable',
  'head-mismatch': 'head-moved',
  'not-owner': 'data-unavailable',
  'not-head': 'head-moved',
} as const satisfies Record<string, AutoMergeRefusal>;

type ReadFacts = AutoMergeFacts & { prNow: Pr | null; ci: Check[] | null };

/** Every fact of the decision, read now, the head and mergeable flag last. */
async function readFacts(ctx: ServiceContext, m: AutoMergeRequest, mode: AutoMergeOnMode): Promise<ReadFacts> {
  const { run, item, pr, repo, config } = m;
  const checkedSha = pr.headSha;
  const all = await ctx.forge.checks(repo, checkedSha).catch(() => null);
  // autonomy AU-5: the check-weakening flags of the judged head (null: the diff was not read).
  let weakened: boolean | null = null;
  let truncated = true;
  try {
    const { gitDir } = await ctx.forge.mirror(repo);
    ({ truncated } = await readDiff(gitDir, pr.baseSha, checkedSha));
  } catch {
    truncated = true;
  }
  let report: AutoMergeReport;
  try {
    const judged = await judgeHead(
      ctx,
      {
        app: run.app,
        pr,
        repo,
        config,
        route: item.route,
        origin: originOf(item),
        isRun: true,
        runId: run.id,
        launch: launchFacts(item),
      },
      all ?? [],
      truncated,
      storedTier(run),
    );
    report = all ? judged.autoMerge : joinReports([judged.autoMerge, notBuiltAutoMergeReport()]);
    weakened = judged.weakening === null ? null : judged.weakening.length > 0;
  } catch (err) {
    ctx.log.warn('automerge.auto_facts_failed', { runId: run.id, error: errorName(err) });
    report = notBuiltAutoMergeReport();
  }
  let rules: BranchRules | null = null;
  try {
    const branch = await ctx.forge.defaultBranch(repo);
    rules = await ctx.forge.branchRules(repo, branch.name);
  } catch {
    rules = null;
  }
  const reviews: Review[] | null = await ctx.forge.reviews(repo, pr.number).catch(() => null);
  // Decision 75: with code-owner review required, the owner is asked only when the change touches a
  // path the default branch's CODEOWNERS gives them. Unread or capped files, or no CODEOWNERS: null
  // (refused).
  let ownerPathTouched: boolean | null | undefined;
  if (rules?.codeOwnerReview === true) {
    try {
      const read = await ctx.forge.readProtected(repo, [...CODEOWNERS_PATHS]);
      ownerPathTouched = ownerPathTouchedOf(pickCodeowners(read.files), ctx.config.owner.login, pr.files, truncated);
    } catch {
      ownerPathTouched = null;
    }
  }
  const killed = !(await stillClear(ctx, run.app));
  // autonomy AU-5: read before the head, so a push meanwhile is still seen as `head-moved`.
  const agentReviewed =
    mode === 'agent-reviewed' ? await agentReviewedFacts(ctx, run, checkedSha, all, weakened) : undefined;
  // v0.8 agentic defence (inv-86): the excepted version read again right before the merge
  // (unreadable: read as one, so the merge is refused).
  const cooldownVersion = await ctx.store.cooldownVersion(run.id).catch(() => 'unreadable');
  // Last: the head and the mergeable flag, so a push during the reads above is seen.
  const prNow = await ctx.forge.getPR(repo, pr.number).catch(() => null);
  return {
    run,
    report,
    checkedSha,
    ci: all ? ciChecks(all) : null,
    all,
    files: pr.files,
    prAuthorId: pr.authorId,
    // Only a marked repo reaches here (`tryAutoMerge`).
    reviewsOptional: true,
    rules,
    reviews,
    // §11 has CODEOWNERS name the configured owner alone: only their approval is a code owner's.
    codeOwnerIds: new Set([ctx.config.owner.id]),
    ...(ownerPathTouched !== undefined ? { ownerPathTouched } : {}),
    now: prNow ? { headSha: prNow.headSha, mergeable: prNow.mergeable, state: prNow.state } : null,
    killed,
    prNow,
    cooldownVersion,
    ...(agentReviewed ? { agentReviewed } : {}),
  };
}

// ---- autonomy AU-5 ----
/** `agent-reviewed`'s own facts, each null when it could not be read. */
async function agentReviewedFacts(
  ctx: ServiceContext,
  run: Run,
  checkedSha: string,
  all: readonly { name: string; status: string }[] | null,
  weakened: boolean | null,
): Promise<AgentReviewedFacts> {
  let approvedHead: boolean | null;
  try {
    approvedHead = (await latestAgentRow(ctx, run.id, checkedSha))?.verdict === 'approve';
  } catch {
    approvedHead = null;
  }
  let accepted: boolean | null;
  try {
    // R-L: the owner, a rule, or a member at Ship (Build only under a `level:build` rule).
    accepted = await acceptedForAutoMerge(ctx, run);
  } catch {
    accepted = null;
  }
  const verify = all?.filter((c) => c.name === VERIFY_STATUS_CONTEXT) ?? null;
  const verifyPassed = verify === null ? null : verify.length > 0 && verify.every((c) => c.status === 'success');
  return { approvedHead, weakened, verifyPassed, accepted };
}
// ---- end AU-5 ----

/** The `merge.auto` refusal row, once per run, head and reasons. A store failure is logged only. */
async function logRefused(
  ctx: ServiceContext,
  run: Run,
  headSha: string,
  refusals: readonly AutoMergeRefusal[],
  report: AutoMergeReport,
  logOnce: (key: string) => boolean,
  // autonomy AU-5: the mode in force (`low-risk` before AU-5).
  mode: AutoMergeOnMode = 'low-risk',
): Promise<void> {
  const blocked = refusals.includes('report-blocked');
  // A report that said "no" with no reason reads as unreadable (as `joinReports` reads it).
  const blockers = blocked ? (report.blockers.length > 0 ? [...report.blockers] : ['data-unavailable' as const]) : [];
  if (!logOnce(`${run.id}:${headSha}:auto:${refusals.join(',')}:${blockers.join(',')}`)) return;
  try {
    await ctx.store.appendLog({
      ...runRow(run),
      event: 'merge.auto',
      data: { mode, merged: false, headSha, refusals: [...refusals], blockers, mergeSha: null },
      decision: 'refused',
    });
  } catch (err) {
    ctx.log.warn('automerge.auto_log_failed', { runId: run.id, error: errorName(err) });
  }
}
