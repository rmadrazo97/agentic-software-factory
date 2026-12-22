// v0.8 scenario (bv), plan-v0.8 3.5 and inv-78: people act at their level, read from the forge on
// every call. Sign-in plan item 9: the host-team `policy.levels` are gone, so with
// `access.fromGitHub` off the level is decision 60's: the configured owner Ship, the control
// repository's writers Build, its readers Propose. A Propose-level accept is refused, a Build-level
// one runs; a person with no permission is a non-member. The forge down is refused for everyone but
// the owner (missing data is never a level; stopping never waits on the forge). Nothing is accepted
// for a refused person. An old config that still sets `levels` leaves the owner alone acting.
import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { OWNER } from './support/repo.js';
import { World } from './support/world.js';

const BUILDER = { login: 'b-builder', id: 3101 };
const PROPOSER = { login: 'p-proposer', id: 3102 };
const OUTSIDER = { login: 'x-outsider', id: 3103 };
const tok = () => `ghu_${randomBytes(18).toString('hex')}`;
/**
 * Whether an event names a forge user ID as a number of its own. UUIDs and hex hashes are masked
 * first: they are random, so their digits once held `3102` (CI: `person:…-2f3102c2c4d6@cli`).
 */
const OPAQUE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{7,}/gi;
const namesId = (event: unknown, id: number): boolean =>
  new RegExp(`(?<![0-9])${id}(?![0-9])`).test(JSON.stringify(event).replace(OPAQUE, '<opaque>'));

describe.skipIf(!hasDatabase)('(bv) levels from the control repository (decision 60)', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('Propose is refused, Build runs, a person with no permission is a non-member, the forge down refuses', async () => {
    w = await World.create('bv', { tracker: true });
    w.forge.setPermission(w.repo, BUILDER.id, 'write');
    w.forge.setPermission(w.repo, PROPOSER.id, 'read');
    const tokens = { builder: tok(), proposer: tok(), outsider: tok() };
    w.forge.addUser(tokens.builder, BUILDER);
    w.forge.addUser(tokens.proposer, PROPOSER);
    w.forge.addUser(tokens.outsider, OUTSIDER);

    const key = await w.request('Add a --json flag to the export command');
    expect((await w.item(key)).item.state).toBe('triaged');

    // A Propose holder (a reader of the control repository) may ask, not decide what runs.
    await expect(w.accept(key, tokens.proposer)).rejects.toMatchObject({ code: 'refused', rule: 'level-too-low' });
    // No permission on the control repository: a non-member.
    await expect(w.accept(key, tokens.outsider)).rejects.toMatchObject({ code: 'refused', rule: 'not-a-member' });
    // The forge down: refused, never a level. The owner reads nothing from the forge, so the owner's
    // `status`, pause and resume still work; the builder's accept refuses.
    const shown = (await w.item(key)).brief;
    if (!shown) throw new Error('no brief');
    w.forge.failReads(new Set(['permission']));
    expect((await w.item(key)).item.state).toBe('triaged');
    await expect(
      w.client.accept({
        key,
        confirmKey: key,
        version: shown.version,
        sha256: shown.sha256,
        userToken: tokens.builder,
      }),
    ).rejects.toMatchObject({ code: 'refused', rule: 'level-unreadable' });
    expect(await w.client.pause({})).toEqual({ paused: true });
    expect(await w.client.resume({})).toEqual({ paused: false });
    w.forge.failReads(new Set());
    expect((await w.item(key)).run ?? null).toBeNull();

    // A Build holder accepts: the run starts and reaches its pull request.
    const r = await w.accept(key, tokens.builder);
    expect(r.state).toBe('queued');
    await w.tick();
    const s = await w.item(key);
    expect(s.run?.prNumber).toBeTruthy();
    // Refused accepts made no link row for anyone; the builder has one, stored as an opaque ID only.
    const accepted = (await w.events()).find((e) => e.event === 'brief.accepted');
    expect(accepted).toBeDefined();
    expect(namesId(accepted, BUILDER.id)).toBe(false);
    const refused = (await w.events()).filter((e) => e.event === 'brief.refused');
    expect(refused.length).toBeGreaterThanOrEqual(3);
    for (const e of refused) for (const p of [BUILDER, PROPOSER, OUTSIDER]) expect(namesId(e, p.id)).toBe(false);
  }, 240_000);

  it('an old config that still sets the removed levels: the owner alone acts, no team is read', async () => {
    const org = OWNER.login;
    w = await World.create('bvold', {
      tracker: true,
      levels: { ship: [`@${org}/leads`], build: [`@${org}/devs`], propose: ['*'] },
      prepare: (forge) =>
        forge.setRoster({
          org,
          members: [OWNER.id, BUILDER.id],
          teams: [
            { slug: 'leads', memberIds: [OWNER.id] },
            { slug: 'devs', memberIds: [BUILDER.id] },
          ],
        }),
    });
    w.forge.setPermission(w.repo, BUILDER.id, 'write');
    const token = tok();
    w.forge.addUser(token, BUILDER);
    // The forge's team read down changes nothing: the old lists are never read.
    w.forge.failReads(new Set(['teams']));

    const key = await w.request('Add a --json flag to the export command');
    // Neither the devs team nor write on the control repository makes the builder a member now.
    await expect(w.accept(key, token)).rejects.toMatchObject({ code: 'refused', rule: 'not-a-member' });
    const r = await w.accept(key);
    expect(r.state).toBe('queued');
  }, 240_000);
});
