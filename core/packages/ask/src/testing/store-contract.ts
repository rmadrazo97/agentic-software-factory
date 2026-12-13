// The `AskLogStore` contract (ASK-4 and the 30-day log). Run against the in-memory reference and
// against Postgres; a store that counts outside its insert transaction fails the concurrency case.
import { afterAll, describe, expect, it } from 'vitest';
import { ASK_LIMITS, type AskLogRow, type AskLogStore } from '../contract.js';

export interface AskLogStoreEnv {
  store: AskLogStore;
  /** A fresh opaque person UUID that the store accepts (Postgres: a `person_ids` row). */
  newPerson(): Promise<string>;
  /** A fresh `ask` run ID that the store accepts (Postgres: a `runs` row, trigger `ask`; D3). */
  newRun(): Promise<string>;
  rows(personId: string): Promise<AskLogRow[]>;
  cleanup(): Promise<void>;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const T0 = new Date('2026-12-01T10:00:00Z');

export function askLogStoreContract(name: string, make: () => Promise<AskLogStoreEnv>): void {
  describe(`AskLogStore contract: ${name}`, () => {
    const envs: AskLogStoreEnv[] = [];
    const env = async () => {
      const e = await make();
      envs.push(e);
      return e;
    };
    afterAll(async () => {
      for (const e of envs) await e.cleanup();
    });

    it('admits up to the per-day cap, then refuses', async () => {
      const e = await env();
      const p = await e.newPerson();
      for (let i = 0; i < 3; i++) {
        const a = await e.store.admit({
          runId: await e.newRun(),
          personId: p,
          maskedQuestion: `q${i}`,
          at: T0,
          perDay: 3,
        });
        expect('admitted' in a).toBe(true);
      }
      expect(
        await e.store.admit({ runId: await e.newRun(), personId: p, maskedQuestion: 'q4', at: T0, perDay: 3 }),
      ).toEqual({
        refused: 'cap-per-day',
      });
      expect(await e.store.countSince(p, new Date(T0.getTime() - DAY_MS))).toBe(3);
    });

    it('counts per person and over a rolling 24 hours', async () => {
      const e = await env();
      const a = await e.newPerson();
      const b = await e.newPerson();
      await e.store.admit({
        runId: await e.newRun(),
        personId: a,
        maskedQuestion: 'old',
        at: new Date(T0.getTime() - DAY_MS),
        perDay: 1,
      });
      expect(
        'admitted' in
          (await e.store.admit({ runId: await e.newRun(), personId: a, maskedQuestion: 'new', at: T0, perDay: 1 })),
      ).toBe(true);
      expect(
        'admitted' in
          (await e.store.admit({ runId: await e.newRun(), personId: b, maskedQuestion: 'b', at: T0, perDay: 1 })),
      ).toBe(true);
      expect(
        await e.store.admit({ runId: await e.newRun(), personId: a, maskedQuestion: 'again', at: T0, perDay: 1 }),
      ).toEqual({
        refused: 'cap-per-day',
      });
    });

    it('concurrent asks at the cap: exactly the cap is admitted', async () => {
      const e = await env();
      const p = await e.newPerson();
      const runs = await Promise.all(Array.from({ length: 30 }, () => e.newRun()));
      const out = await Promise.all(
        runs.map((runId, i) =>
          e.store.admit({ runId, personId: p, maskedQuestion: `c${i}`, at: T0, perDay: ASK_LIMITS.perPersonPerDay }),
        ),
      );
      expect(out.filter((o) => 'admitted' in o)).toHaveLength(ASK_LIMITS.perPersonPerDay);
      expect(await e.rows(p)).toHaveLength(ASK_LIMITS.perPersonPerDay);
    });

    it('stores the text it is given and the cited paths once', async () => {
      const e = await env();
      const p = await e.newPerson();
      const a = await e.store.admit({
        runId: await e.newRun(),
        personId: p,
        maskedQuestion: 'masked text',
        at: T0,
        perDay: 5,
      });
      if (!('admitted' in a)) throw new Error('not admitted');
      await e.store.cited(a.admitted.id, ['control/AGENTS.md', 'control/context/glossary.md']);
      await e.store.cited(a.admitted.id, ['control/other.md']);
      const [row] = await e.rows(p);
      expect(row?.maskedQuestion).toBe('masked text');
      expect(typeof row?.runId).toBe('string');
      expect(row?.paths).toEqual(['control/AGENTS.md', 'control/context/glossary.md']);
    });

    it('a withdrawn question no longer counts', async () => {
      const e = await env();
      const p = await e.newPerson();
      const a = await e.store.admit({
        runId: await e.newRun(),
        personId: p,
        maskedQuestion: 'q',
        at: new Date(),
        perDay: 20,
      });
      if (!('admitted' in a)) throw new Error('not admitted');
      await e.store.withdraw(a.admitted.id);
      expect(await e.rows(p)).toEqual([]);
    });

    it('expires rows older than 30 days, question text and all', async () => {
      const e = await env();
      const p = await e.newPerson();
      await e.store.admit({
        runId: await e.newRun(),
        personId: p,
        maskedQuestion: 'old',
        at: new Date(T0.getTime() - 31 * DAY_MS),
        perDay: 5,
      });
      await e.store.admit({
        runId: await e.newRun(),
        personId: p,
        maskedQuestion: 'edge',
        at: new Date(T0.getTime() - 30 * DAY_MS),
        perDay: 5,
      });
      await e.store.admit({
        runId: await e.newRun(),
        personId: p,
        maskedQuestion: 'young',
        at: new Date(T0.getTime() - 29 * DAY_MS),
        perDay: 5,
      });
      expect(await e.store.expire(T0)).toBe(2);
      expect((await e.rows(p)).map((r) => r.maskedQuestion)).toEqual(['young']);
    });
  });
}
