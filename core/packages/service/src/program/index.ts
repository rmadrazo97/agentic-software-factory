// `Programs` (v0.3, V3-14; plan-v0.3 §3.2): on the merge of a Program run's pull request, one
// child item per merged spec file: `triaged`, route `brief`, a draft brief from the file's title,
// goal and criteria (`parseSpecFile`), `parent_id` set, the parent's requester and app
// (`store.createChildItems`). Fix round (security review m1): the files are read at the merge
// commit, so the children say what the owner merged, not what the step reported. Each child needs
// its own accept (signals 1): nothing here queues or runs anything. Idempotent per run: a second
// call returns the same keys and writes nothing. The review module's merge hook (V3-12) calls
// `spawn`; it refuses (throws `ProgramRefused`) unless the pull request is merged.
import {
  DRAFT_BRIEF_EXPIRY_DAYS,
  type Mask,
  type Repo,
  type Run,
  ShaSchema,
  type SpecEntry,
  type StoreQueries,
  specDir,
  type WorkItem,
} from '@asf/api';
import { type Clock, type Forge, git } from '@asf/seams';
import type { AppliedConfig, Programs, ServiceLogger } from '../context.js';
import { childDrafts, PROGRAM_SPEC_FILE, parseSpecFile } from './children.js';

export {
  type ChildDrafts,
  childDrafts,
  PROGRAM_SPEC_FILE,
  ProgramSpecsSchema,
  parseSpecFile,
  type SpecFileFields,
} from './children.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Items read when looking for a parent's existing children (one app's recent items). */
const CHILD_SCAN_LIMIT = 500;

export const PROGRAM_REFUSALS = [
  'unknown-run',
  'not-program',
  'not-merged',
  'unreadable',
  /** No stored spec list for the run (never recorded, or expired). */
  'no-specs',
  'invalid-specs',
  'hidden-text',
] as const;
export type ProgramRefusal = (typeof PROGRAM_REFUSALS)[number];

/** Refusals no later try can change: the merged files are what they are (lifecycle review M4). */
const PERMANENT: readonly ProgramRefusal[] = ['no-specs', 'invalid-specs', 'hidden-text'];

/** A merged spec file larger than this is refused (`invalid-specs`): a spec is read in minutes. */
const SPEC_FILE_BYTES_MAX = 256 * 1024;

/** `spawn` refused: no child was created. `permanent`: retrying cannot help. */
export class ProgramRefused extends Error {
  override readonly name = 'ProgramRefused';
  readonly permanent: boolean;
  constructor(readonly check: ProgramRefusal) {
    super(`program spawn refused: ${check}`);
    this.permanent = PERMANENT.includes(check);
  }
}

/**
 * Where a Program run's validated spec list (the step's output) is kept between its `spec` step
 * and the merge. Fix round: no longer what children are made from (the merged files are); kept
 * for the record and for callers that read it.
 */
export interface ProgramSpecSource {
  specsOf(run: Run): Promise<unknown | null>;
}

/**
 * A spec source over a `run_text` row holding the masked `SpecEntry[]` JSON. `textIdOf` names a
 * run's row (with the requested `runs.specs_text_id`: `(run) => run.specsTextId`).
 */
export function textSpecSource(
  store: Pick<StoreQueries, 'getText'>,
  textIdOf: (run: Run) => string | null,
): ProgramSpecSource {
  return {
    async specsOf(run) {
      const id = textIdOf(run);
      if (!id) return null;
      const body = await store.getText(id);
      if (body === null) return null;
      try {
        return JSON.parse(body) as unknown;
      } catch {
        return null;
      }
    },
  };
}

export interface ProgramsDeps {
  store: Pick<StoreQueries, 'getRun' | 'getWorkItem' | 'listWorkItems' | 'createChildItems'>;
  forge: Pick<Forge, 'getPR' | 'mirror' | 'defaultBranch'>;
  factory: Pick<AppliedConfig, 'current'>;
  clock: Clock;
  mask: Mask;
  /** The step's stored output: not read by `spawn` (security review m1); accepted for wiring. */
  specs?: ProgramSpecSource;
  log?: ServiceLogger;
}

export function createPrograms(deps: ProgramsDeps): Programs {
  const refuse = (check: ProgramRefusal, runId: string): ProgramRefused => {
    deps.log?.warn('program.spawn_refused', { runId, check });
    return new ProgramRefused(check);
  };

  return {
    async spawn(runId, mergeSha = null) {
      const run = await deps.store.getRun(runId);
      if (!run) throw refuse('unknown-run', runId);
      const parent = await deps.store.getWorkItem(run.workItemId);
      if (!parent) throw refuse('unknown-run', runId);
      if (parent.route !== 'program') throw refuse('not-program', runId);
      const repo = await requireMerged(deps, run, refuse);

      const existing = await childrenOf(deps, parent);
      if (existing.length > 0) return { keys: existing.map((c) => c.key) };

      const merged = await mergedSpecs(deps, repo, parent.key, mergeSha);
      if (merged === 'unreadable') throw refuse('unreadable', runId);
      if (merged === null) throw refuse('no-specs', runId);
      if (merged === 'invalid') throw refuse('invalid-specs', runId);
      const drafts = childDrafts(merged, deps.mask);
      if (!drafts.ok) throw refuse(drafts.check, runId);

      const now = deps.clock.now();
      const children = await deps.store.createChildItems({
        parentRunId: run.id,
        children: drafts.children,
        expiresAt: new Date(now.getTime() + DRAFT_BRIEF_EXPIRY_DAYS * DAY_MS),
        actor: 'service',
      });
      deps.log?.info('program.spawned', { runId, count: children.length });
      return { keys: children.map((c) => c.key) };
    },
  };
}

/** Children only of a merged Program pull request: an unreadable one refuses (fail closed). */
async function requireMerged(
  deps: ProgramsDeps,
  run: Run,
  refuse: (c: ProgramRefusal, runId: string) => ProgramRefused,
): Promise<Repo> {
  const config = deps.factory.current();
  const repo = config && Object.hasOwn(config.apps, run.app) ? config.apps[run.app]?.repo : undefined;
  if (!repo || run.prNumber === null) throw refuse('unreadable', run.id);
  let state: string;
  try {
    state = (await deps.forge.getPR(repo, run.prNumber)).state;
  } catch {
    throw refuse('unreadable', run.id);
  }
  if (state !== 'merged') throw refuse('not-merged', run.id);
  return repo;
}

/**
 * The merged spec files `specs/<key>/<n>-<slug>.md`, in order, as spec entries (security review
 * m1): read from the mirror at `mergeSha`, or at the protected head when the forge named no merge
 * commit (a merge by hand; the head holds what was merged). Null when there is none;
 * `invalid` when they are not numbered 1, 2, … or a file does not say its title, goal and
 * criteria; `unreadable` when the forge or the mirror did not answer (try again).
 */
async function mergedSpecs(
  deps: ProgramsDeps,
  repo: Repo,
  key: string,
  mergeSha: string | null,
): Promise<SpecEntry[] | null | 'invalid' | 'unreadable'> {
  const dir = `${specDir(key)}/`;
  let gitDir: string;
  let commit: string;
  try {
    commit = mergeSha ?? (await deps.forge.defaultBranch(repo)).sha;
    if (!ShaSchema.safeParse(commit).success) return 'unreadable';
    ({ gitDir } = await deps.forge.mirror(repo));
  } catch {
    return 'unreadable';
  }
  const listed = await git(['ls-tree', '-r', '-z', '--full-tree', commit, '--', dir], { gitDir, check: false });
  if (listed.code !== 0) return 'unreadable';
  const files: { n: number; path: string; blob: string }[] = [];
  for (const rec of listed.stdout.split('\0')) {
    const m = /^(\d+) (\w+) ([0-9a-f]{40,64})\t(.+)$/s.exec(rec);
    if (!m) continue;
    const [, mode, type, blob, path] = m as unknown as [string, string, string, string, string];
    if (!path.startsWith(dir) || path.slice(dir.length).includes('/')) continue;
    const name = PROGRAM_SPEC_FILE.exec(path.slice(dir.length));
    if (!name) continue;
    if (type !== 'blob' || (mode !== '100644' && mode !== '100755')) return 'invalid';
    files.push({ n: Number(name[1]), path, blob });
  }
  if (files.length === 0) return null;
  files.sort((a, b) => a.n - b.n);
  if (files.some((f, i) => f.n !== i + 1)) return 'invalid';
  const entries: SpecEntry[] = [];
  for (const f of files) {
    const r = await git(['cat-file', 'blob', f.blob], { gitDir, check: false });
    if (r.code !== 0) return 'unreadable';
    if (r.stdoutBuffer.length > SPEC_FILE_BYTES_MAX) return 'invalid';
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(r.stdoutBuffer);
    } catch {
      return 'invalid';
    }
    const fields = parseSpecFile(text);
    if (!fields) return 'invalid';
    entries.push({ path: f.path, ...fields });
  }
  return entries;
}

/** The parent's children already made, oldest first (so keys come back in spec order). */
async function childrenOf(deps: ProgramsDeps, parent: WorkItem): Promise<WorkItem[]> {
  const items = await deps.store.listWorkItems({ app: parent.app, limit: CHILD_SCAN_LIMIT });
  return items
    .filter((i) => i.parentId === parent.id)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || keyNumber(a.key) - keyNumber(b.key));
}

function keyNumber(key: string): number {
  return Number.parseInt(key.slice(key.indexOf('-') + 1), 10);
}
