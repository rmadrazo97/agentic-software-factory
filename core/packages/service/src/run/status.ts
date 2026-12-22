// The `status` action (plan §10): factory health and open items, or one item with its brief,
// run, step, elapsed time and log events. Codes, IDs, counts and masked titles only.
import {
  type ActionInput,
  type ActionOutput,
  ApiError,
  type Brief,
  BriefUndoSchema,
  type BriefView,
  DELIVERED_ISOLATION,
  type DeliveredIsolation,
  decisionDoorsOf,
  EGRESS_ORDER,
  HARNESS_ERROR_CODES,
  type HarnessErrorCode,
  isAcceptableRoute,
  isRunFailCheck,
  type NotesKnew,
  OPEN_ITEM_STATES,
  type OpenItemRow,
  type Remembers,
  type Repo,
  type Run,
  type RunLogEntry,
  type RunLogEntryWire,
  type RunStartFrom,
  type RunStep,
  type SlotsView,
  STATUS_MERGED_MAX,
  servedBriefBody,
  type WorkItem,
} from '@asf/api';
import { runSplit, splitRememberState } from '../context/split-facts.js';
import type { Caller, ServiceContext } from '../context.js';
import { autoMergeSwitchView } from '../gates/auto-merge.js';
import { decisionNoncesOf, reviewHeadOf } from '../intake/decision-nonce.js';
import { parseStoredAnswers } from '../intake/parked.js';
import { deployOf } from '../observe/deploy-read.js';
import { plainOf } from '../plain/plain.js';
import { type Facts, progressOf } from '../plain/progress.js';
import type { FailCheck, Fix } from '../plain/table.js';
import { handOverStateOf } from '../review/hand-over.js';
import { reviewKitState } from '../review/kit-notice.js';
import { mergeWaitOf } from '../review/merge-wait.js';
import { takenBackBy } from '../undo/taken-back.js';
import { openBlocker } from './blocked.js';
import { dailyRunsUsed } from './checks.js';
import { dailyRunCapOf, laneOpenPrLimit } from './limits.js';
import { openQuestions } from './parked.js';
import { refusalsOf } from './refusals.js';

export type FactoryStatus = Extract<ActionOutput<'status'>, { kind: 'factory' }>;
export type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;
export type FactoryHealth = FactoryStatus['health'];

/** WP-10's `health.ts` supplies the real one (VM probe, harness pin, CI check per app). */
export type HealthProvider = (ctx: ServiceContext) => Promise<FactoryHealth>;

const EVENTS_PER_PAGE = 200;
/**
 * Merged items read to find the last merged ones. The store lists items by creation, newest first: a
 * merge of an item older than these is not listed.
 */
const MERGED_READ_MAX = 200;
/** `QUESTION_ROUNDS_BACKSTOP` of `intake/triage.ts`, which may not be imported here (a cycle); a test holds them equal. */
const ANSWER_ROUNDS_MAX = 3;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

/**
 * v0.3: the run's open questions (masked) go to the CLI and MCP doors only; the Slack door never
 * posts question text (plan-v0.3 §3.7, §13 call 4). An absent caller is treated as Slack.
 */
export async function status(
  ctx: ServiceContext,
  input: ActionInput<'status'>,
  health: HealthProvider,
  caller?: Pick<Caller, 'door' | 'user'>,
) {
  const showQuestions = caller !== undefined && caller.door !== 'slack';
  // v0.5 review F4: a triage-written brief of an agent item is a model's rewrite of raised text.
  // It reaches the CLI only (the accept screen reads it there, by choice), never the MCP door (an
  // LLM's context) or Slack: not while the item is unaccepted, and never for a private item.
  // GH-115 part 2: the console door shows the whole brief too (it must, before the owner types the
  // key), for every item, agent-raised ones included; the console escapes it as the CLI does.
  const agentBriefs = caller?.door === 'cli' || caller?.door === 'console';
  if (input.key === undefined) return factoryStatus(ctx, health, agentBriefs);
  const view = await itemStatus(ctx, input.key, input.sinceLogId, showQuestions, agentBriefs);
  if (caller?.door !== 'console') return view;
  // GH-115 part 2: only the console door gets a decision nonce, bound to the brief it was shown.
  // Part 3: bound to the latest draft when the item has one; else (a running or parked item, for
  // `cancel` and `answer`) to `(key, null, null, door)`.
  // GitHub sign-in plan item 15: and to the person whose GitHub token asked (`caller.user`, verified
  // by the HTTP API just now), or to nobody when the console asked with its own token alone.
  // Console reviews RV-5: and to the head commit of the run this view shows, while that run is in
  // review (`reviewHeadOf`); else to no head.
  const draft = view.brief?.status === 'draft' ? view.brief : null;
  const decisionNonce = decisionNoncesOf(ctx).issue(
    {
      key: view.item.key,
      version: draft?.version ?? null,
      sha256: draft?.sha256 ?? null,
      door: 'console',
      head: reviewHeadOf(view.run),
    },
    ctx.clock.now(),
    caller.user?.id ?? null,
  );
  return { ...view, decisionNonce };
}

/**
 * Review F4: whether `status` may return this item's brief (and so its title) on this door. A
 * person's item and an accepted public agent item: every door. An unaccepted or private agent
 * item: the CLI only.
 */
export function mayShowBrief(item: Pick<WorkItem, 'origin' | 'requesterId' | 'raise'>, agentBriefs: boolean): boolean {
  if (item.origin !== 'agent' || agentBriefs) return true;
  return item.requesterId !== null && item.raise != null && !item.raise.private;
}

/**
 * Issue #35: each app tracker's poll label with the deployment's label name, for factory `status`.
 * Empty (the field is then left out, so earlier installs read the same) without app trackers.
 */
export function appTrackersView(
  ctx: Pick<ServiceContext, 'config' | 'appTrackerLabels'>,
): NonNullable<FactoryStatus['appTrackers']> {
  const label = ctx.config.deploy?.tracker?.label;
  if (!label || !ctx.appTrackerLabels) return [];
  return ctx.appTrackerLabels().map((l) => ({ app: l.app, repo: { ...l.repo }, label, state: l.state }));
}

async function factoryStatus(
  ctx: ServiceContext,
  health: HealthProvider,
  agentBriefs: boolean,
): Promise<FactoryStatus> {
  const state = await ctx.store.getFactoryState();
  const used = await dailyRunsUsed(ctx);
  const running = await ctx.store.getRunningStep();
  const liveItem = running ? await ctx.store.getWorkItem(running.workItemId) : null;
  const open = await ctx.store.listWorkItems({ states: OPEN_ITEM_STATES, limit: 200 });
  // V1 plan: the last merged requests. Nothing moves an item after its merge, so `updatedAt` is its merge.
  const done = await ctx.store.listWorkItems({ states: ['merged'], limit: MERGED_READ_MAX });
  done.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  const last = done.slice(0, STATUS_MERGED_MAX);
  // One query for every listed row's step cost, never one per row.
  const listed = [...open, ...last].map((i) => i.id);
  const cost = listed.length > 0 ? await ctx.store.reportedCostByItem(listed) : new Map<string, number>();
  const items: OpenItemRow[] = [];
  for (const item of open) items.push((await itemRow(ctx, item, agentBriefs, state.paused, undefined, cost)).row);
  const merged: OpenItemRow[] = [];
  const gone = done.length > 0 ? takenBackBy(await ctx.store.mergedUndos()) : undefined;
  for (const item of last) {
    merged.push((await itemRow(ctx, item, agentBriefs, undefined, gone, cost)).row);
  }
  // Decisions 68 and 75: the switch and the review-optional repos, from the applied config.
  const config = ctx.factory.current();
  // P-H1: a review agent that cannot run is said here, not only in the log.
  const kit = config ? await reviewKitState(ctx, config) : undefined;
  const appTrackers = appTrackersView(ctx);
  return {
    kind: 'factory',
    health: await health(ctx),
    paused: state.paused,
    pauseReason: state.pauseReason,
    dailyRuns: { used, cap: dailyRunCapOf(ctx) },
    liveStep:
      running && liveItem
        ? { key: liveItem.key, kind: running.kind, startedAt: running.startedAt.toISOString() }
        : null,
    items,
    merged,
    ...(config ? { autoMerge: autoMergeSwitchView(config) } : {}),
    ...(kit ? { reviewAgent: { kit } } : {}),
    ...(appTrackers.length > 0 ? { appTrackers } : {}),
    // GH-115 part 1: the effective decision doors of the last applied config (the default with
    // none); a refused config never changes them, and `cli` is always in the list.
    decisionDoors: decisionDoorsOf(config),
  };
}

/**
 * Decision 93: the optional `slots` action's answer: each slot (one Lima VM each) with the VM and
 * its toolchains as last probed, the seat login as its last step showed it, and the step it holds
 * now. Empty with one slot (the action is then not served).
 */
export async function slotsView(
  ctx: Pick<ServiceContext, 'health' | 'store'>,
  slotLogins?: () => ReadonlyMap<number, 'ok' | 'broken'>,
): Promise<SlotsView> {
  const probed = ctx.health.slots?.() ?? null;
  if (!probed || probed.length < 2) return { slots: [] };
  const logins = slotLogins?.() ?? new Map<number, 'ok' | 'broken'>();
  const running = await ctx.store.getRunningSteps();
  const out: SlotsView['slots'] = [];
  for (const p of probed) {
    const step = running.find((r) => (r.slot ?? 1) === p.slot) ?? null;
    const item = step ? await ctx.store.getWorkItem(step.workItemId) : null;
    out.push({
      slot: p.slot,
      vm: p.vm,
      ...(p.rule ? { rule: p.rule } : {}),
      toolchains: p.toolchains,
      login: logins.get(p.slot) ?? 'unknown',
      liveStep: step && item ? { key: item.key, kind: step.kind } : null,
    });
  }
  return { slots: out };
}

async function itemStatus(
  ctx: ServiceContext,
  key: string,
  sinceLogId: number | undefined,
  showQuestions: boolean,
  agentBriefs: boolean,
): Promise<ItemStatus> {
  const item = await ctx.store.getWorkItemByKey(key);
  if (!item) throw new ApiError('not-found', 'no such item', 'unknown-key');
  const { row, run, brief } = await itemRow(ctx, item, agentBriefs);
  const steps = await ctx.store.listSteps({ workItemId: item.id });
  const step = steps.reduce<(typeof steps)[number] | null>((a, s) => (a === null || s.seq > a.seq ? s : a), null);
  const events = await ctx.store.listLog({
    workItemId: item.id,
    ...(sinceLogId !== undefined ? { afterId: sinceLogId } : {}),
    limit: EVENTS_PER_PAGE,
  });
  let elapsedMs = run?.wallMs ?? 0;
  if (run && step && step.runId === run.id && step.state === 'running') {
    elapsedMs += Math.max(0, ctx.clock.now().getTime() - step.startedAt.getTime());
  }
  const questions = run && showQuestions ? await openQuestions(ctx, run) : null;
  // GH-143: a blocked run's kind and masked reason, on the doors that show open questions.
  const blocker = run && showQuestions ? await openBlocker(ctx, run) : null;
  const parent = item.parentId ? await ctx.store.getWorkItem(item.parentId) : null;
  return {
    kind: 'item',
    item: {
      ...row,
      route: item.route,
      createdAt: item.createdAt.toISOString(),
      parentKey: parent?.key ?? null,
    },
    brief: brief ? briefView(brief) : null,
    run: run
      ? {
          id: run.id,
          state: run.state,
          waitKind: run.waitKind,
          reason: run.reason,
          branch: run.branch,
          prNumber: run.prNumber,
          prUrl: row.prUrl,
          tier: run.tier,
          fixSteps: run.fixSteps,
          turns: run.turns,
          // GH-104
          verifyIncomplete: run.verifyIncomplete ?? null,
          harnessVersion: run.harnessVersion,
          modelId: run.modelId,
          headSha: run.headSha,
          startFrom: await runStartFrom(ctx, run),
          createdAt: run.createdAt.toISOString(),
          elapsedMs: Math.round(elapsedMs),
          attempts: run.attempts,
          ...autoMergeFields(run),
          ...v06RunFields(run),
          ...(questions ? { questions } : {}),
          ...(blocker ? { blocker } : {}),
          ...(run.controlPrNumber !== null
            ? {
                controlPr: {
                  number: run.controlPrNumber,
                  url: prUrl(ctx.config.controlRepo, run.controlPrNumber),
                },
              }
            : {}),
        }
      : null,
    step: step
      ? {
          kind: step.kind,
          seq: step.seq,
          state: step.state,
          startedAt: step.startedAt.toISOString(),
          endedAt: step.endedAt?.toISOString() ?? null,
          ...(await stepErrorCode(ctx, item, step)),
        }
      : null,
    events: events.map(wireEvent),
    lastLogId: events.at(-1)?.id ?? sinceLogId ?? 0,
    ...(await knewOf(ctx, item, steps)),
    ...(await remembersOf(ctx, item, run, row.takenBackBy !== undefined)),
    ...(await notesPutBackOf(ctx, run)),
    // Ship v1 (F3): a merged item's deploy check, read on demand (cached; never on list rows).
    ...(await deployOf(ctx, item)),
  };
}

/**
 * What the item's newest planning step knew: the notes it was handed, as counts at a commit. Only that
 * step's own `notes.given` row counts (triage writes it on the step; one that says why it got none,
 * `off`, gives nothing here), so a plan made again without notes
 * never shows what an older plan knew. A planning step that still runs has made no plan yet.
 */
async function knewOf(
  ctx: Pick<ServiceContext, 'store'>,
  item: WorkItem,
  steps: readonly RunStep[],
): Promise<{ knew?: NotesKnew }> {
  const planned = steps
    .filter((s) => s.kind === 'triage' && s.state !== 'running')
    .reduce<RunStep | null>((a, s) => (a === null || s.seq > a.seq ? s : a), null);
  if (planned === null) return {};
  const row = await ctx.store.latestItemLog({ workItemId: item.id, event: 'notes.given', stepId: planned.id });
  // A step that got none (`off`) knew nothing: only the reason is logged, and `status`'s events carry it.
  if (row?.event !== 'notes.given' || 'off' in row.data) return {};
  const { commit, given, recent, leftOut } = row.data;
  return { knew: { commit, notes: given, recent, ...(leftOut ? { leftOut } : {}) } };
}

/**
 * How many answers the owner asked to remember, and what became of them. The newest publish that could
 * tell says what the branch holds; before the first one, the stored answers say what was asked. One that
 * could not be kept is told before those that are. Only a merge that still stands has kept them; a
 * Program's pull request never carries one.
 */
async function remembersOf(
  ctx: Pick<ServiceContext, 'store'>,
  item: WorkItem,
  run: Run | null,
  takenBack: boolean,
): Promise<{ remembers?: Remembers }> {
  if (!run) return {};
  const row = await ctx.store.latestRunLog({ runId: run.id, event: 'publish.done', has: 'remember' });
  const held = row?.event === 'publish.done' ? row.data.remember : undefined;
  if (held && held.lost > 0) return { remembers: { count: held.lost, state: 'not-merged' } };
  const answers = held || run.answerTextId === null ? null : await ctx.store.getText(run.answerTextId);
  const count = held?.kept ?? (parseStoredAnswers(answers) ?? []).filter((a) => a.remember !== undefined).length;
  if (count === 0) return {};
  // Context pull request split (3.8): a split run's notes wait in their own pull request after the
  // code merges. A run never split has no `context.held` row and takes the rule below, as before.
  const split = await runSplit(ctx.store, run);
  const splitState = split === null ? null : splitRememberState(split, item, takenBack);
  if (splitState !== null) return { remembers: { count, state: splitState } };
  const ended = item.state === 'merged' || item.state === 'failed' || item.state === 'cancelled';
  if (item.state === 'merged' && held && !takenBack) return { remembers: { count, state: 'remembered' } };
  return { remembers: { count, state: ended || item.route === 'program' ? 'not-merged' : 'when-merged' } };
}

/** The newest time a step of the run changed notes only the service writes: how many were put back. */
async function notesPutBackOf(ctx: Pick<ServiceContext, 'store'>, run: Run | null): Promise<{ notesPutBack?: number }> {
  const row = run && (await ctx.store.latestRunLog({ runId: run.id, event: 'publish.notes_put_back' }));
  return row?.event === 'publish.notes_put_back' ? { notesPutBack: row.data.paths } : {};
}

/**
 * GH-118: the harness's error code of a run-less step that ended (a triage that ran out of turns
 * reads `max-turns`), from its latest `step.ended` row; nothing when it has none. GH-136: that row
 * is read from the item's newest row back, however many older rows the item has.
 */
async function stepErrorCode(
  ctx: ServiceContext,
  item: WorkItem,
  step: RunStep,
): Promise<{ errorCode?: HarnessErrorCode }> {
  if (step.runId !== null || step.state === 'running') return {};
  const ended = await ctx.store.latestItemLog({ workItemId: item.id, event: 'step.ended', stepId: step.id });
  const code = (ended?.data as { errorCode?: unknown } | undefined)?.errorCode;
  return typeof code === 'string' && (HARNESS_ERROR_CODES as readonly string[]).includes(code)
    ? { errorCode: code as HarnessErrorCode }
    : {};
}

async function itemRow(
  ctx: ServiceContext,
  item: WorkItem,
  agentBriefs: boolean,
  paused?: boolean,
  gone?: ReadonlyMap<string, string>,
  /** Each item's summed step cost, when the caller read it for a whole list; else read for this item. */
  cost?: ReadonlyMap<string, number>,
): Promise<{ row: OpenItemRow; run: Run | null; brief: Brief | null }> {
  const run = (await ctx.store.listRuns({ workItemId: item.id, limit: 1 }))[0] ?? null;
  const costs = cost ?? (await ctx.store.reportedCostByItem([item.id]));
  const latest = await ctx.store.getLatestBrief(item.id);
  // v0.4 §3.4 step 3: a redacted brief has no title or view; the item and its log events stay.
  const redacted = latest?.redactedAt ? null : latest;
  const brief = mayShowBrief(item, agentBriefs) ? redacted : null;
  const repo = ctx.factory.current()?.apps[item.app]?.repo ?? null;
  const takenBack = await takenBackOf(ctx, item, gone);
  return {
    run,
    brief,
    row: {
      key: item.key,
      app: item.app,
      state: item.state,
      // The item's own reason first: a failed triage has no run (v0.1 close-out).
      reason: item.reason ?? run?.reason ?? null,
      title: brief?.body.title ?? null,
      runState: run?.state ?? null,
      waitKind: run?.waitKind ?? null,
      tier: run?.tier ?? null,
      prNumber: run?.prNumber ?? null,
      prUrl: run?.prNumber && repo ? prUrl(repo, run.prNumber) : null,
      updatedAt: item.updatedAt.toISOString(),
      ...v05ItemFields(item, run),
      ...v06RunFields(run),
      ...v07RunFields(run),
      // GH-104
      verifyIncomplete: run?.verifyIncomplete ?? null,
      reportedCostUsd: costs.get(item.id) ?? null,
      ...(await plainFields(ctx, item, run, redacted, { paused, takenBack })),
      ...(item.state === 'triaged' && brief?.status === 'draft' ? { questionCount: brief.body.questions.length } : {}),
      ...(takenBack ? { takenBackBy: takenBack } : {}),
    },
  };
}

/** The request whose merged undo took this one's change out; `gone`: the answer for every request, when read. */
async function takenBackOf(
  ctx: Pick<ServiceContext, 'store'>,
  item: WorkItem,
  gone?: ReadonlyMap<string, string>,
): Promise<string | null> {
  if (item.state !== 'merged') return null;
  return (gone ?? takenBackBy(await ctx.store.mergedUndos())).get(item.key) ?? null;
}

/**
 * V1 plan, item 8: the sentence, who acts next and the percentage, the same for every door and caller:
 * from stored rows, and for a queued run from the worker's last try. Whether a change is ready, needs a
 * decision or is still checked is the hand-over's answer for its head (item 4), as in `needsYou`.
 */
export async function plainFields(
  ctx: ServiceContext,
  item: WorkItem,
  run: Run | null,
  brief: Brief | null,
  /** What the caller has read already: whether the factory is paused, and who took a merged change back. */
  known: { paused?: boolean | undefined; takenBack?: string | null } = {},
): Promise<Pick<OpenItemRow, 'plain' | 'progress'>> {
  const step = run && item.state !== 'merged' ? ((await ctx.store.listSteps({ runId: run.id })).at(-1) ?? null) : null;
  const fix = run && step?.kind === 'fix' ? await latestFix(ctx, run) : null;
  const stands = run?.state === 'queued' || run?.state === 'waiting';
  const paused = stands && (known.paused ?? (await ctx.store.getFactoryState()).paused);
  const hand = run ? await handOverStateOf(ctx, ctx.factory.current(), item, run) : null;
  const facts: Facts = {
    item,
    run,
    step,
    fix,
    questions: waitsForAnswer(ctx, item, brief),
    refusal: run?.state === 'queued' ? await queueReason(ctx, run, paused) : null,
    check: run?.state === 'failed' ? await failCheckOf(ctx, run, step, fix) : null,
    handOver: hand?.why ?? null,
    approved: run && hand?.approved ? (mergeWaitOf(ctx, run)?.checking ? 'check' : 'other') : null,
    paused,
    takenBackBy: known.takenBack === undefined ? await takenBackOf(ctx, item) : known.takenBack,
  };
  // How far it got says nothing once the change is out again.
  return { plain: plainOf(facts), ...(facts.takenBackBy ? {} : { progress: progressOf(facts) }) };
}

/**
 * Whether the person who asked can still move a first draft on by answering its questions: only where
 * `pollTriageAnswers` reads an answer. Everywhere else it waits for the owner's accept. An agent's or
 * a private item is not in the tracker before its accept. Each draft after the first answers one round.
 */
function waitsForAnswer(ctx: ServiceContext, item: WorkItem, brief: Brief | null): boolean {
  if (item.state !== 'triaged' || !brief || brief.body.questions.length === 0) return false;
  const reads = ctx.config.deploy?.tracker?.updates !== undefined && item.trackerId != null && item.gated !== true;
  return reads && brief.version <= ANSWER_ROUNDS_MAX;
}

async function latestFix(ctx: ServiceContext, run: Run): Promise<(Fix & { logId: number }) | null> {
  const row = await ctx.store.latestRunLog({ runId: run.id, event: 'fix.started' });
  return row?.event === 'fix.started' ? { ...row.data, logId: row.id } : null;
}

/**
 * Why a queued run does not start: the pause (the worker then claims nothing), or what the worker's
 * last try of it was refused for. Not read from the log: a refusal that repeats is logged once, and one
 * that ended leaves no row. Null: it waits for a machine.
 */
async function queueReason(ctx: ServiceContext, run: Run, paused: boolean): Promise<Facts['refusal']> {
  if (paused) return { check: 'paused' };
  const refusal = refusalsOf(ctx).current(run.id, ctx.clock.now());
  if (!refusal) return null;
  const { check, rules } = refusal;
  const config = ctx.factory.current();
  let limit: number | undefined;
  if (check === 'app-busy') limit = config?.apps[run.app]?.maxParallelRuns;
  // No number when the open changes could not be counted (`lane-unreadable`).
  else if (rules.includes('lane-full') && config) limit = laneOpenPrLimit(config);
  return { check, ...(limit !== undefined ? { limit } : {}) };
}

/**
 * What exactly failed the run: the check on its move to `failed`; else the refused publish of its last
 * step (a refused conflict fix ends no run, so neither it nor a refusal older than the newest fix
 * counts); else, for `checks` with neither, no fix was left: for red tests, or with none red (green, or
 * an app without any) for the changes asked for. Null: the reason's own sentence says it.
 */
async function failCheckOf(
  ctx: ServiceContext,
  run: Run,
  step: RunStep | null,
  fix: (Fix & { logId: number }) | null,
): Promise<FailCheck | null> {
  const ended = await ctx.store.latestRunLog({ runId: run.id, event: 'run.transition' });
  if (ended?.event === 'run.transition' && isRunFailCheck(ended.data.check)) return ended.data.check;
  if (step && fix?.cause !== 'conflict') {
    const refused = await ctx.store.latestRunLog({ runId: run.id, event: 'publish.refused' });
    if (refused?.event === 'publish.refused' && refused.stepId === step.id && refused.id > (fix?.logId ?? 0))
      return refused.data.check;
  }
  if (run.reason !== 'checks') return null;
  const tests = await ctx.store.latestRunLog({ runId: run.id, event: 'checks.finished' });
  if (tests?.event !== 'checks.finished') return null;
  return tests.data.failed > 0 ? 'tests' : 'changes';
}

/**
 * v0.6 §5: what the item's run was delivered (`isolation`, `egress`), how its harness was
 * contained, and how many of its requests the proxy denied. Counts only: never a denied host
 * (it is a destination a hostile run chose). All null with no run; a stored value outside the
 * known set reads null (fail visible, never a false level).
 */
export function v06RunFields(
  run: Pick<Run, 'isolationDelivered' | 'egressDelivered' | 'containment' | 'egressDenied'> | null,
): Pick<OpenItemRow, 'isolation' | 'egress' | 'containment' | 'deniedEgress'> {
  if (!run) return { isolation: null, egress: null, containment: null, deniedEgress: null };
  const isolation = (DELIVERED_ISOLATION as readonly string[]).includes(run.isolationDelivered)
    ? (run.isolationDelivered as DeliveredIsolation)
    : null;
  const egress = (EGRESS_ORDER as readonly string[]).includes(run.egressDelivered)
    ? (run.egressDelivered as (typeof EGRESS_ORDER)[number])
    : null;
  return { isolation, egress, containment: run.containment ?? null, deniedEgress: run.egressDenied ?? 0 };
}

/**
 * v0.7 §5: the run's route and spend (plan-v0.7 3.2): `meterMode`, the dollar cap and the call cap
 * as fixed at its start (null on `seat`, printed "seat, uncounted"); `spendUsd` and `calls` the
 * stored sums (inv-58); `reportedUsd` count mode's harness-reported evidence, never part of
 * `spendUsd`. All null with no run.
 */
export function v07RunFields(
  run: Pick<Run, 'route' | 'meterMode' | 'spendUsd' | 'reportedUsd' | 'budgetUsd' | 'calls' | 'callCap'> | null,
): Pick<OpenItemRow, 'modelRoute' | 'meterMode' | 'spendUsd' | 'reportedUsd' | 'budgetUsd' | 'calls' | 'callCap'> {
  if (!run)
    return {
      modelRoute: null,
      meterMode: null,
      spendUsd: null,
      reportedUsd: null,
      budgetUsd: null,
      calls: null,
      callCap: null,
    };
  const keyRoute = run.route !== 'seat';
  return {
    modelRoute: run.route,
    meterMode: keyRoute ? (run.meterMode ?? null) : null,
    spendUsd: keyRoute ? (run.spendUsd ?? 0) : null,
    reportedUsd: keyRoute ? (run.reportedUsd ?? null) : null,
    budgetUsd: keyRoute ? (run.budgetUsd ?? null) : null,
    calls: keyRoute ? (run.calls ?? 0) : null,
    callCap: keyRoute ? (run.callCap ?? null) : null,
  };
}

/**
 * v0.5 §5: the item's origin, evidence label and occurrences, and its run's latest auto-merge
 * report (null before the tier was chosen; report only, inv-43). Codes and counts only: never
 * the raised title, text or dedupe key.
 */
export function v05ItemFields(
  item: Pick<WorkItem, 'origin' | 'raise'>,
  run: Pick<Run, 'wouldAutoMerge' | 'autoMergeBlockers'> | null,
): Pick<OpenItemRow, 'origin' | 'evidence' | 'occurrences' | 'wouldAutoMerge' | 'autoMergeBlockers'> {
  const raised = item.origin === 'agent' ? (item.raise ?? null) : null;
  return {
    origin: item.origin ?? 'person',
    evidence: raised?.evidence ?? null,
    occurrences: raised?.occurrences ?? 1,
    ...autoMergeFields(run),
  };
}

function autoMergeFields(
  run: Pick<Run, 'wouldAutoMerge' | 'autoMergeBlockers'> | null,
): Pick<OpenItemRow, 'wouldAutoMerge' | 'autoMergeBlockers'> {
  return {
    wouldAutoMerge: run?.wouldAutoMerge ?? null,
    autoMergeBlockers: run?.autoMergeBlockers ? [...run.autoMergeBlockers] : null,
  };
}

/**
 * v0.2: where the run's `app_commit` came from, read from its `run.created` row; `base` when the
 * row predates v0.2 (no `startFrom`) or is not found.
 */
export async function runStartFrom(ctx: Pick<ServiceContext, 'store'>, run: Pick<Run, 'id'>): Promise<RunStartFrom> {
  // `run.created` is the run's first row.
  for (const e of await ctx.store.listLog({ runId: run.id, limit: 5 })) {
    if (e.event === 'run.created') return e.data.startFrom === 'session-head' ? 'session-head' : 'base';
  }
  return 'base';
}

export function prUrl(repo: Repo, n: number): string {
  return `https://github.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/pull/${n}`;
}

function briefView(b: Brief): BriefView {
  // AU-16: the stored classification (`kind`, `risk`) is not part of the served view (X-1). Issue
  // #37: the same function `briefSha256` hashes, so what is served is what the hash names.
  const { undo, ...body } = servedBriefBody(b.body);
  return {
    ...body,
    // One stored before the result was part of it is left out: the hash shows that something is missing,
    // so nobody can accept it, and `status` still answers.
    ...(undo && BriefUndoSchema.safeParse(undo).success ? { undo } : {}),
    version: b.version,
    status: b.status,
    sha256: b.sha256,
    acceptable: isAcceptableRoute(b.body.route),
    expiresAt: b.expiresAt.toISOString(),
  };
}

function wireEvent(e: RunLogEntry): RunLogEntryWire {
  return {
    id: e.id,
    at: e.at.toISOString(),
    event: e.event,
    decision: e.decision,
    reason: e.reason,
    actor: e.actor,
    runId: e.runId,
    stepId: e.stepId,
    data: { ...e.data },
  };
}

/**
 * Health from what the run module can see without probing: Postgres, the applied config and
 * the pin it names. VM, found harness version and CI check read `unknown` until WP-10's provider
 * replaces this (fail visible, never a false "ok").
 */
export const basicHealth: HealthProvider = async (ctx) => {
  let postgres: FactoryHealth['postgres'] = { status: 'ok' };
  let applied: string | null = null;
  let lastFailed: string | null = null;
  try {
    await ctx.store.ping();
    const s = await ctx.store.getFactoryState();
    applied = s.appliedCommit;
    lastFailed = s.lastFailedCommit;
  } catch {
    postgres = { status: 'fail', rule: 'postgres-unreachable' };
  }
  const current = ctx.factory.current();
  const confirmed = ctx.config.extraUsageOffConfirmedAt;
  return {
    postgres,
    vm: { status: 'unknown' },
    harnessPin: { status: 'unknown', pinned: current?.runner.harness.version ?? null, found: null },
    config: {
      ...(current ? { status: 'ok' as const } : { status: 'fail' as const, rule: 'no-applied-config' }),
      appliedCommit: applied,
      lastFailedCommit: lastFailed,
    },
    ciCheck: [],
    extraUsageOffConfirmedAt: confirmed && ISO_DATE.test(confirmed) ? confirmed.slice(0, 10) : null,
  };
};
