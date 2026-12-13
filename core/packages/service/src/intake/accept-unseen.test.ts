// A brief with a part a door does not show is refused there, with the CLI command that shows it, and
// nothing is created. On the real store (Postgres: DATABASE_URL).
import { briefSha256, type ClassifiedDraft } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unshownField } from './accept.js';
import { type ChatDecider, chatAccept, chatAdjust, chatConfirm } from './chat-decision.js';
import {
  closeDecisionWorld,
  consoleProof,
  DAY,
  type DecisionWorld,
  decisionWorld,
  drafted,
  lastRow,
  onConsole,
  QUESTIONED,
  refusal,
  USER_TOKEN,
} from './testing/decisions.js';
import { caller, hasDatabase, OWNER } from './testing/harness.js';

const ASSUMES: Partial<ClassifiedDraft> = { assumptions: ['The old flag stays.', 'English only.'] };
const NETWORK: Partial<ClassifiedDraft> = {
  network: { sources: [{ url: 'https://files.example.org/data.csv', pin: 'v2.1.0' }] },
};
const UNDO: Partial<ClassifiedDraft> = {
  undo: { kind: 'take-back', key: 'GH-1', commit: 'a'.repeat(40), head: 'b'.repeat(40), tree: 'c'.repeat(40) },
};

describe('unshownField', () => {
  it('names the part a place does not show; a plain brief is shown everywhere', () => {
    const places = ['cli', 'page', 'console', 'chat', 'issue'] as const;
    const hidden = (more: Partial<ClassifiedDraft>) =>
      places.filter((p) => unshownField(p, { ...QUESTIONED, ...more }));
    expect(hidden({})).toEqual([]);
    expect(hidden(ASSUMES)).toEqual(['page', 'console', 'chat', 'issue']);
    expect(hidden(UNDO)).toEqual(['page', 'console', 'chat', 'issue']);
    expect(hidden(NETWORK)).toEqual(['console', 'chat', 'issue']);
    expect(unshownField('chat', { ...QUESTIONED, ...ASSUMES })).toBe('assumptions');
  });
});

describe.skipIf(!hasDatabase)('accept: a brief with a part the door does not show', () => {
  let w: DecisionWorld;
  let owner: ChatDecider;
  beforeAll(async () => {
    w = await decisionWorld('unseen');
    const config = w.t.state.config;
    if (!config) throw new Error('no config');
    w.t.state.config = { ...config, policy: { ...config.policy, decisionDoors: ['cli', 'console', 'chat'] } };
    owner = { chatUser: 'T0TEAM001:U0OWNER01', person: (await w.db.store.personId(OWNER.id)).id, forgeId: OWNER.id };
  });
  afterAll(() => closeDecisionWorld(w));

  /** A draft whose newest version has `more`, and a valid accept input for it. */
  async function ready(more: Partial<ClassifiedDraft>) {
    const { key, item } = await drafted(w);
    const body: ClassifiedDraft = { ...QUESTIONED, questions: [], ...more };
    const brief = await w.db.store.insertDraftBrief({
      workItemId: item.id,
      body,
      sha256: briefSha256(body),
      expiresAt: new Date(w.t.clock.now().getTime() + 14 * DAY),
      actor: 'service',
    });
    const input = { key, confirmKey: key, version: brief.version, sha256: brief.sha256, userToken: USER_TOKEN };
    return { key, item, input };
  }

  async function nothingCreated(itemId: string, event = 'brief.refused') {
    expect((await w.db.store.getWorkItem(itemId))?.state).toBe('triaged');
    expect(await w.db.store.listRuns({ workItemId: itemId })).toEqual([]);
    expect(await lastRow(w.db.store, itemId)).toMatchObject({ event, data: { check: 'door' } });
  }

  it('the page and the console refuse assumptions and name the command; the nonce is still good', async () => {
    const { key, item, input } = await ready(ASSUMES);
    const page = await refusal(w.http.call('accept', input, { ...caller(), via: 'page' }));
    expect([page.code, page.rule]).toEqual(['forbidden', 'door']);
    expect(page.message).toContain(`factory accept ${key}`);
    await nothingCreated(item.id);

    const signed = { ...input, ...(await consoleProof(w, key)) };
    for (let i = 0; i < 2; i++) {
      const e = await refusal(w.http.call('accept', signed, onConsole()));
      expect([e.code, e.rule]).toEqual(['forbidden', 'door']);
      expect(e.message).toContain(`factory accept ${key}`);
      await nothingCreated(item.id);
    }
  });

  it('the CLI, which prints them, accepts; the accepted brief keeps them', async () => {
    const { key, item, input } = await ready(ASSUMES);
    expect(await w.http.call('accept', input, caller())).toMatchObject({ key, state: 'queued' });
    expect((await w.db.store.getAcceptedBrief(item.id))?.body.assumptions).toEqual(ASSUMES.assumptions);
  });

  it('network sources: the page, which lists them, accepts; the console refuses and names the command', async () => {
    const a = await ready(NETWORK);
    expect(await w.http.call('accept', a.input, { ...caller(), via: 'page' })).toMatchObject({ state: 'queued' });
    const b = await ready(NETWORK);
    const signed = { ...b.input, ...(await consoleProof(w, b.key)) };
    const e = await refusal(w.http.call('accept', signed, onConsole()));
    expect([e.code, e.rule]).toEqual(['forbidden', 'door']);
    expect(e.message).toContain(`factory accept ${b.key}`);
    await nothingCreated(b.item.id);
  });

  for (const [name, more] of [
    ['assumptions', ASSUMES],
    ['network sources', NETWORK],
    ['an undo', UNDO],
  ] as const) {
    it(`chat posts no brief with ${name}: it hands over to the CLI and a confirm finds nothing`, async () => {
      const { key, item, input } = await ready({ ...more, questions: QUESTIONED.questions });
      const as = { chatUser: owner.chatUser, key };
      const command = `factory accept ${key}`;
      expect(await chatAccept(w.t.ctx, owner, as)).toEqual({ kind: 'handover', key, to: 'cli', command });
      await nothingCreated(item.id);
      const answers = [
        { n: 1, text: 'One array' },
        { n: 2, text: 'No' },
      ];
      expect(await chatAdjust(w.t.ctx, owner, { ...as, mode: 'answers', answers })).toEqual({
        kind: 'handover',
        key,
        to: 'cli',
        command: `factory adjust ${key}`,
      });
      await nothingCreated(item.id, 'decision.refused');
      const e = await refusal(chatConfirm(w.t.ctx, owner, { ...as, version: input.version }));
      expect(e.rule).toBe('key-mismatch');
    });
  }

  it('needs-you counts the assumptions of a draft, and has no count without them', async () => {
    const a = await ready(ASSUMES);
    const b = await ready({});
    const { rows } = await w.http.call('needsYou', {}, caller());
    expect(rows.find((r) => r.kind === 'brief' && r.key === a.key)).toMatchObject({ assumptionCount: 2 });
    expect(rows.find((r) => r.kind === 'brief' && r.key === b.key)).not.toHaveProperty('assumptionCount');
  });
});
