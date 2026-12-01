// `Programs` (v0.3, V3-14; plan-v0.3 §3.2): on the merge of a Program run's pull request, one
// child item per spec of its `spec` step: `triaged`, route `brief`, a draft brief from the step's
// validated fields, `parent_id` set, the parent's requester and app (`store.createChildItems`).
// Each child needs its own accept (signals 1): nothing here queues or runs anything. Idempotent
// per run: a second call returns the same keys and writes nothing. The review module's merge hook
// (V3-12) calls `spawn`; it refuses (throws `ProgramRefused`) unless the pull request is merged.
import { DRAFT_BRIEF_EXPIRY_DAYS, type Mask, type Run, type StoreQueries, type WorkItem } from '@asf/api';
import type { Clock, Forge } from '@asf/seams';
import type { AppliedConfig, Programs, ServiceLogger } from '../context.js';
import { childDrafts } from './children.js';

export { type ChildDrafts, childDrafts, ProgramSpecsSchema } from './children.js';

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

/** `spawn` refused: no child was created. */
export class ProgramRefused extends Error {
  override readonly name = 'ProgramRefused';
  constructor(readonly check: ProgramRefusal) {
    super(`program spawn refused: ${check}`);
  }
}

/**
 * Where a Program run's validated spec list is kept between its `spec` step and the merge (days
 * later, across restarts). The run module (V3-10) records it; see `core/.build/requests/V3-14.md`
 * for the store change that gives it a durable home. The value is re-validated here.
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
  forge: Pick<Forge, 'getPR'>;
  factory: Pick<AppliedConfig, 'current'>;
  clock: Clock;
  mask: Mask;
  specs: ProgramSpecSource;
  log?: ServiceLogger;
}

export function createPrograms(deps: ProgramsDeps): Programs {
  const refuse = (check: ProgramRefusal, runId: string): ProgramRefused => {
    deps.log?.warn('program.spawn_refused', { runId, check });
    return new ProgramRefused(check);
  };

  return {
    async spawn(runId) {
      const run = await deps.store.getRun(runId);
      if (!run) throw refuse('unknown-run', runId);
      const parent = await deps.store.getWorkItem(run.workItemId);
      if (!parent) throw refuse('unknown-run', runId);
      if (parent.route !== 'program') throw refuse('not-program', runId);
      await requireMerged(deps, run, refuse);

      const existing = await childrenOf(deps, parent);
      if (existing.length > 0) return { keys: existing.map((c) => c.key) };

      const specs = await deps.specs.specsOf(run);
      if (specs === null) throw refuse('no-specs', runId);
      const drafts = childDrafts(specs, deps.mask);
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
): Promise<void> {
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
