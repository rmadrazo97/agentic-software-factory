// Decision 93: "not listed" is gone only when the handle's slot VM answered the list; while a slot
// VM is down, a failed destroy there leaves the handle unconfirmed (quarantined), never destroyed.
import { describe, expect, it } from 'vitest';
import { destroyConfirmed } from './run/places.js';
import { listedGone } from './slot-view.js';
import { slotSandbox } from './wiring.js';

/** A VM sandbox in memory; `down` fails every verb as an unreachable VM's ssh would. */
function vm(name: string) {
  const held = new Map<string, { id: string; runId: string; stepId: string }>();
  const v = {
    adapter: 'poc-vm',
    down: false,
    delivers: () => ({ isolation: 'vm', egress: 'open' }),
    async create(runId: string, stepId: string) {
      const h = { id: `${name}-${stepId}`, runId, stepId };
      held.set(h.id, h);
      return h;
    },
    async destroy(h: { id: string }) {
      if (v.down) throw new Error('ssh: connect refused');
      held.delete(h.id);
    },
    async list(runId?: string) {
      if (v.down) throw new Error('ssh: connect refused');
      return [...held.values()].filter((h) => runId === undefined || h.runId === runId);
    },
  };
  return v;
}

describe('decision 93: a down slot VM confirms nothing', () => {
  it('destroyConfirmed quarantines a sandbox in a slot VM that does not answer; slot 1 is confirmed', async () => {
    const one = vm('one');
    const two = vm('two');
    const sb = slotSandbox([one, two] as never);
    const quarantined: string[] = [];
    const log = { info() {}, warn() {}, error: (e: string) => quarantined.push(e) };
    const a = await sb.create('r1', 's1', {});
    const b = await sb.create('r2', 's2', { slot: 2 } as never);
    two.down = true;
    // Slot 2's VM is down: its destroy fails, and a list (slot 1 only) does not show it.
    expect(await destroyConfirmed({ sandbox: sb, log } as never, b)).toBe(false);
    expect(quarantined).toEqual(['run.sandbox_quarantined']);
    expect(listedGone(sb, b, await sb.list('r2'))).toBe(false);
    // Slot 1 answers: its sandbox is confirmed gone.
    expect(await destroyConfirmed({ sandbox: sb, log } as never, a)).toBe(true);
    // A handle whose slot is unknown while a slot VM is down: unconfirmed too.
    const unknown = { id: 'x', runId: 'r9', stepId: 's9' };
    expect(listedGone(sb, unknown, await sb.list())).toBe(false);
    two.down = false;
    expect(listedGone(sb, unknown, await sb.list())).toBe(true);
  });

  it('any other sandbox: not listed is gone, as before', () => {
    const h = { id: 'h', runId: 'r', stepId: 's' };
    expect(listedGone({ list: async () => [] }, h, [])).toBe(true);
    expect(listedGone({ list: async () => [] }, h, [h])).toBe(false);
  });
});
