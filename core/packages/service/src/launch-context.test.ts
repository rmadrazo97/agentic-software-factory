// V8-0: the v0.8 placeholders fail closed, and `factory-admin`'s table refuses what is not built.
import type { Store } from '@asf/api';
import type { DumpStore, Tracker } from '@asf/seams';
import { FakeClock } from '@asf/seams/fakes';
import { describe, expect, it } from 'vitest';
import { ADMIN_COMMANDS, ADMIN_EXIT, type AdminDeps, runAdmin } from './admin.js';
import type { ServiceConfig } from './context.js';
import { notWiredLaunchParts } from './launch-context.js';

describe('notWiredLaunchParts (fail closed)', () => {
  const p = notWiredLaunchParts();

  it('the tracker refuses every write and read; authorOf answers a non-member, never throws', async () => {
    await expect(p.tracker.create({ kind: 'request', app: 'shop', title: 't', body: 'b' })).rejects.toMatchObject({
      code: 'unavailable',
    });
    await expect(p.tracker.setMerged('GH-1', 'https://github.com/acme/shop/pull/1')).rejects.toMatchObject({
      code: 'unavailable',
    });
    await expect(p.tracker.rawText('GH-1')).rejects.toMatchObject({ code: 'unavailable' });
    expect(await p.tracker.authorOf('GH-1')).toEqual({ forgeId: null, reason: 'unavailable' });
    expect(() => p.tracker.url('GH-1')).toThrow();
  });

  it('no dump leaves and none restores', async () => {
    await expect(p.dumpStore.latest()).rejects.toMatchObject({ code: 'unavailable' });
    await expect(p.dumpStore.get('asf-20261201T020000Z.sql.age')).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('nobody holds a level; the heartbeat refuses rather than drop the no-owner rule', async () => {
    expect(await p.people.levelOf(1001)).toEqual({ kind: 'unreadable', why: 'policy' });
    expect(await p.people.authorize(1001, 'request')).toEqual({ ok: false, rule: 'level-unreadable' });
    expect((await p.people.stepStart('0f8b7a52-0b7e-4c47-9d0e-3d4b8e5a6c71')).go).toBe(false);
    expect(() =>
      p.heartbeat.applyNoOwner(
        { would: true, blockers: [] },
        { noOwner: true, reason: 'inactive', lastActivityAt: null },
      ),
    ).toThrow();
  });
});

describe('factory-admin', () => {
  function deps(): { d: AdminDeps; out: string[]; err: string[] } {
    const out: string[] = [];
    const err: string[] = [];
    const parts = notWiredLaunchParts();
    return {
      out,
      err,
      d: {
        store: {} as Store,
        config: {} as ServiceConfig,
        tracker: parts.tracker as Tracker,
        dumpStore: parts.dumpStore as DumpStore,
        clock: new FakeClock('2026-12-01T00:00:00Z'),
        io: { out: (l) => out.push(l), err: (l) => err.push(l) },
      },
    };
  }

  it('holds the commands of plan 3.1: tracker export, forget and the operations commands', () => {
    expect(ADMIN_COMMANDS.map((c) => c.name)).toEqual([
      'tracker',
      'forget',
      'restore',
      'dump',
      'health',
      'release-offered',
    ]);
  });

  it('lists them on help; an unknown command is a usage error', async () => {
    const h = deps();
    expect(await runAdmin(['help'], h.d)).toBe(ADMIN_EXIT.ok);
    expect(h.out).toHaveLength(6);
    const u = deps();
    expect(await runAdmin(['drop-database'], u.d)).toBe(ADMIN_EXIT.usage);
  });

  // `forget` and `restore` are built (their own tests run them through `runAdmin`); a store
  // without the mapping query still refuses the export before any issue is made.
  it('tracker export refuses on a store that cannot write the key mapping', async () => {
    const r = deps();
    expect(await runAdmin(['tracker', 'export'], r.d)).toBe(ADMIN_EXIT.notBuilt);
  });

  it('restore --check without an identity is a usage error (nothing is read)', async () => {
    const r = deps();
    expect(await runAdmin(['restore', '--check'], r.d)).toBe(ADMIN_EXIT.usage);
  });
});
