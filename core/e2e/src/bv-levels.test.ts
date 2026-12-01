// v0.8 scenario (bv), plan-v0.8 3.5 and inv-78: people act at their level, read from the host's
// teams on every call. Two people beside the owner: a Propose-level accept is refused, a Build-level
// one runs; a person in no team (not even a member of the organisation) is a non-member. The forge
// down is refused too (missing data is never a level). Nothing is accepted for a refused person.
import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { OWNER } from './support/repo.js';
import { World } from './support/world.js';

const BUILDER = { login: 'b-builder', id: 3101 };
const PROPOSER = { login: 'p-proposer', id: 3102 };
const OUTSIDER = { login: 'x-outsider', id: 3103 };
const tok = () => `ghu_${randomBytes(18).toString('hex')}`;

describe.skipIf(!hasDatabase)('(bv) levels from host teams', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('Propose is refused, Build runs, a person in no team is a non-member, the forge down refuses', async () => {
    const org = OWNER.login;
    w = await World.create('bv', {
      tracker: true,
      levels: { ship: [`@${org}/leads`], build: [`@${org}/devs`], propose: ['*'] },
      prepare: (forge) =>
        forge.setRoster({
          org,
          members: [OWNER.id, BUILDER.id, PROPOSER.id],
          teams: [
            { slug: 'leads', memberIds: [OWNER.id] },
            { slug: 'devs', memberIds: [BUILDER.id] },
          ],
        }),
    });
    const tokens = { builder: tok(), proposer: tok(), outsider: tok() };
    w.forge.addUser(tokens.builder, BUILDER);
    w.forge.addUser(tokens.proposer, PROPOSER);
    w.forge.addUser(tokens.outsider, OUTSIDER);

    const key = await w.request('Add a --json flag to the export command');
    expect((await w.item(key)).item.state).toBe('triaged');

    // A Propose holder may ask, not decide what runs.
    await expect(w.accept(key, tokens.proposer)).rejects.toMatchObject({ code: 'refused', rule: 'level-too-low' });
    // Not in the organisation, so in no team: a non-member.
    await expect(w.accept(key, tokens.outsider)).rejects.toMatchObject({ code: 'refused', rule: 'not-a-member' });
    // The forge down: refused, never a level. Every door action reads the acting person's level now
    // (security review 1), so even the owner's `status` is refused; the accept itself refuses too.
    const shown = (await w.item(key)).brief;
    if (!shown) throw new Error('no brief');
    w.forge.failReads(new Set(['teams']));
    await expect(w.item(key)).rejects.toMatchObject({ code: 'refused', rule: 'level-unreadable' });
    await expect(
      w.client.accept({
        key,
        confirmKey: key,
        version: shown.version,
        sha256: shown.sha256,
        userToken: tokens.builder,
      }),
    ).rejects.toMatchObject({ code: 'refused', rule: 'level-unreadable' });
    // Stopping never waits on the forge: the owner's pause still works.
    expect(await w.client.pause({})).toEqual({ paused: true });
    await expect(w.client.resume({})).rejects.toMatchObject({ rule: 'level-unreadable' });
    w.forge.failReads(new Set());
    expect(await w.client.resume({})).toEqual({ paused: false });
    expect((await w.item(key)).run ?? null).toBeNull();

    // A Build holder accepts: the run starts and reaches its pull request.
    const r = await w.accept(key, tokens.builder);
    expect(r.state).toBe('queued');
    await w.tick();
    const s = await w.item(key);
    expect(s.run?.prNumber).toBeTruthy();
    // Refused accepts made no link row for anyone; the builder has one, stored as an opaque ID only.
    const accepted = (await w.events()).find((e) => e.event === 'brief.accepted');
    expect(JSON.stringify(accepted)).not.toContain(String(BUILDER.id));
    const refused = (await w.events()).filter((e) => e.event === 'brief.refused');
    expect(refused.length).toBeGreaterThanOrEqual(3);
    for (const e of refused) expect(JSON.stringify(e)).not.toMatch(/310[123]/);
  }, 240_000);
});
