// The Agents read (api `agents.ts`): the factory's agents as distinct workers, every fact from code.
// Read only: nothing is stored, and the log gets the part that failed, never a word of a file.
//
// Where each fact comes from (the launcher's own tables and functions, named where used):
// - The agents and their stages: the pipeline read's blueprint source (`readBlueprint`): on OFS the
//   applied commit's `.factory/` (`factory.yaml` `blueprint`, `workers/<id>/worker.md`), on a legacy
//   tree the pinned core pack's `ofs/` fragment at its locked commit, plus each pinned add-on pack's
//   (`packReadOf`). Packs that are not pinned have no source: the aliases of those that define workers
//   (`WORKER_ADD_ON_PACKS`) are `unpinnedPacks`.
// - The skills each stage composes, the launch-added skills, and the `raise` holders: the Skills &
//   tools resolver (`resolveSkillsCatalogue`), never a second table.
// - The first layer: OFS, the stage's `prompt.file` (`.factory/stages/<file>`); legacy, the kit parts
//   `PACK_KIT_COMPOSITION` names for the stage's step kind (`kit/<part>.md`, read by `packTextFiles`).
//   A session review is a run-less verify step: it launches with the verify kit (`executor.ts`:
//   `ctx.pack.kitText.verify`), never `sessionKitText` (the text of a person's `factory start`).
// - The bodies (charters, prompts, kit text), masked and cut, are cached by applied commit, mode and
//   pins (`bodyCache`); stats, live steps, statuses and every per-app part are computed on each call.
// - Tools, turns, write scope: `stepToolsFor(host)`, `SANDBOX_TOOLS_BY_KIND`, `STEP_WRITE_SCOPE`.
// - Statuses: `status.ts`. Stats: the pipeline read's (`appStepStats`, `stageStats`). Live steps: the
//   store's running steps, matched to a stage by the pipeline's selectors (`selectorOf`).
// Text is untrusted data, shown only: a body is refused on a control character or hidden text
// (`skillText`), then masked (`ctx.mask`) and cut; every name and path served is masked and cut.
import {
  type AddOnPack,
  AGENT_LAYER_KINDS,
  AGENTS_LIMITS,
  type Agent,
  type AgentAutonomy,
  type AgentLane,
  type AgentLayer,
  type AgentLayerKind,
  type AgentLive,
  type AgentStage,
  type AgentsInput,
  type AgentsOutput,
  type AgentsRunner,
  type AgentTool,
  type AgentTurns,
  ApiError,
  type AppStepStats,
  type AppStepStatsGroup,
  appSkillRefsFor,
  type CatalogueSkill,
  DEFAULT_EFFECTIVE_SANDBOX,
  DELIVERED_ISOLATION,
  deployModeOf,
  type EffectiveConfig,
  EGRESS_ORDER,
  type HarnessHostName,
  type LockedPack,
  type Mask,
  MCP_SERVER_NAME,
  PIPELINE_LIMITS,
  type PipelineStage,
  type PipelineWorker,
  RAISE_STEP_KINDS,
  RAISE_TOOL,
  type Repo,
  type ReviewKitState,
  STEP_LIMITS,
  STEP_WRITE_SCOPE,
  type StepKind,
  stepToolsFor,
} from '@asf/api';
import { CHECKS_SKILL_DIR, KIT_STAGES, REVIEW_STAGE, SESSION_STAGE, SIBLING_STAGES } from '@asf/factory';
import { raiseCaps, raiseToolAllowed } from '@asf/raise';
import { PACK_CHECKS_RULE_FILE, PACK_KIT_COMPOSITION, PACK_REVIEW_COMPOSITION } from '@asf/spec';
import type { ServiceContext } from '../context.js';
import { packRepo, packsAllowOf } from '../packs/allow.js';
import { NEW_PRODUCT_ALIAS } from '../packs/new-product.js';
import { VISUAL_ALIAS, visualSkillsFor } from '../packs/visual.js';
import { NAME_MAX, workerOf } from '../pipeline/blueprint.js';
import { type PipelineCtx, packReadOf, type Read, readBlueprint } from '../pipeline/index.js';
import { selectorOf, stageStats } from '../pipeline/stats.js';
import { reviewKitState } from '../review/kit-notice.js';
import { newRunRoute, runBudgetUsd, selectedRoute } from '../run/key-route.js';
import { laneOpenPrLimit, runnerModelId, runTimeoutMs, stepMaxTurns } from '../run/limits.js';
import { launchRaise } from '../run/raise-launch.js';
import {
  type Holder,
  pinsOf,
  resolveSkillsCatalogue,
  type SkillsCatalogueCtx,
  servedUrl,
  visualStagesOf,
} from '../skills-catalogue/index.js';
import { cutBytes, skillText, workerFrontmatter } from '../skills-catalogue/text.js';
import { alertAgentOf } from '../triggers/alert.js';
import { agentStatus, eventKindsOf, type StatusAgent } from './status.js';

/** The pack source's kit and card read (`LockedPackSource.packTextFiles`), as the service wires it. */
export interface AgentsPackText {
  packTextFiles?(l: LockedPack<'core' | AddOnPack>, allow?: readonly string[]): Promise<Map<string, Uint8Array>>;
}

export type AgentsCtx = PipelineCtx &
  SkillsCatalogueCtx &
  Pick<ServiceContext, 'packSource' | 'routes' | 'sandbox'> & {
    /** The pack source's kit and card read (`LockedPackSource.packTextFiles`). Absent: no legacy kit text. */
    packText?: (l: LockedPack<'core' | AddOnPack>, allow?: readonly string[]) => Promise<Map<string, Uint8Array>>;
    /** The ask door's switch as served (`AskServing.on`); absent or null: ask is not served. */
    askOn?: (() => boolean) | null;
  };

/**
 * The add-on packs (`ADD_ON_PACKS`) that define workers of their own (an `ofs/blueprint.yaml` with
 * `ofs/workers/`): only these can add agents when pinned, so only these are named in `unpinnedPacks`.
 * `new-product` and `visual` add skills only. The test checks this list against the packs on disk.
 */
export const WORKER_ADD_ON_PACKS: readonly AddOnPack[] = ['security'];

const DAY_MS = 86_400_000;
const encoder = new TextEncoder();
const SCAN_STAGE = /^scan-/;
/** Which `PACK_KIT_COMPOSITION` parts are bodies of their own (a card or a skill), not a `kit/` file. */
const NOT_A_KIT_FILE = /^(?:card|skill:)/;
const SEAT_ROUTE_NAME = 'seat';

const LAYER_COPY = {
  checks: 'Every build and fix step (the never-weaken-a-check rule)',
  raise: 'When the launch carries the raise tool',
  newProduct: 'Every spec step while the new-product pack is pinned',
} as const;
const STARTS_WITH = {
  answer: 'Starts when someone asks (factory ask)',
  onboard: 'Starts when a person onboards an app',
} as const;
const RAISE_REASONS = {
  allowed: 'The agent’s tools and ceilings.tools both hold it',
  never: 'This step kind never carries it',
  noCeiling: 'ceilings.tools is not set: it allows no tool',
  notInCeiling: 'ceilings.tools does not list it',
  notInLane: 'The development lane’s agent tools do not list it',
  notInOwn: 'Its own tools do not list it',
} as const;

const githubUrl = (repo: Repo, ref: string, path: string): string =>
  `https://github.com/${repo.owner}/${repo.name}/blob/${ref}/${path.split('/').map(encodeURIComponent).join('/')}`;

const own = <T>(r: Readonly<Record<string, T>>, k: string): T | undefined => (Object.hasOwn(r, k) ? r[k] : undefined);

const inPack = (lock: LockedPack<'core' | AddOnPack>, rel: string) =>
  lock.path ? `${lock.path.replace(/\/+$/, '')}/${rel}` : rel;

/**
 * The step kind of a stage, from the factory's own tables: `KIT_STAGES` (kind → stage), `SIBLING_STAGES`
 * (event runs and the conflict fix compose their sibling's kit), the session and review stages (verify
 * kind: a run-less review, and AU-4's agent review), and the add-on scan stages (`scan-*`, the pipeline
 * stats' `SCAN_STAGE`). Null for any other stage (merge, context-review: no model step is launched).
 */
export function stepKindOf(stage: string): StepKind | null {
  for (const [kind, s] of Object.entries(KIT_STAGES)) if (s === stage) return kind as StepKind;
  const sibling = own(SIBLING_STAGES, stage);
  if (sibling !== undefined) return stepKindOf(sibling);
  if (stage === SESSION_STAGE || stage === REVIEW_STAGE) return 'verify';
  if (SCAN_STAGE.test(stage)) return 'scan';
  return null;
}

/**
 * Where the harness runs on the selected route (null: the route is not wired). `seat`: the seat box,
 * or the sandbox host in local mode (`wiring.ts`: `LOCAL_SEAT_ROUTE` when `deploy.mode` is local); a key
 * route always runs in the sandbox (`executor.ts` refuses a key route on any other host).
 */
export function harnessHostOf(
  ctx: Pick<ServiceContext, 'routes' | 'config'>,
  config: EffectiveConfig,
): { host: HarnessHostName | null; route: string | null; spendNote: string | null } {
  try {
    const r = newRunRoute(ctx, config);
    const host: HarnessHostName =
      r.route === SEAT_ROUTE_NAME ? (deployModeOf(ctx.config.deploy) === 'local' ? 'sandbox' : 'seat-box') : 'sandbox';
    return { host, route: r.route, spendNote: r.spendNote };
  } catch {
    return { host: null, route: selectedRoute(config), spendNote: null };
  }
}

/**
 * One stage's tools, turns and write scope as the launch gives them on `host` (`stepToolsFor`; no host
 * known: the sandbox table, as `harness-claude` defaults to). Turns: a number is fixed (the harness's
 * `turnsFor`), but triage takes up to `triageTurnsMax` for a long request (`isTriageTurns`); `limits` is
 * the runner's; a range is picked per step (verify). Write scope: `STEP_WRITE_SCOPE` (an empty list
 * refuses every path: null); build and fix are bounded by the forbidden paths only (`repo`); triage and
 * verify publish nothing.
 */
export function stageRun(
  kind: StepKind | null,
  host: HarnessHostName | null,
): Pick<AgentStage, 'builtinTools' | 'mcpTools' | 'mcp' | 'turns' | 'writeScope'> {
  if (kind === null) return { builtinTools: [], mcpTools: [], mcp: false, turns: null, writeScope: null };
  const row = stepToolsFor(host ?? 'sandbox')[kind];
  const prefix = `mcp__${MCP_SERVER_NAME}__`;
  const mcpTools = (row.allowedTools ?? []).filter((t) => t.startsWith(prefix)).map((t) => t.slice(prefix.length));
  const t = row.maxTurns;
  const turns: AgentTurns =
    kind === 'triage'
      ? { min: STEP_LIMITS.triageTurns, max: STEP_LIMITS.triageTurnsMax }
      : typeof t === 'number'
        ? { fixed: t }
        : t === 'limits'
          ? 'runner'
          : { min: t.min, max: t.max };
  const scope = own(STEP_WRITE_SCOPE as Readonly<Record<string, readonly string[]>>, kind);
  const writeScope =
    kind === 'build' || kind === 'fix' ? 'repo' : scope === undefined || scope.length === 0 ? null : [...scope];
  return { builtinTools: [...row.tools], mcpTools, mcp: row.mcp, turns, writeScope };
}

/**
 * The `kit/` files a legacy launch composes a stage from: `PACK_KIT_COMPOSITION` by step kind (the
 * session stage is verify kind: a session review launches with the verify kit), AU-4's review kit
 * (`PACK_REVIEW_COMPOSITION`).
 */
function kitFilesOf(stage: string, kind: StepKind | null): string[] {
  const parts: readonly string[] =
    stage === REVIEW_STAGE
      ? PACK_REVIEW_COMPOSITION
      : kind !== null && Object.hasOwn(PACK_KIT_COMPOSITION, kind)
        ? ((PACK_KIT_COMPOSITION as Readonly<Record<string, readonly string[]>>)[kind] ?? [])
        : [];
  return parts.filter((p) => !NOT_A_KIT_FILE.test(p)).map((p) => `kit/${p}.md`);
}

/** A body as served: refused on hidden text or a control character, else masked and cut; within the total. */
interface Served {
  body: string;
  truncated: boolean;
  problem: string | null;
}

/** A body masked and cut to its own cap, before the total: what `bodyCache` keeps. */
interface CutBody {
  body: string;
  truncated: boolean;
  problem: string | null;
  size: number;
}

/**
 * Served bodies by mask, then by scope (control repo, applied commit, mode, pins: `answerCache`'s
 * key), then by file. Masking a long body is slow and the console polls: a body is masked once per
 * scope. An unreadable body is never kept (it is read again next call).
 */
const bodyCache = new WeakMap<object, Map<string, { bodies: Map<string, CutBody>; bytes: number }>>();
const BODY_CACHE_SCOPES = 4;
/** Past this many bytes kept in one scope, new bodies are served but not kept. */
const BODY_CACHE_SCOPE_BYTES = AGENTS_LIMITS.totalBytes * 2;

type BodyScope = { bodies: Map<string, CutBody>; bytes: number };

function bodyScopeOf(mask: Mask, key: string): BodyScope {
  let scopes = bodyCache.get(mask);
  if (!scopes) {
    scopes = new Map();
    bodyCache.set(mask, scopes);
  }
  let scope = scopes.get(key);
  if (scope) {
    scopes.delete(key);
    scopes.set(key, scope);
    return scope;
  }
  scope = { bodies: new Map(), bytes: 0 };
  scopes.set(key, scope);
  while (scopes.size > BODY_CACHE_SCOPES) {
    const oldest = scopes.keys().next().value;
    if (oldest === undefined) break;
    scopes.delete(oldest);
  }
  return scope;
}

function cutBody(bytes: Uint8Array, mask: Mask): CutBody {
  if (bytes.length > AGENTS_LIMITS.bodyBytes * 4)
    return { body: '', truncated: false, problem: 'over the size limit', size: 0 };
  const t = skillText(bytes);
  if (!t.ok) return { body: '', truncated: false, problem: t.problem, size: 0 };
  const cut = cutBytes(mask(t.body), AGENTS_LIMITS.bodyBytes);
  return { body: cut.text, truncated: cut.cut, problem: null, size: encoder.encode(cut.text).length };
}

/**
 * A body as served: refused on hidden text or a control character, else masked and cut (kept in
 * `scope` under `id`); then within the call's total (`left`), which is never cached.
 */
function serveBody(
  bytes: () => Uint8Array | null,
  mask: Mask,
  left: { bytes: number },
  scope: BodyScope,
  id: string,
): Served {
  let c = scope.bodies.get(id);
  if (!c) {
    const b = bytes();
    if (b === null) return { body: '', truncated: false, problem: 'unreadable' };
    c = cutBody(b, mask);
    if (scope.bytes + c.size <= BODY_CACHE_SCOPE_BYTES) {
      scope.bodies.set(id, c);
      scope.bytes += c.size;
    }
  }
  if (c.problem !== null) return { body: '', truncated: false, problem: c.problem };
  if (c.size > left.bytes) {
    left.bytes = 0;
    return { body: '', truncated: true, problem: null };
  }
  left.bytes -= c.size;
  return { body: c.body, truncated: c.truncated, problem: null };
}

/** A name or path as served: masked, cut to `max`, never empty. */
function named(s: string, mask: Mask, max = NAME_MAX): string {
  const t = cutBytes(mask(s), max).text;
  return t === '' ? '?' : t;
}
const text = (s: string, mask: Mask) => cutBytes(mask(s), AGENTS_LIMITS.text).text;

/** One source of workers and stages: the blueprint read, or a pinned add-on pack's fragment (legacy). */
interface Source {
  read: Read;
  /** The pack alias of a legacy fragment; null for the OFS tree. */
  alias: string | null;
  lock: LockedPack<'core' | AddOnPack> | null;
}

interface Worker {
  id: string;
  source: Source;
  text: string | null;
  front: PipelineWorker;
  pack: string | null;
  tools: string[] | null;
  stages: PipelineStage[];
}

/** The legacy tree's raw kit and card reads, by lock entry (a few commits). */
const textCache = new WeakMap<object, Map<string, Map<string, Uint8Array>>>();

async function packTextOf(
  ctx: AgentsCtx,
  lock: LockedPack<'core' | AddOnPack>,
  allow: readonly string[],
): Promise<Map<string, Uint8Array> | null> {
  const read = ctx.packText;
  if (!read) return null;
  let cache = textCache.get(read);
  if (!cache) {
    cache = new Map();
    textCache.set(read, cache);
  }
  const key = `${lock.alias}\n${lock.git}\n${lock.commit}\n${lock.contentHash}\n${lock.path ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  try {
    const files = await read(lock, allow);
    cache.set(key, files);
    while (cache.size > 8) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    return files;
  } catch (e) {
    ctx.log.warn('agents.unreadable', {
      part: 'pack-text',
      pack: lock.alias,
      error: e instanceof Error ? e.name : 'unknown',
    });
    return null;
  }
}

/** The `raise` row of an agent, as the launch decides it (`launchRaise`, `raiseToolAllowed`). */
function raiseRow(config: EffectiveConfig, stepKinds: readonly StepKind[], holder: Holder | undefined): AgentTool {
  const ceilings = config.policy.ceilings.tools;
  const noCeiling = !Array.isArray(ceilings);
  const ceilingLacks = !noCeiling && !(ceilings as string[]).includes(RAISE_TOOL);
  // A build or fix launch carries it by the development lane's agent tools, whatever the worker
  // (`launchRaise`: the implementer's, and an event run's sre steps alike).
  const buildKind = stepKinds.find((k) => k === 'build' || k === 'fix');
  if (buildKind) {
    if (launchRaise(buildKind, config)) return { name: RAISE_TOOL, allowed: true, reason: RAISE_REASONS.allowed };
    const reason = noCeiling
      ? RAISE_REASONS.noCeiling
      : ceilingLacks
        ? RAISE_REASONS.notInCeiling
        : RAISE_REASONS.notInLane;
    return { name: RAISE_TOOL, allowed: false, reason };
  }
  // An ask step by the answer card's tools, a scan step by its add-on agent's (the K2 holders).
  if (holder && (RAISE_STEP_KINDS as readonly string[]).includes(holder.stepKind)) {
    const ok = raiseToolAllowed({ stepKind: holder.stepKind, agentTools: holder.tools, ceilingsTools: ceilings });
    if (ok) return { name: RAISE_TOOL, allowed: true, reason: RAISE_REASONS.allowed };
    const reason = noCeiling
      ? RAISE_REASONS.noCeiling
      : ceilingLacks
        ? RAISE_REASONS.notInCeiling
        : RAISE_REASONS.notInOwn;
    return { name: RAISE_TOOL, allowed: false, reason };
  }
  // Every other step kind never carries it (`RAISE_STEP_KINDS`), whatever the worker's file lists.
  return { name: RAISE_TOOL, allowed: false, reason: RAISE_REASONS.never };
}

/** A running step of the app: its stage when the selectors tell it, and its run's agent. */
interface LiveStep {
  stage: PipelineStage | null;
  agent: string | null;
  key: string;
  startedAt: string | null;
}

/** The live steps of the app, each matched to a stage by the pipeline stats' selectors. */
async function liveSteps(
  ctx: AgentsCtx,
  app: string,
  stages: readonly PipelineStage[],
  workers: Readonly<Record<string, PipelineWorker>>,
): Promise<LiveStep[]> {
  try {
    const running = await ctx.store.getRunningSteps();
    const out: LiveStep[] = [];
    for (const step of running) {
      const item = await ctx.store.getWorkItem(step.workItemId);
      if (!item || item.app !== app) continue;
      const run = step.runId ? await ctx.store.getRun(step.runId) : null;
      // The selectors read what the store records of a step: its kind, whether it has a run, the run's agent.
      const group = { kind: step.kind, inRun: step.runId !== null, agent: run?.agent ?? null } as AppStepStatsGroup;
      const stage = stages.find((s) => selectorOf(s, workers, stages)?.(group) === true) ?? null;
      out.push({ stage, agent: run?.agent ?? null, key: item.key, startedAt: step.startedAt.toISOString() });
    }
    return out;
  } catch (e) {
    ctx.log.warn('agents.live-unreadable', { app, error: e instanceof Error ? e.name : 'unknown' });
    return [];
  }
}

/** The effective runner, and the lane's sandbox with what the adapter delivers (as `config`'s `sandboxView`). */
function runnerOf(ctx: AgentsCtx, config: EffectiveConfig, mask: Mask): AgentsRunner {
  const { host, route, spendNote } = harnessHostOf(ctx, config);
  const lane = config.lane.sandbox ?? DEFAULT_EFFECTIVE_SANDBOX;
  type Delivered = NonNullable<NonNullable<AgentsRunner['sandbox']>['delivered']>;
  let delivered: Delivered | null = null;
  if (ctx.config.deploy?.sandbox) {
    const d = ctx.sandbox.delivers();
    if (
      (DELIVERED_ISOLATION as readonly string[]).includes(d.isolation) &&
      (EGRESS_ORDER as readonly string[]).includes(d.egress)
    )
      delivered = d as Delivered;
  }
  const next = config.nextRunner;
  return {
    harness: named(config.runner.harness.type, mask),
    harnessVersion: named(config.runner.harness.version, mask),
    modelTier: named(config.runner.model, mask),
    modelId: ((id) => (id ? named(id, mask) : null))(runnerModelId(config)),
    route,
    plan: config.models.plan ? named(config.models.plan, mask) : null,
    spendNote,
    maxTurns: stepMaxTurns(config),
    timeoutMinutes: Math.max(1, Math.round(runTimeoutMs(config) / 60_000)),
    maxBudgetUsd: runBudgetUsd(config),
    host,
    sandbox: {
      isolation: lane.isolation,
      egress: lane.egress,
      allowHosts: lane.allowHosts.slice(0, AGENTS_LIMITS.links).map((h) => named(h, mask, 253)),
      delivered,
    },
    next: next
      ? {
          harness: named(next.harness.type, mask),
          harnessVersion: named(next.harness.version, mask),
          modelTier: named(next.model, mask),
        }
      : null,
  };
}

/**
 * `agents`: `not-found` for an app not in the applied config; `unavailable` when the blueprint cannot
 * be read (as the pipeline read). A pack, a fragment, the skills, the stats or the live steps that
 * cannot be read leave their part out (or null), never the whole read.
 */
export async function readAgents(ctx: AgentsCtx, input: AgentsInput): Promise<AgentsOutput> {
  const config = ctx.factory.current();
  if (!config || !Object.hasOwn(config.apps, input.app)) throw new ApiError('not-found', 'no such app');
  const app = input.app;
  const mask = ctx.mask;
  const { mode, read } = await readBlueprint(ctx, app);
  const control = ctx.config.controlRepo;
  const allow = packsAllowOf(config);
  const pins = pinsOf(config);
  const lockOf = (alias: string | null) => pins.find((p) => p.alias === alias)?.lock ?? null;

  // ---- the sources: the blueprint, and on a legacy tree each pinned add-on pack's fragment ----
  const sources: Source[] = [
    { read, alias: mode === 'legacy' ? 'core' : null, lock: mode === 'legacy' ? lockOf('core') : null },
  ];
  if (mode === 'legacy') {
    for (const { alias, lock } of pins) {
      if (alias === 'core') continue;
      try {
        const r = await packReadOf(ctx, app, lock, allow);
        if (r.parsed.stages.length > 0) sources.push({ read: r, alias, lock });
      } catch {
        // Logged by `packReadOf`; this pack's workers are left out.
      }
    }
  }
  const stages: PipelineStage[] = sources.flatMap((s) => s.read.parsed.stages);
  const stageOwner = new Map(stages.map((s) => [s.id, s.worker] as const));
  const root = read.parsed.worker;
  const workers: Worker[] = [];
  const seen = new Set<string>();
  for (const src of sources) {
    for (const id of src.read.parsed.workerIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const t = src.read.workerText(id);
      const fm = workerFrontmatter(t === null ? null : encoder.encode(t));
      workers.push({
        id,
        source: src,
        text: t,
        front: workerOf(t),
        pack: fm.pack ?? src.alias,
        tools: fm.tools,
        stages: stages.filter((s) => s.worker === id),
      });
    }
  }
  const workerRecord: Record<string, PipelineWorker> = Object.create(null);
  for (const w of workers) workerRecord[w.id] = w.front;

  // ---- the skills resolver (K2), the stats and the live steps ----
  let skills: readonly CatalogueSkill[] = [];
  let holders: readonly Holder[] = [];
  try {
    const r = await resolveSkillsCatalogue(ctx, { app });
    skills = r.answer.skills;
    holders = r.holders;
  } catch (e) {
    ctx.log.warn('agents.unreadable', { part: 'skills', error: e instanceof Error ? e.name : 'unknown' });
  }
  let counted: AppStepStats | null = null;
  try {
    const since = new Date(ctx.clock.now().getTime() - PIPELINE_LIMITS.windowDays * DAY_MS);
    counted = await ctx.store.appStepStats(app, { since, recent: 1 });
  } catch (e) {
    ctx.log.warn('agents.stats-unreadable', { app, error: e instanceof Error ? e.name : 'unknown' });
  }
  const stats = counted ? stageStats(stages, workerRecord, counted) : null;
  const countedIn = new Map<string, string>();
  if (stats) for (const [id, st] of Object.entries(stats)) for (const inc of st?.includes ?? []) countedIn.set(inc, id);
  const live = await liveSteps(ctx, app, stages, workerRecord);

  // ---- the per-app facts the statuses read ----
  let reviewKit: ReviewKitState | undefined;
  try {
    reviewKit = await reviewKitState(ctx, config);
  } catch {
    reviewKit = undefined;
  }
  const askOn = ctx.askOn ? ctx.askOn() : null;
  const deploy = ctx.config.deploy;
  const runner = runnerOf(ctx, config, mask);
  const left = { bytes: AGENTS_LIMITS.totalBytes };
  const bodies = bodyScopeOf(
    mask,
    [
      `${control.owner}/${control.name}`.toLowerCase(),
      config.commit,
      mode,
      ...pins.map((p) => `${p.alias}@${p.lock.git}@${p.lock.commit}@${p.lock.contentHash}@${p.lock.path ?? ''}`),
    ].join('\n'),
  );
  // A session review launches with the verify kit: the verify stage's prompt and composed skills.
  const verifyStage = stages.find((s) => s.id === KIT_STAGES.verify) ?? null;
  const kitStageOf = (s: PipelineStage): PipelineStage | null => (s.id === SESSION_STAGE ? verifyStage : s);
  /** A skill the verify kit composes (the resolver links it to `verify`), not a pack's per-app or launch-added one. */
  const verifyKitSkill = (sk: CatalogueSkill) =>
    verifyStage !== null &&
    sk.usedBy.stages.includes(verifyStage.id) &&
    sk.pack !== VISUAL_ALIAS &&
    sk.pack !== NEW_PRODUCT_ALIAS &&
    sk.ref !== 'core:raise';
  const corePack = lockOf('core');
  const coreText = mode === 'legacy' && corePack ? await packTextOf(ctx, corePack, allow) : null;
  const appRefs = (own(config.apps, app)?.skills ?? []).map((s) => s.ref);
  const visualOn = visualSkillsFor(config, app) as readonly string[];
  const caps = raiseCaps(config.policy.ceilings);

  const agents: Agent[] = [];
  for (const w of workers.slice(0, AGENTS_LIMITS.agents)) {
    const ids = new Set(w.stages.map((s) => s.id));
    const engineStage = (s: PipelineStage) => s.compose.length === 0;
    const kind: Agent['kind'] =
      w.id === root || w.stages.every(engineStage)
        ? 'engine'
        : w.stages.some((s) => s.compose.includes('body'))
          ? 'charter'
          : 'composed';
    const kindOf = (s: PipelineStage) => (engineStage(s) ? null : stepKindOf(s.id));
    const stepKinds = w.stages.map(kindOf).filter((k): k is StepKind => k !== null);

    // -- stages --
    const agentStages: AgentStage[] = w.stages.slice(0, AGENTS_LIMITS.stages).map((s) => {
      const st = stats ? (own(stats, s.id) ?? null) : null;
      return {
        id: named(s.id, mask),
        name: text(s.displayName, mask),
        stepKind: kindOf(s),
        steps30d: st ? st.steps30d : null,
        medianMs: st ? st.medianMs : null,
        countedWith: st ? null : ((c) => (c ? named(c, mask) : null))(countedIn.get(s.id)),
        ...stageRun(kindOf(s), runner.host),
      };
    });

    // -- handoffs: stage edges collapsed to workers; `start` for the blueprint's start and entry stages --
    const from = new Set<string>();
    const next = new Set<string>();
    const entered = new Set(stages.flatMap((s) => s.to.map((e) => e.stage).filter((t) => t !== s.id)));
    for (const s of w.stages) {
      if (s.id === read.parsed.start || !entered.has(s.id)) from.add('start');
      for (const e of s.to) {
        if (e.stage === 'end') next.add('end');
        else {
          const to = stageOwner.get(e.stage);
          if (to !== undefined && to !== w.id) next.add(to);
        }
      }
    }
    for (const s of stages)
      if (s.worker !== w.id && s.to.some((e) => ids.has(e.stage) && e.stage !== s.id)) from.add(s.worker);
    if (w.id === root) from.delete('start');

    // -- layers --
    const layers: AgentLayer[] = [];
    const layer = (l: Partial<AgentLayer> & Pick<AgentLayer, 'kind' | 'ref'>): AgentLayer => ({
      path: null,
      url: null,
      description: '',
      condition: null,
      stages: [],
      body: null,
      truncated: false,
      problem: null,
      apps: [],
      ...l,
    });
    const modelStages = w.stages.filter((s) => !engineStage(s));
    if (mode === 'ofs') {
      // The stage's `prompt.file`, vendored under `.factory/` (`vendoredPath`: `ofs/<rel>` → `<rel>`).
      const byFile = new Map<string, string[]>();
      for (const s of modelStages) {
        const k = kitStageOf(s);
        if (k?.prompt && k.compose.includes('prompt')) byFile.set(k.prompt, [...(byFile.get(k.prompt) ?? []), s.id]);
      }
      for (const [file, on] of byFile) {
        const path = `.factory/${file}`;
        const t = w.source.read.fileText(file);
        layers.push(
          layer({
            kind: 'stage-prompt',
            ref: path,
            path,
            url: githubUrl(control, config.commit, path),
            stages: on,
            ...serveBody(() => (t === null ? null : encoder.encode(t)), mask, left, bodies, `control:${path}`),
          }),
        );
      }
    } else if (corePack) {
      const byFile = new Map<string, string[]>();
      for (const s of modelStages)
        for (const f of kitFilesOf(s.id, stepKindOf(s.id))) byFile.set(f, [...(byFile.get(f) ?? []), s.id]);
      const repo = packRepo(corePack.git);
      for (const [file, on] of byFile) {
        const path = inPack(corePack, file);
        layers.push(
          layer({
            kind: 'kit-text',
            ref: path,
            path,
            url: repo ? githubUrl(repo, corePack.commit, path) : null,
            stages: on,
            ...serveBody(() => (coreText ? (coreText.get(file) ?? null) : null), mask, left, bodies, `core:${file}`),
          }),
        );
      }
    }
    let charter: Agent['charter'] = null;
    const bodyStages = modelStages.filter((s) => s.compose.includes('body')).map((s) => s.id);
    if (bodyStages.length > 0) {
      const ref = w.front.agentRef;
      const at = ref?.indexOf(':') ?? -1;
      const alias = ref && at > 0 ? ref.slice(0, at) : null;
      const card = ref && at > 0 ? ref.slice(at + 1) : null;
      const lock = lockOf(alias);
      const sourcePath = lock && card ? inPack(lock, `agents/${card}.md`) : null;
      const lockRepo = lock ? packRepo(lock.git) : null;
      if (mode === 'ofs') {
        // `worker.md` is what the launch reads; it is generated from the pack's `agents/<n>.md`.
        const path = `.factory/workers/${w.id}/worker.md`;
        const s = serveBody(
          () => (w.text === null ? null : encoder.encode(w.text)),
          mask,
          left,
          bodies,
          `control:${path}`,
        );
        charter = { path, sourcePath, url: githubUrl(control, config.commit, path), ...s };
      } else if (lock && card && sourcePath) {
        // `loadPack` / `loadAddOnPack` read the card from `agents/<n>.md` at the locked commit.
        const files = alias === 'core' ? coreText : await packTextOf(ctx, lock, allow);
        const s = serveBody(
          () => (files ? (files.get(`agents/${card}.md`) ?? null) : null),
          mask,
          left,
          bodies,
          `${alias}:agents/${card}.md`,
        );
        charter = {
          path: sourcePath,
          sourcePath,
          url: lockRepo ? githubUrl(lockRepo, lock.commit, sourcePath) : null,
          ...s,
        };
      }
      if (charter)
        layers.push(
          layer({ kind: 'charter', ref: charter.path, path: charter.path, url: charter.url, stages: bodyStages }),
        );
    }
    // Skills the resolver links to these stages: composed ones, and the ones the launch adds.
    for (const sk of skills) {
      // By stage; or, for a legacy add-on agent, by the agent that reads it (`addOnKitText`: its scan stages).
      const byWorker =
        sk.usedBy.workers.includes(w.id) || (w.front.agentRef !== null && sk.usedBy.workers.includes(w.front.agentRef));
      const on = byWorker
        ? modelStages.filter((s) => s.compose.some((c) => c.startsWith('skill:'))).map((s) => s.id)
        : sk.usedBy.stages.filter((s) => ids.has(s));
      if (ids.has(SESSION_STAGE) && verifyKitSkill(sk)) on.push(SESSION_STAGE);
      if (on.length === 0) continue;
      const name = sk.ref.slice(sk.ref.indexOf(':') + 1);
      let kind: AgentLayerKind = 'skill';
      let condition: string | null = null;
      let stagesOn = on;
      let apps: string[] = [];
      if (sk.pack === VISUAL_ALIAS) {
        // AU-19 / AU-20: per app, only while it attaches the skill (`visualSkillsFor`).
        if (!visualOn.includes(name)) continue;
        stagesOn = on.filter((s) => visualStagesOf(name).includes(s));
        if (stagesOn.length === 0) continue;
        kind = 'pack-skill';
        condition = `While ${app} attaches it`;
        apps = sk.usedBy.apps;
      } else if (sk.pack === NEW_PRODUCT_ALIAS) {
        kind = 'pack-skill';
        condition = LAYER_COPY.newProduct;
      } else if (sk.ref === 'core:raise') {
        kind = 'raise-skill';
        condition = LAYER_COPY.raise;
      } else if (mode === 'ofs' && sk.id === CHECKS_SKILL_DIR) {
        kind = 'checks-rule';
        condition = LAYER_COPY.checks;
      }
      layers.push(
        layer({
          kind,
          ref: kind === 'raise-skill' ? 'raise-skill' : kind === 'checks-rule' ? 'checks-rule' : sk.ref,
          path: sk.path,
          url: sk.url,
          description: sk.description,
          condition,
          stages: stagesOn,
          problem: sk.problem,
          apps,
        }),
      );
    }
    // A legacy core pack's checks rule is a kit file (`kit/checks.md`), not a skill (`withChecksRule`).
    if (mode === 'legacy' && corePack && coreText?.has(PACK_CHECKS_RULE_FILE)) {
      const on = modelStages.filter((s) => ['build', 'fix'].includes(stepKindOf(s.id) ?? '')).map((s) => s.id);
      if (on.length > 0) {
        const path = inPack(corePack, PACK_CHECKS_RULE_FILE);
        const repo = packRepo(corePack.git);
        layers.push(
          layer({
            kind: 'checks-rule',
            ref: 'checks-rule',
            path,
            url: repo ? githubUrl(repo, corePack.commit, path) : null,
            condition: LAYER_COPY.checks,
            stages: on,
          }),
        );
      }
    }
    // The app's attached skills (`appSkillRefsFor`): spec, build, fix and a run's verify, and AU-4's
    // review step as `review`. A session review has no run, so no app skill (`executor.ts`: `if (run)`).
    const appLayers = new Map<string, AgentLayer>();
    for (const s of modelStages) {
      if (s.id === SESSION_STAGE) continue;
      const k = s.id === REVIEW_STAGE ? 'review' : stepKindOf(s.id);
      if (k === null) continue;
      for (const ref of appSkillRefsFor(appRefs, k)) {
        const prior = appLayers.get(ref);
        if (prior) {
          prior.stages.push(s.id);
          continue;
        }
        const sk = skills.find((x) => x.ref === ref);
        appLayers.set(
          ref,
          layer({
            kind: 'app-skill',
            ref,
            path: sk?.path ?? null,
            url: sk?.url ?? null,
            description: sk?.description ?? '',
            condition: `While ${app} attaches it`,
            stages: [s.id],
            problem: sk?.problem ?? null,
            apps: sk ? sk.usedBy.apps : [app],
          }),
        );
      }
    }
    layers.push(...appLayers.values());
    const order = (l: AgentLayer) => AGENT_LAYER_KINDS.indexOf(l.kind);
    layers.sort((a, b) => order(a) - order(b));

    // -- tools: the worker's own list, and `raise` where a launch of it decides it --
    const holder = holders.find((h) => h.name === w.id || (w.front.agentRef !== null && h.name === w.front.agentRef));
    const isLaneAgent = w.front.agentRef !== null && w.front.agentRef === config.lane.agent;
    const laneRaise = (config.lane.agentTools ?? []).includes(RAISE_TOOL);
    const sreLike = isLaneAgent || w.front.agentRef === 'core:sre';
    const names = new Set(w.tools ?? []);
    if (sreLike && laneRaise) names.add(RAISE_TOOL);
    if (holder && (holder.tools ?? []).includes(RAISE_TOOL)) names.add(RAISE_TOOL);
    const tools: AgentTool[] = [...names]
      .slice(0, AGENTS_LIMITS.tools)
      .map((n) => (n === RAISE_TOOL ? raiseRow(config, stepKinds, holder) : { name: n, allowed: null, reason: null }));
    const raises = tools.some((t) => t.name === RAISE_TOOL);

    // -- autonomy --
    let autonomy: AgentAutonomy | null = null;
    if (sreLike || raises || w.stages.some((s) => s.id === REVIEW_STAGE)) {
      const a: AgentAutonomy = {
        fixSteps: sreLike ? (config.policy.fixSteps ?? null) : null,
        conflictSteps: sreLike ? (config.policy.conflictSteps ?? null) : null,
        reviewFixOn: w.stages.some((s) => s.id === REVIEW_STAGE) ? (config.policy.reviewAgent?.fixOn ?? null) : null,
        raisedPerDay: raises ? caps.perDay : null,
        openRaised: raises ? caps.open : null,
      };
      if (Object.values(a).some((v) => v !== null)) autonomy = a;
    }

    // -- lanes --
    const lanes: AgentLane[] = [];
    const ref = w.front.agentRef;
    if (isLaneAgent)
      lanes.push({
        name: config.lane.name,
        triggers: [...config.lane.triggers],
        role: 'agent',
        maxOpenPRs: laneOpenPrLimit(config),
      });
    if (ids.has(KIT_STAGES.triage))
      lanes.push({
        name: config.lane.name,
        triggers: [...config.lane.triggers],
        role: 'intake',
        maxOpenPRs: laneOpenPrLimit(config),
      });
    // The attended lane's name is not kept by the spec layer: the fixed word.
    if (ids.has(SESSION_STAGE) && config.attended)
      lanes.push({
        name: 'session',
        triggers: ['session'],
        role: 'session-review',
        maxOpenPRs: config.attended.maxOpenPRs,
      });
    if (ref !== null) {
      for (const [name, l] of Object.entries(config.scanLanes ?? {}))
        if (l.agent === ref) lanes.push({ name, triggers: [l.trigger], role: 'scan', maxOpenPRs: null });
      for (const s of deploy?.hooks?.sources ?? []) {
        if (s.kind !== 'alert' || s.app !== app || typeof s.lane !== 'string' || alertAgentOf(s) !== ref) continue;
        // A lane is one row: an alert source of a lane `scanLanes` already lists joins that row.
        const prior = lanes.find((l) => l.role === 'scan' && l.name === s.lane);
        if (prior) {
          if (!prior.triggers.includes('alert')) prior.triggers.push('alert');
        } else lanes.push({ name: s.lane, triggers: ['alert'], role: 'scan', maxOpenPRs: null });
      }
    }
    // sre's runs are the service's `maintenance` runs, woken by the app's event triggers (`events/poll.ts`).
    if (ref === 'core:sre')
      lanes.push({ name: 'maintenance', triggers: eventKindsOf(config, app), role: 'maintenance', maxOpenPRs: null });
    const startsWith =
      lanes.length > 0
        ? null
        : ids.has(KIT_STAGES.ask)
          ? STARTS_WITH.answer
          : ids.has(KIT_STAGES.onboard)
            ? STARTS_WITH.onboard
            : null;

    // -- status --
    const sa: StatusAgent = {
      id: w.id,
      agentRef: ref,
      intake: ids.has(KIT_STAGES.triage),
      session: ids.has(SESSION_STAGE),
      review: ids.has(REVIEW_STAGE),
      onboard: ids.has(KIT_STAGES.onboard),
      spec: ids.has(KIT_STAGES.spec),
      verify: ids.has(KIT_STAGES.verify),
      answer: ids.has(KIT_STAGES.ask) || ref === 'core:answer',
      scan: w.pack !== 'core' && w.stages.some((s) => SCAN_STAGE.test(s.id)),
    };
    const st =
      w.id === root
        ? { status: 'active' as const, reason: 'The service’s engine: it runs the blueprint' }
        : agentStatus(sa, { config, app, deploy, reviewKit, askOn });

    // -- defined in --
    const definedIn =
      mode === 'ofs' || !w.source.lock
        ? {
            repo: `${control.owner}/${control.name}`,
            ref: config.commit,
            path: `.factory/workers/${w.id}/worker.md`,
          }
        : {
            repo: ((r) => (r ? `${r.owner}/${r.name}` : null))(packRepo(w.source.lock.git)),
            ref: w.source.lock.commit,
            path: inPack(w.source.lock, `ofs/workers/${w.id}/worker.md`),
          };
    const defRepo = mode === 'ofs' || !w.source.lock ? control : packRepo(w.source.lock.git);

    // A step no selector tells (two scan stages of one agent, a kind no stage composes) shows on the
    // worker whose agent ref is its run's agent, with `stage` null; a run-less one shows nowhere.
    const myLive: AgentLive[] = live
      .filter((l) => (l.stage !== null ? l.stage.worker === w.id : l.agent !== null && l.agent === ref))
      .slice(0, AGENTS_LIMITS.live)
      .map((l) => ({ key: l.key, stage: l.stage ? named(l.stage.id, mask) : null, startedAt: l.startedAt }));

    agents.push({
      id: named(w.id, mask),
      pack: w.pack ? named(w.pack, mask) : null,
      agentRef: ref ? named(ref, mask) : null,
      workerRole: w.front.role ? named(w.front.role, mask) : null,
      kind,
      description: text(w.front.description ?? '', mask),
      definedIn: {
        repo: definedIn.repo,
        ref: definedIn.ref,
        path: named(definedIn.path, mask, AGENTS_LIMITS.text),
        url: servedUrl(defRepo ? githubUrl(defRepo, definedIn.ref, definedIn.path) : null, mask),
      },
      status: st.status,
      statusReason: text(st.reason, mask),
      stages: agentStages,
      from: [...from].slice(0, AGENTS_LIMITS.links).map((s) => named(s, mask)),
      next: [...next].slice(0, AGENTS_LIMITS.links).map((s) => named(s, mask)),
      gates: w.stages
        .flatMap((s) => s.gates.map((g) => ({ stage: s.id, id: g.id, when: g.when === '' ? null : g.when })))
        .slice(0, AGENTS_LIMITS.gates)
        .map((g) => ({
          stage: named(g.stage, mask),
          id: named(g.id, mask),
          when: g.when === null ? null : text(g.when, mask),
        })),
      layers: layers.slice(0, AGENTS_LIMITS.layers).map((l) => ({
        ...l,
        ref: named(l.ref, mask),
        path: l.path === null ? null : named(l.path, mask, AGENTS_LIMITS.text),
        url: servedUrl(l.url, mask),
        description: text(l.description, mask),
        condition: l.condition === null ? null : text(l.condition, mask),
        stages: [...new Set(l.stages)].slice(0, AGENTS_LIMITS.links).map((s) => named(s, mask)),
        problem: l.problem === null ? null : text(l.problem, mask),
        apps: l.apps.slice(0, AGENTS_LIMITS.links).map((s) => named(s, mask)),
      })),
      charter: charter
        ? {
            ...charter,
            path: named(charter.path, mask, AGENTS_LIMITS.text),
            sourcePath: charter.sourcePath === null ? null : named(charter.sourcePath, mask, AGENTS_LIMITS.text),
            url: servedUrl(charter.url, mask),
            problem: charter.problem === null ? null : text(charter.problem, mask),
          }
        : null,
      tools: tools.map((t) => ({ ...t, name: named(t.name, mask) })),
      autonomy,
      lanes: lanes.slice(0, AGENTS_LIMITS.lanes).map((l) => ({
        ...l,
        name: named(l.name, mask),
        triggers: l.triggers.slice(0, AGENTS_LIMITS.links).map((t) => named(t, mask)),
      })),
      startsWith,
      live: myLive,
    });
    // Masking a long body is slow (once per scope: `bodyCache`): yield between agents so the event loop is never held.
    await new Promise<void>((resolve) => setImmediate(resolve));
  }

  const pinned = new Set(pins.map((p) => p.alias as string));
  return {
    mode,
    packs: pins.slice(0, AGENTS_LIMITS.packs).map((p) => ({ name: p.alias, pin: p.lock.commit })),
    unpinnedPacks: WORKER_ADD_ON_PACKS.filter((a) => !pinned.has(a)),
    runner,
    agentsTruncated: workers.length > AGENTS_LIMITS.agents,
    agents,
  };
}
