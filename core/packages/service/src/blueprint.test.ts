// plan-ofs §6.4, WP3: the table test that binds the fixed blueprint to the engine. The blueprint
// (`packs/core/ofs/blueprint.yaml` + `packs/security/ofs/blueprint.yaml`) describes the engine; it is
// never read by it. This file proves the description, without changing the engine:
//
// 1. The table. Every (stage, edge) and every gate of the committed fragments has exactly one row
//    here, in the fragment's order, and every row names the engine code that makes the transition
//    (text that occurs exactly once in the file; the PR checklist gives its line). Every `asf:` key is used.
// 2. Totality, as model-consistency checks. For the stages with conditional edges, the facts are
//    enumerated over the engine's own unions and decisions (`Route`, `SpecOutput['status']`,
//    `CiState['kind']`, `fixBudget` and `fixFits`, `conflictFixOn` and `conflictBudget`,
//    `ReviewAction['kind']`, `sameCriteria`). For each, a hand-written model of the engine's control
//    flow says where it goes, a hand-written reading of the keys says which hold, and the first edge
//    whose key holds must agree. This checks edge order and coverage against that model; it does not
//    run the engine, so an engine change is caught only by part 3 or by a pin. A row pinned only
//    (triage, spec, the entry stages) is not behaviour-coupled.
// 3. Observed transitions (real store, FakeForge, scripted steps: needs DATABASE_URL). The review
//    module's poller is driven through its public entry point (`pollReviews`), and every stage the
//    run passes through must be an edge of the blueprint; each scenario names the edge it proves.
//
// One rule is outside the edge lists (`ASF_RUN_ENDED`): a run that fails, is killed or expires
// ends from any stage. A stage that waits (CI pending, a gate open, a pause) makes no transition.
import { readFileSync } from 'node:fs';
import {
  mask,
  ROUTES,
  type Route,
  RUN_STEP_KINDS,
  type RunStepKind,
  type SpecOutput,
  TERMINAL_RUN_STATES,
} from '@asf/api';
import { ASF_PREDICATE_KEYS, ASF_PREDICATES, type AsfPredicate, blueprintUnion } from '@asf/factory';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { RunStepRequest } from './context.js';
import { conflictBudget, conflictFixOn } from './review/conflict.js';
import { reviewMergePath } from './review/merge-path.js';
import { newPollerMemory, type PollerMemory, pollReviews } from './review/poller.js';
import { type CiState, ciState, fixBudget, fixFits, type ReviewAction } from './review/rules.js';
import {
  effectiveConfig,
  type Harness,
  makeHarness,
  reviewBrief,
  STEP_REPORT,
  waitingRun,
} from './review/testing/context.js';
import { baseUrl, freshDatabase, type TestDb } from './review/testing/db.js';
import { sameCriteria } from './run/criteria.js';
import { resumePoint } from './run/worker.js';

// ---- the committed fragments ----

const PACKS = new URL('../../../../packs/', import.meta.url);
const SRC = new URL('./', import.meta.url);

type Edge = { stage: string; when: string };
type Stage = { worker: string; to: string | Edge[]; gates?: Record<string, { when?: string; outputs?: string }> };
type Blueprint = { worker: string; start: { to: string }; stages: Record<string, Stage> };

function fragment(pack: string): { pack: string; blueprint: unknown } {
  const text = readFileSync(new URL(`${pack}/ofs/blueprint.yaml`, PACKS), 'utf8');
  return { pack, blueprint: parse(text, { uniqueKeys: true }) };
}
const union = blueprintUnion([fragment('core'), fragment('security')]);
const BLUEPRINT = union.blueprint as unknown as Blueprint;

/** The ordered edges of a stage; a bare `to` is one unconditional edge (`when: null`). */
function edgesOf(stage: string): { to: string; when: AsfPredicate | null }[] {
  const s = BLUEPRINT.stages[stage];
  if (!s) throw new Error(`no stage ${stage}`);
  return typeof s.to === 'string'
    ? [{ to: s.to, when: null }]
    : s.to.map((e) => ({ to: e.stage, when: e.when as AsfPredicate }));
}

/** The engine's choice as the blueprint reads it: the first edge whose key holds (null: none does). */
function firstMatch(stage: string, holds: ReadonlySet<AsfPredicate>): string | null {
  for (const e of edgesOf(stage)) if (e.when === null || holds.has(e.when)) return e.to;
  return null;
}

// ---- 1. the table ----

/**
 * Engine code that makes a transition: a file under `service/src` and text it holds exactly once (the
 * PR checklist names the line; the pin follows the text, so an unrelated edit that moves it keeps it).
 */
type Pin = readonly [file: string, text: string];

interface EdgeRow {
  stage: string;
  to: string;
  when: AsfPredicate | null;
  pins: readonly Pin[];
  /** The test that proves it: a scenario title of part 3, or a totality block of part 2. */
  proof: string;
}

const P = {
  sequence: ['run/worker.ts', "if (c.route === 'spec' || c.route === 'program') {"],
  program: ['run/worker.ts', "if (c.route === 'program') {"],
  build: ['run/worker.ts', 'await this.buildStep(run, item, c);'],
  questions: ['run/worker.ts', "if (out.status === 'questions') {"],
  criteria: ['run/worker.ts', 'if (!sameCriteria(c.brief.body.acceptance, out.acceptance, ctx.mask)) {'],
  settled: ['run/worker.ts', 'if (!(await specDecided(this.ctx(), run))) {'],
  undoStep: ['run/worker.ts', 'if (c.brief.body.undo) {\n      await this.undoStep(run, item, c);'],
  toCi: ['run/worker.ts', 'private async toCi(runId: string): Promise<void> {'],
  resume: ['run/worker.ts', "if (last.kind === 'build' && route !== 'program' && route !== 'onboard') return 'ci';"],
  onboardStep: ['run/worker.ts', 'await this.onboardStep(run, item, c);'],
  expireDraft: ['intake/expiry.ts', "to: 'cancelled', reason: 'expired'"],
  expireWait: ['run/index.ts', 'const n = await expireParked(ctx);'],
  retriage: ['intake/adjust.ts', 'const r = await retriageWithAnswer(ctx, item, [entry.round]);'],
  standing: ['intake/auto-accept.ts', 'export async function standingAccepts(ctx: ServiceContext)'],
  parkAccept: ['run/worker.ts', 'await parkForAccept(ctx, run, c.brief, out.acceptance);'],
  answered: ['items/answers.ts', 'ran = await retriageWithAnswer(ctx, item, rounds);'],
  merged: ['review/poller.ts', "if (pr.state === 'merged') {"],
  closed: ['review/poller.ts', "if (pr.state === 'closed') {"],
  headMoved: ['review/poller.ts', 'if (pr.headSha !== run.headSha) {'],
  conflict: ['review/poller.ts', 'if (pr.mergeable === false && conflictFixOn(config.policy)) {'],
  conflictBudget: [
    'review/conflict.ts',
    'if (state.used >= conflictBudget(f.config.policy) || (await isUndoRun(ctx, run.id))) {',
  ],
  conflictBack: ['review/conflict.ts', 'await backToWaiting(null);'],
  red: ['review/poller.ts', "if (state.kind === 'red') {"],
  verify: ['review/poller.ts', 'await startVerify(ctx, f);'],
  toReview: [
    'review/verify.ts',
    'await q.updateRun(run.id, { tier: tier.tier, verifyIncomplete: null, budgetFromMs: null });',
  ],
  ownerFix: ['review/poller.ts', "if (action.kind === 'fix') {"],
  agentPhase: ['review/poller.ts', "if ((await reviewAgentPhase(notingApproval(ctx, f), f)) === 'wait') return;"],
  tryMerge: ['review/poller.ts', 'const outcome = await tryMerge(\n    ctx,\n    f,\n    (check) => {'],
  autoMerge: ['review/poller.ts', 'await tryAutoMerge(ctx, f, (key) => {'],
  noFixLeft: ['review/fix.ts', "if (budget.kind === 'shared' || f.cause === 'checks') return endWith('checks');"],
  followUp: ['review/fix.ts', 'if (budget.followUp) return handOver(ctx, f, seen);'],
  endReview: ['review/fix.ts', "return endWith('review');"],
  fixBack: [
    'review/fix.ts',
    "await ctx.store.moveRun(run.id, {\n      from: 'running',\n      to: 'waiting',\n      waitKind: 'ci',",
  ],
  undoFix: ['review/fix.ts', 'if ((await isUndoRun(ctx, run.id)) || !(await fitsBudget(ctx, run, budget, f.cause))) {'],
  agentOff: ['review/agent.ts', "if (!settings) return 'merge-check';"],
  agentFix: ['review/agent.ts', 'await startFix(ctx, {'],
  agentDone: ['review/agent.ts', 'if (blocked) needsOwner(ctx, run.id, pr.headSha, blocked);'],
  personRoute: ['review/merge-path.ts', "if (personRoute(item)) return { kind: 'person', why: 'never-auto' };"],
  lowestTier: ['review/merge-path.ts', "if (!isLowestTier(run)) return { kind: 'person', why: 'not-lowest-tier' };"],
  sre: ['run/executor.ts', "if (run.agent === 'core:sre') kitText = sreKitText(kitText, locked.pack);"],
  sreRun: ['events/poll.ts', "lane: 'maintenance',\n        agent: SRE_AGENT,"],
  session: ['session/tick.ts', 'result = await ctx.reviewer.reviewHead({'],
  ask: ['ask/index.ts', "const input: AnswerStepInput = { kind: 'ask'"],
  onboarding: ['review/onboarding.ts', 'export async function pollOnboarding('],
  curator: ['context/curator.ts', "const sw = curatorSwitch(lanesOf(config), ['schedule']);"],
  scan: ['run/executor.ts', 'const text = addOnKitText(locked.pack.kitText.scan, addOn.pack, run.agent);'],
} as const satisfies Record<string, Pin>;

const TOTAL = {
  triage: 'totality: triage over Route and the accept decision',
  spec: 'totality: spec over SpecOutput status and sameCriteria',
  verify: 'totality: verify over CiState, the fix budget and conflicts',
  review: "totality: review over the agent's round",
  merge: "totality: merge over the pull request, conflicts and the owner's review",
  entry: 'every stage is a step kind or a service phase',
} as const;

const EDGES: readonly EdgeRow[] = [
  // triage (the accept gate first; then the accepted brief's route picks the run's first step)
  { stage: 'triage', to: 'end', when: 'asf:declined', pins: [P.expireDraft], proof: TOTAL.triage },
  {
    stage: 'triage',
    to: 'triage',
    when: 'asf:change-requested',
    pins: [P.retriage, P.answered],
    proof: TOTAL.triage,
  },
  { stage: 'triage', to: 'spec', when: 'asf:route-spec-or-program', pins: [P.sequence], proof: TOTAL.triage },
  {
    stage: 'triage',
    to: 'build',
    when: 'asf:route-direct-or-brief',
    pins: [P.undoStep, P.build],
    proof: TOTAL.triage,
  },
  // spec
  { stage: 'spec', to: 'end', when: 'asf:declined', pins: [P.expireWait], proof: TOTAL.spec },
  { stage: 'spec', to: 'spec', when: 'asf:questions-asked', pins: [P.questions], proof: TOTAL.spec },
  { stage: 'spec', to: 'verify', when: 'asf:route-program', pins: [P.program], proof: TOTAL.spec },
  { stage: 'spec', to: 'build', when: 'asf:spec-settled', pins: [P.settled, P.build], proof: TOTAL.spec },
  // build: the published build waits for CI
  {
    stage: 'build',
    to: 'verify',
    when: null,
    pins: [P.toCi, P.resume],
    proof: 'build: a published build step waits for CI',
  },
  // verify: the CI wait and the verify step (poller order: the forge's PR state, conflict, CI, verify)
  {
    stage: 'verify',
    to: 'end',
    when: 'asf:pull-request-merged-or-closed',
    pins: [P.merged, P.closed],
    proof: 'verify: a pull request closed in the CI wait ends the run',
  },
  {
    stage: 'verify',
    to: 'event-conflict-fix',
    when: 'asf:event-run-conflict-steps-left',
    pins: [P.conflict, P.sre],
    proof: 'verify: a conflict in the CI wait of an event run starts its conflict fix',
  },
  {
    stage: 'verify',
    to: 'conflict-fix',
    when: 'asf:conflict-steps-left',
    pins: [P.conflict, P.conflictBudget],
    proof: 'verify: a conflict in the CI wait starts a conflict fix',
  },
  {
    stage: 'verify',
    to: 'event-fix',
    when: 'asf:event-run-checks-failed-fix-steps-left',
    pins: [P.red, P.sre],
    proof: 'verify: red checks of an event run start a fix with the sre card',
  },
  {
    stage: 'verify',
    to: 'fix',
    when: 'asf:checks-failed-fix-steps-left',
    pins: [P.red, P.undoFix],
    proof: 'verify: red checks start a fix step',
  },
  {
    stage: 'verify',
    to: 'end',
    when: 'asf:checks-failed-no-fix-steps-left',
    pins: [P.undoFix, P.noFixLeft],
    proof: 'verify: red checks with no fix step left fail the run',
  },
  {
    stage: 'verify',
    to: 'merge',
    when: 'asf:checks-passed',
    pins: [P.verify, P.toReview],
    proof: 'verify: green checks and a verify report lead to the merge wait',
  },
  // fix and conflict fix: their push waits for CI again
  { stage: 'fix', to: 'verify', when: null, pins: [P.fixBack], proof: 'verify: red checks start a fix step' },
  {
    stage: 'review',
    to: 'event-fix',
    when: 'asf:event-run-review-asked-fixes-fix-steps-left',
    pins: [P.agentFix, P.sre],
    proof: 'review: the review agent of an event run asks for changes: a fix with the sre card',
  },
  {
    stage: 'review',
    to: 'fix',
    when: 'asf:review-asked-fixes-fix-steps-left',
    pins: [P.agentFix],
    proof: 'review: the review agent asks for changes: a fix step',
  },
  {
    stage: 'review',
    to: 'merge',
    when: 'asf:review-done',
    pins: [P.agentDone],
    proof: 'review: the review agent approves: the run waits for its merge',
  },
  // merge: the review wait (poller order: merged, closed, head moved, conflict, the owner's review, the agent)
  {
    stage: 'merge',
    to: 'end',
    when: 'asf:pull-request-merged-or-closed',
    pins: [P.merged, P.closed],
    proof: 'merge: a pull request closed unmerged ends the run',
  },
  {
    stage: 'merge',
    to: 'verify',
    when: 'asf:head-moved',
    pins: [P.headMoved],
    proof: 'merge: someone else pushes the branch: back to the CI wait',
  },
  {
    stage: 'merge',
    to: 'event-conflict-fix',
    when: 'asf:event-run-conflict-steps-left',
    pins: [P.conflict, P.sre],
    proof: 'merge: a conflict in the review wait of an event run starts its conflict fix',
  },
  {
    stage: 'merge',
    to: 'conflict-fix',
    when: 'asf:conflict-steps-left',
    pins: [P.conflict, P.conflictBudget],
    proof: 'merge: a conflict in the review wait starts a conflict fix',
  },
  {
    stage: 'merge',
    to: 'event-fix',
    when: 'asf:event-run-change-requested-fix-steps-left',
    pins: [P.ownerFix, P.sre],
    proof: 'merge: the owner requests changes on an event run: a fix with the sre card',
  },
  {
    stage: 'merge',
    to: 'fix',
    when: 'asf:change-requested-fix-steps-left',
    pins: [P.ownerFix, P.undoFix],
    proof: 'merge: the owner requests changes: a fix step',
  },
  {
    stage: 'merge',
    to: 'end',
    when: 'asf:change-requested-no-fix-steps-left',
    pins: [P.undoFix, P.endReview, P.followUp],
    proof: 'merge: the owner requests changes with no fix step left: the run ends',
  },
  {
    stage: 'merge',
    to: 'review',
    when: 'asf:review-agent-on',
    pins: [P.agentPhase, P.agentOff],
    proof: 'merge: with the review agent on, the agent reviews the head before any merge',
  },
  {
    stage: 'merge',
    to: 'end',
    when: 'asf:service-merged',
    pins: [P.tryMerge, P.autoMerge],
    proof: "merge: the owner's approval merges the pull request",
  },
  {
    stage: 'conflict-fix',
    to: 'verify',
    when: null,
    pins: [P.conflictBack],
    proof: 'verify: a conflict in the CI wait starts a conflict fix',
  },
  {
    stage: 'event-fix',
    to: 'verify',
    when: null,
    pins: [P.fixBack, P.sre],
    proof: 'verify: red checks of an event run start a fix with the sre card',
  },
  {
    stage: 'event-conflict-fix',
    to: 'verify',
    when: null,
    pins: [P.conflictBack, P.sre],
    proof: 'verify: a conflict in the CI wait of an event run starts its conflict fix',
  },
  // entry stages
  {
    stage: 'event-build',
    to: 'verify',
    when: null,
    pins: [P.sreRun, P.toCi, P.sre],
    proof: 'build: a published build step waits for CI',
  },
  { stage: 'session', to: 'end', when: null, pins: [P.session], proof: TOTAL.entry },
  { stage: 'ask', to: 'end', when: null, pins: [P.ask], proof: TOTAL.entry },
  { stage: 'onboard', to: 'end', when: null, pins: [P.onboardStep, P.onboarding], proof: TOTAL.entry },
  { stage: 'context-review', to: 'end', when: null, pins: [P.curator], proof: TOTAL.entry },
  { stage: 'scan-scanner', to: 'end', when: null, pins: [P.scan], proof: TOTAL.entry },
  { stage: 'scan-log-triage', to: 'end', when: null, pins: [P.scan], proof: TOTAL.entry },
  { stage: 'scan-script-triage', to: 'end', when: null, pins: [P.scan], proof: TOTAL.entry },
];

interface GateRow {
  stage: string;
  gate: string;
  when: AsfPredicate;
  pins: readonly Pin[];
  /** Each output token the gate's `outputs` names, and the edge key it leads to (§6.4 totality). */
  tokens: Readonly<Record<string, AsfPredicate>>;
}

const GATES: readonly GateRow[] = [
  {
    stage: 'triage',
    gate: 'accept',
    when: 'asf:no-standing-accept-rule',
    pins: [P.standing],
    tokens: {
      accepted: 'asf:route-direct-or-brief',
      declined: 'asf:declined',
      'a change request': 'asf:change-requested',
    },
  },
  {
    stage: 'spec',
    gate: 'accept-spec',
    when: 'asf:criteria-changed',
    pins: [P.criteria, P.parkAccept],
    tokens: { accepted: 'asf:spec-settled', declined: 'asf:declined' },
  },
  {
    stage: 'merge',
    gate: 'approve-merge',
    when: 'asf:merge-tier-needs-human',
    pins: [P.personRoute, P.lowestTier],
    tokens: { approved: 'asf:service-merged', 'a change request': 'asf:change-requested-fix-steps-left' },
  },
];

/**
 * What each stage is in the engine: a step kind (`RunStepKind`), or a named service phase. Every
 * kind is listed (a new kind fails to compile here); `undo` has no stage yet (owner question in the
 * WP3 pull request: it is the service's own step, with no agent).
 */
const STAGES_OF_KIND = {
  triage: ['triage'],
  spec: ['spec'],
  build: ['build', 'event-build'],
  fix: ['fix', 'conflict-fix', 'event-fix', 'event-conflict-fix'],
  // `session`: the session lane's run-less verify step; `review`: the review agent, a verify-kind step.
  verify: ['verify', 'review', 'session'],
  onboard: ['onboard'],
  ask: ['ask'],
  scan: ['scan-scanner', 'scan-log-triage', 'scan-script-triage'],
  // The curator's scan is a service phase until its LLM step is wired (compose: []).
  'context-review': ['context-review'],
  undo: [],
} as const satisfies Record<RunStepKind, readonly string[]>;
/** Stages that are a service phase, not a model step: the review wait and merge. */
const SERVICE_PHASES = ['merge'] as const;

/** The titles of part 3's scenarios: an edge row's `proof` names one of them or a totality block. */
const SCENARIOS = new Set<string>([
  'verify: red checks start a fix step',
  'verify: red checks of an event run start a fix with the sre card',
  'verify: red checks with no fix step left fail the run',
  'verify: green checks and a verify report lead to the merge wait',
  'merge: with the review agent on, the agent reviews the head before any merge',
  'merge: a pull request closed unmerged ends the run',
  'verify: a pull request closed in the CI wait ends the run',
  'verify: a pull request the owner merges by hand in the CI wait ends the run',
  'verify: a conflict in the CI wait starts a conflict fix',
  'verify: a conflict in the CI wait of an event run starts its conflict fix',
  'review: the review agent asks for changes: a fix step',
  'review: the review agent of an event run asks for changes: a fix with the sre card',
  'review: the review agent approves: the run waits for its merge',
  "merge: the owner's approval merges the pull request",
  'merge: someone else pushes the branch: back to the CI wait',
  'merge: a conflict in the review wait starts a conflict fix',
  'merge: a conflict in the review wait of an event run starts its conflict fix',
  'merge: the owner requests changes: a fix step',
  'merge: the owner requests changes on an event run: a fix with the sre card',
  'merge: the owner requests changes with no fix step left: the run ends',
  'build: a published build step waits for CI',
]);

describe('plan-ofs §6.4: the blueprint table', () => {
  it('the fragments union without a diagnostic', () => {
    expect(union.diagnostics).toEqual([]);
  });

  it('every edge of every stage has exactly one row, in the fragment order', () => {
    for (const stage of Object.keys(BLUEPRINT.stages)) {
      const rows = EDGES.filter((r) => r.stage === stage).map((r) => ({ to: r.to, when: r.when }));
      expect(rows, stage).toEqual(edgesOf(stage));
    }
    for (const r of EDGES) expect(Object.keys(BLUEPRINT.stages)).toContain(r.stage);
  });

  it('every gate has exactly one row, and every output token leads to an edge of its stage', () => {
    const gates = Object.entries(BLUEPRINT.stages).flatMap(([stage, s]) =>
      Object.entries(s.gates ?? {}).map(([gate, g]) => ({ stage, gate, when: g.when, outputs: g.outputs ?? '' })),
    );
    expect(gates.map(({ stage, gate, when }) => ({ stage, gate, when }))).toEqual(
      GATES.map(({ stage, gate, when }) => ({ stage, gate, when })),
    );
    for (const g of GATES) {
      const outputs = gates.find((x) => x.stage === g.stage && x.gate === g.gate)?.outputs ?? '';
      for (const [token, key] of Object.entries(g.tokens)) {
        expect(outputs, `${g.stage}.${g.gate}`).toContain(token);
        expect(edgesOf(g.stage).map((e) => e.when)).toContain(key);
      }
    }
  });

  it('every asf: key is used by an edge or a gate, and every when is a key', () => {
    const used = new Set<string>([...EDGES.flatMap((r) => (r.when ? [r.when] : [])), ...GATES.map((g) => g.when)]);
    expect([...used].sort()).toEqual([...ASF_PREDICATE_KEYS].sort());
    for (const key of used) expect(ASF_PREDICATES[key as AsfPredicate]).toBeTruthy();
  });

  it('every pin is in its file exactly once (the engine changed there: update the row and the PR checklist)', () => {
    for (const r of [...EDGES, ...GATES]) {
      for (const [file, text] of r.pins) {
        const source = readFileSync(new URL(file, SRC), 'utf8');
        expect(source.split(text).length - 1, `${file}: ${text}`).toBe(1);
      }
    }
  });

  it('every row names the test that proves it', () => {
    const totals = new Set<string>(Object.values(TOTAL));
    for (const r of EDGES) {
      expect(SCENARIOS.has(r.proof) || totals.has(r.proof), `${r.stage} → ${r.to}: ${r.proof}`).toBe(true);
    }
  });

  it(TOTAL.entry, () => {
    const named = Object.values(STAGES_OF_KIND).flat() as string[];
    const all = [...named, ...SERVICE_PHASES];
    expect([...new Set(all)].sort()).toEqual(Object.keys(BLUEPRINT.stages).sort());
    expect(new Set(all).size).toBe(all.length);
    expect(Object.keys(STAGES_OF_KIND).sort()).toEqual([...RUN_STEP_KINDS].sort());
    // Entry stages: no edge leads into them, and each ends at `end` or joins the CI wait.
    const into = new Set(Object.keys(BLUEPRINT.stages).flatMap((s) => edgesOf(s).map((e) => e.to)));
    for (const s of ['event-build', 'session', 'ask', 'onboard', 'context-review', ...STAGES_OF_KIND.scan]) {
      expect(into.has(s), s).toBe(false);
    }
  });
});

// ---- 2. totality ----

/** Every non-empty subset is not needed: each block enumerates the engine's own facts. */
function check(stage: string, cases: { facts: string; holds: AsfPredicate[]; engine: string | null }[]): void {
  for (const c of cases) {
    expect(firstMatch(stage, new Set(c.holds)), `${stage}: ${c.facts}`).toBe(c.engine);
  }
}

describe('plan-ofs §6.4: totality (each edge list covers the engine outcomes, in its order)', () => {
  it(TOTAL.triage, () => {
    // After the accept gate, the accepted brief picks the run's first step (worker.ts `sequence`).
    const firstStep = {
      direct: 'build',
      brief: 'build',
      spec: 'spec',
      program: 'spec',
    } as const satisfies Record<Route, 'build' | 'spec'>;
    expect(Object.keys(firstStep).sort()).toEqual([...ROUTES].sort());
    const cases = ROUTES.map((route) => ({
      facts: `accepted, route ${route}`,
      holds: [
        route === 'spec' || route === 'program' ? 'asf:route-spec-or-program' : 'asf:route-direct-or-brief',
      ] as AsfPredicate[],
      engine: firstStep[route] as string | null,
    }));
    check('triage', [
      ...cases,
      // A decline outranks a route: a cancelled or expired draft runs nothing.
      { facts: 'declined', holds: ['asf:declined', 'asf:route-direct-or-brief'], engine: 'end' },
      { facts: 'adjusted with a note', holds: ['asf:change-requested', 'asf:route-spec-or-program'], engine: 'triage' },
      // The gap (owner question 7): an accepted undo brief (route direct) runs the `undo` step,
      // which has no stage. No drawn key holds for it, so the blueprint leads nowhere.
      { facts: 'accepted undo brief (route direct)', holds: [], engine: null },
    ]);
  });

  it(TOTAL.spec, () => {
    const outcome = {
      questions: 'spec',
      spec: 'decided by the criteria',
    } as const satisfies Record<SpecOutput['status'], string>;
    expect(Object.keys(outcome).sort()).toEqual(['questions', 'spec']);
    const accepted = ['export --json prints valid JSON'];
    const unchanged = sameCriteria(accepted, ['export --json prints valid JSON'], mask);
    const changed = !sameCriteria(accepted, ['export --json prints valid YAML'], mask);
    expect([unchanged, changed]).toEqual([true, true]);
    const cases: { facts: string; holds: AsfPredicate[]; engine: string | null }[] = [
      { facts: 'questions', holds: ['asf:questions-asked'], engine: 'spec' },
      // Criteria unchanged, or the changed version accepted at the gate: settled.
      ...(['spec', 'program'] as const).flatMap((route) => [
        {
          facts: `spec written, criteria unchanged, route ${route}`,
          holds:
            route === 'program'
              ? (['asf:route-program', 'asf:spec-settled'] as AsfPredicate[])
              : ['asf:spec-settled' as AsfPredicate],
          engine: route === 'program' ? 'verify' : 'build',
        },
      ]),
      { facts: 'changed criteria declined (the accept wait expired)', holds: ['asf:declined'], engine: 'end' },
    ];
    check('spec', cases);
  });

  it(TOTAL.verify, () => {
    const ciKinds = {
      pending: 'wait',
      none: 'passed once the grace time is over',
      green: 'passed',
      red: 'failed',
    } as const satisfies Record<CiState['kind'], string>;
    const checksOf: Record<keyof typeof ciKinds, { name: string; status: 'pending' | 'success' | 'failure' }[]> = {
      pending: [{ name: 'ci/test', status: 'pending' }],
      none: [],
      green: [{ name: 'ci/test', status: 'success' }],
      red: [{ name: 'ci/test', status: 'failure' }],
    };
    const policies = [
      {},
      { fixSteps: 0 },
      { fixSteps: 1 },
      { conflictSteps: 0 },
      { conflictSteps: 1 },
      { autopilot: {} },
    ];
    // An undo run is the service's own (never an event run): no agent writes on its pull request.
    const runs = [
      { sre: false, undo: false },
      { sre: true, undo: false },
      { sre: false, undo: true },
    ];
    let n = 0;
    for (const policy of policies as Parameters<typeof conflictFixOn>[0][]) {
      const budget = fixBudget(policy);
      for (const [ci, checks] of Object.entries(checksOf)) {
        const kind = ciState(checks).kind;
        expect(kind).toBe(ci);
        for (const fixSteps of [0, 1, 2])
          for (const pr of ['open', 'merged', 'closed'] as const)
            for (const conflicting of [false, true])
              for (const used of [0, 1])
                for (const { sre, undo } of runs) {
                  // The engine: poller.ts `pollRun` (the forge's state, then a conflict) and `ciPhase`;
                  // conflict.ts `conflictPhase` (budget or undo: a person); fix.ts `startFix` (undo: no fix).
                  const fits = !undo && fixFits(budget, 'checks', fixSteps, { checks: fixSteps, review: 0 });
                  const held = pr === 'open' && conflicting && conflictFixOn(policy);
                  const left = !undo && used < conflictBudget(policy);
                  const passed = kind === 'green' || kind === 'none';
                  const engine =
                    pr !== 'open'
                      ? 'end'
                      : held
                        ? left
                          ? sre
                            ? 'event-conflict-fix'
                            : 'conflict-fix'
                          : null
                        : kind === 'pending'
                          ? null
                          : kind === 'red'
                            ? fits
                              ? sre
                                ? 'event-fix'
                                : 'fix'
                              : 'end'
                            : 'merge';
                  const holds: AsfPredicate[] = [];
                  if (pr !== 'open') holds.push('asf:pull-request-merged-or-closed');
                  const open = pr === 'open' && !held;
                  if (held && left) holds.push('asf:conflict-steps-left');
                  if (held && left && sre) holds.push('asf:event-run-conflict-steps-left');
                  if (open && kind === 'red' && fits) holds.push('asf:checks-failed-fix-steps-left');
                  if (open && kind === 'red' && fits && sre) holds.push('asf:event-run-checks-failed-fix-steps-left');
                  if (open && kind === 'red' && !fits) holds.push('asf:checks-failed-no-fix-steps-left');
                  if (open && passed) holds.push('asf:checks-passed');
                  const facts = JSON.stringify({ policy, ci, fixSteps, pr, conflicting, used, sre, undo });
                  check('verify', [{ facts, holds, engine }]);
                  n += 1;
                }
      }
    }
    expect(n).toBeGreaterThan(2000);
  });

  it(TOTAL.review, () => {
    // agent.ts `planRound` and `finish`: one round per run, within the review budget; an undo run
    // starts no fix (fix.ts `startFix`), so the agent's request holds the merge.
    for (const findings of [false, true])
      for (const open of [false, true])
        for (const used of [false, true])
          for (const budgetLeft of [false, true])
            for (const ownerApproved of [false, true])
              for (const { sre, undo } of [
                { sre: false, undo: false },
                { sre: true, undo: false },
                { sre: false, undo: true },
              ]) {
                const fits = budgetLeft && !undo;
                const fix = (findings || open) && !used && fits && !(!findings && ownerApproved);
                const engine = fix ? (sre ? 'event-fix' : 'fix') : 'merge';
                const holds: AsfPredicate[] = ['asf:review-done'];
                if (fix) holds.push('asf:review-asked-fixes-fix-steps-left');
                if (fix && sre) holds.push('asf:event-run-review-asked-fixes-fix-steps-left');
                const facts = JSON.stringify({ findings, open, used, budgetLeft, ownerApproved, sre, undo });
                check('review', [{ facts, holds, engine }]);
              }
  });

  it(TOTAL.merge, () => {
    // poller.ts `pollRun` and `reviewPhase`; fix.ts `startFix`; agent.ts `reviewAgentPhase`. The
    // owner's latest review, as `reviewAction` reads it (a new kind fails to compile here).
    const owner = {
      fix: 'a fix, or the end',
      merge: 'the service merges, or it waits',
      none: 'the agent, auto-merge, or it waits',
    } as const satisfies Record<ReviewAction['kind'], string>;
    type OwnerKind = keyof typeof owner;
    for (const pr of ['open', 'merged', 'closed'] as const)
      for (const headMoved of [false, true])
        for (const held of [false, true])
          for (const left of [false, true])
            for (const o of Object.keys(owner) as OwnerKind[])
              for (const budgetLeft of [false, true])
                for (const merges of [false, true])
                  for (const { sre, undo } of [
                    { sre: false, undo: false },
                    { sre: true, undo: false },
                    { sre: false, undo: true },
                  ])
                    for (const agentWaits of [false, true]) {
                      const fits = budgetLeft && !undo;
                      const steps = left && !undo;
                      // The agent runs only with no owner decision: on, for this route, and not yet on this head.
                      const agent = o === 'none' && agentWaits;
                      const engine =
                        pr !== 'open'
                          ? 'end'
                          : headMoved
                            ? 'verify'
                            : held
                              ? steps
                                ? sre
                                  ? 'event-conflict-fix'
                                  : 'conflict-fix'
                                : null
                              : o === 'fix'
                                ? fits
                                  ? sre
                                    ? 'event-fix'
                                    : 'fix'
                                  : 'end'
                                : agent
                                  ? 'review'
                                  : merges
                                    ? 'end'
                                    : null;
                      const holds: AsfPredicate[] = [];
                      const live = pr === 'open' && !headMoved;
                      if (pr !== 'open') holds.push('asf:pull-request-merged-or-closed');
                      if (pr === 'open' && headMoved) holds.push('asf:head-moved');
                      if (live && held && steps) {
                        holds.push('asf:conflict-steps-left');
                        if (sre) holds.push('asf:event-run-conflict-steps-left');
                      }
                      if (live && !held && o === 'fix') {
                        holds.push(
                          fits ? 'asf:change-requested-fix-steps-left' : 'asf:change-requested-no-fix-steps-left',
                        );
                        if (fits && sre) holds.push('asf:event-run-change-requested-fix-steps-left');
                      }
                      if (live && !held && agent) holds.push('asf:review-agent-on');
                      if (live && !held && o !== 'fix' && !agent && merges) holds.push('asf:service-merged');
                      const facts = JSON.stringify({
                        pr,
                        headMoved,
                        held,
                        left,
                        o,
                        budgetLeft,
                        merges,
                        sre,
                        undo,
                        agentWaits,
                      });
                      check('merge', [{ facts, holds, engine }]);
                    }
  });
});

// ---- 3. observed transitions ----

const d = baseUrl ? describe : describe.skip;

const SRE = 'core:sre';
const HIGH = {
  verdict: 'request-changes',
  summary: 'The flag prints YAML.',
  findings: [{ severity: 'high', file: 'src/export.ts', line: 1, title: 'wrong format', detail: '' }],
};
const APPROVE = { verdict: 'approve', summary: 'Reads well.', findings: [] };

d('plan-ofs §6.4: observed engine transitions (real store, FakeForge)', () => {
  let db: TestDb;
  let h: Harness;
  let mem: PollerMemory;
  const tick = () => pollReviews(h.ctx, mem, { noChecksGraceMs: 60_000 });

  beforeAll(async () => {
    db = await freshDatabase('blueprint');
  });
  afterAll(async () => {
    await db?.drop();
  });
  beforeEach(async () => {
    h = await makeHarness(db.store);
    mem = newPollerMemory();
  });
  afterEach(async () => {
    for (const r of await db.store.listRuns({ states: ['waiting', 'running', 'queued'] })) {
      await h.control.kill(r.id, 'killed', 'service').catch(() => undefined);
    }
    await h.forge.cleanup();
  });

  function setPolicy(over: Parameters<typeof effectiveConfig>[2]) {
    const current = h.config.current;
    if (!current) throw new Error('no config');
    h.config.current = effectiveConfig(h.repo, current.commit, over);
  }

  /**
   * The stage a run waits in, read from the engine's own state: the CI wait is `verify`, the review
   * wait `merge` (the review agent is a step the engine starts from it).
   */
  async function stageNow(runId: string): Promise<string> {
    const run = await db.store.getRun(runId);
    if (!run) throw new Error('no run');
    if (TERMINAL_RUN_STATES.includes(run.state)) return 'end';
    if (run.state === 'waiting' && run.waitKind === 'ci') return 'verify';
    if (run.state === 'waiting' && run.waitKind === 'review') return 'merge';
    return `${run.state}/${run.waitKind ?? '-'}`;
  }

  /** The stage of a step the engine started: its kind, the conflict input, the run's agent (executor.ts:513). */
  function stageOfStep(call: RunStepRequest, agent: string): string {
    const event = agent === SRE ? 'event-' : '';
    if (call.kind === 'fix') {
      const conflict = (call.input as { conflict?: unknown } | undefined)?.conflict !== undefined;
      return `${event}${conflict ? 'conflict-fix' : 'fix'}`;
    }
    if (call.kind === 'verify') return call.reviewAgent === true ? 'review' : 'verify';
    return call.kind;
  }

  /** One tick, as the stages the run went through: each step the engine started, then where it waits. */
  async function observe(runId: string): Promise<string[]> {
    const run = await db.store.getRun(runId);
    if (!run) throw new Error('no run');
    const path = [await stageNow(runId)];
    const before = h.steps.calls.length;
    await tick();
    for (const call of h.steps.calls.slice(before)) path.push(stageOfStep(call, run.agent));
    path.push(await stageNow(runId));
    const moves = path.filter((s, i) => i === 0 || s !== path[i - 1]);
    // Every move the engine made is an edge of the blueprint.
    for (let i = 1; i < moves.length; i++) {
      const from = moves[i - 1] as string;
      expect(
        edgesOf(from).map((e) => e.to),
        `${moves.join(' → ')}`,
      ).toContain(moves[i]);
    }
    return moves;
  }

  /** The target of the edge `(stage, when)`; the scenario must observe it. */
  function edge(stage: string, when: AsfPredicate | null): string {
    const e = edgesOf(stage).find((x) => x.when === when);
    if (!e) throw new Error(`no edge ${stage} ${when}`);
    return e.to;
  }

  async function asEvent(runId: string): Promise<void> {
    await db.sql(`UPDATE runs SET agent = '${SRE}', lane = 'maintenance' WHERE id = '${runId}'`);
  }
  const red = (head: string) => h.forge.setCheck(h.repo, head, 'ci/test', 'failure');
  const green = (head: string) => h.forge.setCheck(h.repo, head, 'ci/test', 'success');

  /** A run in the review wait after a passing verify (CI green). */
  async function inReview(event = false) {
    const w = await waitingRun(h);
    if (event) await asEvent(w.run.id);
    await green(w.run.headSha as string);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    const run = await db.store.getRun(w.run.id);
    expect(run?.waitKind).toBe('review');
    return { ...w, run: run ?? w.run };
  }

  /** Moves the base so the run's pull request conflicts with it. */
  let bases = 2;
  async function conflictWithBase(prNumber: number) {
    bases += 1;
    const main = await h.forge.defaultBranch(h.repo);
    await h.forge.pushAs(h.repo, main.name, {
      authorId: h.forge.owner.id,
      files: { 'src/export.ts': `export const x = ${bases};\n` },
    });
    expect((await h.forge.getPR(h.repo, prNumber)).mergeable).toBe(false);
  }

  const fixScript = () => h.steps.push({ edit: true, result: { structured: STEP_REPORT } });

  for (const event of [false, true]) {
    const title = event
      ? 'verify: red checks of an event run start a fix with the sre card'
      : 'verify: red checks start a fix step';
    it(title, async () => {
      const { run } = await waitingRun(h);
      if (event) await asEvent(run.id);
      await red(run.headSha as string);
      fixScript();
      const fix = edge(
        'verify',
        event ? 'asf:event-run-checks-failed-fix-steps-left' : 'asf:checks-failed-fix-steps-left',
      );
      expect(await observe(run.id)).toEqual(['verify', fix, edge(fix, null)]);
    });
  }

  it('verify: red checks with no fix step left fail the run', async () => {
    setPolicy({ fixSteps: 0 });
    const { run } = await waitingRun(h);
    await red(run.headSha as string);
    expect(await observe(run.id)).toEqual(['verify', edge('verify', 'asf:checks-failed-no-fix-steps-left')]);
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'checks' });
  });

  it('verify: green checks and a verify report lead to the merge wait', async () => {
    const { run } = await waitingRun(h);
    await green(run.headSha as string);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    expect(await observe(run.id)).toEqual(['verify', edge('verify', 'asf:checks-passed')]);
    // The merge gate holds: the service may not merge this head by itself (auto-merge off).
    const item = await db.store.getWorkItem(run.workItemId);
    const now = await db.store.getRun(run.id);
    if (!item || !now) throw new Error('gone');
    expect((await reviewMergePath(h.ctx, { config: h.config.current, item, run: now })).kind).toBe('person');
  });

  it('merge: with the review agent on, the agent reviews the head before any merge', async () => {
    setPolicy({ reviewAgent: { fixOn: ['high', 'medium'] } });
    const { run } = await waitingRun(h);
    await green(run.headSha as string);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    expect(await observe(run.id)).toEqual(['verify', edge('verify', 'asf:checks-passed')]);
    h.steps.push({ result: { structured: APPROVE } });
    expect(await observe(run.id)).toEqual(['merge', edge('merge', 'asf:review-agent-on'), 'merge']);
  });

  // The owner's review, a closed pull request and a moved head come before the agent (poller order):
  // with the agent on and the head not reviewed by it, none of them runs it.
  const before = {
    'the owner approves': ['merge', 'end'],
    'the pull request is closed': ['merge', 'end'],
    'someone pushes the branch': ['merge', 'verify'],
  } as const;
  for (const [what, path] of Object.entries(before)) {
    it(`merge: with the review agent on, ${what} before the agent runs`, async () => {
      setPolicy({ reviewAgent: { fixOn: ['high', 'medium'] } });
      const { run } = await inReview();
      if (what === 'the owner approves') {
        h.forge.addReview(h.repo, run.prNumber as number, {
          authorId: h.forge.owner.id,
          state: 'approved',
          commitSha: run.headSha as string,
        });
      } else if (what === 'the pull request is closed') {
        await h.forge.closePr(h.repo, run.prNumber as number);
      } else {
        await h.forge.pushAs(h.repo, run.branch, { authorId: h.forge.owner.id, files: { 'src/other.ts': 'x\n' } });
      }
      const calls = h.steps.calls.length;
      expect(await observe(run.id)).toEqual(path);
      expect(h.steps.calls.slice(calls).filter((c) => c.reviewAgent === true)).toEqual([]);
    });
  }

  for (const event of [false, true]) {
    const title = event
      ? 'verify: a conflict in the CI wait of an event run starts its conflict fix'
      : 'verify: a conflict in the CI wait starts a conflict fix';
    it(title, async () => {
      setPolicy({ conflictSteps: 1 });
      const { run, pr } = await waitingRun(h);
      if (event) await asEvent(run.id);
      await conflictWithBase(pr.number);
      fixScript();
      const to = edge('verify', event ? 'asf:event-run-conflict-steps-left' : 'asf:conflict-steps-left');
      expect(await observe(run.id)).toEqual(['verify', to, edge(to, null)]);
    });
  }

  for (const event of [false, true]) {
    const title = event
      ? 'review: the review agent of an event run asks for changes: a fix with the sre card'
      : 'review: the review agent asks for changes: a fix step';
    it(title, async () => {
      setPolicy({ reviewAgent: { fixOn: ['high', 'medium'] } });
      const { run } = await inReview(event);
      h.steps.push({ result: { structured: HIGH } });
      fixScript();
      const to = edge(
        'review',
        event ? 'asf:event-run-review-asked-fixes-fix-steps-left' : 'asf:review-asked-fixes-fix-steps-left',
      );
      expect(await observe(run.id)).toEqual(['merge', 'review', to, edge(to, null)]);
    });
  }

  it('review: the review agent approves: the run waits for its merge', async () => {
    setPolicy({ reviewAgent: { fixOn: ['high', 'medium'] } });
    const { run } = await inReview();
    h.steps.push({ result: { structured: APPROVE } });
    expect(await observe(run.id)).toEqual(['merge', 'review', edge('review', 'asf:review-done')]);
  });

  it("merge: the owner's approval merges the pull request", async () => {
    const { run } = await inReview();
    expect(await stageNow(run.id)).toBe('merge');
    h.forge.addReview(h.repo, run.prNumber as number, {
      authorId: h.forge.owner.id,
      state: 'approved',
      commitSha: run.headSha as string,
    });
    expect(await observe(run.id)).toEqual(['merge', edge('merge', 'asf:service-merged')]);
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
    expect(h.forge.ownerMerges).toEqual([]);
  });

  it('verify: a pull request closed in the CI wait ends the run', async () => {
    const { run } = await waitingRun(h);
    await red(run.headSha as string);
    await h.forge.closePr(h.repo, run.prNumber as number);
    expect(await observe(run.id)).toEqual(['verify', edge('verify', 'asf:pull-request-merged-or-closed')]);
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'closed' });
    expect(h.steps.calls).toEqual([]);
  });

  it('verify: a pull request the owner merges by hand in the CI wait ends the run', async () => {
    const { run } = await waitingRun(h);
    await red(run.headSha as string);
    // The ruleset still asks for an approval: the owner approves, then merges by hand on the forge.
    h.forge.addReview(h.repo, run.prNumber as number, {
      authorId: h.forge.owner.id,
      state: 'approved',
      commitSha: run.headSha as string,
      body: '',
    });
    await h.forge.mergeByOwner(h.repo, run.prNumber as number, run.headSha as string, 'by hand');
    expect(await observe(run.id)).toEqual(['verify', edge('verify', 'asf:pull-request-merged-or-closed')]);
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
    expect(h.steps.calls).toEqual([]);
  });

  it('merge: with the review agent on, the owner requests changes: a fix, and no agent step', async () => {
    setPolicy({ reviewAgent: { fixOn: ['high', 'medium'] } });
    const { run } = await inReview();
    h.forge.addReview(h.repo, run.prNumber as number, {
      authorId: h.forge.owner.id,
      state: 'changes_requested',
      commitSha: run.headSha as string,
      body: 'Print YAML too.',
    });
    fixScript();
    const calls = h.steps.calls.length;
    const to = edge('merge', 'asf:change-requested-fix-steps-left');
    expect(await observe(run.id)).toEqual(['merge', to, edge(to, null)]);
    expect(h.steps.calls.slice(calls).map((c) => c.reviewAgent === true)).toEqual([false]);
  });

  it('§6.4: an entry stage run is never a child of a pipeline run', async () => {
    // The store has no run-to-run link: a run belongs to one item (or none: ask, alert), and the only
    // parent link is the item's `parentId`, set for Program children and follow-ups, which enter at
    // the pipeline's accept gate. An event run (the event-build entry) is a run of its own item.
    const { run, item } = await waitingRun(h);
    await asEvent(run.id);
    const event = await db.store.getRun(run.id);
    if (!event) throw new Error('gone');
    expect(event.agent).toBe(SRE);
    expect(Object.keys(event).filter((k) => /parent/i.test(k))).toEqual([]);
    expect((await db.store.getWorkItem(item.id))?.parentId).toBeNull();
  });

  it('merge: a pull request closed unmerged ends the run', async () => {
    const { run } = await inReview();
    await h.forge.closePr(h.repo, run.prNumber as number);
    expect(await observe(run.id)).toEqual(['merge', edge('merge', 'asf:pull-request-merged-or-closed')]);
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'closed' });
  });

  it('merge: someone else pushes the branch: back to the CI wait', async () => {
    const { run } = await inReview();
    await h.forge.pushAs(h.repo, run.branch, { authorId: h.forge.owner.id, files: { 'src/other.ts': 'x\n' } });
    expect(await observe(run.id)).toEqual(['merge', edge('merge', 'asf:head-moved')]);
  });

  for (const event of [false, true]) {
    const title = event
      ? 'merge: a conflict in the review wait of an event run starts its conflict fix'
      : 'merge: a conflict in the review wait starts a conflict fix';
    it(title, async () => {
      setPolicy({ conflictSteps: 1 });
      const { run, pr } = await inReview(event);
      await conflictWithBase(pr.number);
      fixScript();
      const to = edge('merge', event ? 'asf:event-run-conflict-steps-left' : 'asf:conflict-steps-left');
      expect(await observe(run.id)).toEqual(['merge', to, edge(to, null)]);
    });
  }

  for (const event of [false, true]) {
    const title = event
      ? 'merge: the owner requests changes on an event run: a fix with the sre card'
      : 'merge: the owner requests changes: a fix step';
    it(title, async () => {
      const { run } = await inReview(event);
      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: h.forge.owner.id,
        state: 'changes_requested',
        commitSha: run.headSha as string,
        body: 'Print YAML too.',
      });
      fixScript();
      const to = edge(
        'merge',
        event ? 'asf:event-run-change-requested-fix-steps-left' : 'asf:change-requested-fix-steps-left',
      );
      expect(await observe(run.id)).toEqual(['merge', to, edge(to, null)]);
    });
  }

  it('merge: the owner requests changes with no fix step left: the run ends', async () => {
    setPolicy({ fixSteps: 0 });
    const { run } = await inReview();
    h.forge.addReview(h.repo, run.prNumber as number, {
      authorId: h.forge.owner.id,
      state: 'changes_requested',
      commitSha: run.headSha as string,
      body: 'Print YAML too.',
    });
    expect(await observe(run.id)).toEqual(['merge', edge('merge', 'asf:change-requested-no-fix-steps-left')]);
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'review' });
  });

  it('build: a published build step waits for CI', async () => {
    // The worker's restart point says where a run whose last step was a published build goes:
    // the CI wait (`verify`), for an event run's build too; a Program run has no build step.
    const { run } = await waitingRun(h);
    const step = await db.store.startStep({
      runId: run.id,
      workItemId: run.workItemId,
      kind: 'build',
      mcpTokenHash: null,
      actor: 'service',
    });
    await db.store.setStepCommit(step.id, run.headSha as string);
    expect(await resumePoint(h.ctx, run, 'direct')).toBe('ci');
    expect(edge('build', null)).toBe('verify');
    await asEvent(run.id);
    const sre = await db.store.getRun(run.id);
    expect(sre?.agent).toBe(SRE);
    expect(await resumePoint(h.ctx, sre ?? run, 'brief')).toBe('ci');
    expect(edge('event-build', null)).toBe('verify');
    expect(await resumePoint(h.ctx, run, 'program')).toBe('route');
  });
});
