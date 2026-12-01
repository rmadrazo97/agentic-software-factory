// v0.3 §3.3: a service process that dies mid-step, as scenario (k) simulates it in-process: its
// sandbox calls never return again (its code is frozen, as a dead process's would be) and every
// Postgres connection it held is dropped (its sandbox-slot lock with it).
import type { RunningService } from '@asf/service';
import { dropConnections } from './db.js';
import { ScriptedSandbox } from './sandbox.js';
import { type World, waitFor } from './world.js';

export interface Doomed {
  svc: RunningService;
  sandbox: ScriptedSandbox;
  /** The tick in flight when it died (unwinds after `release`). */
  ticking: Promise<void> | null;
  crash(): Promise<void>;
}

/** Starts a service on a store of its own (so the crash can take it away), on fresh ports. */
export async function doomedService(w: World): Promise<Doomed> {
  const store = await w.openStore();
  const sandbox = new ScriptedSandbox(w.fakeSandbox);
  const svc = await w.start({ store, sandbox, freshPorts: true });
  const d: Doomed = {
    svc,
    sandbox,
    ticking: null,
    async crash() {
      sandbox.freeze();
      await Promise.race([store.close().catch(() => undefined), new Promise((r) => setTimeout(r, 2000))]);
      await dropConnections(w.db.name);
    },
  };
  // A dead service's frozen calls must unwind before the world stops it.
  w.beforeStop(async () => {
    sandbox.release();
    await d.ticking?.catch(() => undefined);
  });
  return d;
}

/** The next service after a crash: a sandbox wrapper of its own (the dead one's is frozen), new ports. */
export function restart(w: World): Promise<RunningService> {
  return w.start({ sandbox: new ScriptedSandbox(w.fakeSandbox), freshPorts: true });
}

/** Ticks `d` until a build or fix step's agent is live, then kills the process. */
export async function crashMidBuild(w: World, d: Doomed): Promise<void> {
  const before = d.sandbox.of('build-or-fix').length;
  d.ticking = d.svc.tick().catch(() => undefined);
  await waitFor('a build step to be live', async () => d.sandbox.of('build-or-fix').length > before);
  // Let the agent's edit land (`hang` edits, then never ends).
  await new Promise((r) => setTimeout(r, 300));
  await d.crash();
}
