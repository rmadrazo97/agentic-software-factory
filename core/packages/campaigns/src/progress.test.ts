import { describe, expect, it } from 'vitest';
import { parseCodeowners } from './codeowners.js';
import { parseCampaignDefinition } from './definition.js';
import {
  type Actor,
  applyEvent,
  type CampaignEvent,
  type CampaignProgress,
  nextAction,
  openSlots,
  planRun,
  replay,
  startProgress,
  summarize,
} from './progress.js';
import { splitCampaign } from './split.js';

const person: Actor = { kind: 'person', login: 'founder' };
const agent: Actor = { kind: 'agent', name: 'core:implementer' };

function fourItems(): CampaignProgress {
  const def = parseCampaignDefinition({
    id: 'c1',
    app: 'shop',
    kind: 'cleanup',
    finding: 'knip:unused-file',
    source: { kind: 'finder', command: 'knip' },
  });
  if (!def.ok) throw new Error(def.problems.join());
  const plan = splitCampaign({
    definition: def.value,
    cap: { maxLines: 10, maxFiles: null, approveMergeMaxLines: 10 },
    codeowners: parseCodeowners('* @o'),
    targets: ['a', 'b', 'c', 'd'].map((n) => ({ id: n, finding: 'knip:unused-file', path: `src/${n}.ts`, lines: 8 })),
  });
  return startProgress(plan);
}

function must(state: CampaignProgress, events: CampaignEvent[]): CampaignProgress {
  const r = replay(state, events);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

const slots = (openInLane: number, laneMaxOpenPRs = 2, ceilingMaxOpenPRs = 5) => ({
  laneMaxOpenPRs,
  ceilingMaxOpenPRs,
  openInLane,
});

describe('campaign progress', () => {
  it('waits for a person to accept; an agent cannot accept or close', () => {
    const s = fourItems();
    expect(nextAction(s, slots(0))).toEqual({ kind: 'wait', reason: 'not-accepted' });
    expect(applyEvent(s, { type: 'accepted', by: agent, lane: 'development' })).toMatchObject({ ok: false });
    expect(applyEvent(s, { type: 'pr-opened', itemId: 'c1-001', pr: 1 })).toMatchObject({ ok: false });
    const accepted = must(s, [{ type: 'accepted', by: person, lane: 'development' }]);
    expect(applyEvent(accepted, { type: 'accepted', by: person, lane: 'development' })).toMatchObject({ ok: false });
    expect(applyEvent(accepted, { type: 'closed', by: agent })).toMatchObject({ ok: false });
    expect(summarize(s).state).toBe('proposed');
  });

  it('hands out one slot at a time, within min(lane, ceiling) minus what the lane already holds', () => {
    let s = must(fourItems(), [{ type: 'accepted', by: person, lane: 'development' }]);
    expect(nextAction(s, slots(0))).toMatchObject({ kind: 'open', item: { id: 'c1-001' } });
    s = must(s, [{ type: 'pr-opened', itemId: 'c1-001', pr: 11 }]);
    expect(nextAction(s, slots(1))).toMatchObject({ kind: 'open', item: { id: 'c1-002' } });
    s = must(s, [{ type: 'pr-opened', itemId: 'c1-002', pr: 12 }]);
    expect(nextAction(s, slots(2))).toEqual({ kind: 'wait', reason: 'no-slot' });
    // Other items' pull requests in the same lane take slots too: lane 4, ours 2, others 2.
    expect(nextAction(s, slots(4, 4))).toEqual({ kind: 'wait', reason: 'no-slot' });
    expect(nextAction(s, slots(3, 4))).toMatchObject({ kind: 'open', item: { id: 'c1-003' } });
    expect(nextAction(s, slots(2, 4, 2))).toEqual({ kind: 'wait', reason: 'no-slot' });
    expect(nextAction(s, slots(2, 0))).toEqual({ kind: 'wait', reason: 'no-slot' });
  });

  it('fails closed on a stale or invalid count', () => {
    const s = must(fourItems(), [
      { type: 'accepted', by: person, lane: 'development' },
      { type: 'pr-opened', itemId: 'c1-001', pr: 11 },
    ]);
    expect(openSlots(s, slots(0))).toBe('inconsistent-count');
    expect(nextAction(s, slots(0))).toEqual({ kind: 'wait', reason: 'inconsistent-count' });
    expect(nextAction(s, slots(1.5))).toEqual({ kind: 'wait', reason: 'invalid-slots' });
    expect(nextAction(s, slots(1, -1))).toEqual({ kind: 'wait', reason: 'invalid-slots' });
  });

  it('CMP-1: only a person merges a sweep pull request', () => {
    const s = must(fourItems(), [
      { type: 'accepted', by: person, lane: 'development' },
      { type: 'pr-opened', itemId: 'c1-001', pr: 11 },
    ]);
    for (const by of [agent, { kind: 'auto-merge' } as const, { kind: 'person', login: '' } as const]) {
      const r = applyEvent(s, { type: 'pr-merged', itemId: 'c1-001', by });
      expect(r).toEqual({ ok: false, error: 'CMP-1: a sweep pull request is merged by a person only' });
    }
    expect(applyEvent(s, { type: 'pr-merged', itemId: 'c1-001', by: person }).ok).toBe(true);
  });

  it('regenerates a conflicted pull request before opening a new one, without a new slot', () => {
    let s = must(fourItems(), [
      { type: 'accepted', by: person, lane: 'development' },
      { type: 'pr-opened', itemId: 'c1-001', pr: 11 },
      { type: 'pr-opened', itemId: 'c1-002', pr: 12 },
      { type: 'pr-conflicted', itemId: 'c1-001' },
    ]);
    expect(nextAction(s, slots(2))).toMatchObject({ kind: 'regenerate', item: { id: 'c1-001' }, pr: 11 });
    s = must(s, [{ type: 'pr-regenerated', itemId: 'c1-001' }]);
    expect(nextAction(s, slots(2))).toEqual({ kind: 'wait', reason: 'no-slot' });
  });

  it('refuses illegal transitions and duplicate pull request numbers', () => {
    const s = must(fourItems(), [
      { type: 'accepted', by: person, lane: 'development' },
      { type: 'pr-opened', itemId: 'c1-001', pr: 11 },
    ]);
    expect(applyEvent(s, { type: 'pr-opened', itemId: 'c1-001', pr: 13 }).ok).toBe(false);
    expect(applyEvent(s, { type: 'pr-opened', itemId: 'c1-002', pr: 11 }).ok).toBe(false);
    expect(applyEvent(s, { type: 'pr-opened', itemId: 'c1-002', pr: 0 }).ok).toBe(false);
    expect(applyEvent(s, { type: 'pr-opened', itemId: 'nope', pr: 14 }).ok).toBe(false);
    expect(applyEvent(s, { type: 'pr-regenerated', itemId: 'c1-001' }).ok).toBe(false);
    expect(applyEvent(s, { type: 'pr-merged', itemId: 'c1-002', by: person }).ok).toBe(false);
    const r = replay(s, [
      { type: 'pr-merged', itemId: 'c1-001', by: person },
      { type: 'pr-merged', itemId: 'c1-001', by: person },
    ]);
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/^event 1 \(pr-merged\)/) });
  });

  it('pauses and resumes by a person only; a paused campaign opens nothing', () => {
    let s = must(fourItems(), [{ type: 'accepted', by: person, lane: 'development' }]);
    expect(applyEvent(s, { type: 'paused', by: agent }).ok).toBe(false);
    s = must(s, [{ type: 'paused', by: person }]);
    expect(nextAction(s, slots(0))).toEqual({ kind: 'wait', reason: 'paused' });
    expect(applyEvent(s, { type: 'pr-opened', itemId: 'c1-001', pr: 1 }).ok).toBe(false);
    expect(summarize(s).state).toBe('paused');
    s = must(s, [{ type: 'resumed', by: person }]);
    expect(nextAction(s, slots(0)).kind).toBe('open');
  });

  it('closing is a person action; open pull requests can still be settled after it', () => {
    let s = must(fourItems(), [
      { type: 'accepted', by: person, lane: 'development' },
      { type: 'pr-opened', itemId: 'c1-001', pr: 11 },
      { type: 'closed', by: person },
    ]);
    expect(nextAction(s, slots(1))).toEqual({ kind: 'done' });
    expect(applyEvent(s, { type: 'pr-opened', itemId: 'c1-002', pr: 12 }).ok).toBe(false);
    s = must(s, [{ type: 'pr-closed', itemId: 'c1-001', by: person }]);
    expect(summarize(s)).toMatchObject({ state: 'closed', items: { refused: 1, pending: 3 } });
  });
});

describe('planRun: owner call 10', () => {
  const accepted = () => must(fourItems(), [{ type: 'accepted', by: person, lane: 'development' }]);

  it('one-pr-per-run opens at most one pull request per run', () => {
    const r = planRun(accepted(), slots(0, 3), 'one-pr-per-run');
    expect(r.actions.map((a) => [a.kind, a.item.id])).toEqual([['open', 'c1-001']]);
    expect(r.stop).toMatchObject({ kind: 'open', item: { id: 'c1-002' } });
  });

  it('several-prs-per-run fills the free slots one at a time and stops', () => {
    const r = planRun(accepted(), slots(1, 3), 'several-prs-per-run');
    expect(r.actions.map((a) => a.item.id)).toEqual(['c1-001', 'c1-002']);
    expect(r.stop).toEqual({ kind: 'wait', reason: 'no-slot' });
  });

  it('regeneration comes first and takes no new slot', () => {
    const s = must(accepted(), [
      { type: 'pr-opened', itemId: 'c1-001', pr: 11 },
      { type: 'pr-conflicted', itemId: 'c1-001' },
    ]);
    const r = planRun(s, slots(1, 2), 'several-prs-per-run');
    expect(r.actions.map((a) => [a.kind, a.item.id])).toEqual([
      ['regenerate', 'c1-001'],
      ['open', 'c1-002'],
    ]);
    expect(r.stop).toEqual({ kind: 'wait', reason: 'no-slot' });
  });

  it('does not mutate the state it is given', () => {
    const s = accepted();
    const copy = structuredClone(s);
    planRun(s, slots(0, 4), 'several-prs-per-run');
    expect(s).toEqual(copy);
  });
});

describe('summarize', () => {
  it('counts lines and percent over the items still in scope', () => {
    const s = must(fourItems(), [
      { type: 'accepted', by: person, lane: 'development' },
      { type: 'pr-opened', itemId: 'c1-001', pr: 1 },
      { type: 'pr-opened', itemId: 'c1-002', pr: 2 },
      { type: 'pr-merged', itemId: 'c1-001', by: person },
      { type: 'pr-closed', itemId: 'c1-002', by: person },
    ]);
    expect(summarize(s)).toEqual({
      campaignId: 'c1',
      state: 'active',
      items: { pending: 2, open: 0, conflicted: 0, merged: 1, refused: 1 },
      total: 4,
      linesTotal: 32,
      linesMerged: 8,
      percentDone: 33,
    });
  });
});
