// GitHub sign-in, plan item 7: the decision gates read the action-to-role table, on the real store.
// - Off (the default): nothing changes. The owner decides, anyone else is refused `not-owner`, and
//   the forge is never asked for a role.
// - On (`access.fromGitHub`): a verified person with `write` or above on the item's repository
//   decides, on the CLI (their user token) and the console (the nonce, proof and token first). Their
//   rows name their opaque ID. `read`, `triage`, no role and an unreadable role are refused, the row
//   carries `access`, and nothing changes. The owner is judged the same way (fail closed).
// - Plan item 15, on: a console decision's nonce must name its person (the token that asked
//   `status`); one bound to nobody or to someone else is `bad-nonce`, before any role is read.
import { ownerActor } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Caller } from '../context.js';
import { acceptedForAutoMerge } from './auto-accept.js';
import {
  cliPerson,
  closeDecisionWorld,
  consoleProof,
  type DecisionWorld,
  decisionWorld,
  drafted,
  HOLDER,
  HOLDER_TOKEN,
  lastRow,
  onConsole,
  parkedOnAnswer,
  refusal,
  USER_TOKEN,
} from './testing/decisions.js';
import { caller, hasDatabase, OWNER } from './testing/harness.js';

const ANSWERS = [
  { n: 1, text: 'CSV and TSV' },
  { n: 2, recommended: true },
] as const;

/** A CLI call that named its verified person in the user-token header (the HTTP API set `user`). */
const cliAs = (who: { login: string; id: number }): Caller => ({ ...caller('cli'), user: { ...who } });

describe.skipIf(!hasDatabase)('sign-in plan item 7: decision gates read the role table', () => {
  let w: DecisionWorld;
  beforeAll(async () => {
    w = await decisionWorld('drol');
  });
  afterAll(() => closeDecisionWorld(w));

  /** Turns `access.fromGitHub` on while `fn` runs. */
  async function withRoles<T>(fn: () => Promise<T>): Promise<T> {
    const before = w.t.state.config;
    if (!before) throw new Error('no config');
    w.t.state.config = { ...before, policy: { ...before.policy, access: { fromGitHub: true } } };
    try {
      return await fn();
    } finally {
      w.t.state.config = before;
    }
  }

  const holderRole = (roleName: 'read' | 'triage' | 'write' | 'maintain' | 'admin' | null) =>
    w.forge.setAccess(w.repo, HOLDER.id, { permission: roleName === null ? 'none' : 'read', roleName });

  async function opaque(forgeId: number): Promise<string> {
    return (await w.db.store.personId(forgeId)).id;
  }

  it('off: the forge is never asked for a role; the owner decides and a signed-in collaborator is refused not-owner', async () => {
    const spy = vi.spyOn(w.forge, 'permission');
    try {
      holderRole('admin');
      const d = await drafted(w);
      // Off, the HTTP API's level check gives a signed-in person's call their `person` (as today).
      const e = await refusal(
        w.http.call('cancel', { key: d.key }, { ...(await cliPerson(w, HOLDER.id)), user: HOLDER }),
      );
      expect(e.rule).toBe('not-owner');
      expect(await w.db.store.getWorkItem(d.item.id)).toMatchObject({ state: 'triaged' });
      expect(await w.http.call('cancel', { key: d.key }, caller())).toMatchObject({ key: d.key, state: 'cancelled' });
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('off: a CLI call naming a verified person who is not the owner is never the owner, even with no level person', async () => {
    const d = await drafted(w);
    const e = await refusal(w.http.call('cancel', { key: d.key }, cliAs(HOLDER)));
    expect(e.rule).toBe('not-owner');
    expect(await w.db.store.getWorkItem(d.item.id)).toMatchObject({ state: 'triaged' });
  });

  it('on, CLI: a collaborator with write cancels; the row names their opaque ID @cli', async () => {
    holderRole('write');
    await withRoles(async () => {
      const d = await drafted(w);
      expect(await w.http.call('cancel', { key: d.key }, cliAs(HOLDER))).toMatchObject({ state: 'cancelled' });
      const rows = await w.db.store.listLog({ workItemId: d.item.id, limit: 1000 });
      expect(rows.find((r) => r.event === 'item.cancelled')).toMatchObject({
        actor: `person:${await opaque(HOLDER.id)}@cli`,
      });
    });
  });

  it('on, CLI: read is refused role-too-low on adjust, no role role-none; the row carries access; nothing changes', async () => {
    // SA-7 (gap 3): a person the factory already knows is named on their refusal rows.
    const holder = await opaque(HOLDER.id);
    await withRoles(async () => {
      for (const [role, rule, access] of [
        ['read', 'role-too-low', 'read'],
        [null, 'role-none', 'none'],
      ] as const) {
        holderRole(role);
        const d = await drafted(w);
        const e = await refusal(
          w.http.call('adjust', { key: d.key, mode: 'triage', version: d.brief.version, note: 'n' }, cliAs(HOLDER)),
        );
        expect([role, e.code, e.rule]).toEqual([role, 'refused', rule]);
        expect(await w.db.store.getWorkItem(d.item.id)).toMatchObject({ state: 'triaged' });
        const row = await lastRow(w.db.store, d.item.id);
        expect(row).toMatchObject({
          event: 'decision.refused',
          actor: `person:${holder}@cli`,
          data: {
            action: 'adjust',
            check: 'not-owner',
            access: { scope: 'app', app: 'my-app', role: access, level: null, source: 'repo-role' },
          },
        });
        expect(row?.data).not.toHaveProperty('door');
      }
    });
  });

  it('on: a refused account with no opaque ID stays service (with door) on adjust, cancel, answer and accept; none is created (inv-78)', async () => {
    // SA-7 (gap 3): only a person the factory already knows is named; a stranger gets no ID.
    const stranger = { login: 'stranger', id: 5099 };
    const strangerToken = 'ghu_DecisionStrangerToken0123456789abcdA';
    w.forge.addUser(strangerToken, { ...stranger });
    w.forge.setAccess(w.repo, stranger.id, { permission: 'none', roleName: null });
    expect(await w.db.store.knownPersonId(stranger.id)).toBeNull();
    await withRoles(async () => {
      const refusedAs = async (workItemId: string, event: string, action?: string) => {
        const row = await lastRow(w.db.store, workItemId);
        expect(row).toMatchObject({
          event,
          actor: 'service',
          data: { ...(action ? { action } : {}), door: 'cli', check: 'not-owner', access: { role: 'none' } },
        });
      };

      const a = await drafted(w);
      const ea = await refusal(
        w.http.call('adjust', { key: a.key, mode: 'triage', version: a.brief.version, note: 'n' }, cliAs(stranger)),
      );
      expect(ea.rule).toBe('role-none');
      await refusedAs(a.item.id, 'decision.refused', 'adjust');

      const c = await drafted(w);
      expect((await refusal(w.http.call('cancel', { key: c.key }, cliAs(stranger)))).rule).toBe('role-none');
      expect(await w.db.store.getWorkItem(c.item.id)).toMatchObject({ state: 'triaged' });
      await refusedAs(c.item.id, 'decision.refused', 'cancel');

      const p = await parkedOnAnswer(w);
      expect((await refusal(w.http.call('answer', { key: p.key, answers: [...ANSWERS] }, cliAs(stranger)))).rule).toBe(
        'role-none',
      );
      expect(await w.db.store.getRun(p.runId)).toMatchObject({ state: 'waiting', waitKind: 'answer' });
      await refusedAs(p.item.id, 'decision.refused', 'answer');

      const d = await drafted(w);
      const input = {
        key: d.key,
        confirmKey: d.key,
        version: d.brief.version,
        sha256: d.brief.sha256,
        userToken: strangerToken,
      };
      expect((await refusal(w.http.call('accept', input, caller()))).rule).toBe('role-none');
      expect(await w.db.store.getActiveRun(d.item.id)).toBeNull();
      await refusedAs(d.item.id, 'brief.refused');
    });
    expect(await w.db.store.knownPersonId(stranger.id)).toBeNull();
  });

  it('on, CLI: an unreadable role refuses everyone, the owner too (fail closed)', async () => {
    await withRoles(async () => {
      const d = await drafted(w);
      w.forge.failReads(new Set(['permission']));
      try {
        const e = await refusal(w.http.call('cancel', { key: d.key }, cliAs(OWNER)));
        expect(e.rule).toBe('role-unreadable');
      } finally {
        w.forge.failReads(new Set());
      }
      expect(await w.db.store.getWorkItem(d.item.id)).toMatchObject({ state: 'triaged' });
      expect(await lastRow(w.db.store, d.item.id)).toMatchObject({
        event: 'decision.refused',
        actor: ownerActor(OWNER.id, 'cli'),
        data: { check: 'not-owner', access: { role: null } },
      });
    });
  });

  it('on, CLI: the owner (admin on the repository) decides as before; a call with no verified person is refused', async () => {
    await withRoles(async () => {
      const d = await drafted(w);
      expect((await refusal(w.http.call('cancel', { key: d.key }, caller()))).rule).toBe('not-owner');
      expect(await w.http.call('cancel', { key: d.key }, cliAs(OWNER))).toMatchObject({ state: 'cancelled' });
      const rows = await w.db.store.listLog({ workItemId: d.item.id, limit: 1000 });
      expect(rows.find((r) => r.event === 'item.cancelled')).toMatchObject({ actor: ownerActor(OWNER.id, 'cli') });
    });
  });

  it('on, console: a collaborator with maintain answers a parked run after the nonce, proof and token; read is refused', async () => {
    // SA-7 (gap 3): known before the refusal, so it names them.
    const holder = await opaque(HOLDER.id);
    await withRoles(async () => {
      holderRole('read');
      const p = await parkedOnAnswer(w);
      const e = await refusal(
        w.http.call(
          'answer',
          { key: p.key, answers: [...ANSWERS], ...(await consoleProof(w, p.key, HOLDER)), userToken: HOLDER_TOKEN },
          onConsole(),
        ),
      );
      expect(e.rule).toBe('role-too-low');
      expect(await w.db.store.getRun(p.runId)).toMatchObject({ state: 'waiting', waitKind: 'answer' });
      expect(await lastRow(w.db.store, p.item.id)).toMatchObject({
        event: 'decision.refused',
        actor: `person:${holder}@console`,
        data: { action: 'answer', check: 'not-owner', access: { role: 'read' } },
      });

      holderRole('maintain');
      const out = await w.http.call(
        'answer',
        { key: p.key, answers: [...ANSWERS], ...(await consoleProof(w, p.key, HOLDER)), userToken: HOLDER_TOKEN },
        onConsole(),
      );
      expect(out).toMatchObject({ state: 'queued' });
      const rows = await w.db.store.listLog({ runId: p.runId, limit: 1000 });
      expect(rows.find((r) => r.event === 'run.answered')).toMatchObject({
        actor: `person:${await opaque(HOLDER.id)}@console`,
      });
    });
  });

  it('plan item 15, on, console: a nonce bound to nobody or to another person is bad-nonce, the owner too; no role is read', async () => {
    holderRole('write');
    // SA-7 (gap 3): the holder is known, so their refusal rows name them.
    const holder = `person:${await opaque(HOLDER.id)}@console`;
    await withRoles(async () => {
      const spy = vi.spyOn(w.forge, 'permission');
      try {
        for (const [nonceFor, token, actor] of [
          [undefined, USER_TOKEN, ownerActor(OWNER.id, 'console')],
          [undefined, HOLDER_TOKEN, holder],
          [HOLDER, USER_TOKEN, ownerActor(OWNER.id, 'console')],
          [OWNER, HOLDER_TOKEN, holder],
        ] as const) {
          const p = await parkedOnAnswer(w);
          const proof = await consoleProof(w, p.key, nonceFor);
          spy.mockClear();
          const e = await refusal(
            w.http.call('answer', { key: p.key, answers: [...ANSWERS], ...proof, userToken: token }, onConsole()),
          );
          expect(e.rule).toBe('bad-nonce');
          expect(spy).not.toHaveBeenCalled();
          expect(await w.db.store.getRun(p.runId)).toMatchObject({ state: 'waiting', waitKind: 'answer' });
          expect(await lastRow(w.db.store, p.item.id)).toMatchObject({
            event: 'decision.refused',
            actor,
            data: { action: 'answer', check: 'bad-nonce' },
          });
        }
      } finally {
        spy.mockRestore();
      }
    });
  });

  it('plan item 15, on, console: the owner decides with a nonce shown to them; a collaborator accepts with theirs', async () => {
    holderRole('write');
    await withRoles(async () => {
      const p = await parkedOnAnswer(w);
      const out = await w.http.call(
        'answer',
        { key: p.key, answers: [...ANSWERS], ...(await consoleProof(w, p.key, OWNER)) },
        onConsole(),
      );
      expect(out).toMatchObject({ state: 'queued' });

      const d = await drafted(w);
      const { nonce } = await consoleProof(w, d.key, HOLDER);
      const accepted = await w.http.call(
        'accept',
        {
          key: d.key,
          confirmKey: d.key,
          version: d.brief.version,
          sha256: d.brief.sha256,
          userToken: HOLDER_TOKEN,
          nonce,
        },
        onConsole(),
      );
      expect(accepted).toMatchObject({ state: 'queued' });
      expect(await w.db.store.getAcceptedBrief(d.item.id)).toMatchObject({ acceptedBy: HOLDER.id });
      const row = (await w.db.store.listLog({ workItemId: d.item.id, limit: 1000 })).find(
        (r) => r.event === 'brief.accepted',
      );
      expect(row).toMatchObject({ actor: `person:${await opaque(HOLDER.id)}@console` });
      expect(row?.data).not.toHaveProperty('signedInAt');
    });
  });

  it('on, CLI accept: write accepts (acceptor and actor are the person); read is refused and nothing starts', async () => {
    // SA-7 (gap 3): known before the refusal, so it names them.
    const holder = await opaque(HOLDER.id);
    await withRoles(async () => {
      holderRole('read');
      const d = await drafted(w);
      const input = {
        key: d.key,
        confirmKey: d.key,
        version: d.brief.version,
        sha256: d.brief.sha256,
        userToken: HOLDER_TOKEN,
      };
      const e = await refusal(w.http.call('accept', input, caller()));
      expect(e.rule).toBe('role-too-low');
      expect(await w.db.store.getActiveRun(d.item.id)).toBeNull();
      expect(await lastRow(w.db.store, d.item.id)).toMatchObject({
        event: 'brief.refused',
        actor: `person:${holder}@cli`,
        data: { check: 'not-owner', access: { role: 'read' } },
      });

      holderRole('write');
      const { runId } = await w.http.call('accept', input, caller());
      expect(await w.db.store.getAcceptedBrief(d.item.id)).toMatchObject({ acceptedBy: HOLDER.id });
      const rows = await w.db.store.listLog({ runId, limit: 1000 });
      expect(rows.length).toBeGreaterThan(0);
      const accepted = (await w.db.store.listLog({ workItemId: d.item.id, limit: 1000 })).find(
        (r) => r.event === 'brief.accepted',
      );
      expect(accepted).toMatchObject({ actor: `person:${await opaque(HOLDER.id)}@cli` });
    });
  });

  it('decision 103, on, CLI: triage accepts a plan, counts for no auto-merge, and cannot cancel', async () => {
    await withRoles(async () => {
      holderRole('triage');
      const d = await drafted(w);
      const e = await refusal(w.http.call('cancel', { key: d.key }, cliAs(HOLDER)));
      expect(e.rule).toBe('role-too-low');
      const { runId } = await w.http.call(
        'accept',
        { key: d.key, confirmKey: d.key, version: d.brief.version, sha256: d.brief.sha256, userToken: HOLDER_TOKEN },
        caller(),
      );
      expect(await w.db.store.getAcceptedBrief(d.item.id)).toMatchObject({ acceptedBy: HOLDER.id });
      const run = await w.db.store.getActiveRun(d.item.id);
      if (!run) throw new Error('no run');
      expect(run.id).toBe(runId);
      expect(await acceptedForAutoMerge(w.t.ctx, run)).toBe(false);
    });
  });

  it('on, CLI accept: the owner accepts with their own token as before', async () => {
    await withRoles(async () => {
      const d = await drafted(w);
      const { runId } = await w.http.call(
        'accept',
        { key: d.key, confirmKey: d.key, version: d.brief.version, sha256: d.brief.sha256, userToken: USER_TOKEN },
        caller(),
      );
      expect(runId).toBeTruthy();
      expect(await w.db.store.getAcceptedBrief(d.item.id)).toMatchObject({ acceptedBy: OWNER.id });
    });
  });
});
