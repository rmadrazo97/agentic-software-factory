// Decision 93: local mode's slot sandbox (one Lima VM per slot) answers `list` with what the VMs
// that answered hold, and names the slots whose VM did not (`unreachableSlots`). "Not listed" then
// means gone only when the handle's slot VM answered. The service sees the slot sandbox by its
// shape only (the adapters are wiring's).
import type { SandboxHandle } from '@asf/seams';

/** The slot sandbox's view of its VMs: which did not answer the last `list`, and a handle's slot. */
export interface SlotView {
  unreachableSlots(): ReadonlySet<number>;
  slotOfKnown(h: SandboxHandle): number | null;
}

/** The sandbox's slot view, or null for any other sandbox (one VM: a `list` is whole or refused). */
export function slotView(sandbox: unknown): SlotView | null {
  const v = sandbox as Partial<SlotView>;
  return typeof v.unreachableSlots === 'function' && typeof v.slotOfKnown === 'function' ? (v as SlotView) : null;
}

/**
 * After `listed = await sandbox.list(...)`: true only when `h` is confirmed gone. Not when it is
 * listed, and not when its slot VM (or, its slot unknown, any slot VM) did not answer that list:
 * the handle may still be there, so it is unconfirmed (quarantined), never reported destroyed.
 */
export function listedGone(sandbox: unknown, h: SandboxHandle, listed: readonly SandboxHandle[]): boolean {
  if (listed.some((x) => x.id === h.id)) return false;
  const view = slotView(sandbox);
  if (!view) return true;
  const down = view.unreachableSlots();
  if (down.size === 0) return true;
  const slot = view.slotOfKnown(h);
  return slot !== null && !down.has(slot);
}
