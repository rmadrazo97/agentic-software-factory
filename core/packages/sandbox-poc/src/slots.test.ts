// Decision 93: the slot sandbox routes each step's verbs to its slot's VM, refuses a second live
// step in one VM, and never sends a destroy to a VM that does not hold the handle.
import { Readable } from 'node:stream';
import { SandboxError, type SandboxHandle, SandboxRefused } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import type { PocVmSandbox } from './poc-vm.js';
import { SLOT_BUSY, SlotSandbox } from './slots.js';

/** A VM that keeps its handles in memory and records every verb sent to it. */
class FakeVm {
  readonly calls: string[] = [];
  /** Stands for a VM that does not answer: every verb fails as the ssh transport would. */
  down = false;
  readonly held = new Map<string, SandboxHandle>();
  private n = 0;
  constructor(readonly name: string) {}

  async create(runId: string, stepId: string, opts: Record<string, unknown>): Promise<SandboxHandle> {
    this.calls.push(`create ${stepId} ${JSON.stringify(opts)}`);
    this.n += 1;
    const h = { id: `${this.name}-${this.n}`, runId, stepId };
    this.held.set(h.id, h);
    return h;
  }
  async putFiles(h: SandboxHandle): Promise<void> {
    this.calls.push(`put ${h.id}`);
  }
  async exec(h: SandboxHandle) {
    this.calls.push(`exec ${h.id}`);
    return { exitCode: 0, stdout: this.name, stderr: '', timedOut: false, wallMs: 1 };
  }
  async getFiles(h: SandboxHandle): Promise<Readable> {
    this.calls.push(`get ${h.id}`);
    return Readable.from([]);
  }
  async destroy(h: SandboxHandle): Promise<void> {
    this.calls.push(`destroy ${h.id}`);
    this.held.delete(h.id);
  }
  async list(runId?: string): Promise<SandboxHandle[]> {
    if (this.down) throw new SandboxError('transport', `${this.name} does not answer`);
    return [...this.held.values()].filter((h) => runId === undefined || h.runId === runId);
  }
  async toolchains(): Promise<string> {
    return `${this.name} toolchains`;
  }
  async stats() {
    return {
      os: this.name,
      memTotalBytes: null,
      memAvailableBytes: null,
      diskTotalBytes: null,
      diskUsedBytes: null,
      uptimeSeconds: null,
    };
  }
  delivers() {
    return { isolation: {}, egress: {} };
  }
}

function slotted(n: number): { sb: SlotSandbox; vms: FakeVm[] } {
  const vms = Array.from({ length: n }, (_, i) => new FakeVm(`vm${i + 1}`));
  return { sb: new SlotSandbox(vms as unknown as PocVmSandbox[]), vms };
}

const req = { argv: ['/bin/true'], env: {}, cwdRel: 'worktree', timeoutMs: 1000 };

describe('SlotSandbox', () => {
  it('sends each step to its slot VM; slot 1 by default; the slot is not passed on', async () => {
    const { sb, vms } = slotted(2);
    const [vm1, vm2] = vms as [FakeVm, FakeVm];
    const a = await sb.create('r1', 's1', { size: 'm' });
    const b = await sb.create('r2', 's2', { size: 'm', slot: 2 });
    expect((await sb.exec(a, req)).stdout).toBe('vm1');
    expect((await sb.exec(b, req)).stdout).toBe('vm2');
    await sb.putFiles(b, Readable.from([]), 'worktree');
    await sb.getFiles(b, { kind: 'worktree', srcRel: 'worktree' });
    await sb.destroy(a);
    await sb.destroy(b);
    expect(vm1.calls).toEqual(['create s1 {"size":"m"}', `exec ${a.id}`, `destroy ${a.id}`]);
    expect(vm2.calls).toEqual([
      'create s2 {"size":"m"}',
      `exec ${b.id}`,
      `put ${b.id}`,
      `get ${b.id}`,
      `destroy ${b.id}`,
    ]);
    expect(sb.slots).toBe(2);
    expect(await sb.toolchains()).toBe('vm1 toolchains');
    expect(await sb.toolchains(2)).toBe('vm2 toolchains');
    expect((await sb.stats()).os).toBe('vm1');
    expect((await sb.stats(2)).os).toBe('vm2');
    await expect(sb.stats(3)).rejects.toThrow('no such slot VM');
  });

  it('refuses a second live step in one slot VM (`slot-busy`), and takes it once the first ends', async () => {
    const { sb, vms } = slotted(2);
    const a = await sb.create('r1', 's1', { slot: 2 });
    const err = await sb.create('r2', 's2', { slot: 2 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SandboxRefused);
    expect((err as SandboxRefused).refusals.map((r) => r.rule)).toEqual([SLOT_BUSY]);
    expect(vms[1]?.calls).toEqual(['create s1 {}']);
    await sb.destroy(a);
    await expect(sb.create('r2', 's2', { slot: 2 })).resolves.toMatchObject({ stepId: 's2' });
  });

  it('two creates in one slot at once: the second is refused before any VM call', async () => {
    const { sb, vms } = slotted(2);
    const both = await Promise.allSettled([sb.create('r1', 's1', { slot: 2 }), sb.create('r2', 's2', { slot: 2 })]);
    expect(both.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(vms[1]?.calls).toEqual(['create s1 {}']);
  });

  it('a record the VM no longer lists does not hold the slot', async () => {
    const { sb, vms } = slotted(2);
    const a = await sb.create('r1', 's1', { slot: 2 });
    vms[1]?.held.delete(a.id); // the VM was rebooted
    await expect(sb.create('r2', 's2', { slot: 2 })).resolves.toMatchObject({ stepId: 's2' });
  });

  it('never destroys in a VM that does not hold the handle; finds a handle by listing', async () => {
    const { sb, vms } = slotted(2);
    const [vm1, vm2] = vms as [FakeVm, FakeVm];
    // A handle no VM holds (another process's, already gone): nothing is sent anywhere.
    await sb.destroy({ id: 'gone', runId: 'r9', stepId: 's9' });
    expect([...vm1.calls, ...vm2.calls]).toEqual([]);
    // A handle this process never made (a restart): listed in slot 2, destroyed there only.
    const left = { id: 'left', runId: 'r8', stepId: 's8' };
    vm2.held.set(left.id, left);
    const fresh = new SlotSandbox(vms as unknown as PocVmSandbox[]);
    expect(await fresh.list()).toEqual([left]);
    await fresh.destroy(left);
    expect(vm1.calls).toEqual([]);
    expect(vm2.calls).toEqual(['destroy left']);
    const err = await fresh.exec({ id: 'gone', runId: 'r9', stepId: 's9' }, req).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SandboxError);
    expect((err as SandboxError).code).toBe('unknown-handle');
  });

  it('refuses no VM, more than four, or a slot with no VM', async () => {
    expect(() => new SlotSandbox([])).toThrow(RangeError);
    expect(() => slotted(5)).toThrow(RangeError);
    const { sb } = slotted(2);
    await expect(sb.create('r1', 's1', { slot: 3 })).rejects.toBeInstanceOf(SandboxError);
  });

  it('slot 2 down: slot 1 steps run, exec and are killed; list reports slot 2 unreachable; all down refuses', async () => {
    const { sb, vms } = slotted(2);
    const [vm1, vm2] = vms as [FakeVm, FakeVm];
    const left = { id: 'left', runId: 'r8', stepId: 's8' };
    vm1.held.set(left.id, left);
    const a = await sb.create('r1', 's1', {});
    vm2.down = true;
    // The step's own handle comes from its own slot VM: the down VM is never asked.
    expect(await sb.stepHandle('r1', 's1')).toEqual(a);
    expect((await sb.exec(a, req)).stdout).toBe('vm1');
    // A list answers what slot 1 holds and names slot 2 as unreachable.
    expect(await sb.list()).toEqual([left, a]);
    expect([...sb.unreachableSlots()]).toEqual([2]);
    expect(sb.slotOfKnown(left)).toBe(1);
    // A handle no answering VM holds may be in the down VM: its destroy is refused, not skipped.
    const err = await sb.destroy({ id: 'elsewhere', runId: 'r9', stepId: 's9' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SandboxError);
    expect((err as SandboxError).code).toBe('transport');
    await sb.destroy(a);
    expect(await sb.stepHandle('r1', 's1')).toBeNull();
    vm1.down = true;
    await expect(sb.list()).rejects.toBeInstanceOf(SandboxError);
    vm1.down = false;
    vm2.down = false;
    await sb.list();
    expect([...sb.unreachableSlots()]).toEqual([]);
  });
});
