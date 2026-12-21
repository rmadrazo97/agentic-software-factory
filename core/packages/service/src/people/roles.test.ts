// GitHub sign-in, plan item 6 (§5.5, §5.6): roleFor reads GitHub's role live for a change, from a
// cache of at most 60 s for a read, fails closed, and does nothing while access.fromGitHub is off.
import { GITHUB_ROLES, type Repo } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { createRoleReader, ROLE_CACHE_MAX, ROLE_CACHE_MS, type RoleReaderDeps } from './index.js';
import { FakeTeams } from './testing/fakes.js';

const APP: Repo = { owner: 'acme', name: 'shop' };
const CONTROL: Repo = { owner: 'acme', name: 'factory' };
const ALICE = 501;
const BOB = 502;

function key(r: Repo, id: number): string {
  return `${r.owner.toLowerCase()}/${r.name.toLowerCase()}#${id}`;
}

function world(over: Partial<RoleReaderDeps> = {}) {
  const forge = new FakeTeams('acme');
  let t = 1_000_000;
  let on = true;
  const warnings: string[] = [];
  const roles = createRoleReader({
    forge,
    enabled: () => on,
    now: () => t,
    warn: (e) => warnings.push(e),
    ...over,
  });
  return {
    forge,
    roles,
    warnings,
    tick: (ms: number) => {
      t += ms;
    },
    setOn: (v: boolean) => {
      on = v;
    },
    calls: () => forge.permissionCalls.length,
  };
}

describe('roleFor: the switch', () => {
  it('access.fromGitHub off: every reading is off and the forge is never called', async () => {
    const w = world();
    w.setOn(false);
    w.forge.perms.set(ALICE, 'admin');
    expect(await w.roles.roleFor(ALICE, APP)).toEqual({ kind: 'off' });
    expect(await w.roles.roleFor(ALICE, APP, { cached: true })).toEqual({ kind: 'off' });
    w.forge.permissionDown = true;
    expect(await w.roles.roleFor(ALICE, APP)).toEqual({ kind: 'off' });
    expect(w.calls()).toBe(0);
  });

  it('turning the switch off stops cached answers too', async () => {
    const w = world();
    w.forge.perms.set(ALICE, 'write');
    expect(await w.roles.roleFor(ALICE, APP, { cached: true })).toEqual({ kind: 'role', role: 'write' });
    w.setOn(false);
    expect(await w.roles.roleFor(ALICE, APP, { cached: true })).toEqual({ kind: 'off' });
  });
});

describe('roleFor: GitHub role, roleName only', () => {
  it.each(GITHUB_ROLES)('roleName %s reads as that role', async (role) => {
    const w = world();
    const permission = role === 'triage' ? 'read' : role === 'maintain' ? 'write' : role;
    w.forge.access.set(key(APP, ALICE), { permission, roleName: role });
    expect(await w.roles.roleFor(ALICE, APP)).toEqual({ kind: 'role', role });
  });

  it('a public repository read by a non-collaborator (permission read, roleName null) is none', async () => {
    const w = world();
    w.forge.access.set(key(APP, ALICE), { permission: 'read', roleName: null });
    expect(await w.roles.roleFor(ALICE, APP)).toEqual({ kind: 'none' });
  });

  it('no access is none', async () => {
    const w = world();
    expect(await w.roles.roleFor(BOB, APP)).toEqual({ kind: 'none' });
  });

  it('a roleName off the five is unreadable (fail closed), and is not cached', async () => {
    const w = world();
    w.forge.access.set(key(APP, ALICE), { permission: 'write', roleName: 'owner' as never });
    expect(await w.roles.roleFor(ALICE, APP, { cached: true })).toEqual({ kind: 'unreadable' });
    expect(w.warnings).toEqual(['people.forge-unreadable']);
    w.forge.access.set(key(APP, ALICE), { permission: 'write', roleName: 'write' });
    expect(await w.roles.roleFor(ALICE, APP, { cached: true })).toEqual({ kind: 'role', role: 'write' });
  });

  it.each([0, -1, 1.5, Number.NaN, 2 ** 53])('forge ID %s is none with no forge call', async (id) => {
    const w = world();
    expect(await w.roles.roleFor(id, APP)).toEqual({ kind: 'none' });
    expect(w.calls()).toBe(0);
  });

  it('a forge with no permission is unreadable', async () => {
    const w = world({ forge: {} });
    expect(await w.roles.roleFor(ALICE, APP)).toEqual({ kind: 'unreadable' });
    expect(w.warnings).toEqual(['people.forge-unreadable']);
  });

  it('the role is per repository: the app repo and the control repo are read apart', async () => {
    const w = world();
    w.forge.access.set(key(APP, ALICE), { permission: 'write', roleName: 'write' });
    expect(await w.roles.roleFor(ALICE, APP, { cached: true })).toEqual({ kind: 'role', role: 'write' });
    expect(await w.roles.roleFor(ALICE, CONTROL, { cached: true })).toEqual({ kind: 'none' });
    expect(w.forge.permissionCalls.map((c) => c.repo)).toEqual([APP, CONTROL]);
  });
});

describe('roleFor: live on changes, 60 s cache for reads (§5.6)', () => {
  it('a change (the default) reads GitHub every time', async () => {
    const w = world();
    w.forge.perms.set(ALICE, 'write');
    await w.roles.roleFor(ALICE, APP);
    await w.roles.roleFor(ALICE, APP);
    await w.roles.roleFor(ALICE, APP, { cached: false });
    expect(w.calls()).toBe(3);
  });

  it('a removal on GitHub refuses the next change at once, even with a fresh cached answer', async () => {
    const w = world();
    w.forge.perms.set(ALICE, 'write');
    expect(await w.roles.roleFor(ALICE, APP, { cached: true })).toEqual({ kind: 'role', role: 'write' });
    w.forge.perms.delete(ALICE);
    expect(await w.roles.roleFor(ALICE, APP)).toEqual({ kind: 'none' });
    // The live answer refreshed the cache: reads see the removal at once too.
    expect(await w.roles.roleFor(ALICE, APP, { cached: true })).toEqual({ kind: 'none' });
    expect(w.calls()).toBe(2);
  });

  it('a read within 60 s reuses the answer; at 60 s it reads GitHub again', async () => {
    const w = world();
    w.forge.perms.set(ALICE, 'write');
    await w.roles.roleFor(ALICE, APP, { cached: true });
    w.forge.perms.delete(ALICE);
    w.tick(ROLE_CACHE_MS - 1);
    expect(await w.roles.roleFor(ALICE, APP, { cached: true })).toEqual({ kind: 'role', role: 'write' });
    expect(w.calls()).toBe(1);
    w.tick(1);
    expect(await w.roles.roleFor(ALICE, APP, { cached: true })).toEqual({ kind: 'none' });
    expect(w.calls()).toBe(2);
  });

  it('none is cached for reads too, and a live read lifts it', async () => {
    const w = world();
    expect(await w.roles.roleFor(ALICE, APP, { cached: true })).toEqual({ kind: 'none' });
    w.forge.perms.set(ALICE, 'read');
    expect(await w.roles.roleFor(ALICE, APP, { cached: true })).toEqual({ kind: 'none' });
    expect(await w.roles.roleFor(ALICE, APP)).toEqual({ kind: 'role', role: 'read' });
    expect(await w.roles.roleFor(ALICE, APP, { cached: true })).toEqual({ kind: 'role', role: 'read' });
  });

  it('a clock that steps back never serves an entry from the future', async () => {
    const w = world();
    w.forge.perms.set(ALICE, 'write');
    await w.roles.roleFor(ALICE, APP, { cached: true });
    w.tick(-1);
    await w.roles.roleFor(ALICE, APP, { cached: true });
    expect(w.calls()).toBe(2);
  });

  it('owner and name are matched without case', async () => {
    const w = world();
    w.forge.perms.set(ALICE, 'write');
    await w.roles.roleFor(ALICE, APP, { cached: true });
    expect(await w.roles.roleFor(ALICE, { owner: 'ACME', name: 'Shop' }, { cached: true })).toEqual({
      kind: 'role',
      role: 'write',
    });
    expect(w.calls()).toBe(1);
  });

  it('a slower read that started first never replaces a newer answer', async () => {
    let t = 0;
    const gates: (() => void)[] = [];
    const answers = [
      { permission: 'write', roleName: 'write' },
      { permission: 'none', roleName: null },
    ] as const;
    let n = 0;
    const slow = {
      async permission() {
        const a = answers[n++];
        if (n === 1) await new Promise<void>((r) => gates.push(r));
        return { ...a } as never;
      },
    };
    const roles = createRoleReader({ forge: slow, enabled: () => true, now: () => t });
    const first = roles.roleFor(ALICE, APP); // started at 0, answers write later
    t = 10;
    expect(await roles.roleFor(ALICE, APP)).toEqual({ kind: 'none' }); // started at 10
    gates[0]?.();
    expect(await first).toEqual({ kind: 'role', role: 'write' });
    t = 20;
    expect(await roles.roleFor(ALICE, APP, { cached: true })).toEqual({ kind: 'none' });
    expect(n).toBe(2);
  });
});

describe('roleFor: GitHub down fails closed (§5.6)', () => {
  it('unreadable on a change and on a read with nothing cached, with a fixed-text warning', async () => {
    const w = world();
    w.forge.permissionDown = true;
    expect(await w.roles.roleFor(ALICE, APP)).toEqual({ kind: 'unreadable' });
    expect(await w.roles.roleFor(ALICE, APP, { cached: true })).toEqual({ kind: 'unreadable' });
    expect(w.warnings).toEqual(['people.forge-unreadable', 'people.forge-unreadable']);
  });

  it('an expired entry is never served while GitHub is down', async () => {
    const w = world();
    w.forge.perms.set(ALICE, 'admin');
    await w.roles.roleFor(ALICE, APP, { cached: true });
    w.tick(ROLE_CACHE_MS);
    w.forge.permissionDown = true;
    expect(await w.roles.roleFor(ALICE, APP, { cached: true })).toEqual({ kind: 'unreadable' });
  });

  it('a failed change drops the cached answer, so reads fail closed too', async () => {
    const w = world();
    w.forge.perms.set(ALICE, 'admin');
    await w.roles.roleFor(ALICE, APP, { cached: true });
    w.forge.permissionDown = true;
    expect(await w.roles.roleFor(ALICE, APP)).toEqual({ kind: 'unreadable' });
    expect(await w.roles.roleFor(ALICE, APP, { cached: true })).toEqual({ kind: 'unreadable' });
  });

  it('unreadable is never cached: the next read asks GitHub again', async () => {
    const w = world();
    w.forge.permissionDown = true;
    await w.roles.roleFor(ALICE, APP, { cached: true });
    w.forge.permissionDown = false;
    w.forge.perms.set(ALICE, 'write');
    expect(await w.roles.roleFor(ALICE, APP, { cached: true })).toEqual({ kind: 'role', role: 'write' });
  });
});

describe('invalidate and bounds', () => {
  async function warm() {
    const w = world();
    w.forge.perms.set(ALICE, 'write');
    w.forge.perms.set(BOB, 'read');
    for (const id of [ALICE, BOB]) for (const r of [APP, CONTROL]) await w.roles.roleFor(id, r, { cached: true });
    expect(w.calls()).toBe(4);
    return w;
  }
  async function reread(w: Awaited<ReturnType<typeof warm>>) {
    const before = w.calls();
    const hit: string[] = [];
    for (const id of [ALICE, BOB])
      for (const r of [APP, CONTROL]) {
        const c = w.calls();
        await w.roles.roleFor(id, r, { cached: true });
        if (w.calls() > c) hit.push(`${r.name}#${id}`);
      }
    return { asked: hit, count: w.calls() - before };
  }

  it('all', async () => {
    const w = await warm();
    w.roles.invalidate();
    expect((await reread(w)).count).toBe(4);
  });
  it('one person', async () => {
    const w = await warm();
    w.roles.invalidate({ forgeId: ALICE });
    expect((await reread(w)).asked).toEqual([`shop#${ALICE}`, `factory#${ALICE}`]);
  });
  it('one repository', async () => {
    const w = await warm();
    w.roles.invalidate({ repo: { owner: 'Acme', name: 'SHOP' } });
    expect((await reread(w)).asked).toEqual([`shop#${ALICE}`, `shop#${BOB}`]);
  });
  it('one pair', async () => {
    const w = await warm();
    w.roles.invalidate({ forgeId: BOB, repo: CONTROL });
    expect((await reread(w)).asked).toEqual([`factory#${BOB}`]);
  });

  it(`keeps at most ${ROLE_CACHE_MAX} entries, dropping the oldest`, async () => {
    const w = world();
    for (let id = 1; id <= ROLE_CACHE_MAX + 1; id++) await w.roles.roleFor(id, APP, { cached: true });
    const c = w.calls();
    await w.roles.roleFor(ROLE_CACHE_MAX + 1, APP, { cached: true });
    expect(w.calls()).toBe(c);
    await w.roles.roleFor(1, APP, { cached: true });
    expect(w.calls()).toBe(c + 1);
  });
});
