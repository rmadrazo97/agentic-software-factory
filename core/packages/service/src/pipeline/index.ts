// The pipeline read (api `pipeline.ts`): the blueprint the factory runs, and one app's 30-day step
// stats per stage. Where the blueprint comes from:
// - An OFS install (the applied version is OFS, or the applied commit's `factory.yaml` is): that
//   commit's `.factory/` (`readProtectedTree` at `config.commit`, never a newer head that may be
//   refused). Its `factory.yaml` `blueprint` is the blueprint, and `workers/<id>/worker.md` give the
//   workers. A failed read, or a blueprint that does not parse, is `unavailable`: an OFS install never
//   silently shows the pack's blueprint in place of its own.
// - A legacy tree (`asf.dev/v1alpha1`): the pinned core pack's `ofs/blueprint.yaml` at the commit its
//   lock pins, read through the pack source's OFS read (`ofsPackFiles`: `packs.allow`, the commit
//   itself, the tree hash against the lock), with `ofs/workers/<id>/worker.md`. Cached by lock entry.
// What is served is masked: the values are parsed from the text read, normalised, then every string is
// masked (`ctx.mask`); `yaml` is the masked text (on OFS only the `blueprint:` block), and `lines` are
// given only when the masked text parses to the same stages. Nothing is stored; the log gets the app
// and the part that failed, never a word of a file.
import {
  type AddOnPack,
  ApiError,
  type AppStepStats,
  type LockedPack,
  type Mask,
  PIPELINE_LIMITS,
  type PipelineInput,
  type PipelineOutput,
  type PipelineSource,
  type PipelineStage,
  type PipelineWorker,
  type Repo,
} from '@asf/api';
import { OFS_TREE_PREFIX } from '@asf/factory';
import { FACTORY_YAML_PATH, treeFormatOf } from '../apply-ofs.js';
import type { ServiceContext } from '../context.js';
import { packRepo, packsAllowOf } from '../packs/allow.js';
import { capText, cut, NAME_MAX, type ParsedBlueprint, parseBlueprint, workerOf } from './blueprint.js';
import { stageStats } from './stats.js';

export type PipelineCtx = Pick<ServiceContext, 'forge' | 'factory' | 'store' | 'config' | 'clock' | 'mask' | 'log'> & {
  /**
   * The pack source's OFS read (`LockedPackSource.ofsPackFiles`): a pinned pack's `ofs/**` and
   * `x-asf/**` at its locked commit, checked as at apply. Absent: a legacy tree's blueprint cannot be read.
   */
  packFiles?: (l: LockedPack<'core' | AddOnPack>, allow?: readonly string[]) => Promise<Map<string, Uint8Array>>;
};

const DAY_MS = 86_400_000;
const PACK_BLUEPRINT = 'ofs/blueprint.yaml';
const decoder = new TextDecoder('utf-8', { fatal: true });
const VALID_WORKER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const CACHE_ENTRIES = 4;

/** What was read: the text, where the blueprint sits in it, its parse (of the text as read), the workers. */
export interface Read {
  source: PipelineSource;
  text: string;
  at: readonly string[];
  parsed: ParsedBlueprint;
  /** `worker.md` text by worker id. */
  workerText: (id: string) => string | null;
  /**
   * The Agents read: a file of the tree beside the blueprint, by its path relative to `.factory/` (OFS)
   * or to the pack's `ofs/` (legacy), as a stage's `prompt.file` names it; null when absent or not UTF-8.
   */
  fileText: (rel: string) => string | null;
}

const unavailable = () => new ApiError('unavailable', 'the blueprint could not be read');

const githubUrl = (repo: Repo, ref: string, path: string): string =>
  `https://github.com/${repo.owner}/${repo.name}/blob/${ref}/${path.split('/').map(encodeURIComponent).join('/')}`;

const utf8 = (b: Uint8Array | undefined): string | null => {
  if (!b) return null;
  try {
    return decoder.decode(b);
  } catch {
    return null;
  }
};

function remember<V>(cache: Map<string, V>, key: string, v: V): void {
  cache.delete(key);
  cache.set(key, v);
  while (cache.size > CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** A legacy tree's pack reads, by lock entry (per pack read function, a few commits). */
const packCache = new WeakMap<object, Map<string, Map<string, Uint8Array>>>();

async function packFilesCached(ctx: PipelineCtx, l: LockedPack<'core' | AddOnPack>, allow: readonly string[]) {
  const read = ctx.packFiles as NonNullable<PipelineCtx['packFiles']>;
  let cache = packCache.get(read);
  if (!cache) {
    cache = new Map();
    packCache.set(read, cache);
  }
  const key = `${l.git}\n${l.commit}\n${l.contentHash}\n${l.path ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const files = await read(l, allow);
  remember(cache, key, files);
  return files;
}

/** The applied commit's `.factory/` reads, per forge and commit: an OFS read, or `legacy`. */
const treeCache = new WeakMap<object, Map<string, Read | 'legacy'>>();

/**
 * The applied commit's tree: an OFS blueprint (`Read`), `legacy`, or `unavailable` (thrown) for an
 * OFS install whose tree cannot be read or whose blueprint does not parse.
 */
async function controlRead(ctx: PipelineCtx, commit: string): Promise<Read | 'legacy'> {
  const control = ctx.config.controlRepo;
  let cache = treeCache.get(ctx.forge);
  if (!cache) {
    cache = new Map();
    treeCache.set(ctx.forge, cache);
  }
  const key = `${control.owner}/${control.name}@${commit}`.toLowerCase();
  const hit = cache.get(key);
  if (hit) return hit;
  // The applied version's own format: `operations()` is null exactly on a legacy install.
  const ofsInstall = (ctx.factory.operations?.() ?? null) !== null;
  let files: Map<string, Uint8Array>;
  try {
    const tree = await ctx.forge.readProtectedTree(control, OFS_TREE_PREFIX, commit);
    files = new Map(tree.entries.map((e) => [e.path, new Uint8Array(e.bytes)]));
  } catch (e) {
    ctx.log.warn('pipeline.unreadable', { part: 'control', error: e instanceof Error ? e.name : 'unknown' });
    if (ofsInstall) throw unavailable();
    // A legacy install needs the tree only to tell its format: the applied version already says it.
    return 'legacy';
  }
  const bytes = files.get('factory.yaml');
  if (!ofsInstall && (!bytes || treeFormatOf(bytes) !== 'ofs')) {
    remember(cache, key, 'legacy');
    return 'legacy';
  }
  const text = utf8(bytes);
  const parsed = text === null ? null : parseBlueprint(text, ['blueprint']);
  if (text === null || parsed === null || parsed.block === null) {
    ctx.log.warn('pipeline.unreadable', { part: 'blueprint' });
    throw unavailable();
  }
  const read: Read = {
    source: {
      path: FACTORY_YAML_PATH,
      repo: `${control.owner}/${control.name}`,
      ref: commit,
      url: githubUrl(control, commit, FACTORY_YAML_PATH),
    },
    text,
    at: ['blueprint'],
    parsed,
    workerText: (id) => (VALID_WORKER.test(id) ? utf8(files.get(`workers/${id}/worker.md`)) : null),
    fileText: (rel) => (relPath(rel) ? utf8(files.get(rel)) : null),
  };
  remember(cache, key, read);
  return read;
}

/** A path inside the tree read: relative, no `..`, no empty or dot segment. */
const relPath = (rel: string): boolean =>
  rel.length > 0 && rel.length <= 1024 && rel.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');

/** A legacy tree: the pinned core pack's fragment at its locked commit; `unavailable` when it cannot be read. */
async function packRead(ctx: PipelineCtx, app: string): Promise<Read> {
  const config = ctx.factory.current();
  const lock = config?.pack ?? null;
  if (!config || !lock || !ctx.packFiles) throw unavailable();
  return packReadOf(ctx, app, lock as LockedPack<'core' | AddOnPack>, packsAllowOf(config));
}

/**
 * A pinned pack's fragment (`ofs/blueprint.yaml`) and `ofs/` files at its locked commit, through the
 * pack source's OFS read; `unavailable` when it cannot be read or does not parse. The Agents read
 * reads an add-on pack's fragment this way too.
 */
export async function packReadOf(
  ctx: PipelineCtx,
  app: string,
  lock: LockedPack<'core' | AddOnPack>,
  allow: readonly string[],
): Promise<Read> {
  if (!ctx.packFiles) throw unavailable();
  let files: Map<string, Uint8Array>;
  try {
    files = await packFilesCached(ctx, lock, allow);
  } catch (e) {
    ctx.log.warn('pipeline.unreadable', { app, part: 'pack', error: e instanceof Error ? e.name : 'unknown' });
    throw unavailable();
  }
  const text = utf8(files.get(PACK_BLUEPRINT));
  const parsed = text === null ? null : parseBlueprint(text, []);
  if (text === null || parsed === null) throw unavailable();
  const repo = packRepo(lock.git);
  const path = lock.path ? `${lock.path.replace(/\/+$/, '')}/${PACK_BLUEPRINT}` : PACK_BLUEPRINT;
  return {
    source: {
      path,
      repo: repo ? `${repo.owner}/${repo.name}` : null,
      ref: lock.commit,
      url: repo ? githubUrl(repo, lock.commit, path) : null,
    },
    text,
    at: [],
    parsed,
    workerText: (id) => (VALID_WORKER.test(id) ? utf8(files.get(`ofs/workers/${id}/worker.md`)) : null),
    fileText: (rel) => (relPath(rel) ? utf8(files.get(`ofs/${rel}`)) : null),
  };
}

/**
 * The blueprint as the pipeline read takes it (the Agents read's source too): the applied commit's
 * OFS tree, else the pinned core pack's fragment. `mode` says which.
 */
export async function readBlueprint(ctx: PipelineCtx, app: string): Promise<{ mode: 'ofs' | 'legacy'; read: Read }> {
  const config = ctx.factory.current();
  if (!config) throw unavailable();
  const control = await controlRead(ctx, config.commit);
  return control === 'legacy' ? { mode: 'legacy', read: await packRead(ctx, app) } : { mode: 'ofs', read: control };
}

/**
 * Every string in `v` masked and cut again to the text cap (a mask can lengthen a value: `a@b.co`
 * becomes `[email]`); objects rebuilt with no prototype, so any key stays an own key.
 */
function maskAll<T>(v: T, mask: Mask): T {
  if (typeof v === 'string') return cut(mask(v)) as T;
  if (Array.isArray(v)) return v.map((x) => maskAll(x, mask)) as T;
  if (v !== null && typeof v === 'object') {
    const out: Record<string, unknown> = Object.create(null);
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = maskAll(x, mask);
    return out as T;
  }
  return v;
}

/**
 * The served text and the stages' `lines`. `yaml` is the blueprint's block of the text read (the whole
 * fragment, or `factory.yaml`'s `blueprint:` lines), masked. `lines` come from parsing the text with
 * that block masked in place, and are kept only when it still parses to the same stages at the same
 * place with as many lines: then they are true line numbers of the file, and index what is served.
 */
function served(
  read: Read,
  mask: Mask,
): { yaml: string; truncated: boolean; firstLine: number; lines: Map<string, [number, number]> } {
  const block = read.parsed.block;
  if (block === null) throw unavailable();
  const [from, to] = block;
  const raw = read.text.split('\n');
  const slice = raw.slice(from - 1, to).join('\n');
  const maskedSlice = mask(slice);
  const lines = new Map<string, [number, number]>();
  const cut = capText(raw.length > to ? `${maskedSlice}\n` : maskedSlice);
  const sameCount = maskedSlice.split('\n').length === to - from + 1;
  if (sameCount) {
    const check = [...raw.slice(0, from - 1), maskedSlice, ...raw.slice(to)].join('\n');
    const again = parseBlueprint(check, read.at);
    const same =
      again !== null &&
      again.block?.[0] === from &&
      again.stages.length === read.parsed.stages.length &&
      again.stages.every((st, i) => st.id === read.parsed.stages[i]?.id);
    const lastWhole = from - 1 + cut.complete;
    if (same)
      for (const st of again.stages) if (st.lines !== null && st.lines[1] <= lastWhole) lines.set(st.id, st.lines);
  }
  return { yaml: cut.text, truncated: cut.truncated, firstLine: from, lines };
}

/**
 * The answer from what was read and the store's counts, masked (pure: the table tests drive it with any
 * blueprint text).
 */
export function buildPipeline(read: Read, mask: Mask, counted: AppStepStats): PipelineOutput {
  const shown = served(read, mask);
  const bp = read.parsed;
  // A name stays a name once masked: cut to the schema's longest.
  const named = (n: string) => cut(n, NAME_MAX);
  const stages: PipelineStage[] = maskAll(
    bp.stages.map((s) => ({ ...s, lines: null })),
    mask,
  ).map((s, i) => ({
    ...s,
    id: named(s.id),
    worker: (bp.stages[i]?.worker.length ?? 0) <= NAME_MAX ? named(s.worker) : s.worker,
    gates: s.gates.map((g) => ({ ...g, id: named(g.id) })),
    to: s.to.map((e) => ({ ...e, stage: named(e.stage) })),
    lines: shown.lines.get(bp.stages[i]?.id ?? '') ?? null,
  }));
  const workers: Record<string, PipelineWorker> = Object.create(null);
  for (const id of bp.workerIds) workers[named(cut(mask(id)))] = maskAll(workerOf(read.workerText(id)), mask);
  return {
    source: read.source,
    yaml: shown.yaml,
    truncated: shown.truncated,
    firstLine: shown.firstLine,
    worker: cut(mask(bp.worker)),
    start: cut(mask(bp.start)),
    stages,
    stagesTruncated: bp.stagesTruncated,
    workers,
    stats: stageStats(stages, workers, counted),
  };
}

/**
 * `pipeline`: `not-found` for an app not in the applied config; `unavailable` when no blueprint can
 * be read (as above) or the stats cannot.
 */
export async function readPipeline(ctx: PipelineCtx, input: PipelineInput): Promise<PipelineOutput> {
  const config = ctx.factory.current();
  if (!config || !Object.hasOwn(config.apps, input.app)) throw new ApiError('not-found', 'no such app');
  const control = await controlRead(ctx, config.commit);
  const read = control === 'legacy' ? await packRead(ctx, input.app) : control;
  const since = new Date(ctx.clock.now().getTime() - PIPELINE_LIMITS.windowDays * DAY_MS);
  let counted: AppStepStats;
  try {
    counted = await ctx.store.appStepStats(input.app, { since, recent: PIPELINE_LIMITS.recent });
  } catch (e) {
    ctx.log.warn('pipeline.stats-unreadable', { app: input.app, error: e instanceof Error ? e.name : 'unknown' });
    throw new ApiError('unavailable', 'the step stats could not be read');
  }
  return buildPipeline(read, ctx.mask, counted);
}
