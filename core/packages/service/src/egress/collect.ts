// `EgressModule.collect` (plan-v0.6 §3.5): reads a run proxy's denial counts, which are totals
// since its start, and stores what is new since the last read with `store.addDenials` (one
// `egress.denied` row per pair new to the run; the store keeps the totals). Never throws: a failed
// read or write is logged by code and the same counts are offered again on the next call. Nothing
// is killed (security). A denied host is hostile data: it is stored only as `deniedHostLabel`
// gives it, and no log line or error carries it.
import { DENIED_HOST_UNREADABLE, type DenialInput, deniedHostLabel } from '@asf/api';
import type { ProxyDenial, ProxyHandle } from '@asf/seams';
import type { ServiceContext } from '../context.js';
import { hostOf, isInternalDestination } from './internal.js';

/**
 * Distinct destinations stored per proxy. A run that asks for more gets the rest counted under
 * one pair, `unreadable.invalid:0`, so its total stays true and the run log does not grow with
 * every name a hostile run makes up.
 */
export const DENIED_PAIRS_MAX = 200;
/** Proxies whose last-read totals are kept; the least recently read is forgotten first. */
export const COLLECT_STATE_MAX = 256;
/** A count above this is read as this (the store saturates its integer column too). */
const COUNT_MAX = 2_147_483_647;

export type CollectContext = Pick<ServiceContext, 'proxy' | 'store' | 'mask' | 'log' | 'config'>;

interface ProxyState {
  /** Last-read total per raw `host\0port`. */
  totals: Map<string, number>;
  /** Stored pairs (`label\0port`), to apply `DENIED_PAIRS_MAX`. */
  pairs: Set<string>;
}

/** The deployment's own host names and addresses: a denial to one of them is internal. */
export function knownInternalHosts(config: CollectContext['config']): Set<string> {
  const out = new Set<string>();
  const add = (v: string | null | undefined) => {
    const h = hostOf(v);
    if (h) out.add(h);
  };
  add(config.deploy?.proxy?.listenHost);
  add(config.deploy?.sandbox?.e2bUrl);
  add(config.deploy?.sandbox?.envdUrl);
  // A unix-socket URL (`postgresql:///db?host=/run/...`) has no TCP host; a TCP one does.
  try {
    const pg = new URL(config.postgres.url);
    if (pg.hostname) add(pg.hostname);
  } catch {
    // Unreadable: nothing to add.
  }
  return out;
}

function validDenial(d: ProxyDenial): boolean {
  return (
    d !== null &&
    typeof d === 'object' &&
    typeof d.host === 'string' &&
    Number.isInteger(d.port) &&
    d.port >= 0 &&
    d.port <= 65535 &&
    typeof d.count === 'number' &&
    Number.isFinite(d.count) &&
    d.count >= 0
  );
}

export function createCollector(ctx: CollectContext): (h: ProxyHandle, runId: string) => Promise<void> {
  const states = new Map<string, ProxyState>();
  const queues = new Map<string, Promise<void>>();

  async function once(h: ProxyHandle, runId: string): Promise<void> {
    const raw = await ctx.proxy.denials(h);
    if (!Array.isArray(raw)) throw new TypeError('denials');
    const state = states.get(h.id) ?? { totals: new Map(), pairs: new Set() };
    const totals = new Map(state.totals);
    const pairs = new Set(state.pairs);
    const known = knownInternalHosts(ctx.config);
    const batch = new Map<string, DenialInput>();
    let dropped = 0;
    for (const d of raw) {
      if (!validDenial(d)) {
        dropped++;
        continue;
      }
      const total = Math.min(Math.floor(d.count), COUNT_MAX);
      const key = `${d.host}\u0000${d.port}`;
      const before = totals.get(key) ?? 0;
      // A smaller total means the counter started again: all of it is new.
      const delta = total >= before ? total - before : total;
      totals.set(key, total);
      if (delta <= 0) continue;
      let host = deniedHostLabel(d.host, ctx.mask);
      let port = d.port;
      const internal = isInternalDestination(d.host, known);
      if (!pairs.has(`${host}\u0000${port}`)) {
        if (pairs.size >= DENIED_PAIRS_MAX) {
          host = DENIED_HOST_UNREADABLE;
          port = 0;
        }
        pairs.add(`${host}\u0000${port}`);
      }
      const k = `${host}\u0000${port}`;
      const row = batch.get(k);
      if (row) {
        row.count = Math.min(row.count + delta, COUNT_MAX);
        row.internal = row.internal || internal;
      } else batch.set(k, { host, port, internal, count: delta });
    }
    if (dropped > 0) ctx.log.warn('egress.denials_dropped', { runId, count: dropped });
    if (batch.size > 0) await ctx.store.addDenials(runId, [...batch.values()], 'service');
    // Only now: a failed write leaves the totals as they were, so the next call offers it again.
    states.delete(h.id);
    states.set(h.id, { totals, pairs });
    while (states.size > COLLECT_STATE_MAX) {
      const oldest = states.keys().next().value;
      if (oldest === undefined) break;
      states.delete(oldest);
    }
  }

  return async (h, runId) => {
    try {
      if (!h || typeof h.id !== 'string' || h.runId !== runId) {
        // Never count one run's denials against another.
        ctx.log.warn('egress.collect_refused', { reason: 'run-mismatch' });
        return;
      }
      // One read at a time per proxy: two overlapping reads would store the same delta twice.
      const prev = queues.get(h.id) ?? Promise.resolve();
      const next = prev.then(() => once(h, runId));
      const settled = next.catch(() => {});
      queues.set(h.id, settled);
      void settled.then(() => {
        if (queues.get(h.id) === settled) queues.delete(h.id);
      });
      await next;
    } catch (err) {
      ctx.log.warn('egress.collect_failed', { runId, error: err instanceof Error ? err.name : 'unknown' });
    }
  };
}
