// `SessionLane` (v0.2 §3.2): the lane now, read from the forge and the applied config. Throws
// when anything it needs cannot be read; callers then grant no slot and change no status.
// Review m3: the lane number binds across apps (`assignLaneSlots`). Review M3: the forge reads
// can be shared (`laneReads`), so a tick or a `needsYou` answer reads each repository once.
import type { Repo } from '@asf/api';
import type { Forge, Pr } from '@asf/seams';
import type { LaneReads, ServiceContext, SessionLane, SessionLaneSnapshot } from '../context.js';
import { assignLaneSlots, countsInLane, type LaneBranch, type LaneGroup, LaneUnreadable, laneMax } from './slots.js';

export type SessionLaneDeps = Pick<ServiceContext, 'config' | 'forge' | 'factory'>;

function repoKey(r: Repo): string {
  return `${r.owner}/${r.name}`.toLowerCase();
}

/**
 * Forge reads memoised per repository for one tick or one answer (review M3): every reader in
 * that span sees the same list, and the forge is asked once. A failed read is not kept, so the
 * next reader asks again (and fails closed on its own).
 */
export function laneReads(forge: Pick<Forge, 'listOpenPRs' | 'listBranches'>): LaneReads {
  const open = new Map<string, Promise<Pr[]>>();
  const branches = new Map<string, Promise<{ name: string; sha: string; authorId: number | null }[]>>();
  const memo = <T>(m: Map<string, Promise<T>>, r: Repo, read: () => Promise<T>): Promise<T> => {
    const k = repoKey(r);
    let p = m.get(k);
    if (!p) {
      p = read();
      m.set(k, p);
      p.catch(() => m.delete(k));
    }
    return p;
  };
  return {
    listOpenPRs: (r) => memo(open, r, () => forge.listOpenPRs(r)),
    listBranches: (r) => memo(branches, r, () => forge.listBranches(r)),
  };
}

/** Each distinct repository once, under the first app name that names it (as `needsYou` rows do). */
function laneApps(config: { apps: Record<string, { repo: Repo } | undefined> }): { app: string; repo: Repo }[] {
  const seen = new Set<string>();
  const out: { app: string; repo: Repo }[] = [];
  for (const app of Object.keys(config.apps).sort()) {
    const repo = config.apps[app]?.repo;
    if (!repo || seen.has(repoKey(repo))) continue;
    seen.add(repoKey(repo));
    out.push({ app, repo });
  }
  return out;
}

export async function readSessionLane(
  deps: SessionLaneDeps,
  app: string,
  reads: LaneReads = deps.forge,
): Promise<SessionLaneSnapshot> {
  const config = deps.factory.current();
  if (!config) throw new LaneUnreadable('no-applied-config');
  const repo = Object.hasOwn(config.apps, app) ? config.apps[app]?.repo : undefined;
  if (!repo) throw new LaneUnreadable('unknown-app');
  const max = laneMax(config);
  const ownerId = deps.config.owner.id;
  const groups: LaneGroup[] = [];
  for (const a of laneApps(config)) {
    const open = await reads.listOpenPRs(a.repo);
    // Branches confirm a `session/<key>` head (§3.1); read only when a lane pull request needs it.
    const branches = new Map<string, LaneBranch>();
    if (open.some((p) => countsInLane(p, ownerId))) {
      for (const b of await reads.listBranches(a.repo)) branches.set(b.name, { sha: b.sha, authorId: b.authorId });
    }
    groups.push({ app: a.app, open, branches });
  }
  const prs = assignLaneSlots(groups, ownerId, max).get(app) ?? [];
  const held = prs.filter((p) => p.slot === 'held').length;
  return { app, max, held, waiting: prs.length - held, prs };
}

/** The `SessionLane` part of the context. `deps` may be a getter (the context is built after its parts). */
export function createSessionLane(deps: SessionLaneDeps | (() => SessionLaneDeps)): SessionLane {
  const get = typeof deps === 'function' ? deps : () => deps;
  return { snapshot: (app, reads) => readSessionLane(get(), app, reads) };
}
