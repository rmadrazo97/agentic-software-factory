// GH-115 part 5 (specs/GH-115/5-chat-decision-commands.md): the owner's chat decisions on the real
// store (Postgres: DATABASE_URL). The rules without a database are in `chat-decision.test.ts`, the
// HTTP guards in `../http-chat-decisions.test.ts`.
// - With `chat` on, the owner's linked chat account accepts (post, then confirm), adjusts, cancels
//   and answers; the rows name the owner's person at `@slack` and carry the version and sha256.
// - A confirm with a wrong key or an old version is refused and creates no run.
// - With `chat` off, a chat decision is refused door-off, and the pinned Slack door's `answer`
//   behaves as today (the requester rule).
import { type AnswerItem, type DecisionDoor, personActor } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ChatDecider, chatAccept, chatAdjust, chatAnswer, chatCancel, chatConfirm } from './chat-decision.js';
import {
  closeDecisionWorld,
  type DecisionWorld,
  decisionWorld,
  drafted,
  HOLDER,
  lastRow,
  parkedOnAnswer,
  refusal,
} from './testing/decisions.js';
import { caller, hasDatabase, OWNER } from './testing/harness.js';

const ANSWERS: AnswerItem[] = [
  { n: 1, text: 'CSV and TSV' },
  { n: 2, recommended: true },
];

describe.skipIf(!hasDatabase)('GH-115 part 5: the owner’s decisions in chat', () => {
  let w: DecisionWorld;
  let owner: ChatDecider;
  let actor: string;
  beforeAll(async () => {
    w = await decisionWorld('dchat');
    const person = (await w.db.store.personId(OWNER.id)).id;
    owner = { chatUser: 'T0TEAM001:U0OWNER01', person, forgeId: OWNER.id };
    actor = personActor(person, 'slack');
  });
  afterAll(() => closeDecisionWorld(w));

  async function withDoors<T>(doors: DecisionDoor[], fn: () => Promise<T>): Promise<T> {
    const before = w.t.state.config;
    if (!before) throw new Error('no config');
    w.t.state.config = { ...before, policy: { ...before.policy, decisionDoors: doors } };
    try {
      return await fn();
    } finally {
      w.t.state.config = before;
    }
  }
  const on = <T>(fn: () => Promise<T>) => withDoors(['cli', 'console', 'chat'], fn);
  const u = () => owner.chatUser;

  it('accept posts the brief; confirm queues the run; brief.accepted carries version and sha256 @slack', async () => {
    await on(async () => {
      const d = await drafted(w);
      const posted = await chatAccept(w.t.ctx, owner, { chatUser: u(), key: d.key });
      expect(posted).toMatchObject({ kind: 'brief', brief: { key: d.key, version: d.brief.version } });
      const out = await chatConfirm(w.t.ctx, owner, { chatUser: u(), key: d.key, version: d.brief.version });
      expect(out).toMatchObject({ kind: 'decided', key: d.key, state: 'queued' });
      const rows = await w.db.store.listLog({ workItemId: d.item.id, limit: 1000 });
      expect(rows.find((r) => r.event === 'brief.accepted')).toMatchObject({
        actor,
        data: { version: d.brief.version, sha256: d.brief.sha256 },
      });
    });
  });

  it('sign-in plan item 7, access.fromGitHub on: a linked collaborator with write accepts in chat; the acceptor is them', async () => {
    const before = w.t.state.config;
    if (!before) throw new Error('no config');
    w.t.state.config = {
      ...before,
      policy: { ...before.policy, decisionDoors: ['cli', 'console', 'chat'], access: { fromGitHub: true } },
    };
    try {
      w.forge.setAccess(w.repo, HOLDER.id, { permission: 'write', roleName: 'write' });
      const person = (await w.db.store.personId(HOLDER.id)).id;
      const member: ChatDecider = { chatUser: 'T0TEAM001:U0MEMBER1', person, forgeId: HOLDER.id };
      const d = await drafted(w);
      const posted = await chatAccept(w.t.ctx, member, { chatUser: member.chatUser, key: d.key });
      expect(posted).toMatchObject({ kind: 'brief', brief: { key: d.key } });
      const out = await chatConfirm(w.t.ctx, member, {
        chatUser: member.chatUser,
        key: d.key,
        version: d.brief.version,
      });
      expect(out).toMatchObject({ kind: 'decided', key: d.key, state: 'queued' });
      expect(await w.db.store.getAcceptedBrief(d.item.id)).toMatchObject({ acceptedBy: HOLDER.id });
      const rows = await w.db.store.listLog({ workItemId: d.item.id, limit: 1000 });
      expect(rows.find((r) => r.event === 'brief.accepted')).toMatchObject({ actor: personActor(person, 'slack') });
    } finally {
      w.t.state.config = before;
    }
  });

  it('a confirm with a wrong key or an old version is refused and creates no run', async () => {
    await on(async () => {
      const a = await drafted(w);
      const b = await drafted(w);
      await chatAccept(w.t.ctx, owner, { chatUser: u(), key: a.key });
      expect((await refusal(chatConfirm(w.t.ctx, owner, { chatUser: u(), key: b.key, version: 1 }))).rule).toBe(
        'key-mismatch',
      );
      expect(await lastRow(w.db.store, b.item.id)).toMatchObject({
        event: 'brief.refused',
        actor,
        data: { check: 'key-mismatch' },
      });
      await chatAccept(w.t.ctx, owner, { chatUser: u(), key: a.key });
      const old = a.brief.version + 1;
      expect((await refusal(chatConfirm(w.t.ctx, owner, { chatUser: u(), key: a.key, version: old }))).rule).toBe(
        'stale-version',
      );
      expect(await lastRow(w.db.store, a.item.id)).toMatchObject({
        event: 'brief.refused',
        data: { check: 'stale-version' },
      });
      expect(await w.db.store.listRuns({ workItemId: a.item.id })).toEqual([]);
      expect(await w.db.store.listRuns({ workItemId: b.item.id })).toEqual([]);
    });
  });

  it('adjust … answers then confirm accepts with the owner’s answers', async () => {
    await on(async () => {
      const d = await drafted(w);
      const answers = [
        { n: 1, text: 'One array' },
        { n: 2, text: 'No header' },
      ];
      await chatAdjust(w.t.ctx, owner, { chatUser: u(), key: d.key, mode: 'answers', answers });
      const out = await chatConfirm(w.t.ctx, owner, { chatUser: u(), key: d.key, version: d.brief.version });
      expect(out).toMatchObject({ kind: 'decided', state: 'queued' });
      const rows = await w.db.store.listLog({ workItemId: d.item.id, limit: 1000 });
      expect(rows.find((r) => r.event === 'brief.accepted')).toMatchObject({
        actor,
        data: { version: d.brief.version, sha256: d.brief.sha256, answers: 2 },
      });
    });
  });

  it('adjust … note writes brief.adjusted @slack with the version and sha256', async () => {
    await on(async () => {
      const d = await drafted(w);
      expect(
        await chatAdjust(w.t.ctx, owner, { chatUser: u(), key: d.key, mode: 'triage', note: 'One array' }),
      ).toEqual({
        kind: 'triage',
        key: d.key,
        state: 'created',
      });
      expect(await lastRow(w.db.store, d.item.id)).toMatchObject({
        event: 'brief.adjusted',
        actor,
        data: { mode: 'triage', version: d.brief.version, sha256: d.brief.sha256 },
      });
    });
  });

  it('cancel closes the owner’s undecided item; item.cancelled names the owner @slack', async () => {
    await on(async () => {
      const d = await drafted(w);
      expect(await chatCancel(w.t.ctx, owner, { chatUser: u(), key: d.key })).toEqual({
        kind: 'decided',
        key: d.key,
        state: 'cancelled',
      });
      expect((await w.db.store.getWorkItem(d.item.id))?.state).toBe('cancelled');
      expect(await lastRow(w.db.store, d.item.id)).toMatchObject({ event: 'item.cancelled', actor });
    });
  });

  it('answer resumes the parked run as the owner @slack', async () => {
    await on(async () => {
      const p = await parkedOnAnswer(w);
      expect(await chatAnswer(w.t.ctx, owner, { chatUser: u(), key: p.key, answers: ANSWERS })).toMatchObject({
        kind: 'decided',
        runId: p.runId,
        state: 'queued',
      });
      const rows = await w.db.store.listLog({ runId: p.runId, limit: 1000 });
      expect(rows.find((r) => r.event === 'run.answered')).toMatchObject({ actor });
    });
  });

  it('chat off: a chat decision is refused door-off; the pinned Slack door’s answer is today’s', async () => {
    const d = await drafted(w);
    const e = await refusal(chatCancel(w.t.ctx, owner, { chatUser: u(), key: d.key }));
    expect(e.rule).toBe('door-off');
    expect((await w.db.store.getWorkItem(d.item.id))?.state).toBe('triaged');
    expect(await lastRow(w.db.store, d.item.id)).toMatchObject({
      event: 'decision.refused',
      actor,
      data: { action: 'cancel', check: 'door-off' },
    });
    // The requester (the configured owner) answers on the pinned Slack door, as today.
    const p = await parkedOnAnswer(w);
    expect(await w.http.call('answer', { key: p.key, answers: ANSWERS }, caller('slack'))).toMatchObject({
      state: 'queued',
    });
    // Anyone else on the pinned Slack door: not-requester, as before.
    const q = await parkedOnAnswer(w);
    const r = await refusal(
      w.http.call('answer', { key: q.key, answers: ANSWERS }, caller('slack', { login: 'other', id: 77 })),
    );
    expect(r.rule).toBe('not-requester');
  });
});
