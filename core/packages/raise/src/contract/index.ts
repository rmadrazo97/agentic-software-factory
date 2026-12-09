// The `RaiseStore` contract suite (inv-39 and the store invariants in `proposed-contract.ts`).
// V5-1 runs it against the Postgres store on dev-pg; this package runs it against the in-memory
// reference. Call `raiseStoreContract(name, make)` at the top level of a `*.test.ts`.
import type { ItemState } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DAY_MS, decideRaise } from '../admission.js';
import { expiryCutoff } from '../lifecycle.js';
import type {
  AdmitRaiseResult,
  Evidence,
  PreparedRaise,
  RaiseCaps,
  RaiseFacts,
  RaiseStore,
} from '../proposed-contract.js';

export interface RaiseStoreContractEnv {
  store: RaiseStore;
  /** A fresh run of `app` (the Postgres store needs a `runs` row for the foreign keys). */
  newRun(app?: string): Promise<string>;
  /** What accept, merge or kill would do to an item (`cancelled` here carries no reason: a kill). */
  moveItem(key: string, state: ItemState, o?: { accepted?: boolean }): Promise<void>;
  /** A person's item, as the `request` action makes it. */
  addPersonItem(app: string, now: Date): Promise<string>;
  /** The run-log rows the store wrote, oldest first. */
  events(): Promise<{ event: string; data: Record<string, unknown> }[]>;
  cleanup(): Promise<void>;
}

export const CONTRACT_APP = 'web';
/**
 * The contract's "now": yesterday (UTC) at 10:00, by real time. On Postgres a raised text lives 30
 * days from the earlier of this and the database's `now()`, and `pendingEvidence` reads it against
 * `now()`: a fixed date (it was 2026-12-01) read every text as expired 30 days after it. The fixed
 * hour keeps the UTC-day arithmetic below as it was.
 */
const T0 = new Date(Math.floor(Date.now() / DAY_MS) * DAY_MS - DAY_MS + 10 * 3_600_000);

export interface RaiseCall {
  runId: string;
  agent?: string;
  key: string;
  private?: boolean;
  app?: string;
  caps?: RaiseCaps;
  now?: Date;
  evidence?: Evidence | null;
  facts?: Partial<RaiseFacts>;
}

export function preparedFor(c: RaiseCall): PreparedRaise {
  const evidence = c.evidence === undefined ? null : c.evidence;
  return {
    app: c.app ?? CONTRACT_APP,
    title: 'masked title',
    text: 'masked text',
    dedupeKey: c.key,
    private: c.private ?? false,
    evidence,
    initialEvidence: evidence ? null : 'unverified',
  };
}

/** One `admitRaise` with the real decision bound in, as the service's raise module calls it. */
export function raiseOnce(store: RaiseStore, c: RaiseCall): Promise<AdmitRaiseResult> {
  const now = c.now ?? T0;
  const facts: RaiseFacts = {
    toolAllowed: true,
    appAllowed: true,
    hiddenText: false,
    caps: c.caps ?? { perDay: 2, open: 3 },
    ...c.facts,
  };
  return store.admitRaise({
    runId: c.runId,
    raisedBy: c.agent ?? 'core:implementer',
    raise: preparedFor(c),
    facts,
    now,
    decide: (s) => decideRaise(facts, s, now),
  });
}

const admitted = (r: AdmitRaiseResult) => 'admitted' in r;
const refusedWith = (r: AdmitRaiseResult) => ('refused' in r ? r.refused : null);

export function raiseStoreContract(name: string, make: () => Promise<RaiseStoreContractEnv>): void {
  describe(`raise store contract: ${name}`, () => {
    let env: RaiseStoreContractEnv;
    beforeEach(async () => {
      env = await make();
    });
    afterEach(async () => {
      await env.cleanup();
    });

    const run = () => env.newRun(CONTRACT_APP);

    describe('inv-39: caps hold under concurrency (RAISE_LOCK)', () => {
      it('ten concurrent raises by one agent at perDay 2 admit exactly two', async () => {
        const runs = await Promise.all(Array.from({ length: 10 }, run));
        const caps = { perDay: 2, open: 100 };
        const out = await Promise.all(runs.map((r, i) => raiseOnce(env.store, { runId: r, key: `k${i}`, caps })));
        expect(out.filter(admitted)).toHaveLength(2);
        expect(out.filter((o) => refusedWith(o) === 'cap-per-day')).toHaveLength(8);
      });

      it('concurrent raises by many agents at the open cap admit exactly the remainder', async () => {
        const caps = { perDay: 10, open: 3 };
        const first = await raiseOnce(env.store, { runId: await run(), agent: 'a0', key: 'pre', caps });
        expect(admitted(first)).toBe(true);
        const runs = await Promise.all(Array.from({ length: 8 }, run));
        const out = await Promise.all(
          runs.map((r, i) => raiseOnce(env.store, { runId: r, agent: `a${i + 1}`, key: `k${i}`, caps })),
        );
        expect(out.filter(admitted)).toHaveLength(2);
        expect(out.filter((o) => refusedWith(o) === 'cap-open')).toHaveLength(6);
      });

      it('five concurrent raises from one run admit exactly one', async () => {
        const r = await run();
        const caps = { perDay: 10, open: 10 };
        const out = await Promise.all(
          Array.from({ length: 5 }, (_, i) => raiseOnce(env.store, { runId: r, key: `k${i}`, caps })),
        );
        expect(out.filter(admitted)).toHaveLength(1);
        expect(out.filter((o) => refusedWith(o) === 'one-per-run')).toHaveLength(4);
      });

      it('concurrent raises of one key from many runs make one item and occurrences, using one cap slot', async () => {
        const runs = await Promise.all(Array.from({ length: 6 }, run));
        const caps = { perDay: 1, open: 1 };
        const out = await Promise.all(runs.map((r) => raiseOnce(env.store, { runId: r, key: 'same', caps })));
        const kinds = out.map((o) => ('admitted' in o ? o.admitted : o.refused)).sort();
        expect(kinds).toEqual(['new', 'occurrence', 'occurrence', 'occurrence', 'occurrence', 'occurrence']);
        const keys = new Set(out.map((o) => ('key' in o ? o.key : null)));
        expect(keys.size).toBe(1);
        const items = await env.store.raisedItems();
        expect(items).toHaveLength(1);
        expect(items[0]?.occurrences).toBe(6);
      });
    });

    describe('one per run', () => {
      it('a run that added an occurrence cannot raise again', async () => {
        await raiseOnce(env.store, { runId: await run(), key: 'k' });
        const r = await run();
        const occ = await raiseOnce(env.store, { runId: r, key: 'k' });
        expect('admitted' in occ && occ.admitted).toBe('occurrence');
        expect(refusedWith(await raiseOnce(env.store, { runId: r, key: 'other' }))).toBe('one-per-run');
      });

      it('a refused raise leaves the run free to raise once', async () => {
        const r = await run();
        const off = await raiseOnce(env.store, { runId: r, key: 'k', facts: { appAllowed: false } });
        expect(refusedWith(off)).toBe('bad-app');
        expect(admitted(await raiseOnce(env.store, { runId: r, key: 'k' }))).toBe(true);
      });
    });

    describe('bounded log', () => {
      it('100 refused calls write one raise.refused row per code, and cap_hit once', async () => {
        const caps = { perDay: 1, open: 10 };
        await raiseOnce(env.store, { runId: await run(), key: 'first', caps });
        const r = await run();
        for (let i = 0; i < 50; i += 1) await raiseOnce(env.store, { runId: r, key: `x${i}`, caps });
        for (let i = 0; i < 50; i += 1)
          await raiseOnce(env.store, { runId: r, key: `y${i}`, caps, facts: { hiddenText: true } });
        const ev = await env.events();
        const refused = ev.filter((e) => e.event === 'raise.refused').map((e) => e.data.check);
        expect(refused.sort()).toEqual(['cap-per-day', 'hidden-text']);
        expect(ev.filter((e) => e.event === 'raise.cap_hit').map((e) => e.data)).toEqual([{ cap: 'per-day' }]);
      });

      it('log rows carry codes and counts only', async () => {
        await raiseOnce(env.store, { runId: await run(), key: 'secret-looking-key', private: true });
        for (const e of await env.events()) {
          expect(JSON.stringify(e.data)).not.toContain('secret-looking-key');
          expect(JSON.stringify(e.data)).not.toContain('masked');
        }
      });
    });

    describe('private raises', () => {
      it('have their own tally against the same numbers', async () => {
        const caps = { perDay: 1, open: 1 };
        expect(admitted(await raiseOnce(env.store, { runId: await run(), key: 'a', caps }))).toBe(true);
        expect(admitted(await raiseOnce(env.store, { runId: await run(), key: 'b', caps, private: true }))).toBe(true);
        expect(refusedWith(await raiseOnce(env.store, { runId: await run(), key: 'c', caps }))).toBe('cap-per-day');
        expect(refusedWith(await raiseOnce(env.store, { runId: await run(), key: 'd', caps, private: true }))).toBe(
          'cap-per-day',
        );
      });

      it('never share an occurrence with a public item of the same key', async () => {
        const pub = await raiseOnce(env.store, { runId: await run(), key: 'k' });
        const priv = await raiseOnce(env.store, { runId: await run(), key: 'k', private: true });
        expect('admitted' in priv && priv.admitted).toBe('new');
        expect('key' in pub && 'key' in priv && pub.key !== priv.key).toBe(true);
      });

      it('review F7: a key a person closed on either flag is blocked on both', async () => {
        const actor = 'owner:1@cli' as const;
        const caps = { perDay: 10, open: 10 };
        const pub = await raiseOnce(env.store, { runId: await run(), key: 'k', caps });
        await env.store.closeRaised({ key: 'key' in pub ? pub.key : '', reason: 'wrong', now: T0, actor });
        expect(refusedWith(await raiseOnce(env.store, { runId: await run(), key: 'k', caps, private: true }))).toBe(
          'key-blocked',
        );
        const priv = await raiseOnce(env.store, { runId: await run(), key: 'j', caps, private: true });
        await env.store.closeRaised({ key: 'key' in priv ? priv.key : '', reason: 'later', now: T0, actor });
        expect(refusedWith(await raiseOnce(env.store, { runId: await run(), key: 'j', caps }))).toBe('key-blocked');
        // A kill (no reason) on one flag still blocks nothing on the other.
        const killed = await raiseOnce(env.store, { runId: await run(), key: 'x', caps });
        await env.moveItem('key' in killed ? killed.key : '', 'cancelled');
        expect(admitted(await raiseOnce(env.store, { runId: await run(), key: 'x', caps, private: true }))).toBe(true);
        const day15 = new Date(T0.getTime() + 15 * DAY_MS);
        expect(admitted(await raiseOnce(env.store, { runId: await run(), key: 'j', caps, now: day15 }))).toBe(true);
      });

      it('never expire', async () => {
        await raiseOnce(env.store, { runId: await run(), key: 'p', private: true });
        await raiseOnce(env.store, { runId: await run(), key: 'q' });
        const now = new Date(T0.getTime() + 15 * DAY_MS);
        expect(await env.store.expireRaised({ cutoff: expiryCutoff(now), now })).toEqual({ expired: 1 });
        const items = await env.store.raisedItems();
        expect(items.find((i) => i.private)?.state).toBe('created');
        expect(items.find((i) => !i.private)?.closeReason).toBe('expired');
      });
    });

    describe('dedupe windows (fake clock)', () => {
      it('close --reason wrong blocks the key for 90 days; day 90 admits it', async () => {
        const first = await raiseOnce(env.store, { runId: await run(), key: 'k' });
        const key = 'key' in first ? first.key : '';
        const closed = await env.store.closeRaised({ key, reason: 'wrong', now: T0, actor: 'owner:1@cli' });
        expect(closed).toEqual({ ok: true });
        const day89 = new Date(T0.getTime() + 89 * DAY_MS);
        expect(refusedWith(await raiseOnce(env.store, { runId: await run(), key: 'k', now: day89 }))).toBe(
          'key-blocked',
        );
        const day90 = new Date(T0.getTime() + 90 * DAY_MS);
        expect(admitted(await raiseOnce(env.store, { runId: await run(), key: 'k', now: day90 }))).toBe(true);
      });

      it('"later" blocks for 14 days', async () => {
        const first = await raiseOnce(env.store, { runId: await run(), key: 'k' });
        const key = 'key' in first ? first.key : '';
        await env.store.closeRaised({ key, reason: 'later', now: T0, actor: 'owner:1@cli' });
        const day13 = new Date(T0.getTime() + 13 * DAY_MS);
        expect(refusedWith(await raiseOnce(env.store, { runId: await run(), key: 'k', now: day13 }))).toBe(
          'key-blocked',
        );
        const day14 = new Date(T0.getTime() + 14 * DAY_MS);
        expect(admitted(await raiseOnce(env.store, { runId: await run(), key: 'k', now: day14 }))).toBe(true);
      });

      it('a killed item (cancelled, no reason) and an expired one block nothing', async () => {
        const a = await raiseOnce(env.store, { runId: await run(), key: 'killed' });
        await env.moveItem('key' in a ? a.key : '', 'cancelled');
        expect(admitted(await raiseOnce(env.store, { runId: await run(), key: 'killed' }))).toBe(true);
        await raiseOnce(env.store, { runId: await run(), key: 'old' });
        const now = new Date(T0.getTime() + 15 * DAY_MS);
        await env.store.expireRaised({ cutoff: expiryCutoff(now), now });
        expect(admitted(await raiseOnce(env.store, { runId: await run(), key: 'old', now }))).toBe(true);
      });

      it('a match on a merged item opens a regression item', async () => {
        const a = await raiseOnce(env.store, { runId: await run(), key: 'k' });
        const aKey = 'key' in a ? a.key : '';
        await env.moveItem(aKey, 'merged', { accepted: true });
        const b = await raiseOnce(env.store, { runId: await run(), key: 'k' });
        expect('admitted' in b && b.admitted).toBe('new');
        expect('regressionOf' in b && b.regressionOf).toBe('itemId' in a ? a.itemId : 'x');
      });

      it('a failed item stays open: its key adds occurrences (§13 call 9)', async () => {
        const a = await raiseOnce(env.store, { runId: await run(), key: 'k' });
        await env.moveItem('key' in a ? a.key : '', 'failed', { accepted: true });
        const b = await raiseOnce(env.store, { runId: await run(), key: 'k' });
        expect('admitted' in b && b.admitted).toBe('occurrence');
      });

      it('the day cap resets at the UTC day boundary', async () => {
        const caps = { perDay: 1, open: 10 };
        const late = new Date('2026-12-01T23:59:00Z');
        const early = new Date('2026-12-02T00:01:00Z');
        expect(admitted(await raiseOnce(env.store, { runId: await run(), key: 'a', caps, now: late }))).toBe(true);
        expect(refusedWith(await raiseOnce(env.store, { runId: await run(), key: 'b', caps, now: late }))).toBe(
          'cap-per-day',
        );
        expect(admitted(await raiseOnce(env.store, { runId: await run(), key: 'c', caps, now: early }))).toBe(true);
      });

      it('an occurrence uses no cap, even with both caps full', async () => {
        const caps = { perDay: 1, open: 1 };
        await raiseOnce(env.store, { runId: await run(), key: 'k', caps });
        const occ = await raiseOnce(env.store, { runId: await run(), key: 'k', caps });
        expect('admitted' in occ && occ.admitted).toBe('occurrence');
      });
    });

    describe('review F1: an unaccepted item whose triage failed stays undecided', () => {
      const failedItem = async (key: string, caps?: RaiseCaps) => {
        const a = await raiseOnce(env.store, { runId: await run(), key, ...(caps ? { caps } : {}) });
        const itemKey = 'key' in a ? a.key : '';
        await env.moveItem(itemKey, 'failed'); // as triage does: created -> failed, nobody accepted it
        return itemKey;
      };

      it('counts toward the open cap, and close frees the slot and blocks the key', async () => {
        const caps = { perDay: 10, open: 1 };
        const a = await failedItem('k', caps);
        expect(refusedWith(await raiseOnce(env.store, { runId: await run(), key: 'other', caps }))).toBe('cap-open');
        const actor = 'owner:1@cli' as const;
        expect(await env.store.closeRaised({ key: a, reason: 'wrong', now: T0, actor })).toEqual({ ok: true });
        expect(refusedWith(await raiseOnce(env.store, { runId: await run(), key: 'k', caps }))).toBe('key-blocked');
        expect(admitted(await raiseOnce(env.store, { runId: await run(), key: 'other', caps }))).toBe(true);
        const closed = (await env.store.raisedItems()).find((i) => i.key === a);
        expect(closed?.state).toBe('cancelled');
        expect(closed?.closeReason).toBe('wrong');
      });

      it('expires after 14 days and then releases its key', async () => {
        const a = await failedItem('k');
        const now = new Date(T0.getTime() + 15 * DAY_MS);
        expect(await env.store.expireRaised({ cutoff: expiryCutoff(now), now })).toEqual({ expired: 1 });
        expect((await env.store.raisedItems()).find((i) => i.key === a)?.closeReason).toBe('expired');
        const b = await raiseOnce(env.store, { runId: await run(), key: 'k', now });
        expect('admitted' in b && b.admitted).toBe('new');
      });

      it('an accepted item whose run failed is decided: no close, no expiry, no cap slot', async () => {
        const caps = { perDay: 10, open: 1 };
        const a = await raiseOnce(env.store, { runId: await run(), key: 'k', caps });
        const key = 'key' in a ? a.key : '';
        await env.moveItem(key, 'failed', { accepted: true });
        const actor = 'owner:1@cli' as const;
        expect(await env.store.closeRaised({ key, reason: 'wrong', now: T0, actor })).toEqual({
          ok: false,
          error: 'already-decided',
        });
        const now = new Date(T0.getTime() + 15 * DAY_MS);
        expect(await env.store.expireRaised({ cutoff: expiryCutoff(now), now })).toEqual({ expired: 0 });
        expect(admitted(await raiseOnce(env.store, { runId: await run(), key: 'other', caps, now }))).toBe(true);
      });
    });

    describe('evidence', () => {
      it('is set once; a second set is a conflict', async () => {
        const a = await raiseOnce(env.store, {
          runId: await run(),
          key: 'k',
          evidence: { kind: 'command', script: 'npm test' },
        });
        const id = 'itemId' in a ? a.itemId : '';
        const pending = await env.store.pendingEvidence(10);
        expect(pending.map((p) => p.itemId)).toEqual([id]);
        await env.store.setEvidence(id, 'checked');
        await expect(env.store.setEvidence(id, 'unverified')).rejects.toThrow();
        expect(await env.store.pendingEvidence(10)).toEqual([]);
        const ev = (await env.events()).filter((e) => e.event === 'evidence.checked');
        expect(ev.map((e) => e.data)).toEqual([{ kind: 'command', result: 'checked' }]);
      });

      it('a raise with no evidence is unverified at once and never pending', async () => {
        await raiseOnce(env.store, { runId: await run(), key: 'k', evidence: null });
        expect(await env.store.pendingEvidence(10)).toEqual([]);
        expect((await env.store.raisedItems())[0]?.evidence).toBe('unverified');
      });

      it('counts interrupted tries', async () => {
        const a = await raiseOnce(env.store, {
          runId: await run(),
          key: 'k',
          evidence: { kind: 'command', script: 'npm test' },
        });
        const id = 'itemId' in a ? a.itemId : '';
        expect(await env.store.evidenceInterrupted(id)).toEqual({ tries: 1 });
        expect(await env.store.evidenceInterrupted(id)).toEqual({ tries: 2 });
        expect((await env.store.pendingEvidence(10))[0]?.tries).toBe(2);
      });
    });

    describe('close', () => {
      it('refuses a person item, a decided item and an unknown key', async () => {
        const personKey = await env.addPersonItem(CONTRACT_APP, T0);
        const actor = 'owner:1@cli' as const;
        expect(await env.store.closeRaised({ key: personKey, reason: 'wrong', now: T0, actor })).toEqual({
          ok: false,
          error: 'not-agent-raised',
        });
        const a = await raiseOnce(env.store, { runId: await run(), key: 'k' });
        const key = 'key' in a ? a.key : '';
        await env.moveItem(key, 'queued', { accepted: true });
        expect(await env.store.closeRaised({ key, reason: 'wrong', now: T0, actor })).toEqual({
          ok: false,
          error: 'already-decided',
        });
        expect(await env.store.closeRaised({ key: 'ASF-999999', reason: 'wrong', now: T0, actor })).toEqual({
          ok: false,
          error: 'not-found',
        });
      });

      it('writes raise.closed with the reason', async () => {
        const a = await raiseOnce(env.store, { runId: await run(), key: 'k' });
        await env.store.closeRaised({
          key: 'key' in a ? a.key : '',
          reason: 'duplicate',
          now: T0,
          actor: 'owner:1@cli',
        });
        const ev = (await env.events()).filter((e) => e.event === 'raise.closed');
        expect(ev.map((e) => e.data)).toEqual([{ reason: 'duplicate' }]);
      });
    });

    it('raisedItems carries no title, text, dedupe key or evidence payload', async () => {
      await raiseOnce(env.store, {
        runId: await run(),
        key: 'canary-key',
        evidence: { kind: 'quote', path: 'src/a.ts', quote: 'canary-quote' },
      });
      const s = JSON.stringify(await env.store.raisedItems());
      for (const needle of ['canary-key', 'canary-quote', 'masked title', 'masked text', 'src/a.ts']) {
        expect(s).not.toContain(needle);
      }
    });
  });
}
