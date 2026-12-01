// `SessionLane` (v0.2 §3.2): the lane of one app now, read from the forge and the applied config.
// Throws when anything it needs cannot be read; callers then grant no slot and change no status.
import type { ServiceContext, SessionLane, SessionLaneSnapshot } from '../context.js';
import { assignSlots, countsInLane, LaneUnreadable, laneMax } from './slots.js';

export type SessionLaneDeps = Pick<ServiceContext, 'config' | 'forge' | 'factory'>;

export async function readSessionLane(deps: SessionLaneDeps, app: string): Promise<SessionLaneSnapshot> {
  const config = deps.factory.current();
  if (!config) throw new LaneUnreadable('no-applied-config');
  const repo = Object.hasOwn(config.apps, app) ? config.apps[app]?.repo : undefined;
  if (!repo) throw new LaneUnreadable('unknown-app');
  const max = laneMax(config);
  const ownerId = deps.config.owner.id;
  const open = await deps.forge.listOpenPRs(repo);
  // Branches confirm a `session/<key>` head (§3.1); read only when a lane pull request needs it.
  const branches = new Map<string, string>();
  if (open.some((p) => countsInLane(p, ownerId))) {
    for (const b of await deps.forge.listBranches(repo)) branches.set(b.name, b.sha);
  }
  const prs = assignSlots(open, ownerId, max, branches);
  const held = prs.filter((p) => p.slot === 'held').length;
  return { app, max, held, waiting: prs.length - held, prs };
}

/** The `SessionLane` part of the context. `deps` may be a getter (the context is built after its parts). */
export function createSessionLane(deps: SessionLaneDeps | (() => SessionLaneDeps)): SessionLane {
  const get = typeof deps === 'function' ? deps : () => deps;
  return { snapshot: (app) => readSessionLane(get(), app) };
}
