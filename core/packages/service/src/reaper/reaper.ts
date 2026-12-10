// The reaper (plan-v0.6 §3.5, runtime 6 and 7, inv-55): at start and every two minutes
// (`REAPER_INTERVAL_MS`, V6-11's timer) it lists the live sandboxes and proxies and removes every
// one that no `running` step owns, writing `sandbox.reaped { kind }` for each.
//
// - It sweeps only while it holds the sandbox slot (`withSandboxSlot`, never waiting). Every
//   holder in this process (a step, an evidence re-run) creates and ends its sandbox and proxy
//   inside the slot, so when the reaper holds it nothing of this process is between `create` and
//   `destroy`, and what no step row owns is an orphan. A busy slot skips the sweep: the next one
//   comes two minutes later. It never guesses ownership.
// - Owned: a sandbox whose ID, or whose step, a `running` step row names; a proxy whose ID a
//   `running` step row names, or whose run has a `running` step with no proxy recorded yet.
// - Sandboxes go first, then proxies, so a sandbox never outlives its proxy (runtime 1, inv-47): a
//   sandbox list that fails, or a destroy that fails, keeps that run's proxies alive.
// - Harness hosts with a `list` (the seat box) go first (review M2): a step folder a crashed
//   service left holds the stale run token and refuses every later start (`E_BUSY`); each one no
//   `running` step row names is killed (`sandbox.reaped { kind: 'harness' }`). A host that will
//   not list is logged and skipped; it does not hold back the sandboxes and proxies.
// - An unreadable store or list reaps nothing (fail closed). Never throws.
import type { LiveStep, ReapedKind, Run } from '@asf/api';
import type { ProxyHandle, SandboxHandle } from '@asf/seams';
import type { Reaper, ServiceContext } from '../context.js';

export type ReaperContext = Pick<ServiceContext, 'store' | 'sandbox' | 'proxy' | 'log'> &
  Partial<Pick<ServiceContext, 'harnessHosts' | 'config'>>;

type Swept = { sandboxes: number; proxies: number; harnesses: number };
const NONE: Swept = { sandboxes: 0, proxies: 0, harnesses: 0 };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'unknown';
}

export class SandboxReaper implements Reaper {
  private running = false;

  constructor(private readonly ctx: () => ReaperContext) {}

  async sweep(): Promise<Swept> {
    // One sweep at a time in this process (the start sweep and the timer may meet).
    if (this.running) return NONE;
    this.running = true;
    const c = this.ctx();
    try {
      // Decision 93: every slot at once (one: the one slot), so no step is between `create` and `destroy`.
      const slots = c.config?.run?.maxLiveSteps ?? 1;
      const slot = await c.store.withSandboxSlot(
        () => this.sweepInSlot(c),
        slots === 1 ? { wait: false } : { wait: false, slots, all: true },
      );
      return slot.acquired ? slot.value : NONE;
    } catch (err) {
      c.log.error('reaper.sweep_failed', { error: errName(err) });
      return NONE;
    } finally {
      this.running = false;
    }
  }

  private async sweepInSlot(c: ReaperContext): Promise<Swept> {
    let live: LiveStep[];
    try {
      live = await c.store.liveSteps();
    } catch (err) {
      c.log.error('reaper.store_unreadable', { error: errName(err) });
      return NONE;
    }
    const sandboxIds = new Set(live.flatMap((s) => (s.sandboxId ? [s.sandboxId] : [])));
    const stepIds = new Set(live.map((s) => s.stepId));
    const proxyIds = new Set(live.flatMap((s) => (s.proxyId ? [s.proxyId] : [])));
    const runsAwaitingProxy = new Set(live.flatMap((s) => (s.proxyId === null && s.runId ? [s.runId] : [])));
    const out = { sandboxes: 0, proxies: 0, harnesses: await this.sweepHarnesses(c, stepIds) };

    let sandboxes: SandboxHandle[];
    try {
      sandboxes = await c.sandbox.list();
    } catch (err) {
      // No proxy is stopped either: a sandbox we cannot see may still use it.
      c.log.error('reaper.sandbox_unlisted', { error: errName(err) });
      return out;
    }
    // Runs whose orphan sandbox would not go: their proxies stay until it does.
    const keepProxyOf = new Set<string>();
    for (const h of sandboxes) {
      if (sandboxIds.has(h.id) || stepIds.has(h.stepId)) continue;
      try {
        await c.sandbox.destroy(h);
      } catch (err) {
        keepProxyOf.add(h.runId);
        c.log.error('reaper.destroy_failed', { runId: h.runId, error: errName(err) });
        continue;
      }
      out.sandboxes += 1;
      await this.record(c, 'sandbox', h.runId);
    }

    let proxies: ProxyHandle[];
    try {
      proxies = await c.proxy.list();
    } catch (err) {
      c.log.error('reaper.proxy_unlisted', { error: errName(err) });
      return out;
    }
    for (const p of proxies) {
      if (proxyIds.has(p.id) || runsAwaitingProxy.has(p.runId)) continue;
      // An unowned proxy whose run still has a live sandbox: the sandbox goes first (next sweep).
      if (keepProxyOf.has(p.runId)) continue;
      try {
        await c.proxy.stop(p);
      } catch (err) {
        c.log.error('reaper.stop_failed', { runId: p.runId, error: errName(err) });
        continue;
      }
      out.proxies += 1;
      await this.record(c, 'proxy', p.runId);
    }
    if (out.sandboxes > 0 || out.proxies > 0 || out.harnesses > 0) c.log.warn('reaper.reaped', out);
    return out;
  }

  /** Kills every step a harness host holds that no `running` step row names (review M2). */
  private async sweepHarnesses(c: ReaperContext, liveStepIds: ReadonlySet<string>): Promise<number> {
    let n = 0;
    for (const host of Object.values(c.harnessHosts ?? {})) {
      if (!host?.list) continue;
      let held: { runId: string; stepId: string }[];
      try {
        held = await host.list();
      } catch (err) {
        c.log.error('reaper.harness_unlisted', { host: host.name, error: errName(err) });
        continue;
      }
      for (const s of held) {
        if (liveStepIds.has(s.stepId)) continue;
        try {
          await host.kill(s.runId, s.stepId);
        } catch (err) {
          c.log.error('reaper.harness_kill_failed', { runId: s.runId, error: errName(err) });
          continue;
        }
        n += 1;
        await this.record(c, 'harness', s.runId);
      }
    }
    return n;
  }

  /**
   * `sandbox.reaped { kind }`, on the run's row when the handle names a run that exists (a
   * triage or session sandbox, or one of no known run, is logged without one). Codes only.
   */
  private async record(c: ReaperContext, kind: ReapedKind, runId: string): Promise<void> {
    let run: Run | null = null;
    if (UUID_RE.test(runId)) {
      try {
        run = await c.store.getRun(runId);
      } catch {
        run = null;
      }
    }
    try {
      await c.store.appendLog({
        event: 'sandbox.reaped',
        data: { kind },
        workItemId: run?.workItemId ?? null,
        runId: run?.id ?? null,
        stepId: null,
        decision: 'info',
        reason: null,
        actor: 'service',
      });
    } catch (err) {
      c.log.error('reaper.unlogged', { kind, error: errName(err) });
    }
  }
}

export function createReaper(ctx: () => ReaperContext): Reaper {
  return new SandboxReaper(ctx);
}
