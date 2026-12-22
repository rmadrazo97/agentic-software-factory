// The triage step (plan §6, decision 23). Input: the masked request text on stdin, framed as
// data by the pack; no tool, no checkout, no run row. Output: a `DraftBrief`, validated with its
// Zod shape, masked, and validated again. Anything else fails the item: a bad output is never
// repaired, truncated or guessed. One exception: assumptions past the total of questions and
// assumptions are left out (`QUESTIONS_AND_ASSUMPTIONS_MAX`). With a pack that has a place for them,
// the app's own notes stand before the request on the same stdin (`notes/`).
import {
  type Actor,
  // AU-16
  type BriefClassification,
  briefSha256,
  type ClassifiedDraft,
  DRAFT_BRIEF_EXPIRY_DAYS,
  type DraftBrief,
  DraftBriefSchema,
  type EffectiveConfig,
  effectiveRisk,
  isUnsafeForTerminal,
  type Mask,
  REDACT_FAILURES,
  type RedactFailure,
  type RedactField,
  type Redactor,
  type RiskLevel,
  type RunLogEntry,
  type RunReason,
  type SensitiveClass,
  STEP_LIMITS,
  StoreConflictError,
  splitClassification,
  splitExplain, // AU-20
  splitVisuals,
  UnofferedDraftBriefSchema,
  type WorkItem,
} from '@asf/api';
import { type RunStepResult, type ServiceContext, StartRefused } from '../context.js';
import { serialItems } from '../items/lock.js'; // NP-D3
import { TRIAGE_TEXT_MAX, triageTextOf } from '../items/text.js';
import { type NotesOff, neutraliseNoteFrames, notesOrWhyNot, type TriageNotes } from '../notes/index.js';
import { StepDeferred } from '../run/places.js';
import { designForStep, triageViewOf, withoutDesignLines, withTriageDesign } from '../visuals/design.js'; // NP-D3
import { recordExplain } from '../visuals/explain.js'; // AU-20
import { recordVisuals } from '../visuals/index.js';
import { DAY_MS, requestApp } from './common.js';
import { isAgentItem, isTrackerItem, mayTriage } from './raised.js';
import { DESIGN_TRACKER_LINES, REMOTE_TRACKER_LINE } from './request.js'; // NP-D3, P6

/** Wall-clock budget for one triage step (two turns, no tools), capped by the Runner's timeout. */
export const TRIAGE_BUDGET_MS = 10 * 60 * 1000;

/**
 * GH-118: the turns of one triage step for a request of this many characters. Pure. A triage step
 * uses two turns when all goes well: the structured-output call, then the end of the step. When the
 * harness refuses the first output against the brief's schema (a long request with several parts
 * writes an intent, a criterion or a question past its cap, or more criteria or questions than
 * allowed), the model sends it again: a third turn, and `--max-turns 2` ended the step `max-turns`
 * (GH-106, GH-113). A short request keeps `STEP_LIMITS.triageTurns`; a longer one gets one more turn
 * per `triageTurnChars` past the first, never more than `STEP_LIMITS.triageTurnsMax`.
 */
export function triageTurnsFor(requestLength: number): number {
  const base = STEP_LIMITS.triageTurns;
  if (!Number.isFinite(requestLength) || requestLength <= STEP_LIMITS.triageTurnChars) return base;
  const extra = Math.ceil((requestLength - STEP_LIMITS.triageTurnChars) / STEP_LIMITS.triageTurnChars);
  return Math.min(STEP_LIMITS.triageTurnsMax, base + extra);
}

/** Open questions and assumptions of one draft together: more than this and nobody checks them *(ours)*. */
export const QUESTIONS_AND_ASSUMPTIONS_MAX = 6;

export type TriageOutcome =
  /** `assumptionsDropped`: how many were left out to keep the total. */
  | { kind: 'draft'; body: DraftBrief; sha256: string; assumptionsDropped: number }
  | { kind: 'failed'; reason: RunReason }
  | { kind: 'cancelled'; reason: 'killed' };

/**
 * The step result to an outcome. Pure. The order matters: a killed or timed-out step fails even
 * if it printed something that parses.
 */
export function triageOutcome(
  r: Pick<RunStepResult, 'result' | 'timedOut' | 'killed' | 'assumptionsOffered'>,
  mask: Mask,
): TriageOutcome {
  if (r.killed) return { kind: 'cancelled', reason: 'killed' };
  if (r.timedOut) return { kind: 'failed', reason: 'limit' };
  if (!r.result.ok || r.result.structured === undefined) return { kind: 'failed', reason: 'harness' };
  // A step that was not offered `assumptions` and has them is refused, like any unknown field.
  const shape = r.assumptionsOffered === true ? DraftBriefSchema : UnofferedDraftBriefSchema;
  const first = shape.safeParse(r.result.structured);
  if (!first.success) return { kind: 'failed', reason: 'harness' };
  // Mask every string, then check the shape again: masking can lengthen a field past its cap.
  const masked = DraftBriefSchema.safeParse(maskBrief(first.data, mask));
  if (!masked.success) return { kind: 'failed', reason: 'harness' };
  // Review M3: the brief is shown on the owner's terminal and in Slack; a control, bidi or
  // invisible character (an OSC-52 clipboard write, a Trojan Source reorder) fails the item,
  // whether the model wrote it or masking left it.
  const raw = [...briefStrings(first.data), ...briefStrings(masked.data)];
  if (raw.some(hasUnsafeChar)) return { kind: 'failed', reason: 'hidden-text' };
  const { body, dropped } = trimAssumptions(masked.data);
  return { kind: 'draft', body, sha256: briefSha256(body), assumptionsDropped: dropped };
}

/**
 * The draft with its last assumptions left out past the total; a question is never left out. The total
 * is above `STEP_LIMITS.questionsMax` (tested), so one assumption always stays: never an empty list.
 */
function trimAssumptions(b: DraftBrief): { body: DraftBrief; dropped: number } {
  const kept = b.assumptions?.slice(0, QUESTIONS_AND_ASSUMPTIONS_MAX - b.questions.length) ?? [];
  const dropped = (b.assumptions?.length ?? 0) - kept.length;
  return { body: dropped === 0 ? b : { ...b, assumptions: kept }, dropped };
}

function briefStrings(b: DraftBrief): string[] {
  // GH-121 spec 2: a network source's URL and pin are shown to the owner too.
  const network = b.network ? b.network.sources.flatMap((s) => [s.url, s.pin]) : [];
  return [b.title, b.intent, ...b.acceptance, ...b.questions, ...(b.assumptions ?? []), ...network];
}

function hasUnsafeChar(s: string): boolean {
  for (const ch of s) if (isUnsafeForTerminal(ch.codePointAt(0) ?? 0)) return true;
  return false;
}

function maskBrief(b: DraftBrief, mask: Mask): DraftBrief {
  return {
    route: b.route,
    title: mask(b.title),
    intent: mask(b.intent),
    acceptance: b.acceptance.map(mask),
    questions: b.questions.map(mask),
    // GH-121 spec 2: masked as the other brief strings; absent stays absent (the hash as before).
    ...(b.network !== undefined
      ? { network: { sources: b.network.sources.map((s) => ({ url: mask(s.url), pin: mask(s.pin) })) } }
      : {}),
    ...(b.assumptions !== undefined ? { assumptions: b.assumptions.map(mask) } : {}),
  };
}

const START_REFUSED_REASON: Record<StartRefused['check'], RunReason> = {
  'harness-version': 'harness',
  preflight: 'preflight',
  'sandbox-refused': 'sandbox',
  // v0.6 (request V6-9): as the run module's `SANDBOX_CHECK_REASON` (no isolation: decision 18).
  'isolation-floor': 'isolation-unavailable',
  'egress-open-private': 'preflight',
  'limits-over-ceiling': 'preflight',
  'proxy-refused': 'sandbox',
  // v1.x MAP: triage reads no reader mount; kept total.
  'reader-unavailable': 'preflight',
};

/**
 * Triages the oldest `created` item, if one may start now. At most one step per call (the loop
 * calls `tick` one at a time; the executor holds the sandbox slot). Returns the item's key, or
 * null when nothing ran.
 */
export async function triageNext(ctx: ServiceContext): Promise<string | null> {
  const config = ctx.factory.current();
  if (!config) return null; // fail closed: no applied configuration, nothing starts
  if (await ctx.control.paused()) return null;
  const created = await ctx.store.listWorkItems({ states: ['created'], limit: 1000 });
  for (const item of created.reverse()) {
    // Invariant 1: only the owner's items start anything, triage included. Such an item cannot
    // be created today (request refuses); if the owner in service.yaml changed, it waits, unstarted.
    // v0.5 3.1 step 5: an agent item (no requester before accept) waits for its evidence label.
    if (!mayTriage(item, ctx.config.owner.id)) continue;
    if (!requestApp(config, item.app).ok) continue;
    // v0.8 (inv-83): a killed app's items wait, untriaged, until `resume` (an unreadable block too).
    if (ctx.control.appKilled) {
      let blocked: boolean;
      try {
        blocked = await ctx.control.appKilled(item.app);
      } catch {
        blocked = true;
      }
      if (blocked) continue;
    }
    // GH-118: a retried item's earlier triage steps (before its `failed → created` move) are done.
    const steps = await stepsSinceRetry(ctx, item, await ctx.store.listSteps({ workItemId: item.id }));
    if (steps.some((s) => s.state === 'running')) continue;
    if (steps.length > 0) {
      // An earlier triage ended without a draft (restart: `failInterrupted`). No requeue in v0.1.
      await fail(ctx, item, 'interrupted');
      return item.key;
    }
    if (waitsAfterDeferral(ctx, item.id)) continue;
    const read = await requestTextOf(ctx, item);
    if (read === 'unavailable') continue;
    if (read === null || typeof read === 'object') {
      await fail(ctx, item, read === null ? 'expired' : read.fail);
      return item.key;
    }
    let text = read;
    // Issue #69: a settled-decisions heading or rounds footer the request itself holds is not ours.
    text = neutraliseMarkers(text);
    // ---- v1.x PRS (wave 3): the redactor in front of triage, only while `DeployConfig.redactor`
    // is set. PRS-1: the mask ran on the text already, the redactor masks before and after, and the
    // mask runs once more here. PRS-2: a redactor that cannot redact (down, slow, a bad answer)
    // leaves the item `created`, untouched and queued; no step starts and nothing is stored, so the
    // raw (mask-only) text never goes on. A later tick asks again; a redactor that is down stops
    // this tick (the next item would wait on it too), a text too long for it skips that item only. ----
    if (ctx.redactor) {
      const r = await redactTriageText(ctx.redactor, text);
      if (!r.ok) {
        ctx.log.warn('intake.triage.redactor-unavailable', { key: item.key, reason: r.reason });
        if (r.reason === 'too-long') continue;
        return null;
      }
      text = ctx.mask(r.text);
    }
    // ---- end v1.x PRS ----
    text = await withItemDesign(ctx, item, text); // NP-D3
    const ran = await runTriage(ctx, item, text, Math.min(TRIAGE_BUDGET_MS, config.runner.timeoutMinutes * 60_000));
    // A deferred triage started nothing: the next item may still start (at 80% the owner's own
    // request goes ahead of an agent-raised item that waits).
    if (ran === 'deferred') continue;
    return item.key;
  }
  return null;
}

/**
 * The request text triage reads for `item`, masked: a tracker item's from the tracker (never
 * stored), an agent item's from its `raised` row. `unavailable`: the tracker did not answer (the
 * item waits); `{ fail }`: the text cannot be triaged; null: the item has no stored text.
 */
async function requestTextOf(
  ctx: ServiceContext,
  item: WorkItem,
): Promise<string | null | 'unavailable' | { fail: RunReason }> {
  if (isTrackerItem(item)) {
    // v0.8 (3.2, inv-72): the text is read from the tracker for this step only, never stored.
    const read = await triageTextOf(ctx, item.key);
    if (!read.ok && read.why === 'unavailable') {
      ctx.log.warn('intake.triage.tracker-unavailable', { key: item.key });
      return 'unavailable';
    }
    if (!read.ok) return { fail: read.why === 'hidden-text' ? 'hidden-text' : 'expired' };
    // NP-D3: the issue's design line is not evidence of a design (a save can fail after the issue
    // exists, and anyone can type it); the store says, `withItemDesign`.
    // P6: nor is the remote door's line text to triage.
    return withoutDesignLines(read.text, [...DESIGN_TRACKER_LINES, REMOTE_TRACKER_LINE]);
  }
  // v0.8 (inv-70): an agent item's words are its `raised` row (they expire as before); the
  // service holds no other item text, so any other untracked item has none to triage.
  return isAgentItem(item) ? await ctx.store.raisedTriageText(item.id) : null;
}

// ---- GH-118: retry a failed triage ----
/** GH-136: one page of the item's log rows after its latest retry. */
const SINCE_RETRY_PAGE = 1000;

/**
 * The steps of `item` since its last `failed → created` move (a `retry` of its failed triage), by
 * the order of their log rows; all of them when it was never retried. GH-136: the log is read from
 * that move on (the newest one, found from the newest row back), never from the item's first row,
 * so older rows cannot push it out of the page.
 */
async function stepsSinceRetry<S extends { id: string }>(
  ctx: ServiceContext,
  item: WorkItem,
  steps: readonly S[],
): Promise<S[]> {
  if (steps.length === 0) return [];
  const retried = await ctx.store.latestItemLog({
    workItemId: item.id,
    event: 'item.transition',
    data: { from: 'failed', to: 'created' },
  });
  if (!retried) return [...steps];
  const since = new Set<string>();
  let afterId = retried.id;
  for (;;) {
    const page = await ctx.store.listLog({ workItemId: item.id, afterId, limit: SINCE_RETRY_PAGE });
    for (const r of page) if (r.event === 'step.started' && r.stepId) since.add(r.stepId);
    const last = page.at(-1);
    if (!last || page.length < SINCE_RETRY_PAGE) break;
    afterId = last.id;
  }
  return steps.filter((s) => since.has(s.id));
}

/**
 * True when `item` failed in triage: `failed`, with no run and no brief. Its retry is a new
 * triage, not a new run.
 */
export async function isFailedTriage(ctx: ServiceContext, item: WorkItem): Promise<boolean> {
  if (item.state !== 'failed') return false;
  if ((await ctx.store.listRuns({ workItemId: item.id, limit: 1 })).length > 0) return false;
  return (await ctx.store.getLatestBrief(item.id)) === null;
}

/**
 * GH-118: `retry` of an item whose triage failed (`isFailedTriage`). The item goes back to
 * `created` and the next tick triages it again from the stored request text; the owner types
 * nothing. `no-text`: the item has no stored text to triage (nothing moved); `unavailable`: the
 * tracker did not answer (nothing moved). The store refuses the move if the item moved meanwhile.
 */
export async function retryFailedTriage(
  ctx: ServiceContext,
  item: WorkItem,
  actor: Actor,
): Promise<'retried' | 'no-text' | 'unavailable'> {
  const text = await requestTextOf(ctx, item);
  if (text === 'unavailable') return 'unavailable';
  if (text === null || typeof text === 'object') return 'no-text';
  await ctx.store.moveItem(item.id, { from: 'failed', to: 'created', actor });
  ctx.log.info('intake.triage.retried', { key: item.key });
  return 'retried';
}
// ---- end GH-118 ----

// ---- v1.x PRS (wave 3) ----
/** The field every triage text is redacted as (api `REDACT_FIELDS`); `wiring.redactorFor` requires it. */
export const TRIAGE_REDACT_FIELD = 'request.text' as const satisfies RedactField;

/**
 * Asks the redactor about one triage text. Never throws: a redactor that breaks its contract
 * (throws, or answers no result) is `internal`, and the item waits like any other failure.
 */
export async function redactTriageText(
  redactor: Redactor,
  text: string,
): Promise<{ ok: true; text: string } | { ok: false; reason: RedactFailure }> {
  try {
    const r = await redactor.redact({ field: TRIAGE_REDACT_FIELD, text });
    if (r?.ok === true && typeof r.text === 'string') return { ok: true, text: r.text };
    const reason = r?.ok === false && (REDACT_FAILURES as readonly string[]).includes(r.reason) ? r.reason : 'internal';
    return { ok: false, reason };
  } catch {
    return { ok: false, reason: 'internal' };
  }
}
// ---- end v1.x PRS ----

async function runTriage(
  ctx: ServiceContext,
  item: WorkItem,
  maskedText: string,
  budgetMs: number,
): Promise<'ran' | 'deferred'> {
  let result: RunStepResult;
  // The app's notes, only for a pack that has a place for them; a pack without one reads as before.
  // Read again for every planning step, so a re-triage gets today's.
  const got: TriageNotes | NotesOff = ctx.pack.triageNotes === true ? await notesOf(ctx, item) : { off: 'no-place' };
  const notes = 'off' in got ? null : got;
  // Whether or not there are notes, what looks like their frame in the request or an answer is not ours.
  const request = ctx.pack.triageNotes === true ? neutraliseNoteFrames(maskedText) : maskedText;
  // GH-118: a long request gets the turns a structured-output retry needs; a short one as before.
  // The notes count too: a brief that says what they settle is longer, and may be refused once.
  const turns = triageTurnsFor(maskedText.length + (notes?.text.length ?? 0));
  try {
    result = await ctx.steps.runStep({
      kind: 'triage',
      workItemId: item.id,
      stdinText: ctx.pack.triageStdin(request, notes?.text),
      budgetMs,
      ...(turns !== STEP_LIMITS.triageTurns ? { triageTurns: turns } : {}),
    });
  } catch (e) {
    if (e instanceof StepDeferred && e.stepId === null) {
      // Review fixes S2, C3 (V7-10b requests §5b, §5c): the month (80% for an agent-raised item,
      // 100% for any), a month not loaded yet or the provider limit: nothing started, no step row;
      // the item stays `created` and a later tick triages it (plan 3.3 "others queue").
      ctx.log.info('intake.triage.deferred', { key: item.key, why: e.why });
      if (ctx.pack.triageNotes === true) waitAfterDeferral(ctx, item.id);
      return 'deferred';
    }
    if (e instanceof StepDeferred) {
      // The provider's answer stopped the step (a refused key, no upstream, its spend limit).
      ctx.log.warn('intake.triage.answer_stopped', { key: item.key, why: e.why });
      await fail(ctx, item, e.why === 'answer-budget' ? 'limit' : e.why === 'answer-queue' ? 'sandbox' : 'preflight');
      return 'ran';
    }
    if (e instanceof StartRefused) {
      ctx.log.warn('intake.triage.start-refused', { key: item.key, check: e.check });
      await fail(ctx, item, START_REFUSED_REASON[e.check]);
    } else {
      ctx.log.error('intake.triage.error', { key: item.key, error: e instanceof Error ? e.name : 'unknown' });
      await fail(ctx, item, 'sandbox');
    }
    return 'ran';
  }
  await logNotes(ctx, item, result.stepId, got);
  // AU-19: offered visuals are split off before the brief's strict validation (not offered: as before).
  const split = splitVisuals(result.result.structured, result.visualsOffered === true);
  // AU-16: so is an offered classification (`kind`, `risk`); not offered: nothing is split.
  const classified = splitClassification(split.rest, result.classificationOffered === true);
  // AU-20: an offered `explain` is split off the same way (not offered: as before).
  const ex = splitExplain(result.classificationOffered ? classified.rest : split.rest, result.explainOffered === true);
  const structured = result.explainOffered ? ex.rest : result.classificationOffered ? classified.rest : split.rest;
  const outcome = triageOutcome(
    result.visualsOffered || result.classificationOffered || result.explainOffered
      ? { ...result, result: { ...result.result, structured } }
      : result,
    ctx.mask,
  );
  if (outcome.kind === 'failed') {
    ctx.log.warn('intake.triage.failed', { key: item.key, reason: outcome.reason });
    await fail(ctx, item, outcome.reason);
    return 'ran';
  }
  if (outcome.kind === 'cancelled') {
    await moved(ctx, item, () =>
      ctx.store.moveItem(item.id, { from: 'created', to: 'cancelled', reason: 'killed', actor: 'service' }),
    );
    return 'ran';
  }
  if (outcome.assumptionsDropped > 0) {
    ctx.log.info('intake.triage.assumptions-trimmed', { key: item.key, dropped: outcome.assumptionsDropped });
  }
  const now = ctx.clock.now();
  // AU-16: the classification is stored on the body; the service's floor beside it. Issue #37: the
  // hash is the served body's (`briefSha256` leaves the classification out), as the doors recompute it.
  const draft = classifiedDraft(outcome.body, classified.classification, ctx.factory.current(), item.app);
  if (result.classificationOffered && classified.classification === null) {
    ctx.log.warn('intake.triage.unclassified', { key: item.key });
  }
  await moved(ctx, item, () =>
    ctx.store.insertDraftBrief({
      workItemId: item.id,
      body: draft.body,
      sha256: briefSha256(draft.body),
      expiresAt: new Date(now.getTime() + DRAFT_BRIEF_EXPIRY_DAYS * DAY_MS),
      actor: 'service',
      ...(draft.classified ? { classified: draft.classified } : {}),
    }),
  );
  ctx.log.info('intake.triage.drafted', { key: item.key, route: outcome.body.route });
  // AU-19: the brief is drafted; its visuals are an extra (checked, masked, stored; never fail it).
  if (result.visualsOffered && split.visuals !== null) {
    await recordVisuals(ctx, { item, stepId: result.stepId, stepKind: 'triage', raw: split.visuals });
  }
  // AU-20: the planned design's explainer (no refs before a pull request); never fails the brief.
  if (result.explainOffered && ex.explain !== null) {
    await recordExplain(ctx, { item, stepId: result.stepId, stepKind: 'triage', raw: ex.explain, pr: null });
  }
  return 'ran';
}

// ---- the app's notes ----
/**
 * After a planning step that did not start (the month, the provider's limit), the item waits this long
 * before its request is read again *(ours)*: each try asks the forge who may see the notes, and that
 * answer is never kept, so an attempt on every tick would spend the forge's allowance on nothing. Only
 * for a pack with a place for notes; with any other, a later tick tries again as before.
 */
export const NOTES_RETRY_MS = 60_000;
const deferrals = new WeakMap<object, Map<string, number>>();

function deferralsOf(ctx: Pick<ServiceContext, 'store'>): Map<string, number> {
  let m = deferrals.get(ctx.store);
  if (m === undefined) {
    m = new Map();
    deferrals.set(ctx.store, m);
  }
  return m;
}

/** Notes that `itemId` waits from now, and forgets every wait that is over: an item may be gone by then. */
function waitAfterDeferral(ctx: Pick<ServiceContext, 'store' | 'clock'>, itemId: string): void {
  const all = deferralsOf(ctx);
  const now = ctx.clock.now().getTime();
  for (const [id, at] of all) if (now - at >= NOTES_RETRY_MS) all.delete(id);
  all.set(itemId, now);
}

function waitsAfterDeferral(ctx: Pick<ServiceContext, 'pack' | 'store' | 'clock'>, itemId: string): boolean {
  if (ctx.pack.triageNotes !== true) return false;
  const at = deferralsOf(ctx).get(itemId);
  return at !== undefined && ctx.clock.now().getTime() - at < NOTES_RETRY_MS;
}

/**
 * The notes for `item`'s planning step, or null. A settled-decisions heading or rounds footer in a note
 * is taken apart as in the request (issue #69); never longer, so the notes stay within their room.
 */
async function notesOf(ctx: ServiceContext, item: WorkItem): Promise<TriageNotes | NotesOff> {
  const { redactor } = ctx;
  const redact = redactor
    ? async (text: string): Promise<string | null> => {
        const r = await redactTriageText(redactor, text);
        return r.ok ? r.text : null;
      }
    : null;
  const notes = await notesOrWhyNot(ctx, item, redact);
  if ('off' in notes) return notes;
  const text = neutraliseMarkers(notes.text);
  return { text, given: { ...notes.given, characters: text.length } };
}

/**
 * `notes.given`, once the step has run: the counts of what it got, or why it got none, so `status`
 * can say it. A failed write is a warning: the plan goes on.
 */
async function logNotes(
  ctx: ServiceContext,
  item: WorkItem,
  stepId: string,
  notes: TriageNotes | NotesOff,
): Promise<void> {
  try {
    await ctx.store.appendLog({
      event: 'notes.given',
      data: 'off' in notes ? { off: notes.off } : notes.given,
      workItemId: item.id,
      runId: null,
      stepId,
      decision: 'info',
      reason: null,
      actor: 'service',
    });
  } catch {
    ctx.log.warn('intake.triage.notes-unlogged', { key: item.key });
  }
}
// ---- end the app's notes ----

// ---- AU-16 ----
/**
 * The draft with its classification (unchanged when there is none), and the service's floor and
 * effective risk for `brief.classified`. Pure. The floor reads the masked brief text and the
 * policy's areas capped at full review; it only raises (`effectiveRisk`).
 */
export function classifiedDraft(
  body: DraftBrief,
  c: BriefClassification | null,
  config: Pick<EffectiveConfig, 'policy'> | null,
  app: string,
): {
  body: DraftBrief | ClassifiedDraft;
  classified: { floor: RiskLevel; risk: RiskLevel; classes: SensitiveClass[] } | null;
} {
  if (c === null) return { body, classified: null };
  const withC: ClassifiedDraft = { ...body, kind: c.kind, risk: c.risk };
  const r = effectiveRisk(withC, { areas: config?.policy.areas ?? [], app });
  return { body: withC, classified: { floor: r.floor, risk: r.risk ?? c.risk, classes: r.classes } };
}
// ---- end AU-16 ----

async function fail(ctx: ServiceContext, item: WorkItem, reason: RunReason): Promise<void> {
  await moved(ctx, item, () =>
    ctx.store.moveItem(item.id, { from: 'created', to: 'failed', reason, actor: 'service' }),
  );
}

/** The item may have moved meanwhile (e.g. cancelled): the store refused and wrote nothing. */
async function moved(ctx: ServiceContext, item: WorkItem, write: () => Promise<unknown>): Promise<void> {
  try {
    await write();
  } catch (e) {
    if (!(e instanceof StoreConflictError)) throw e;
    ctx.log.warn('intake.triage.item-moved', { key: item.key, code: e.code });
  }
}

// ---- AU-2 (plan-autonomy §3, §4.5; the owner's call for non-engineers, 2026-12-05): re-triage a
// `triaged` item with the requester's answer to the brief's open questions, appended to the
// tracker's text as data (the pack frames all of it as data, as any request). The draft becomes the
// item's next version (`insertDraftBrief` takes a `triaged` item). A redactor that cannot redact, or
// a month or limit that defers, starts nothing ('deferred'); an unreadable tracker 'unavailable'.
// A triage that fails leaves the item `triaged` with its earlier draft (the store refuses the
// `created → failed` move; logged as `item-moved`). ----
// Issue #63 (getrusty #36, #37: each answer brought back questions that re-confirmed the last
// ones): every answered round goes to triage, not only the newest answer. Each round is the
// draft's numbered questions and the requester's answer to them, oldest first, under one fixed
// heading the core triage skill names: they are settled, never asked again or re-confirmed. A fixed
// footer says how many rounds are used; at `QUESTION_ROUNDS_MAX` the skill turns any doubt that does
// not block into an assumption stated in the intent. All of it is data in the request (plan §4
// rule 5); the brief's shape, hash and accept binding are unchanged. The cap is the skill's: the
// service does not rewrite triage's output (the header of this file).
// Issue #69: the service's backstop. Once `QUESTION_ROUNDS_BACKSTOP` rounds are answered, a draft that
// still has questions is not asked on the issue: a person takes it (`updates.ts` posts a "needs
// you", `answers.ts` reads no more answers to it). The rounds are counted from the store (the
// item's runless drafts before it), never from the tracker's comments. And the request text, each
// answer and each question are cleared of anything that reads as the heading or the footer
// (`neutraliseMarkers`), so the only ones triage sees are the service's own.
/** The heading of the answered rounds appended to the request text (fixed; the triage skill names it). */
export const SETTLED_HEADING =
  "Settled decisions: the brief's earlier questions and the requester's answers, oldest first. Each answer is final.";
/** Question rounds before triage states its remaining doubts as assumptions *(ours, issue #63)*. */
export const QUESTION_ROUNDS_MAX = 2;
/**
 * Issue #69: answered rounds after which the service posts no more questions and hands the item to
 * a person *(ours)*: one round past the skill's cap.
 */
export const QUESTION_ROUNDS_BACKSTOP = QUESTION_ROUNDS_MAX + 1;
/** The request text kept at least, in UTF-16 units, however long the answered rounds *(ours)*. */
const REQUEST_FLOOR = Math.floor(TRIAGE_TEXT_MAX / 2);

/** One answered round: a draft's open questions (masked brief text) and the masked answer to them. */
export interface AnswerRound {
  questions: readonly string[];
  answer: string;
}

/**
 * Issue #69: the answered rounds before draft `version`. Pure. Each runless draft after the first
 * is a re-triage after an answer to the one before, so it is the number of runless drafts before it.
 */
export function roundsBefore(rows: readonly RunLogEntry[], version: number): number {
  return rows.filter(
    (r) =>
      r.event === 'brief.drafted' && r.runId === null && typeof r.data.version === 'number' && r.data.version < version,
  ).length;
}

/** Issue #69: draft `version` comes after the backstop: its questions are a person's, not the issue's. */
export function pastQuestionBackstop(rows: readonly RunLogEntry[], version: number): boolean {
  return roundsBefore(rows, version) >= QUESTION_ROUNDS_BACKSTOP;
}

/**
 * Issue #69: anything in text from outside (the request, an answer, a question) that reads as the
 * settled heading or the rounds footer, whatever its case or spacing, becomes a fixed marker. Pure.
 * Never longer than the text it replaces, so the length maths after it hold.
 */
export function neutraliseMarkers(text: string): string {
  return text
    .replace(/settled\s+decisions/giu, '[quoted heading]')
    .replace(/question\s+rounds\s+used(?:\s*:?\s*\d+\s+of\s+\d+\.?)?/giu, '[quoted count]');
}

/** The fixed footer: how many question rounds are used (the triage skill reads it). */
export function roundsUsedLine(used: number): string {
  return `Question rounds used: ${used} of ${QUESTION_ROUNDS_MAX}.`;
}

/**
 * The answered rounds as the text appended to the request, at most `max` units. Pure. Too long:
 * the oldest rounds are left out first (a fixed line says so); the newest round is always kept, its
 * answer cut to fit. The footer counts every round, left out or not.
 */
export function answersTail(rounds: readonly AnswerRound[], max: number): string {
  const foot = `\n---\n${roundsUsedLine(rounds.length)}`;
  // Issue #69: the heading and the footer are the service's only.
  const rs = rounds.map((r) => ({
    questions: r.questions.map(neutraliseMarkers),
    answer: neutraliseMarkers(r.answer),
  }));
  const render = (from: number, lastAnswer?: string): string => {
    const parts = rs.slice(from).map((r, i) => {
      const n = from + i + 1;
      const qs = r.questions.map((q, k) => `${k + 1}. ${q}`).join('\n');
      const answer = i === rs.length - from - 1 && lastAnswer !== undefined ? lastAnswer : r.answer;
      return `Round ${n} questions:\n${qs}\nRound ${n} answer:\n${answer}`;
    });
    const left =
      from === 0
        ? ''
        : from === 1
          ? '(Round 1 left out for length.)\n\n'
          : `(Rounds 1 to ${from} left out for length.)\n\n`;
    return `\n\n---\n${SETTLED_HEADING}\n${left}${parts.join('\n\n')}${foot}`;
  };
  const last = rs.length - 1;
  for (let from = 0; from < last; from++) {
    const t = render(from);
    if (t.length <= max) return t;
  }
  const t = render(Math.max(0, last));
  if (t.length <= max || last < 0) return t;
  const answer = rs[last]?.answer ?? '';
  return render(last, answer.slice(0, Math.max(0, answer.length - (t.length - max))));
}

/**
 * AU-2, issue #63: re-triage with every answered round (oldest first; the newest is the answer that
 * acts now). No round: 'unavailable', nothing starts.
 * GH-115 part 3: any `triaged` item, not only a tracker's: the request text is read as triage reads
 * it (`requestTextOf`: a tracker item's from the tracker, an agent item's from its stored `raised`
 * row). No text, or a text triage cannot take: 'unavailable', nothing starts. The markers are
 * neutralised and the backstop (issue #69) counted exactly as before.
 */
export async function retriageWithAnswer(
  ctx: ServiceContext,
  item: WorkItem,
  rounds: readonly AnswerRound[],
): Promise<'ran' | 'deferred' | 'unavailable'> {
  const config = ctx.factory.current();
  if (!config || item.state !== 'triaged' || rounds.length === 0) return 'unavailable';
  if (waitsAfterDeferral(ctx, item.id)) return 'deferred';
  const read = await requestTextOf(ctx, item);
  if (typeof read !== 'string') return 'unavailable';
  const request = neutraliseMarkers(read);
  const tail = answersTail(rounds, TRIAGE_TEXT_MAX - Math.min(request.length, REQUEST_FLOOR));
  const room = Math.max(0, TRIAGE_TEXT_MAX - tail.length);
  let text = `${request.length > room ? request.slice(0, room) : request}${tail}`.slice(0, TRIAGE_TEXT_MAX);
  if (ctx.redactor) {
    const r = await redactTriageText(ctx.redactor, text);
    if (!r.ok) return 'deferred';
    text = ctx.mask(r.text);
  }
  text = await withItemDesign(ctx, item, text); // NP-D3
  return runTriage(ctx, item, text, Math.min(TRIAGE_BUDGET_MS, config.runner.timeoutMinutes * 60_000));
}
// ---- end AU-2 ----

// ---- NP-D3 (new-product spec §2.2 "Steps"): triage reads the requester's design ----
/**
 * Triage's text with the item's design (`withTriageDesign`): before the answered rounds, after the
 * request, framed by fixed lines and bounded. Triage has no tool, so the design comes on stdin,
 * never as a file. Only while the `visual` pack is pinned. The store is read under the tracker item
 * queue (`serialItems`), so a request still storing its design (it is put right after the item row,
 * under that queue) has finished.
 */
async function withItemDesign(ctx: ServiceContext, item: WorkItem, text: string): Promise<string> {
  if (!ctx.factory.current()?.addOnPacks?.visual) return text;
  const design = await designForStep(ctx, item.id, { key: item.key }, (read) => serialItems(ctx.tracker, read));
  if (design === null) return text;
  ctx.log.info('intake.triage.design', { key: item.key });
  // Issue #69: a settled-decisions heading or rounds footer in the design is not ours either. The
  // head and styles go first (triage sees the page's content within its cap), then the neutralisers.
  return withTriageDesign(text, neutraliseMarkers(triageViewOf(design)), `\n\n---\n${SETTLED_HEADING}`);
}
// ---- end NP-D3 ----
