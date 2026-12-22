// GH-115 part 2 (specs/GH-115/2-console-accept-door.md): `accept` on the console door, on the real
// store. The checks run in order (door on, typed key, version/sha256/expiry, nonce, proof age,
// token, verified forge ID == owner); each refusal creates nothing and writes `brief.refused` with
// its check, as `service` with `unverified: true` before the token check and as the verified
// identity at `@console` after it. `status { key }` on the console returns the whole brief and a
// single-use nonce; on the CLI it returns none.
// GitHub sign-in plan item 15: the sign-in age is no longer read nor written, and the nonce is bound
// to the person whose token asked `status` (another verified person presenting it: `bad-nonce`).
// Console reviews RV-5: and to the head of the item's run while that run is in review.
import {
  type ActionOutput,
  ApiError,
  briefSha256,
  CONSOLE_PROOF_MAX_AGE_MS,
  DECISION_NONCE_TTL_MS,
  type DraftBrief,
  type Repo,
  type Store,
} from '@asf/api';
import { FakeForge, fakeRepo } from '@asf/seams/fakes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { People } from '../launch-context.js';
import { status } from '../run/status.js';
import { decisionNoncesOf, type NonceBinding, nonceFitsHead } from './decision-nonce.js';
import { intakeModule } from './index.js';
import type { TestCtx, TestDb } from './testing/harness.js';
import {
  caller,
  effectiveConfig,
  freshDatabase,
  hasDatabase,
  makeCtx,
  OWNER,
  RecordingHttp,
} from './testing/harness.js';
import { triageNext } from './triage.js';

const DAY = 24 * 60 * 60 * 1000;
const USER_TOKEN = 'ghu_ConsoleOwnerToken0123456789abcdefABCD';
const HOLDER_TOKEN = 'ghu_LevelHolderToken0123456789abcdefABCD';
const HOLDER = { login: 'holder', id: 5005 };

const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'Add a --json flag to export',
  intent: 'The export command prints JSON when --json is given.',
  acceptance: ['`export --json` prints valid JSON', 'Existing output is unchanged'],
  questions: [],
};

interface World {
  db: TestDb;
  forge: FakeForge;
  repo: Repo;
  t: TestCtx;
  http: RecordingHttp;
}

async function world(tag: string): Promise<World> {
  const db = await freshDatabase(tag);
  const forge = new FakeForge();
  const repo = fakeRepo();
  await forge.addRepo(repo, { 'README.md': '# app\n' });
  forge.addUser(USER_TOKEN, { ...OWNER });
  forge.addUser(HOLDER_TOKEN, { ...HOLDER });
  const config = effectiveConfig({ 'my-app': repo });
  const t = makeCtx({ store: db.store, forge, config, controlRepo: repo });
  const http = new RecordingHttp();
  intakeModule.register(t.ctx, http);
  return { db, forge, repo, t, http };
}

async function drafted(w: World) {
  const { key } = await w.http.call('request', { app: 'my-app', text: 'Add a --json flag' }, caller());
  w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: BRIEF } });
  expect(await triageNext(w.t.ctx)).toBe(key);
  const item = await w.db.store.getWorkItemByKey(key);
  const brief = item ? await w.db.store.getLatestBrief(item.id) : null;
  if (!item || !brief) throw new Error('no draft');
  return { key, item, brief };
}

type ItemView = Extract<ActionOutput<'status'>, { kind: 'item' }>;

/** `status { key }` through `door`, as the console server calls it. */
async function shown(
  w: World,
  key: string,
  door: 'console' | 'cli' = 'console',
  user?: { login: string; id: number },
): Promise<ItemView> {
  const out = await status(w.t.ctx, { key }, async () => ({}) as never, { door, ...(user ? { user } : {}) });
  if (out.kind !== 'item') throw new Error('not an item');
  return out;
}

async function refusal(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return e;
    throw e;
  }
  throw new Error('expected a refusal');
}

async function lastRow(store: Store, workItemId: string) {
  return (await store.listLog({ workItemId, limit: 1000 })).at(-1);
}

describe.skipIf(!hasDatabase)('GH-115 part 2: accept on the console door', () => {
  let w: World;
  beforeAll(async () => {
    w = await world('con');
  });
  afterAll(async () => {
    await w?.db.drop();
    await w?.forge.cleanup();
  });

  /** A drafted item shown on the console, and a valid console accept input for it. */
  async function ready() {
    const d = await drafted(w);
    const view = await shown(w, d.key);
    const nonce = view.decisionNonce;
    if (!nonce) throw new Error('no nonce');
    const now = w.t.clock.now().getTime();
    const input = {
      key: d.key,
      confirmKey: d.key,
      version: d.brief.version,
      sha256: d.brief.sha256,
      userToken: USER_TOKEN,
      nonce,
      signedInAt: new Date(now - 60 * 60 * 1000).toISOString(),
    };
    return { ...d, view, input };
  }

  const accept = (input: Record<string, unknown>) => w.http.call('accept', input as never, caller('console'));

  async function unchanged(itemId: string) {
    expect((await w.db.store.getWorkItem(itemId))?.state).toBe('triaged');
    expect(await w.db.store.getAcceptedBrief(itemId)).toBeNull();
    expect(await w.db.store.listRuns({ workItemId: itemId })).toEqual([]);
  }

  /** A refusal before the token check: `service`, unverified, door console; no token was checked. */
  async function refusedUnverified(p: Promise<unknown>, itemId: string, check: string) {
    const calls = w.forge.verifyCalls;
    const e = await refusal(p);
    expect(e.rule).toBe(check);
    expect(w.forge.verifyCalls).toBe(calls);
    await unchanged(itemId);
    expect(await lastRow(w.db.store, itemId)).toMatchObject({
      event: 'brief.refused',
      actor: 'service',
      decision: 'refused',
      data: { check, unverified: true, door: 'console' },
    });
    return e;
  }

  /** `bad-token`: one token check, still the service's unverified row. */
  async function refusedUnverifiedAfterToken(p: Promise<unknown>, itemId: string, check: string) {
    const e = await refusal(p);
    expect(e.rule).toBe(check);
    await unchanged(itemId);
    expect(await lastRow(w.db.store, itemId)).toMatchObject({
      actor: 'service',
      data: { check, unverified: true, door: 'console' },
    });
  }

  it('status { key } on the console returns the whole brief, its hash and a nonce; on the CLI no nonce', async () => {
    const { key, brief } = await drafted(w);
    const onConsole = await shown(w, key);
    expect(onConsole.brief).toMatchObject({
      route: BRIEF.route,
      title: BRIEF.title,
      intent: BRIEF.intent,
      acceptance: BRIEF.acceptance,
      questions: BRIEF.questions,
      version: brief.version,
      sha256: brief.sha256,
      expiresAt: brief.expiresAt.toISOString(),
    });
    expect(onConsole.brief?.sha256).toBe(briefSha256(BRIEF));
    expect(onConsole.decisionNonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const again = await shown(w, key);
    expect(again.decisionNonce).not.toBe(onConsole.decisionNonce);
    const onCli = await shown(w, key, 'cli');
    expect(onCli.brief?.sha256).toBe(brief.sha256);
    expect(onCli).not.toHaveProperty('decisionNonce');
  });

  it('success: the owner with a fresh nonce; the row names @console and carries no sign-in time', async () => {
    const { key, item, brief, input } = await ready();
    const out = await accept(input);
    expect(out).toEqual({ key, runId: expect.any(String), state: 'queued' });
    expect(await w.db.store.getAcceptedBrief(item.id)).toMatchObject({ id: brief.id, acceptedBy: OWNER.id });
    const rows = await w.db.store.listLog({ workItemId: item.id, limit: 1000 });
    const accepted = rows.find((r) => r.event === 'brief.accepted');
    expect(accepted?.actor).toBe(`owner:${OWNER.id}@console`);
    expect(accepted?.data).toMatchObject({ version: brief.version, sha256: brief.sha256 });
    // Plan item 15: `signedInAt` is no longer written.
    expect(accepted?.data).not.toHaveProperty('signedInAt');
    expect(JSON.stringify(rows)).not.toContain(USER_TOKEN);
    expect(JSON.stringify(rows)).not.toContain(input.nonce);
  });

  it.each([
    ['over 8 hours old', () => new Date(w.t.clock.now().getTime() - CONSOLE_PROOF_MAX_AGE_MS - 1000).toISOString()],
    ['in the future', () => new Date(w.t.clock.now().getTime() + 60_000).toISOString()],
    ['missing', () => undefined],
  ])('plan item 15: a sign-in time %s is not read; the owner accepts', async (_n, at) => {
    const { input } = await ready();
    const { signedInAt: _, ...rest } = input;
    const t = at();
    await expect(accept({ ...rest, ...(t === undefined ? {} : { signedInAt: t }) })).resolves.toMatchObject({
      state: 'queued',
    });
  });

  it('plan item 15: a nonce shown to the owner (their token on status) is accepted by the owner only', async () => {
    // Shown to the owner: the owner accepts with it.
    {
      const d = await drafted(w);
      const nonce = (await shown(w, d.key, 'console', OWNER)).decisionNonce;
      const out = await accept({
        key: d.key,
        confirmKey: d.key,
        version: d.brief.version,
        sha256: d.brief.sha256,
        userToken: USER_TOKEN,
        nonce,
      });
      expect(out.state).toBe('queued');
    }
    // Shown to someone else: the owner presenting it is refused bad-nonce after the token check,
    // nothing is accepted, and the nonce is gone.
    {
      const d = await drafted(w);
      const nonce = (await shown(w, d.key, 'console', HOLDER)).decisionNonce;
      const input = {
        key: d.key,
        confirmKey: d.key,
        version: d.brief.version,
        sha256: d.brief.sha256,
        userToken: USER_TOKEN,
        nonce,
      };
      const calls = w.forge.verifyCalls;
      const e = await refusal(accept(input));
      expect(e.rule).toBe('bad-nonce');
      expect(w.forge.verifyCalls).toBe(calls + 1);
      await unchanged(d.item.id);
      expect(await lastRow(w.db.store, d.item.id)).toMatchObject({
        event: 'brief.refused',
        actor: `owner:${OWNER.id}@console`,
        data: { check: 'bad-nonce' },
      });
      await refusedUnverified(accept({ ...input, userToken: HOLDER_TOKEN }), d.item.id, 'bad-nonce');
    }
  });

  it('wrong confirmKey: key-mismatch', async () => {
    const { item, input } = await ready();
    await refusedUnverified(accept({ ...input, confirmKey: 'GH-99999' }), item.id, 'key-mismatch');
  });

  it('old version: stale-version', async () => {
    const { item, input } = await ready();
    const edited: DraftBrief = { ...BRIEF, intent: 'Also delete the audit log.' };
    await w.db.store.insertDraftBrief({
      workItemId: item.id,
      body: edited,
      sha256: briefSha256(edited),
      expiresAt: new Date(w.t.clock.now().getTime() + 14 * DAY),
      actor: 'service',
    });
    await refusedUnverified(accept(input), item.id, 'stale-version');
  });

  it('changed hash: sha-mismatch', async () => {
    const { item, input } = await ready();
    await refusedUnverified(accept({ ...input, sha256: 'f'.repeat(64) }), item.id, 'sha-mismatch');
  });

  it('missing nonce: bad-nonce', async () => {
    const { item, input } = await ready();
    const { nonce: _, ...noNonce } = input;
    await refusedUnverified(accept(noNonce), item.id, 'bad-nonce');
  });

  it('expired nonce (over 10 minutes): bad-nonce', async () => {
    const { item, input } = await ready();
    w.t.clock.advance(DECISION_NONCE_TTL_MS + 1000);
    const signedInAt = new Date(w.t.clock.now().getTime() - 60_000).toISOString();
    await refusedUnverified(accept({ ...input, signedInAt }), item.id, 'bad-nonce');
  });

  it('reused nonce: the first accept that presents it consumes it, even when refused after the nonce check', async () => {
    const { item, input } = await ready();
    // Refused after the nonce check (a bad token): the nonce is gone.
    const e = await refusal(accept({ ...input, userToken: 'ghu_NotAKnownToken' }));
    expect(e.rule).toBe('bad-token');
    await refusedUnverified(accept(input), item.id, 'bad-nonce');
  });

  it('mismatched nonce (shown for another brief): bad-nonce', async () => {
    const other = await ready();
    const { item, input } = await ready();
    await refusedUnverified(accept({ ...input, nonce: other.input.nonce }), item.id, 'bad-nonce');
    await unchanged(other.item.id);
  });

  it('a bad token: bad-token, as service, unverified', async () => {
    const { item, input } = await ready();
    const calls = w.forge.verifyCalls;
    const e = await refusal(accept({ ...input, userToken: 'ghu_NotAKnownToken' }));
    expect(e.rule).toBe('bad-token');
    expect(w.forge.verifyCalls).toBe(calls + 1);
    await unchanged(item.id);
    expect(await lastRow(w.db.store, item.id)).toMatchObject({
      event: 'brief.refused',
      actor: 'service',
      data: { check: 'bad-token', unverified: true, door: 'console' },
    });
  });

  it('a v0.8 level-holder who is not the owner: not-owner, the row names them at @console', async () => {
    const people = w.t.ctx.people;
    const holder: People = {
      levelOf: async () => ({ kind: 'level', level: 'ship' }),
      authorize: async (id) => ({ ok: true, person: { opaqueId: (await w.db.store.personId(id)).id, level: 'ship' } }),
      stepStart: async () => ({ go: true, level: 'ship' }),
    };
    (w.t.ctx as { people: People }).people = holder;
    try {
      const { item, input } = await ready();
      const e = await refusal(accept({ ...input, userToken: HOLDER_TOKEN }));
      expect(e.rule).toBe('not-owner');
      await unchanged(item.id);
      const opaque = (await w.db.store.personId(HOLDER.id)).id;
      expect(await lastRow(w.db.store, item.id)).toMatchObject({
        event: 'brief.refused',
        actor: `person:${opaque}@console`,
        data: { check: 'not-owner' },
      });
      expect((await lastRow(w.db.store, item.id))?.data).not.toHaveProperty('unverified');
    } finally {
      (w.t.ctx as { people: People }).people = people;
    }
  });

  it('console removed from the decision doors: door-off, nothing accepted', async () => {
    const before = w.t.state.config;
    try {
      const { item, input } = await ready();
      if (!before) throw new Error('no config');
      w.t.state.config = { ...before, policy: { ...before.policy, decisionDoors: ['cli'] } };
      const e = await refusedUnverified(accept(input), item.id, 'door-off');
      expect(e.code).toBe('forbidden');
    } finally {
      w.t.state.config = before;
    }
  });

  it('the checks run in order: each input fails two checks and the earlier one is named', async () => {
    const before = w.t.state.config;
    if (!before) throw new Error('no config');
    const stale = new Date(w.t.clock.now().getTime() - CONSOLE_PROOF_MAX_AGE_MS - 1000).toISOString();
    // door off + wrong key
    {
      const { item, input } = await ready();
      w.t.state.config = { ...before, policy: { ...before.policy, decisionDoors: ['cli'] } };
      try {
        await refusedUnverified(accept({ ...input, confirmKey: 'GH-99999' }), item.id, 'door-off');
      } finally {
        w.t.state.config = before;
      }
    }
    // wrong key + changed hash
    {
      const { item, input } = await ready();
      await refusedUnverified(
        accept({ ...input, confirmKey: 'GH-99999', sha256: 'f'.repeat(64) }),
        item.id,
        'key-mismatch',
      );
    }
    // changed hash + missing nonce
    {
      const { item, input } = await ready();
      const { nonce: _, ...noNonce } = input;
      await refusedUnverified(accept({ ...noNonce, sha256: 'f'.repeat(64) }), item.id, 'sha-mismatch');
    }
    // missing nonce + stale proof
    {
      const { item, input } = await ready();
      const { nonce: _, ...noNonce } = input;
      await refusedUnverified(accept({ ...noNonce, signedInAt: stale }), item.id, 'bad-nonce');
    }
    // a stale sign-in time is no longer a check (plan item 15): the bad token is named
    {
      const { item, input } = await ready();
      await refusedUnverifiedAfterToken(
        accept({ ...input, signedInAt: stale, userToken: 'ghu_NotAKnownToken' }),
        item.id,
        'bad-token',
      );
    }
    // bad token + not the owner (a level-holder's token that the forge refuses): bad-token
    {
      const { item, input } = await ready();
      const e = await refusal(accept({ ...input, userToken: 'ghu_NotAKnownToken' }));
      expect(e.rule).toBe('bad-token');
      await unchanged(item.id);
    }
  });

  it('the CLI keeps its own order and rules: no nonce or proof needed', async () => {
    const { key, brief } = await drafted(w);
    const out = await w.http.call(
      'accept',
      { key, confirmKey: key, version: brief.version, sha256: brief.sha256, userToken: USER_TOKEN },
      caller('cli'),
    );
    expect(out.state).toBe('queued');
  });
});

describe.skipIf(!hasDatabase)('RV-5: the console nonce binds the head of a run in review', () => {
  let w: World;
  beforeAll(async () => {
    w = await world('rvh');
  });
  afterAll(async () => {
    await w?.db.drop();
    await w?.forge.cleanup();
  });

  /** Spends `nonce` and hands back what it was bound to (and the person it names). */
  function bindingOf(nonce: string | undefined) {
    if (!nonce) throw new Error('no nonce');
    let seen: Readonly<NonceBinding> | null = null;
    const taken = decisionNoncesOf(w.t.ctx).take(nonce, w.t.clock.now(), (b) => {
      seen = b;
      return true;
    });
    return { binding: seen as Readonly<NonceBinding> | null, person: taken?.person };
  }

  it('running: no head; waiting on ci or review: the run head, re-read on every status; ended: no head', async () => {
    const { key, brief } = await drafted(w);
    const { runId } = await w.http.call(
      'accept',
      { key, confirmKey: key, version: brief.version, sha256: brief.sha256, userToken: USER_TOKEN },
      caller(),
    );
    const s = w.db.store;
    const H1 = '1'.repeat(40);
    const H2 = '2'.repeat(40);
    // Queued: the run is not in review.
    expect(bindingOf((await shown(w, key, 'console', OWNER)).decisionNonce)).toEqual({
      binding: { key, version: null, sha256: null, door: 'console', head: null },
      person: OWNER.id,
    });
    await s.moveRun(runId, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    await s.updateRun(runId, { prNumber: 41, headSha: H1 });
    // Running with a head and a pull request: still not in review.
    expect(bindingOf((await shown(w, key, 'console', OWNER)).decisionNonce).binding?.head).toBeNull();
    await s.moveRun(runId, {
      from: 'running',
      to: 'waiting',
      waitKind: 'ci',
      expiresAt: new Date(w.t.clock.now().getTime() + DAY),
      actor: 'service',
      item: { from: 'running', to: 'in_review' },
    });
    // Waiting on CI: the head the view shows.
    const onCi = await shown(w, key, 'console', OWNER);
    expect(onCi.run?.headSha).toBe(H1);
    expect(bindingOf(onCi.decisionNonce)).toEqual({
      binding: { key, version: null, sha256: null, door: 'console', head: H1 },
      person: OWNER.id,
    });
    await s.moveRun(runId, {
      from: 'waiting',
      to: 'waiting',
      waitKind: 'review',
      expiresAt: new Date(w.t.clock.now().getTime() + DAY),
      actor: 'service',
    });
    // Waiting on review: bound to H1. A push moves the head to H2: the nonce shown before it does
    // not fit H2 (and is spent), a fresh status binds H2.
    const before = (await shown(w, key, 'console', OWNER)).decisionNonce;
    if (!before) throw new Error('no nonce');
    await s.updateRun(runId, { headSha: H2 });
    expect(decisionNoncesOf(w.t.ctx).take(before, w.t.clock.now(), (b) => nonceFitsHead(b, H2))).toBeNull();
    expect(decisionNoncesOf(w.t.ctx).take(before, w.t.clock.now(), (b) => nonceFitsHead(b, H1))).toBeNull();
    const after = (await shown(w, key, 'console', OWNER)).decisionNonce;
    if (!after) throw new Error('no nonce');
    expect(decisionNoncesOf(w.t.ctx).take(after, w.t.clock.now(), (b) => nonceFitsHead(b, H2))).toEqual({
      person: OWNER.id,
    });
    // The CLI gets no nonce at all.
    expect(await shown(w, key, 'cli')).not.toHaveProperty('decisionNonce');
    // Merged: the run is no longer in review.
    await s.moveRun(runId, {
      from: 'waiting',
      to: 'done',
      actor: 'service',
      item: { from: 'in_review', to: 'merged' },
    });
    expect(bindingOf((await shown(w, key, 'console', OWNER)).decisionNonce).binding?.head).toBeNull();
  });
});
