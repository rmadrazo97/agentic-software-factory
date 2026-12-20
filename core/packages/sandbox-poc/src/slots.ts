// Decision 93: several live steps at once in local mode, one Lima VM per slot. `SlotSandbox` is the
// `Sandbox` seam over one `PocVmSandbox` per slot VM: slot 1 is today's VM, slot k a second VM
// built exactly like it (same provision, one `asf-run`, the same unchanged root runner). A step's
// `create` names the sandbox slot it holds (`opts.slot`, the store's lock; absent: slot 1), and
// every later verb on its handle goes to that VM.
//
// The VM's runner kills every `asf-run` process on `create`, `exec` and `destroy`, so one VM must
// never hold two live steps: a `create` in a slot whose VM still holds a handle of this process is
// refused (`slot-busy`), and a verb on a handle no VM lists is never sent to a VM that does not
// hold it (a `destroy` there would kill that VM's live step). With one VM, every call is the
// `PocVmSandbox`'s own, unchanged.
//
// One slot VM that does not answer never stops the others: `list` reports what the VMs that
// answered hold and keeps the rest in `unreachableSlots()` (the crash sweep waits on those slots
// only), and a step's own verbs and its harness go to its own VM without asking the others.
import type { Readable } from 'node:stream';
import {
  type Delivered,
  type Egress,
  type ExecReq,
  type ExecRes,
  type ProxySpec,
  type Sandbox,
  SandboxError,
  type SandboxHandle,
  SandboxRefused,
} from '@asf/seams';
import type { PocVmSandbox } from './poc-vm.js';
import type { VmStats } from './protocol.js';

/** The rule a `create` in a slot whose VM still holds a live step is refused with. */
export const SLOT_BUSY = 'slot-busy';

export class SlotSandbox implements Sandbox {
  readonly adapter = 'poc-vm';
  /** Handle ID → the slot whose VM holds it (this process's own creates, and what `list` found). */
  private readonly where = new Map<string, number>();
  /** This process's own creates not yet destroyed: `runId:stepId` → the handle. */
  private readonly own = new Map<string, SandboxHandle>();
  /** Slots whose VM did not answer the last `list`. */
  private readonly down = new Set<number>();

  /** `vms[0]` is slot 1's VM, `vms[k - 1]` slot k's. */
  constructor(private readonly vms: readonly PocVmSandbox[]) {
    if (vms.length < 1 || vms.length > 4) throw new RangeError('one to four slot VMs');
  }

  /** How many slot VMs there are. */
  get slots(): number {
    return this.vms.length;
  }

  /** Slot k's own VM (k is 1-based), for the per-slot health probe and toolchain read. */
  vm(slot: number): PocVmSandbox {
    const v = this.vms[slot - 1];
    if (!Number.isInteger(slot) || !v) throw new SandboxError('internal', 'no such slot VM');
    return v;
  }

  /** AU-7 per slot: slot k's VM toolchain manifest (default slot 1, as `PocVmSandbox.toolchains`). */
  async toolchains(slot = 1): Promise<string> {
    return this.vm(slot).toolchains();
  }

  /** The machines screen per slot: slot k's VM stats (default slot 1, as `PocVmSandbox.stats`). */
  async stats(slot = 1): Promise<VmStats> {
    return this.vm(slot).stats();
  }

  delivers(): { isolation: Delivered; egress: Egress } {
    return this.vm(1).delivers();
  }

  async create(
    runId: string,
    stepId: string,
    opts: { image?: string; size?: string; proxy?: ProxySpec; slot?: number },
  ): Promise<SandboxHandle> {
    const slot = opts.slot ?? 1;
    const vm = this.vm(slot);
    const refused = () => new SandboxRefused([{ rule: SLOT_BUSY, message: 'the slot VM still holds a live step' }]);
    // Marked before any await: a second `create` in this slot meanwhile is refused, not interleaved.
    const pending = `pending:${runId}:${stepId}`;
    if ([...this.where.entries()].some(([id, s]) => s === slot && id.startsWith('pending:'))) throw refused();
    this.where.set(pending, slot);
    try {
      if (await this.busy(slot, pending)) throw refused();
      const { slot: _slot, ...rest } = opts;
      const h = await vm.create(runId, stepId, rest);
      this.where.set(h.id, slot);
      this.own.set(`${h.runId}:${h.stepId}`, h);
      return h;
    } finally {
      this.where.delete(pending);
    }
  }

  async putFiles(h: SandboxHandle, tar: Readable, destRel: string): Promise<void> {
    return (await this.holder(h)).putFiles(h, tar, destRel);
  }

  async exec(h: SandboxHandle, req: ExecReq): Promise<ExecRes> {
    return (await this.holder(h)).exec(h, req);
  }

  async getFiles(h: SandboxHandle, what: { kind: 'worktree'; srcRel: string }): Promise<Readable> {
    return (await this.holder(h)).getFiles(h, what);
  }

  async destroy(h: SandboxHandle): Promise<void> {
    let slot: number | null;
    try {
      slot = await this.slotOf(h);
    } catch (err) {
      // A VM that does not answer may hold it: the destroy is not done (the reaper tries again).
      throw err instanceof SandboxError ? err : new SandboxError('transport', 'slot VMs did not list');
    }
    // Idempotent: no VM holds it, so there is nothing to end (and no other VM's step is touched).
    if (slot === null) return;
    await this.vm(slot).destroy(h);
    this.where.delete(h.id);
    if (this.own.get(`${h.runId}:${h.stepId}`)?.id === h.id) this.own.delete(`${h.runId}:${h.stepId}`);
  }

  /**
   * Every VM's handles. A VM that does not answer is left out and kept in `unreachableSlots()`;
   * only when no VM answers is the call refused (as one VM's `list` is).
   */
  async list(runId?: string): Promise<SandboxHandle[]> {
    const out: SandboxHandle[] = [];
    let answered = 0;
    let last: unknown = null;
    for (let k = 1; k <= this.vms.length; k += 1) {
      let hs: SandboxHandle[];
      try {
        hs = await this.vm(k).list(runId);
      } catch (err) {
        this.down.add(k);
        last = err;
        continue;
      }
      this.down.delete(k);
      answered += 1;
      for (const h of hs) {
        this.where.set(h.id, k);
        out.push(h);
      }
    }
    if (answered === 0) throw last instanceof SandboxError ? last : new SandboxError('transport', 'no slot VM listed');
    return out;
  }

  /** Decision 93: the slots whose VM did not answer the last `list` (their leftovers are unknown). */
  unreachableSlots(): ReadonlySet<number> {
    return this.down;
  }

  /** Decision 93: the slot whose VM holds `h`, as this process knows it (its create, or a `list`). */
  slotOfKnown(h: SandboxHandle): number | null {
    return this.where.get(h.id) ?? null;
  }

  /**
   * A step's handle, from this process's own create (its slot's VM only: no other VM is asked);
   * otherwise from the VMs that answer. Null: none holds it.
   */
  async stepHandle(runId: string, stepId: string): Promise<SandboxHandle | null> {
    const mine = this.own.get(`${runId}:${stepId}`);
    if (mine) {
      const slot = this.where.get(mine.id) ?? 1;
      return (await this.vm(slot).list(runId)).some((x) => x.id === mine.id) ? mine : null;
    }
    return (await this.list(runId)).find((x) => x.runId === runId && x.stepId === stepId) ?? null;
  }

  /**
   * Whether slot `slot`'s VM still holds a step other than `except`. A record the VM no longer
   * lists (it was rebooted, or its folder went another way) is dropped.
   */
  private async busy(slot: number, except: string): Promise<boolean> {
    const mine = [...this.where.entries()].filter(([id, s]) => s === slot && id !== except);
    if (mine.length === 0) return false;
    const listed = new Set((await this.vm(slot).list()).map((h) => h.id));
    let held = false;
    for (const [id] of mine) {
      if (listed.has(id)) held = true;
      else this.where.delete(id);
    }
    return held;
  }

  /**
   * The slot whose VM holds `h`: this process's record, else what the VMs list; null: none. A VM
   * that does not answer may hold it, so then the answer is not null but a refusal (`transport`).
   */
  private async slotOf(h: SandboxHandle): Promise<number | null> {
    const known = this.where.get(h.id);
    if (known !== undefined) return known;
    let unanswered = false;
    for (let k = 1; k <= this.vms.length; k += 1) {
      let hs: SandboxHandle[];
      try {
        hs = await this.vm(k).list(h.runId);
      } catch {
        unanswered = true;
        continue;
      }
      if (hs.some((x) => x.id === h.id)) {
        this.where.set(h.id, k);
        return k;
      }
    }
    if (unanswered) throw new SandboxError('transport', 'a slot VM did not list');
    return null;
  }

  private async holder(h: SandboxHandle): Promise<PocVmSandbox> {
    const slot = await this.slotOf(h);
    if (slot === null) throw new SandboxError('unknown-handle', 'no slot VM holds this sandbox');
    return this.vm(slot);
  }
}
