// A draft with assumptions, from triage to the store: kept beside the other fields a step may be
// offered, served with a hash that names them, trimmed with a log line, and never carried from one
// draft to the next unless triage writes them again (a note or an answer plans anew). Real store.
import { briefSha256, type DraftBrief } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunStepResult } from '../context.js';
import { status } from '../run/status.js';
import { runAdjustRetriages } from './adjust.js';
import { closeDecisionWorld, type DecisionWorld, decisionWorld, QUESTIONED, SECRET } from './testing/decisions.js';
import { caller, hasDatabase } from './testing/harness.js';
import { retriageWithAnswer, triageNext } from './triage.js';

const ASSUMING: DraftBrief = { ...QUESTIONED, assumptions: ['Amounts are in euros.'] };
const answer = (structured: unknown, more: Partial<RunStepResult> = { assumptionsOffered: true }) => ({
  result: { ok: true, turns: 1, permissionDenials: 0, structured },
  ...more,
});

describe.skipIf(!hasDatabase)('a draft with assumptions', () => {
  let w: DecisionWorld;
  beforeAll(async () => {
    w = await decisionWorld('assume');
  });
  afterAll(() => closeDecisionWorld(w));

  async function triaged(a: ReturnType<typeof answer>) {
    const { key } = await w.http.call('request', { app: 'my-app', text: 'Add a --json flag please' }, caller());
    w.t.steps.push(a);
    expect(await triageNext(w.t.ctx)).toBe(key);
    const item = await w.db.store.getWorkItemByKey(key);
    if (!item) throw new Error('no item');
    return { key, item, brief: await w.db.store.getLatestBrief(item.id) };
  }

  it('is stored masked, beside a classification, and served with the hash that names it', async () => {
    const { key, brief } = await triaged(
      answer(
        {
          ...QUESTIONED,
          assumptions: ['Amounts are in euros.', `The key is ${SECRET}.`],
          kind: 'feature',
          risk: 'low',
        },
        { assumptionsOffered: true, classificationOffered: true },
      ),
    );
    expect(brief?.body).toMatchObject({ kind: 'feature', risk: 'low' });
    expect(brief?.body.assumptions).toHaveLength(2);
    expect(JSON.stringify(brief?.body)).not.toContain(SECRET);
    const out = await status(w.t.ctx, { key }, async () => ({}) as never, caller());
    if (out.kind !== 'item' || !out.brief) throw new Error('no brief served');
    const { version: _v, status: _s, sha256, acceptable: _a, expiresAt: _e, ...shown } = out.brief;
    expect(shown.assumptions).toEqual(brief?.body.assumptions);
    expect(briefSha256(shown)).toBe(sha256);
    expect(sha256).toBe(brief?.sha256);
  });

  it('not offered: the field fails the item, as any extra field does', async () => {
    const { item, brief } = await triaged(answer(ASSUMING, {}));
    expect(item).toMatchObject({ state: 'failed', reason: 'harness' });
    expect(brief).toBeNull();
  });

  it('past the total, the last ones are left out and only their number is logged', async () => {
    const { key, brief } = await triaged(answer({ ...QUESTIONED, assumptions: ['a1', 'a2', 'a3', 'a4', 'left out'] }));
    expect(brief?.body).toEqual({ ...QUESTIONED, assumptions: ['a1', 'a2', 'a3', 'a4'] });
    expect(brief?.sha256).toBe(briefSha256({ ...QUESTIONED, assumptions: ['a1', 'a2', 'a3', 'a4'] }));
    const lines = w.t.log.lines.join('\n');
    expect(lines).toContain('intake.triage.assumptions-trimmed');
    expect(lines).toContain('"dropped":1');
    expect(lines).toContain(key);
    expect(lines).not.toContain('left out');
  });

  it('after a note, the new draft has only what triage writes again', async () => {
    const { key, item, brief } = await triaged(answer(ASSUMING));
    await w.http.call(
      'adjust',
      { key, mode: 'triage', version: brief?.version ?? 0, note: 'Dollars, not euros' },
      caller(),
    );
    const v2: DraftBrief = { ...QUESTIONED, questions: [], intent: 'The amounts are in dollars.' };
    w.t.steps.push(answer(v2));
    expect(await runAdjustRetriages(w.t.ctx)).toBe(1);
    expect(await w.db.store.getLatestBrief(item.id)).toMatchObject({
      version: (brief?.version ?? 0) + 1,
      sha256: briefSha256(v2),
    });
    expect((await w.db.store.getLatestBrief(item.id))?.body).toEqual(v2);
  });

  it('after an answer, assumptions triage writes are kept, and refused when they were not offered', async () => {
    const { item } = await triaged(answer(QUESTIONED));
    const round = { questions: QUESTIONED.questions, answer: 'One array' };
    w.t.steps.push(answer({ ...ASSUMING, questions: [] }));
    expect(await retriageWithAnswer(w.t.ctx, item, [round])).toBe('ran');
    const v2 = await w.db.store.getLatestBrief(item.id);
    expect(v2?.body.assumptions).toEqual(ASSUMING.assumptions);

    w.t.steps.push(answer({ ...ASSUMING, assumptions: ['Another one.'] }, {}));
    expect(await retriageWithAnswer(w.t.ctx, item, [round, round])).toBe('ran');
    expect(await w.db.store.getLatestBrief(item.id)).toMatchObject({ version: v2?.version, sha256: v2?.sha256 });
  });
});
