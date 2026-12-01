// `factory-admin forget` through the command table (plan-v0.8 3.1, 3.5): the table runs the
// people module's command, which drops the link row and prints no forge ID.
import type { Store } from '@asf/api';
import type { DumpStore, Tracker } from '@asf/seams';
import { FakeClock } from '@asf/seams/fakes';
import { describe, expect, it } from 'vitest';
import { ADMIN_COMMANDS, ADMIN_EXIT, type AdminDeps, runAdmin } from '../admin.js';
import type { ServiceConfig } from '../context.js';
import { forgetCommand } from './admin.js';
import { MemoryPersonStore } from './testing/fakes.js';

function deps(store: MemoryPersonStore): { d: AdminDeps; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    d: {
      store: store as unknown as Store,
      config: {} as ServiceConfig,
      tracker: {} as Tracker,
      dumpStore: {} as DumpStore,
      clock: new FakeClock('2026-12-01T00:00:00Z'),
      io: { out: (l) => out.push(l), err: (l) => err.push(l) },
    },
  };
}

describe('factory-admin forget', () => {
  it('is the table’s forget command, no longer the wave-A scaffold', () => {
    expect(ADMIN_COMMANDS.find((c) => c.name === 'forget')).toBe(forgetCommand);
  });

  it('forgets a person through runAdmin, prints no forge ID, and refuses a bad ID as usage', async () => {
    const store = new MemoryPersonStore();
    const { id } = await store.personId(4242);
    const ok = deps(store);
    expect(await runAdmin(['forget', id], ok.d)).toBe(ADMIN_EXIT.ok);
    expect(ok.out.join('\n')).not.toContain('4242');
    expect(await store.forgeIdOf(id)).toBeNull();
    const again = deps(store);
    expect(await runAdmin(['forget', id], again.d)).toBe(ADMIN_EXIT.failed);
    const bad = deps(store);
    expect(await runAdmin(['forget', '4242'], bad.d)).toBe(ADMIN_EXIT.usage);
    expect(bad.err.join('\n')).not.toContain('4242');
  });
});
