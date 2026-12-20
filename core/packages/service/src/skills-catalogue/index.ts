// The Skills & tools read (api `skills-catalogue.ts`): every skill and tool the factory gives its
// agents, where each is defined, and who uses it. Only facts the factory resolves, each through the
// table or function the launcher itself reads (named where it is used below). Read only: nothing is
// stored, and the log gets the part that failed, never a word of a file.
//
// The mode (`mode`) is the applied config's: OFS when the applied version is OFS (`operations()` is
// non-null exactly then) or the applied commit's `.factory/factory.yaml` is (`treeFormatOf`), else
// legacy (`asf.dev/v1alpha1`). The sources differ, and the answer uses the live one's:
// - legacy: pack skills are what `loadPack` and `loadAddOnPack` read, the pinned packs' own
//   `skills/<name>/SKILL.md` at the locked commit (the pack source's checks: `packs.allow`, the commit,
//   the tree hash), never their `ofs/` tree. Which of them the launcher can use is the pack source's
//   loaded pack (`CorePack.skills`, `AddOnPackContents.skills`); which stage reads each is
//   `PACK_KIT_COMPOSITION` (step kind → kit text) with `KIT_STAGES` (step kind → stage).
// - OFS: the applied commit's vendored `.factory/skills/<pack>-<name>/` and
//   `.factory/workers/<w>/skills/<name>/` (`packFromVendored`), each stage's `x-asf.compose` in the
//   vendored fragments `.factory/x-asf/packs/<pack>/blueprint.yaml`, resolved as `composeStage` does.
// Local skills (`.factory/skills/<name>/`, no pack prefix) are enumerated here on their own (`git
// ls-tree` at the applied commit, sizes first, then `readPathsAt` with `maxBytes`), so an unlisted one
// is shown as `loaded: false`. The apply path (`readFactoryFilesAt` → `withListedSkills`) is not
// touched and still never reads an unlisted folder (X-1).
import {
  ACTIONS,
  type AddOnPack,
  type AddOnPackContents,
  APP_SKILL_MAX_BYTES,
  ApiError,
  type CatalogueSkill,
  type CatalogueTool,
  type CorePack,
  type EffectiveConfig,
  EXPLAIN_STEP_KINDS,
  GET_STEP_INPUT_TOOL,
  type LockedPack,
  type Mask,
  MCP_ACTION_NAMES,
  RAISE_TOOL,
  type Repo,
  SKILLS_CATALOGUE_LIMITS,
  type SkillsCatalogueInput,
  type SkillsCatalogueOutput,
} from '@asf/api';
import { CHECKS_SKILL_DIR, CORE_SKILL_DIRS, KIT_STAGES, NEW_PRODUCT_SKILL_DIR, SIBLING_STAGES } from '@asf/factory';
import { raiseToolAllowed } from '@asf/raise';
import { type Forge, git } from '@asf/seams';
import { ADD_ON_AGENT_SKILLS, PACK_KIT_COMPOSITION } from '@asf/spec';
import { FACTORY_YAML_PATH, treeFormatOf } from '../apply-ofs.js';
import type { ServiceContext } from '../context.js';
import { packRepo, packsAllowOf } from '../packs/allow.js';
import { NEW_PRODUCT_ALIAS, NEW_PRODUCT_SKILL } from '../packs/new-product.js';
import { STEP_VISUAL_SKILLS, VISUAL_ALIAS, visualSkillsFor } from '../packs/visual.js';
import { parseBlueprint } from '../pipeline/blueprint.js';
import { launchRaise } from '../run/raise-launch.js';
import { readPathsAt } from '../skills/read.js';
import { cutBytes, maskText, skillText, workerFrontmatter } from './text.js';

/** The pack source's reads this module uses (`LockedPackSource`); each optional, so a test fakes some. */
export interface SkillsPackReader {
  load?(l: LockedPack, allow?: readonly string[]): Promise<CorePack>;
  loadSecurity?(l: LockedPack<'security'>, allow?: readonly string[]): Promise<AddOnPackContents>;
  loadVisual?(l: LockedPack<'visual'>, allow?: readonly string[]): Promise<AddOnPackContents>;
  loadNewProduct?(l: LockedPack<'new-product'>, allow?: readonly string[]): Promise<{ pack: AddOnPackContents }>;
  /** `LockedPackSource.packReadFiles`: the files `loadPack` reads, at the locked commit, checked. */
  packReadFiles?(l: LockedPack<'core' | AddOnPack>, allow?: readonly string[]): Promise<Map<string, Uint8Array>>;
}

export type SkillsCatalogueCtx = Pick<ServiceContext, 'forge' | 'factory' | 'config' | 'mask' | 'log'> & {
  packs?: SkillsPackReader;
};

const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const FACTORY_DIR = '.factory/';
/** A skill folder name the loaders accept (`NAME_RE` in `loadAddOnPack`, `packFromVendored`). */
const SKILL_NAME = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
/** A worker folder name (the pipeline read's `VALID_WORKER`). */
const VALID_WORKER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
/** Entries of `.factory/` listed at most (a larger tree is `unavailable`, never half read). */
const LISTING_MAX = 20_000;
/** A `worker.md` or a vendored blueprint fragment, read at most. */
const SMALL_FILE_MAX = 256 * 1024;
/** The pack skill text cap `loadPack` and `loadAddOnPack` hold (`PACK_TEXT_MAX_BYTES`). */
const PACK_TEXT_MAX_BYTES = 16 * 1024;
/** Packs in lock order; their `<alias>-` prefix marks a vendored pack skill (factory `BUILT_IN_PACK_ALIASES`). */
const PACK_ORDER = ['core', 'security', 'new-product', 'visual'] as const;
const ACTIONS_PATH = 'core/packages/api/src/actions.ts';
const STEP_INPUT_DESCRIPTION =
  'The input of the current step (the brief, the answers, the spec): every run step reads it from the factory MCP door with its own run token.';
const RAISE_DESCRIPTION =
  'Raise one finding to a person, privately, with evidence. Given to a build, fix, ask or scan step only when the agent’s tools and ceilings.tools both hold it.';

/**
 * Built answers, per forge, by applied commit, mode and pins (masking is the same for all). An
 * incomplete one (a pack or fragment not read) is kept only `INCOMPLETE_TTL_MS`, so a refused pin is
 * asked again soon, but not on every call.
 */
const answerCache = new WeakMap<
  object,
  Map<string, { answer: SkillsCatalogueOutput; holders: readonly Holder[]; until: number | null }>
>();
const ANSWER_CACHE_ENTRIES = 4;
const INCOMPLETE_TTL_MS = 30_000;
/**
 * A description longer than this is not shown (''): the loaders hold 1024 (`SKILL_DESCRIPTION_MAX`),
 * and masking is slow on a long unbroken token, so an outsized one is never masked.
 */
export const DESCRIPTION_MAX_BYTES = 1024;

const unavailable = () => new ApiError('unavailable', 'the skills could not be read');

const githubUrl = (repo: Repo, ref: string, path: string): string =>
  `https://github.com/${repo.owner}/${repo.name}/blob/${ref}/${path.split('/').map(encodeURIComponent).join('/')}`;

/** One skill found, before its text is read. Keyed by `path`, so any folder name stays a plain key. */
interface Found {
  id: string;
  ref: string;
  source: 'local' | 'pack';
  pack: string | null;
  kind: 'skill' | 'kit';
  path: string;
  url: string | null;
  /** The stored size; null when unknown (a pack that did not load). */
  size: number | null;
  /** The bytes already in memory (a pack's read), or the control-repo path to read. */
  bytes?: Uint8Array;
  controlPath?: string;
  maxBytes: number;
  stages: Set<string>;
  workers: Set<string>;
  apps: Set<string>;
  /** False: a local folder no app lists, or a skill the pack's loader does not carry. */
  loadable: boolean;
  problem: string | null;
}

const found = (o: Omit<Found, 'stages' | 'workers' | 'apps' | 'loadable' | 'problem'> & Partial<Found>): Found => ({
  stages: new Set(),
  workers: new Set(),
  apps: new Set(),
  loadable: true,
  problem: null,
  ...o,
});

/** A stage and the stages that compose the same kit (`SIBLING_STAGES`: event runs, a conflict fix). */
function withSiblings(stage: string): string[] {
  return [stage, ...Object.entries(SIBLING_STAGES).flatMap(([s, of]) => (of === stage ? [s] : []))];
}

/**
 * The stages an attached `visual:<name>` joins: AU-19's triage and spec (`STEP_VISUAL_SKILLS`), and
 * AU-20's `explain` at triage, spec and a run's verify (`EXPLAIN_STEP_KINDS`, `explainKitFor`).
 */
export function visualStagesOf(name: string): string[] {
  const out = Object.entries(STEP_VISUAL_SKILLS).flatMap(([stage, names]) =>
    (names as readonly string[]).includes(name) ? [stage] : [],
  );
  if (name === 'explain') for (const k of EXPLAIN_STEP_KINDS) if (!out.includes(k)) out.push(k);
  return out;
}

/** The pinned packs of `config`, in lock order: core (`config.pack`), then each add-on (`addOnPacks`). */
export function pinsOf(
  config: EffectiveConfig,
): { alias: (typeof PACK_ORDER)[number]; lock: LockedPack<'core' | AddOnPack> }[] {
  const out: { alias: (typeof PACK_ORDER)[number]; lock: LockedPack<'core' | AddOnPack> }[] = [];
  if (config.pack) out.push({ alias: 'core', lock: config.pack });
  const add = config.addOnPacks ?? {};
  for (const alias of ['security', 'new-product', 'visual'] as const) {
    const l = add[alias];
    if (l) out.push({ alias, lock: l });
  }
  return out;
}

/** A pack-relative path in its repo (`packs/core/skills/x/SKILL.md` with the lock's `path`). */
const inPack = (lock: LockedPack<'core' | AddOnPack>, rel: string) =>
  lock.path ? `${lock.path.replace(/\/+$/, '')}/${rel}` : rel;

/**
 * One read's state: the control repo's mirror, asked for once and holding the applied commit
 * (`mirrorCommit`: no fetch when the commit is already there), and whether every part was read (only
 * a complete answer is cached).
 */
interface Request {
  forge: Pick<Forge, 'mirror'>;
  control: Repo;
  complete: boolean;
}

function requestOf(ctx: SkillsCatalogueCtx, commit: string): Request {
  const control = ctx.config.controlRepo;
  let mirrored: Promise<{ gitDir: string }> | null = null;
  const mirror = () => {
    mirrored ??= ctx.forge.mirrorCommit ? ctx.forge.mirrorCommit(control, commit) : ctx.forge.mirror(control);
    return mirrored;
  };
  return { forge: { mirror }, control, complete: true };
}

/** A name or path as served: masked, cut to a schema name (200), never empty. */
function named(s: string, mask: Mask, max = 200): string {
  const t = cutBytes(mask(s), max).text;
  return t === '' ? '?' : t;
}

/** The control repo's `.factory/` at `commit`: every regular file's size, by repo path. */
async function listFactory(rq: Request, commit: string): Promise<Map<string, number>> {
  const { gitDir } = await rq.forge.mirror(rq.control);
  const r = await git(['ls-tree', '-r', '-l', '-z', '--full-tree', commit, '--', FACTORY_DIR], {
    gitDir,
    check: false,
  });
  if (r.code !== 0) throw new Error('ls-tree');
  const out = new Map<string, number>();
  for (const rec of r.stdoutBuffer.toString('utf8').split('\0')) {
    if (rec === '') continue;
    const tab = rec.indexOf('\t');
    if (tab < 0) continue;
    const [mode, type, , size] = rec.slice(0, tab).trim().split(/ +/);
    const path = rec.slice(tab + 1);
    // Regular files only: a link or a submodule is never read.
    if (type !== 'blob' || (mode !== '100644' && mode !== '100755')) continue;
    const n = Number(size);
    if (!Number.isSafeInteger(n) || n < 0) continue;
    out.set(path, n);
    if (out.size > LISTING_MAX) throw new Error('too many entries');
  }
  return out;
}

/** Small control-repo files (worker.md, fragments), each read only within `SMALL_FILE_MAX`. */
async function readSmall(
  rq: Request,
  commit: string,
  listing: ReadonlyMap<string, number>,
  paths: readonly string[],
): Promise<Map<string, Uint8Array | null>> {
  const want = paths.filter((p) => (listing.get(p) ?? Number.POSITIVE_INFINITY) <= SMALL_FILE_MAX);
  const read = await readPathsAt(rq.forge, rq.control, commit, want, { maxBytes: SMALL_FILE_MAX });
  return new Map(paths.map((p) => [p, read.get(p) ?? null]));
}

/** A legacy tree's raw pack reads, by lock entry, per pack reader (a few commits). */
const packCache = new WeakMap<object, Map<string, Map<string, Uint8Array>>>();
const CACHE_ENTRIES = 8;

async function packFiles(
  packs: SkillsPackReader,
  lock: LockedPack<'core' | AddOnPack>,
  allow: readonly string[],
): Promise<Map<string, Uint8Array>> {
  const read = packs.packReadFiles;
  if (!read) throw new Error('no pack read');
  let cache = packCache.get(packs);
  if (!cache) {
    cache = new Map();
    packCache.set(packs, cache);
  }
  const key = `${lock.alias}\n${lock.git}\n${lock.commit}\n${lock.contentHash}\n${lock.path ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const files = await read.call(packs, lock, allow);
  cache.delete(key);
  cache.set(key, files);
  while (cache.size > CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  return files;
}

/** The pack source's loaded pack for a pin (the resolver the launcher reads), or why it did not load. */
async function loadedPack(
  packs: SkillsPackReader | undefined,
  alias: (typeof PACK_ORDER)[number],
  lock: LockedPack<'core' | AddOnPack>,
  allow: readonly string[],
): Promise<{ core?: CorePack; addOn?: AddOnPackContents } | { failed: string }> {
  const why = (e: unknown) => ({ failed: e instanceof Error && 'check' in e ? String(e.check) : 'unavailable' });
  try {
    if (alias === 'core' && packs?.load) return { core: await packs.load.call(packs, lock as LockedPack, allow) };
    if (alias === 'security' && packs?.loadSecurity)
      return { addOn: await packs.loadSecurity.call(packs, lock as LockedPack<'security'>, allow) };
    if (alias === 'visual' && packs?.loadVisual)
      return { addOn: await packs.loadVisual.call(packs, lock as LockedPack<'visual'>, allow) };
    if (alias === 'new-product' && packs?.loadNewProduct)
      return { addOn: (await packs.loadNewProduct.call(packs, lock as LockedPack<'new-product'>, allow)).pack };
  } catch (e) {
    return why(e);
  }
  return { failed: 'unavailable' };
}

/**
 * A run tool's holder: who may be given it, its tools, the step kind it runs, and where it is declared.
 * `name`: the OFS worker id, or the legacy pack agent ref (`core:implementer`). Exported for the Agents
 * read, which shows each holder's `raise` as the launch decides it.
 */
export interface Holder {
  name: string;
  tools: readonly string[] | null | undefined;
  stepKind: string;
  path: string | null;
}

/** The `raise` row: its holders, and `allowed` as the launch decides it (`raiseToolAllowed`). */
function raiseTool(holders: readonly Holder[], config: EffectiveConfig, mask: Mask): CatalogueTool {
  const holding = holders.filter((h) => (h.tools ?? []).includes(RAISE_TOOL));
  return {
    name: RAISE_TOOL,
    group: 'run',
    description: RAISE_DESCRIPTION,
    workers: holding.slice(0, SKILLS_CATALOGUE_LIMITS.links).map((h) => named(h.name, mask)),
    path: holding[0] ? named(holding[0].path ?? '', mask, SKILLS_CATALOGUE_LIMITS.text) : null,
    allowed: holding.some((h) =>
      raiseToolAllowed({ stepKind: h.stepKind, agentTools: h.tools, ceilingsTools: config.policy.ceilings.tools }),
    ),
  };
}

/**
 * The tools rows: `get_step_input` (every run step: the MCP door serves it to step and session
 * tokens, `GET_STEP_INPUT_TOOL`), `raise` (gated by `ceilings.tools`), then the MCP door's action tools
 * for the owner's agents (`MCP_ACTION_NAMES`, each action's `summary`). The door's tools behind a
 * switch (`ask`, `operations`, `slots`, `settings_propose`) and the sandbox tools are left out: whether
 * they are served depends on the running service, not on the config read here.
 */
function toolsOf(holders: readonly Holder[], config: EffectiveConfig, mask: Mask): CatalogueTool[] {
  const mcp: CatalogueTool[] = MCP_ACTION_NAMES.filter((n) => ACTIONS[n].mcpTool !== GET_STEP_INPUT_TOOL).map((n) => ({
    name: ACTIONS[n].mcpTool as string,
    group: 'mcp',
    description: cutBytes(ACTIONS[n].summary, SKILLS_CATALOGUE_LIMITS.text).text,
    workers: [],
    path: ACTIONS_PATH,
    allowed: null,
  }));
  const stepInput: CatalogueTool = {
    name: GET_STEP_INPUT_TOOL,
    group: 'run',
    description: STEP_INPUT_DESCRIPTION,
    workers: ['*'],
    path: ACTIONS_PATH,
    allowed: null,
  };
  return [stepInput, raiseTool(holders, config, mask), ...mcp].slice(0, SKILLS_CATALOGUE_LIMITS.tools);
}

/** Which apps attach each skill ref (`apps.<app>.skills`, the factory-wide tier already first in it). */
function appsByRef(config: EffectiveConfig): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const [app, entry] of Object.entries(config.apps)) {
    for (const s of entry.skills ?? []) {
      const set = out.get(s.ref) ?? new Set<string>();
      set.add(app);
      out.set(s.ref, set);
    }
  }
  return out;
}

/** Local skill folders (`.factory/skills/<name>/SKILL.md`, no pack prefix) found in the listing. */
function localSkillsOf(
  listing: ReadonlyMap<string, number>,
  packAliases: readonly string[],
  control: Repo,
  commit: string,
) {
  const out: Found[] = [];
  for (const [path, size] of listing) {
    const m = /^\.factory\/skills\/([^/]+)\/SKILL\.md$/.exec(path);
    const name = m?.[1];
    if (name === undefined || packAliases.some((a) => name.startsWith(`${a}-`))) continue;
    out.push(
      found({
        id: name,
        ref: name,
        source: 'local',
        pack: null,
        kind: 'skill',
        path,
        url: githubUrl(control, commit, path),
        size,
        controlPath: path,
        maxBytes: APP_SKILL_MAX_BYTES,
      }),
    );
  }
  return out;
}

/** Links each local skill to the apps that list it; an unlisted one is not loaded (`withListedSkills`). */
function linkLocal(locals: Found[], byRef: ReadonlyMap<string, Set<string>>): void {
  for (const f of locals) {
    for (const a of byRef.get(f.ref) ?? []) f.apps.add(a);
    if (f.apps.size === 0) f.loadable = false;
  }
}

/** The legacy tree: the pinned packs' `skills/` as their loaders read them, with the composition tables. */
async function legacySkills(
  ctx: SkillsCatalogueCtx,
  rq: Request,
  config: EffectiveConfig,
  byRef: ReadonlyMap<string, Set<string>>,
): Promise<{ skills: Found[]; holders: Holder[] }> {
  const allow = packsAllowOf(config);
  const skills: Found[] = [];
  const holders: Holder[] = [];
  const pins = pinsOf(config);
  for (const { alias, lock } of pins) {
    const repo = packRepo(lock.git);
    const url = (rel: string) => (repo ? githubUrl(repo, lock.commit, inPack(lock, rel)) : null);
    const loaded = await loadedPack(ctx.packs, alias, lock, allow);
    let files: Map<string, Uint8Array> | null = null;
    try {
      files = ctx.packs ? await packFiles(ctx.packs, lock, allow) : null;
    } catch (e) {
      rq.complete = false;
      ctx.log.warn('skills.unreadable', { part: 'pack', pack: alias, error: e instanceof Error ? e.name : 'unknown' });
    }
    const ofPack: Found[] = [];
    if (files) {
      for (const [rel, bytes] of files) {
        const m = /^skills\/([^/]+)\/SKILL\.md$/.exec(rel);
        const name = m?.[1];
        // Only a name the loaders accept (`NAME_RE`): any other folder is never a skill they carry.
        if (name === undefined || !SKILL_NAME.test(name)) continue;
        ofPack.push(
          found({
            id: name,
            ref: `${alias}:${name}`,
            source: 'pack',
            pack: alias,
            kind: 'skill',
            path: inPack(lock, rel),
            url: url(rel),
            size: bytes.length,
            bytes,
            maxBytes: PACK_TEXT_MAX_BYTES,
          }),
        );
      }
    } else {
      // The pack could not be read: each ref an app attaches to it is shown with why (its steps are
      // refused at launch, fail closed), never left out.
      for (const ref of byRef.keys()) {
        if (!ref.startsWith(`${alias}:`)) continue;
        const name = ref.slice(alias.length + 1);
        const rel = `skills/${name}/SKILL.md`;
        ofPack.push(
          found({
            id: name,
            ref,
            source: 'pack',
            pack: alias,
            kind: 'skill',
            path: inPack(lock, rel),
            url: url(rel),
            size: null,
            maxBytes: PACK_TEXT_MAX_BYTES,
            problem: `the pinned ${alias} pack could not be read`,
          }),
        );
      }
    }
    const byName = new Map(ofPack.map((f) => [f.id, f]));
    // The loader's own skills (`CorePack.skills`, `AddOnPackContents.skills`): what a launch can use.
    const carried =
      'failed' in loaded
        ? null
        : new Set(Object.keys((loaded.core?.skills ?? loaded.addOn?.skills ?? {}) as Record<string, unknown>));
    if ('failed' in loaded) rq.complete = false;
    for (const f of ofPack) {
      if ('failed' in loaded) {
        f.problem ??= `the pinned ${alias} pack was refused by its loader (${loaded.failed})`;
        f.loadable = false;
      } else if (!carried?.has(f.id)) f.loadable = false;
      for (const a of byRef.get(f.ref) ?? []) f.apps.add(a);
    }
    const link = (name: string, stages: readonly string[]) => {
      const f = byName.get(name);
      if (f && carried?.has(name)) for (const s of stages) f.stages.add(s);
    };
    if (alias === 'core' && !('failed' in loaded) && loaded.core) {
      const core = loaded.core;
      // `loadPack` composes each step kind's kit text from `PACK_KIT_COMPOSITION`; `KIT_STAGES` names
      // the blueprint stage of that kind (and `SIBLING_STAGES` the stages composing the same kit).
      for (const [kind, parts] of Object.entries(PACK_KIT_COMPOSITION)) {
        const stage = (KIT_STAGES as Record<string, string>)[kind];
        if (!stage) continue;
        for (const p of parts) if (p.startsWith('skill:')) link(p.slice('skill:'.length), withSiblings(stage));
      }
      // AU-4: `autonomy.review.kitText` is `run` then `core:review` (`autonomyOf`), the review stage's.
      if (core.autonomy?.review) link('review', ['review']);
      // V5-10: `withRaiseSkill` adds `core:raise` to a launch that carries the tool (`launchRaise`;
      // an ask step by the answer card's tools).
      if (launchRaise('build', config)) link('raise', [...withSiblings('build'), ...withSiblings('fix')]);
      const ceilingsTools = config.policy.ceilings.tools;
      if (raiseToolAllowed({ stepKind: 'ask', agentTools: core.agents.answer?.tools ?? null, ceilingsTools }))
        link('raise', ['ask']);
      // The legacy run agents and their tools: the lane's effective tools (`lane.agentTools`, from the
      // implementer's `spec.tools`) for build and fix, the answer card's for ask.
      holders.push({
        name: 'core:implementer',
        tools: config.lane.agentTools ?? null,
        stepKind: 'build',
        path: inPack(lock, 'agents/implementer.md'),
      });
      if (core.agents.answer)
        holders.push({
          name: 'core:answer',
          tools: core.agents.answer.tools ?? null,
          stepKind: 'ask',
          path: inPack(lock, 'agents/answer.md'),
        });
    }
    if (alias === VISUAL_ALIAS && carried) {
      for (const app of Object.keys(config.apps))
        for (const n of visualSkillsFor(config, app)) link(n, visualStagesOf(n));
    }
    // v1.x NPR: while pinned, the new-product skill joins every spec step (`withNewProductSkill`).
    if (alias === NEW_PRODUCT_ALIAS && carried) link(NEW_PRODUCT_SKILL, ['spec']);
    if (alias === 'security' && !('failed' in loaded) && loaded.addOn) {
      // VS-2: a scan lane's add-on agent reads its own skill, or `ADD_ON_AGENT_SKILLS`'s (`addOnKitText`).
      for (const [name, agent] of Object.entries(loaded.addOn.agents)) {
        const skillRef = Object.hasOwn(ADD_ON_AGENT_SKILLS, agent.name)
          ? (ADD_ON_AGENT_SKILLS[agent.name] as string)
          : agent.name;
        const f = byName.get(skillRef.slice(alias.length + 1));
        if (f && carried?.has(f.id)) f.workers.add(agent.name);
        holders.push({
          name: agent.name,
          tools: agent.tools ?? null,
          stepKind: 'scan',
          path: inPack(lock, `agents/${name}.md`),
        });
      }
    }
    skills.push(...ofPack.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
  }
  return { skills, holders };
}

/** The OFS tree: the applied commit's vendored pack skills and worker kits, and the fragments' compose. */
async function ofsSkills(
  ctx: SkillsCatalogueCtx,
  rq: Request,
  config: EffectiveConfig,
  commit: string,
  listing: ReadonlyMap<string, number>,
  byRef: ReadonlyMap<string, Set<string>>,
  aliases: readonly string[],
): Promise<{ skills: Found[]; holders: Holder[] }> {
  const control = ctx.config.controlRepo;
  const workerFiles = [...listing.keys()].filter((p) => /^\.factory\/workers\/[^/]+\/worker\.md$/.test(p));
  const fragmentFiles = [...listing.keys()].filter((p) => /^\.factory\/x-asf\/packs\/[^/]+\/blueprint\.yaml$/.test(p));
  const small = await readSmall(rq, commit, listing, [...workerFiles, ...fragmentFiles]);
  const workers = new Map<
    string,
    { pack: string | null; agentRef: string | null; tools: string[] | null; path: string }
  >();
  for (const p of workerFiles) {
    const w = p.split('/')[2] as string;
    // A worker folder name as `readWorkers` and the pipeline read take it; any other is left out.
    if (!VALID_WORKER.test(w)) continue;
    workers.set(w, { ...workerFrontmatter(small.get(p) ?? null), path: p });
  }
  const byPath = new Map<string, Found>();
  const aliasOf = (name: string) => aliases.find((a) => name.startsWith(`${a}-`)) ?? null;
  for (const [path, size] of listing) {
    const general = /^\.factory\/skills\/([^/]+)\/SKILL\.md$/.exec(path);
    const kit = /^\.factory\/workers\/([^/]+)\/skills\/([^/]+)\/SKILL\.md$/.exec(path);
    const name = general?.[1] ?? kit?.[2];
    if (name === undefined) continue;
    const worker = kit?.[1] ?? null;
    if (worker !== null && !VALID_WORKER.test(worker)) continue;
    const alias = worker !== null ? (workers.get(worker)?.pack ?? aliasOf(name)) : aliasOf(name);
    if (alias === null) continue; // a local skill: `localSkillsOf`
    if (!SKILL_NAME.test(name)) continue; // never a name the pack's loader accepts
    // `CORE_SKILL_DIRS`: a core skill's config name (`core:verify`) by its folder (`core-verify`).
    const coreKey = alias === 'core' ? Object.entries(CORE_SKILL_DIRS).find(([, d]) => d === name)?.[0] : undefined;
    const short = coreKey ?? (name.startsWith(`${alias}-`) ? name.slice(alias.length + 1) : name);
    const f = found({
      id: name,
      ref: `${alias}:${short}`,
      source: 'pack',
      pack: alias,
      kind: worker !== null ? 'kit' : 'skill',
      path,
      url: githubUrl(control, commit, path),
      size,
      controlPath: path,
      maxBytes: PACK_TEXT_MAX_BYTES,
    });
    if (worker !== null) f.workers.add(worker);
    byPath.set(path, f);
  }
  // Each stage's `x-asf.compose` `skill:<name>`: the stage worker's own kit first, else the pack skill
  // (`composeStage`, factory `pack-from-vendored.ts`).
  const stageWorker = new Map<string, string>();
  for (const p of fragmentFiles) {
    const bytes = small.get(p);
    let text: string | null = null;
    try {
      text = bytes ? new TextDecoder('utf-8', { fatal: true }).decode(bytes) : null;
    } catch {
      text = null;
    }
    const parsed = text === null ? null : parseBlueprint(text, []);
    if (!parsed) {
      rq.complete = false;
      ctx.log.warn('skills.unreadable', { part: 'fragment' });
      continue;
    }
    for (const st of parsed.stages) {
      stageWorker.set(st.id, st.worker);
      for (const part of st.compose) {
        if (!part.startsWith('skill:')) continue;
        const n = part.slice('skill:'.length);
        const own = byPath.get(`.factory/workers/${st.worker}/skills/${n}/SKILL.md`);
        (own ?? byPath.get(`.factory/skills/${n}/SKILL.md`))?.stages.add(st.id);
      }
    }
  }
  const linkDir = (dir: string, stages: readonly string[]) => {
    const f = byPath.get(`.factory/skills/${dir}/SKILL.md`);
    if (f) for (const s of stages) if (stageWorker.has(s)) f.stages.add(s);
  };
  // AU-6: `core-checks` joins every build and fix step (`withChecksRule`); V5-10: `core-raise` a launch
  // that carries the tool (`withRaiseSkill`, `launchRaise`).
  linkDir(CHECKS_SKILL_DIR, [...withSiblings('build'), ...withSiblings('fix')]);
  if (launchRaise('build', config)) linkDir(CORE_SKILL_DIRS.raise, [...withSiblings('build'), ...withSiblings('fix')]);
  // The core run agents by `x-asf.agentRef`, as `packFromVendored` finds them (`CorePack.agents`).
  const agent = (ref: string) => [...workers].find(([, x]) => x.agentRef === ref);
  const answer = agent('core:answer');
  const ceilingsTools = config.policy.ceilings.tools;
  // V5-10: an ask step carries `raise` (and its skill) by the answer card's tools.
  if (answer && raiseToolAllowed({ stepKind: 'ask', agentTools: answer[1].tools, ceilingsTools }))
    linkDir(CORE_SKILL_DIRS.raise, ['ask']);
  // v1.x NPR: while pinned, the new-product skill joins every spec step (`withNewProductSkill`), its
  // vendored folder `NEW_PRODUCT_SKILL_DIR`; no fragment composes it.
  if (config.addOnPacks?.[NEW_PRODUCT_ALIAS]) {
    const f = byPath.get(`.factory/${NEW_PRODUCT_SKILL_DIR}SKILL.md`);
    if (f && stageWorker.has('spec')) f.stages.add('spec');
  }
  // App refs: a pack ref `<alias>:<name>` is the vendored folder `<alias>-<name>` (§5.4), core's by `CORE_SKILL_DIRS`.
  for (const [ref, apps] of byRef) {
    const i = ref.indexOf(':');
    if (i < 0) continue;
    const alias = ref.slice(0, i);
    const name = ref.slice(i + 1);
    const dir =
      alias === 'core' && Object.hasOwn(CORE_SKILL_DIRS, name)
        ? CORE_SKILL_DIRS[name as keyof typeof CORE_SKILL_DIRS]
        : `${alias}-${name}`;
    const f = byPath.get(`.factory/skills/${dir}/SKILL.md`);
    if (!f) continue;
    for (const a of apps) f.apps.add(a);
    // As `visualSkillsFor`: only while the visual pack is pinned, for a pack ref of it.
    if (alias === VISUAL_ALIAS && config.addOnPacks?.visual) {
      const attached = [...apps].some((a) => visualSkillsFor(config, a).includes(name as never));
      if (attached) for (const st of visualStagesOf(name)) f.stages.add(st);
    }
  }
  // The `raise` holders as the launcher decides (`run/executor.ts`): build and fix by the lane's
  // tools (`launchRaise`, the implementer's), ask by the answer card's, a scan by its add-on agent's.
  // Any other worker is never given the tool, whatever its `x-asf.tools` says.
  const holders: Holder[] = [];
  const implementer = agent('core:implementer');
  if (implementer)
    holders.push({
      name: implementer[0],
      tools: config.lane.agentTools ?? null,
      stepKind: 'build',
      path: implementer[1].path,
    });
  if (answer) holders.push({ name: answer[0], tools: answer[1].tools, stepKind: 'ask', path: answer[1].path });
  for (const [w, x] of workers)
    if (x.pack !== null && x.pack !== 'core' && x.agentRef === `${x.pack}:${w}`)
      holders.push({ name: w, tools: x.tools, stepKind: 'scan', path: x.path });
  const order = (f: Found) => [PACK_ORDER.indexOf(f.pack as never), f.kind === 'kit' ? 1 : 0, f.path] as const;
  const skills = [...byPath.values()].sort((a, b) => {
    const [x, y] = [order(a), order(b)];
    return x[0] - y[0] || x[1] - y[1] || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0);
  });
  return { skills, holders };
}

/**
 * A skill's URL as served: null when it is over the schema's cap (`url` is at most
 * `SKILLS_CATALOGUE_LIMITS.text`), or when the mask would change it (a URL holds the path).
 */
export function servedUrl(url: string | null, mask: Mask): string | null {
  if (url === null || url.length > SKILLS_CATALOGUE_LIMITS.text) return null;
  return mask(url) === url ? url : null;
}

/** One found skill, read and shown: masked, within its own cap and the total that is `left`. */
function shown(f: Found, bytes: Uint8Array | null, mask: Mask, left: { bytes: number; full: boolean }): CatalogueSkill {
  const base = {
    id: named(f.id, mask),
    ref: named(f.ref, mask),
    source: f.source,
    // A kit's pack is its worker.md's `x-asf.pack` (any text): masked and cut as every name.
    pack: f.pack === null ? null : named(f.pack, mask),
    kind: f.kind,
    path: named(f.path, mask, SKILLS_CATALOGUE_LIMITS.text),
    url: servedUrl(f.url, mask),
    bytes: f.size,
    // Loaded: something the factory resolves uses it (a stage's kit, a worker's kit, an app's list).
    loaded: f.loadable && f.problem === null && f.stages.size + f.workers.size + f.apps.size > 0,
    usedBy: {
      stages: [...f.stages].slice(0, SKILLS_CATALOGUE_LIMITS.links).map((s) => named(s, mask)),
      workers: [...f.workers].slice(0, SKILLS_CATALOGUE_LIMITS.links).map((s) => named(s, mask)),
      apps: [...f.apps].slice(0, SKILLS_CATALOGUE_LIMITS.links),
    },
  };
  const out = (o: { description: string; body: string; truncated: boolean; problem: string | null }) =>
    ({ ...base, ...o, loaded: base.loaded && o.problem === null }) as CatalogueSkill;
  if (f.problem !== null)
    return out({ description: '', body: '', truncated: false, problem: maskText(f.problem, mask) });
  if (f.size !== null && f.size > f.maxBytes)
    return out({ description: '', body: '', truncated: false, problem: `over ${f.maxBytes} bytes` });
  if (bytes === null) return out({ description: '', body: '', truncated: false, problem: 'unreadable' });
  const t = skillText(bytes);
  if (!t.ok) return out({ description: '', body: '', truncated: false, problem: t.problem });
  const description =
    new TextEncoder().encode(t.description).length > DESCRIPTION_MAX_BYTES ? '' : maskText(t.description, mask);
  // Past the total, this body and every later one are '' (the api: "the rest are ''"), unmasked.
  if (left.full) return out({ description, body: '', truncated: true, problem: null });
  const body = cutBytes(mask(t.body), SKILLS_CATALOGUE_LIMITS.bodyBytes);
  const size = new TextEncoder().encode(body.text).length;
  if (size > left.bytes) {
    left.full = true;
    return out({ description, body: '', truncated: true, problem: null });
  }
  left.bytes -= size;
  return out({ description, body: body.text, truncated: body.cut, problem: null });
}

/**
 * `skills`: `not-found` for an app not in the applied config; `unavailable` when the control repo's
 * `.factory/` cannot be listed at the applied commit. A pack that cannot be read is shown on its skills
 * (`problem`), never as an error of the whole read.
 */
export async function readSkillsCatalogue(
  ctx: SkillsCatalogueCtx,
  input: SkillsCatalogueInput,
): Promise<SkillsCatalogueOutput> {
  return (await resolveSkillsCatalogue(ctx, input)).answer;
}

/**
 * The resolver behind `readSkillsCatalogue`, shared with the Agents read: the answer (mode, pins, every
 * skill with the stages, workers and apps that use it) and the `raise` holders as the launcher decides
 * them. Same errors, same cache.
 */
export async function resolveSkillsCatalogue(
  ctx: SkillsCatalogueCtx,
  input: SkillsCatalogueInput,
): Promise<{ answer: SkillsCatalogueOutput; holders: readonly Holder[] }> {
  const config = ctx.factory.current();
  if (!config || !Object.hasOwn(config.apps, input.app)) throw new ApiError('not-found', 'no such app');
  const commit = config.commit;
  if (!OBJECT_ID.test(commit)) throw unavailable();
  const control = ctx.config.controlRepo;
  const ofsApplied = (ctx.factory.operations?.() ?? null) !== null;
  // The answer is factory-wide (the app is only checked): one per applied commit, mode and pins.
  const pins = pinsOf(config);
  const key = [
    `${control.owner}/${control.name}`.toLowerCase(),
    commit,
    ofsApplied,
    ...pins.map((p) => `${p.alias}@${p.lock.git}@${p.lock.commit}@${p.lock.contentHash}@${p.lock.path ?? ''}`),
  ].join('\n');
  let cache = answerCache.get(ctx.forge);
  if (!cache) {
    cache = new Map();
    answerCache.set(ctx.forge, cache);
  }
  const hit = cache.get(key);
  if (hit && (hit.until === null || hit.until > Date.now())) return { answer: hit.answer, holders: hit.holders };
  const rq = requestOf(ctx, commit);
  let listing: Map<string, number>;
  try {
    listing = await listFactory(rq, commit);
  } catch (e) {
    ctx.log.warn('skills.unreadable', { part: 'control', error: e instanceof Error ? e.name : 'unknown' });
    throw unavailable();
  }
  let mode: 'legacy' | 'ofs' = ofsApplied ? 'ofs' : 'legacy';
  if (mode === 'legacy') {
    const y = await readSmall(rq, commit, listing, [FACTORY_YAML_PATH]).catch(() => null);
    if (y && treeFormatOf(y.get(FACTORY_YAML_PATH) ?? null) === 'ofs') mode = 'ofs';
  }
  const byRef = appsByRef(config);
  const aliases = [...new Set([...PACK_ORDER, ...pins.map((p) => p.alias)])].sort((a, b) => b.length - a.length);
  // A legacy tree reserves no folder name: every `.factory/skills/<name>/` is local. On OFS a
  // `<alias>-` folder is a vendored pack skill (§5.4), never a local one.
  const locals = localSkillsOf(listing, mode === 'ofs' ? aliases : [], control, commit);
  linkLocal(locals, byRef);
  const packed =
    mode === 'legacy'
      ? await legacySkills(ctx, rq, config, byRef)
      : await ofsSkills(ctx, rq, config, commit, listing, byRef, aliases);
  const all = [...locals.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)), ...packed.skills];
  const listed = all.slice(0, SKILLS_CATALOGUE_LIMITS.skills);
  // Sizes first: only the listed skills within their cap are read, the control repo's in one pass.
  const toRead = listed.filter(
    (f) => f.controlPath !== undefined && f.problem === null && f.size !== null && f.size <= f.maxBytes,
  );
  let read: Map<string, Buffer | null>;
  try {
    read = await readPathsAt(
      rq.forge,
      control,
      commit,
      toRead.map((f) => f.controlPath as string),
      { maxBytes: Math.max(APP_SKILL_MAX_BYTES, PACK_TEXT_MAX_BYTES) },
    );
  } catch (e) {
    ctx.log.warn('skills.unreadable', { part: 'skill', error: e instanceof Error ? e.name : 'unknown' });
    throw unavailable();
  }
  const left = { bytes: SKILLS_CATALOGUE_LIMITS.totalBytes, full: false };
  // In order (`left` is spent in it), yielding between skills: masking a long body is slow, and the
  // read must not hold the service's event loop for all of them at once.
  const skills: CatalogueSkill[] = [];
  for (const f of listed) {
    skills.push(shown(f, f.bytes ?? (f.controlPath ? (read.get(f.controlPath) ?? null) : null), ctx.mask, left));
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  const answer: SkillsCatalogueOutput = {
    mode,
    pin: pins.slice(0, SKILLS_CATALOGUE_LIMITS.pins).map((p) => ({ pack: p.alias, ref: p.lock.commit })),
    control: { repo: `${control.owner}/${control.name}`, ref: commit },
    skills,
    skillsTruncated: all.length > listed.length,
    tools: toolsOf(packed.holders, config, ctx.mask),
  };
  // A complete answer is kept; an incomplete one only briefly (a pack or fragment not read is asked
  // again after `INCOMPLETE_TTL_MS`).
  cache.delete(key);
  cache.set(key, { answer, holders: packed.holders, until: rq.complete ? null : Date.now() + INCOMPLETE_TTL_MS });
  while (cache.size > ANSWER_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  return { answer, holders: packed.holders };
}
