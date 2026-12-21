// The machines read (api `machines.ts`): the machines the factory uses, view only.
// - Only local mode's PoC VM sandbox has machines here: any other adapter answers `not-local` before
//   anything runs.
// - Which VMs: the workspaces are exactly the Lima instances this service's own config names
//   (`vm.sshTarget`, then `vm.slots[]`: the ssh host minus its `-vm` suffix; slot = index + 1). Of
//   the other instances only ci-local's are kept: `asf-ci-base` (`ci-template`) and its per-job
//   clones `asf-ci-<slot>-<10-digit epoch>` (`ci-runner`). Every other VM is dropped and its name is
//   never returned (it is the owner's data). A workspace name wins over the CI patterns.
// - The list: `limactl list --json` (`lima.ts`), cached 15 s, single-flight. Workspace usage: the
//   slot runner's read-only `stats` verb, per slot, in parallel with the list (3 s each, cached 60 s,
//   single-flight); a failure (an older runner's `unknown verb`, a stopped VM) is null, never a throw.
//   Usage is shown only for a VM the list says is running: a stopped one shows none (its probe is not
//   waited for) and numbers cached while it ran are forgotten; once the list says it runs again, the
//   cache (a failed read included) is dropped and a fresh read is waited for, so a restart reads afresh.
// - Every string is masked; a VM whose name the mask would change is dropped. The log gets codes and
//   counts only, never a VM name or limactl's words.
import {
  MACHINES_LIMITS,
  type Machine,
  type MachineRole,
  type MachinesInput,
  type MachinesOutput,
  type MachinesReason,
  type Mask,
} from '@asf/api';
import type { ServiceContext } from '../context.js';
import { type LimaListResult, type LimaVm, parseLimaList, runLimactlList } from './lima.js';

/** What the slot runner's `stats` verb says (`@asf/sandbox-poc`'s `VmStats`, by shape). */
export interface SlotStats {
  os: string | null;
  memTotalBytes: number | null;
  memAvailableBytes: number | null;
  diskTotalBytes: number | null;
  diskUsedBytes: number | null;
  uptimeSeconds: number | null;
}

export type MachinesCtx = Pick<ServiceContext, 'clock' | 'mask' | 'log'> & {
  config: { vm: { sshTarget: string; slots?: readonly { sshTarget: string }[] } };
  sandbox: { adapter: string };
  /** The slot VMs' stats read, when the sandbox has one: slots 1..`count`. */
  slotStats?: { count: number; stats(slot: number): Promise<SlotStats> };
  /** The list read (default: `limactl list --json`); tests pass a fake. */
  limaList?: () => Promise<LimaListResult>;
};

export const LIST_CACHE_MS = 15_000;
export const STATS_CACHE_MS = 60_000;

const CI_TEMPLATE = 'asf-ci-base';
const CI_CLONE = /^asf-ci-(\d{1,3})-(\d{10})$/;

/** The Lima instance an ssh target names: `asf-ctl@asf-2-vm` → `asf-2`; null without the suffix. */
export function vmNameOf(sshTarget: string): string | null {
  const at = sshTarget.lastIndexOf('@');
  const host = at < 0 ? sshTarget : sshTarget.slice(at + 1);
  return host.endsWith('-vm') && host.length > 3 ? host.slice(0, -3) : null;
}

/** Workspace VM name → slot, from the service's own config (slot 1 first; a repeat keeps the first). */
export function workspaceSlots(config: MachinesCtx['config']): Map<string, number> {
  const out = new Map<string, number>();
  [config.vm.sshTarget, ...(config.vm.slots ?? []).map((s) => s.sshTarget)].forEach((t, i) => {
    const name = vmNameOf(t);
    if (name && !out.has(name) && i < 4) out.set(name, i + 1);
  });
  return out;
}

interface Cached<V> {
  at: number;
  value: V | null;
  pending: Promise<V> | null;
}

interface CachedRead<V> {
  (): Promise<V>;
  /** The value read last, if any (a read in flight is not waited for). */
  peek(): V | null;
  /** Drops the value read last; a read in flight is kept. */
  forget(): void;
}

/** A value read at most once per `ttl` ms, single-flight: callers meanwhile share one read. */
function cachedRead<V>(ttl: number, now: () => number, read: () => Promise<V>): CachedRead<V> {
  const c: Cached<V> = { at: 0, value: null, pending: null };
  const get = () => {
    if (c.value !== null && now() - c.at < ttl) return Promise.resolve(c.value);
    if (c.pending) return c.pending;
    c.pending = read().then(
      (v) => {
        c.value = v;
        c.at = now();
        c.pending = null;
        return v;
      },
      (e: unknown) => {
        c.pending = null;
        throw e;
      },
    );
    return c.pending;
  };
  return Object.assign(get, {
    peek: () => c.value,
    forget: () => {
      c.value = null;
    },
  });
}

const NO_STATS: SlotStats = {
  os: null,
  memTotalBytes: null,
  memAvailableBytes: null,
  diskTotalBytes: null,
  diskUsedBytes: null,
  uptimeSeconds: null,
};

/** The machines read, its caches held across calls. Build once (`main.ts`) and call per request. */
export function createMachinesRead(ctx: MachinesCtx): (input: MachinesInput) => Promise<MachinesOutput> {
  const now = () => ctx.clock.now().getTime();
  const list = cachedRead(LIST_CACHE_MS, now, ctx.limaList ?? (() => runLimactlList()));
  const stats = new Map<number, CachedRead<SlotStats>>();
  const statsOf = (slot: number): Promise<SlotStats> => {
    const s = ctx.slotStats;
    if (!s || slot > s.count) return Promise.resolve(NO_STATS);
    let read = stats.get(slot);
    if (!read) {
      read = cachedRead(STATS_CACHE_MS, now, async () => {
        try {
          return await s.stats(slot);
        } catch {
          ctx.log.info('machines.stats-unavailable', { slot });
          return NO_STATS;
        }
      });
      stats.set(slot, read);
    }
    return read();
  };
  // Slots the list last said were not running.
  const down = new Set<number>();
  // A workspace's usage for this answer, given what the list says and the probe started beside it.
  // - Not running: none. Numbers read while it ran are dropped; a failed read (the empty answer) is
  //   kept for its 60 s, so a stopped VM is not probed on every request.
  // - Running again after the list said it was not: the probe's numbers if it has some (numbers read
  //   while it ran were dropped at the stop); if it has the empty answer (a failed read, maybe kept
  //   from while it was stopped), that is dropped and a fresh read is waited for. A restart reads afresh.
  const usageOf = async (slot: number, running: boolean, probe: Promise<SlotStats> | undefined) => {
    if (!running) {
      down.add(slot);
      const read = stats.get(slot);
      const v = read?.peek();
      if (read && v && v !== NO_STATS) read.forget();
      return NO_STATS;
    }
    const restarted = down.delete(slot);
    const v = (await probe) ?? NO_STATS;
    if (!restarted || v !== NO_STATS) return v;
    stats.get(slot)?.forget();
    return statsOf(slot);
  };

  return async () => {
    const at = ctx.clock.now().toISOString();
    if (ctx.sandbox.adapter !== 'poc-vm') return { at, source: null, reason: 'not-local', machines: [] };
    const slots = workspaceSlots(ctx.config);
    // The usage probes run beside the list, never after it: the answer stays near 5 s at worst.
    const probes = new Map([...slots.values()].map((k) => [k, statsOf(k)] as const));
    const r = await list();
    if (!r.ok) {
      ctx.log.warn('machines.lima-failed', { reason: r.reason, code: r.code });
      return { at, source: null, reason: r.reason satisfies MachinesReason, machines: [] };
    }
    const vms = parseLimaList(r.text);
    const machines: Machine[] = [];
    for (const vm of vms) {
      const m = await machineOf(vm, slots, probes, ctx.mask, usageOf);
      if (m) machines.push(m);
    }
    machines.sort(byPlace);
    return { at, source: 'lima', reason: null, machines: machines.slice(0, MACHINES_LIMITS.machines) };
  };
}

const ROLE_ORDER: Record<MachineRole, number> = { workspace: 0, 'ci-template': 1, 'ci-runner': 2 };

function byPlace(a: Machine, b: Machine): number {
  return (
    ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
    (a.slot ?? 0) - (b.slot ?? 0) ||
    (a.ciSlot ?? 0) - (b.ciSlot ?? 0) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

const maskText = (v: string | null, mask: Mask): string | null => {
  if (v === null) return null;
  const m = mask(v);
  return m.length <= MACHINES_LIMITS.text ? m : m.slice(0, MACHINES_LIMITS.text);
};

async function machineOf(
  vm: LimaVm,
  slots: ReadonlyMap<string, number>,
  probes: ReadonlyMap<number, Promise<SlotStats>>,
  mask: Mask,
  usageOf: (slot: number, running: boolean, probe: Promise<SlotStats> | undefined) => Promise<SlotStats>,
): Promise<Machine | null> {
  if (mask(vm.name) !== vm.name) return null;
  const slot = slots.get(vm.name) ?? null;
  let role: MachineRole;
  let ciSlot: number | null = null;
  let createdAt: string | null = null;
  if (slot !== null) role = 'workspace';
  else if (vm.name === CI_TEMPLATE) role = 'ci-template';
  else {
    const m = CI_CLONE.exec(vm.name);
    if (!m) return null;
    role = 'ci-runner';
    ciSlot = Number(m[1]);
    createdAt = new Date(Number(m[2]) * 1000).toISOString();
  }
  // Usage only for a running VM: a stopped one's probe is not waited for (it would hold the answer
  // for the ssh timeout), and its cached numbers are forgotten.
  const s = slot !== null ? await usageOf(slot, vm.state === 'running', probes.get(slot)) : NO_STATS;
  const memUsed =
    s.memTotalBytes !== null && s.memAvailableBytes !== null && s.memAvailableBytes <= s.memTotalBytes
      ? s.memTotalBytes - s.memAvailableBytes
      : null;
  return {
    id: vm.name,
    role,
    slot,
    ciSlot,
    kind: 'lima-vm',
    host: 'this-machine',
    state: vm.state,
    arch: maskText(vm.arch, mask),
    vmType: maskText(vm.vmType, mask),
    limaVersion: maskText(vm.limaVersion, mask),
    cpus: vm.cpus,
    memoryBytes: vm.memoryBytes,
    diskBytes: vm.diskBytes,
    os: maskText(s.os, mask),
    memoryUsedBytes: memUsed,
    diskUsedBytes: s.diskUsedBytes,
    uptimeSeconds: s.uptimeSeconds,
    createdAt,
    isolation: {
      plain: vm.plain,
      hostMounts: vm.hostMounts,
      hostLoopback: vm.hostLoopback,
      portForwardsBlocked: vm.portForwardsBlocked,
    },
  };
}
