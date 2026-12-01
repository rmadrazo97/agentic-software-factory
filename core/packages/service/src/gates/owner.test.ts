// V8-6, inv-75: the no-owner rule's facts. A fake clock on both sides of 8 weeks; an empty or
// missing CODEOWNERS names nobody; owners resolve by the configured owner's login and by team;
// any read that fails is "no owner" and unreadable (the blocker applies, no notice is sent).
import type { OrgRoster, OwnerActivity, Repo } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { factoryOwnerIds, type OwnerDeps, readOwnerStatus } from './owner.js';

const CONTROL: Repo = { owner: 'acme', name: 'factory' };
const OWNER = { login: 'olivia', id: 1001 };
const NOW = new Date('2026-12-01T12:00:00Z');
const WEEK = 7 * 86_400_000;

interface World {
  codeowners?: string | null | 'throw';
  roster?: OrgRoster | 'throw';
  activity?: OwnerActivity[] | 'throw';
  /** Opaque ID → forge ID. */
  ids?: Record<string, number>;
  now?: Date;
}

function deps(w: World): OwnerDeps {
  return {
    config: { controlRepo: CONTROL, owner: OWNER },
    clock: { now: () => w.now ?? NOW },
    forge: {
      defaultBranch: async () => ({ name: 'main', sha: 'a'.repeat(40) }),
      codeowners: async () => {
        if (w.codeowners === 'throw') throw new Error('forge down');
        return w.codeowners === undefined ? `* @${OWNER.login}\n` : w.codeowners;
      },
      teams: async (_org: string, only: readonly string[]) => {
        if (w.roster === 'throw' || w.roster === undefined) throw new Error('forge down');
        return { ...w.roster, teams: w.roster.teams.filter((t) => only.includes(t.slug)) };
      },
    },
    store: {
      ownerActivity: async () => {
        if (w.activity === 'throw') throw new Error('store down');
        return w.activity ?? [];
      },
      forgeIdOf: async (id: string) => w.ids?.[id] ?? null,
    },
  } as unknown as OwnerDeps;
}

const act = (person: string, msAgo: number, kind: OwnerActivity['kind'] = 'merge'): OwnerActivity => ({
  person,
  kind,
  at: new Date(NOW.getTime() - msAgo),
});

describe('inv-75: the no-owner rule on both sides of 8 weeks (fake clock)', () => {
  const ids = { 'p-owner': OWNER.id, 'p-other': 2002 };

  it('an owner’s merge exactly 8 weeks ago still counts; a moment older does not', async () => {
    const at8 = await readOwnerStatus(deps({ activity: [act('p-owner', 8 * WEEK)], ids }));
    expect(at8).toEqual({
      status: { noOwner: false, reason: null, lastActivityAt: act('p-owner', 8 * WEEK).at },
      readable: true,
    });
    const past = await readOwnerStatus(deps({ activity: [act('p-owner', 8 * WEEK + 1)], ids }));
    expect(past.status).toMatchObject({ noOwner: true, reason: 'inactive' });
    expect(past.readable).toBe(true);
  });

  it('a brief accept counts like a merge; someone else’s act does not', async () => {
    expect(
      (await readOwnerStatus(deps({ activity: [act('p-owner', WEEK, 'brief-accept')], ids }))).status.noOwner,
    ).toBe(false);
    expect((await readOwnerStatus(deps({ activity: [act('p-other', WEEK)], ids }))).status).toMatchObject({
      noOwner: true,
      reason: 'inactive',
    });
  });

  it('a forgotten person (no forge ID) and an act dated after now do not count', async () => {
    expect((await readOwnerStatus(deps({ activity: [act('p-gone', WEEK)], ids }))).status.noOwner).toBe(true);
    expect((await readOwnerStatus(deps({ activity: [act('p-owner', -WEEK)], ids }))).status.noOwner).toBe(true);
  });
});

describe('who is named', () => {
  it('an empty or missing CODEOWNERS names nobody', async () => {
    for (const codeowners of ['', '# nobody\n', null]) {
      expect(await readOwnerStatus(deps({ codeowners }))).toEqual({
        status: { noOwner: true, reason: 'nobody-named', lastActivityAt: null },
        readable: true,
      });
    }
  });

  it('a person named for one .factory/ file only is not an owner of .factory/**', async () => {
    const r = await factoryOwnerIds(deps({}), '');
    expect(r.named).toBe(false);
    const one = await factoryOwnerIds(deps({}), `.factory/models.yaml @${OWNER.login}\n`);
    expect(one).toEqual({ named: false, ids: new Set() });
  });

  it('a team of the control repo’s organisation resolves through Forge.teams', async () => {
    const roster: OrgRoster = { org: 'acme', members: [1001, 3003], teams: [{ slug: 'platform', memberIds: [3003] }] };
    const w = { codeowners: '.factory/ @acme/platform\n', roster, activity: [act('p-3', WEEK)], ids: { 'p-3': 3003 } };
    expect((await readOwnerStatus(deps(w))).status.noOwner).toBe(false);
    // A team of another organisation names nobody the service can resolve.
    const other = { ...w, codeowners: '.factory/ @elsewhere/platform\n' };
    expect((await readOwnerStatus(deps(other))).status).toMatchObject({ noOwner: true, reason: 'inactive' });
  });

  it('a login the service cannot resolve, or an e-mail, is named but can never be active', async () => {
    const w = {
      codeowners: '* @someone-else ops@example.com\n',
      activity: [act('p-owner', WEEK)],
      ids: { 'p-owner': 1001 },
    };
    expect(await readOwnerStatus(deps(w))).toEqual({
      status: { noOwner: true, reason: 'inactive', lastActivityAt: null },
      readable: true,
    });
  });
});

describe('fail closed', () => {
  it('a forge or store that cannot be read is "no owner", unreadable', async () => {
    for (const w of [
      { codeowners: 'throw' as const },
      { activity: 'throw' as const },
      { codeowners: '* @acme/platform\n', roster: 'throw' as const },
    ]) {
      expect(await readOwnerStatus(deps(w))).toEqual({
        status: { noOwner: true, reason: 'inactive', lastActivityAt: null },
        readable: false,
      });
    }
  });
});
