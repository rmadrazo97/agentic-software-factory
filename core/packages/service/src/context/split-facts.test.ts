// Context pull request split (docs/context/context-pr-split.md, WP4): the store-only facts. Status in
// the held, open, merged, declined and lost states (criterion 22), the needs-you line after 3 days and
// for a loss (25), and when a lost line leaves.
import { contextRunBranch, type RunLogEntry } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { anyUnfinished, type RunSplit, splitNeedsYou, splitRememberState, splitsFromRows } from './split-facts.js';

const RUN = '00000000-0000-4000-8000-000000000001';
const ITEM = '10000000-0000-4000-8000-000000000001';
const BRANCH = contextRunBranch('ABC-1', RUN);
const NOW = new Date('2026-12-22T10:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

let id = 0;
function row(event: string, data: unknown, at: Date = NOW): RunLogEntry {
  id += 1;
  return {
    id,
    at,
    workItemId: ITEM,
    runId: RUN,
    stepId: null,
    reason: null,
    actor: 'service',
    decision: 'info',
    event,
    data,
  } as RunLogEntry;
}
const held = (at?: Date) =>
  row('context.held', { branch: BRANCH, headSha: 'a'.repeat(40), codeHeadSha: 'b'.repeat(40) }, at);
const opened = (at?: Date) =>
  row('context.split', { branch: BRANCH, headSha: 'a'.repeat(40), pr: 9, codePr: 7, notes: 1 }, at);

function split(...rows: RunLogEntry[]): RunSplit {
  const s = splitsFromRows(rows).get(RUN);
  if (!s) throw new Error('no split');
  return s;
}

describe('splitsFromRows', () => {
  it('keeps the newest held row and the first of the others', () => {
    const s = split(
      held(ago(2)),
      row('context.held', { branch: BRANCH, headSha: 'c'.repeat(40), codeHeadSha: 'd'.repeat(40) }),
    );
    expect(s.held?.headSha).toBe('c'.repeat(40));
    expect(s.opened).toBeNull();
    expect(anyUnfinished(new Map([[RUN, s]]))).toBe(true);
  });

  it('a lost, merged or ended split is finished', () => {
    for (const end of [
      row('context.held_lost', { reason: 'push-failed' }),
      row('context.merged', { pr: 9, codePr: 7, mergeSha: 'e'.repeat(40), setting: 'policy.spec.context.autoMerge' }),
      row('context.split_ended', { reason: 'declined' }),
    ]) {
      expect(anyUnfinished(new Map([[RUN, split(held(), end)]]))).toBe(false);
    }
  });
});

describe('status: the remember state of a split run (22)', () => {
  it('held, the code not merged yet: today’s rule (null)', () => {
    expect(splitRememberState(split(held()), { state: 'in_review' }, false)).toBeNull();
  });

  it('held, the code merged: waiting', () => {
    expect(splitRememberState(split(held()), { state: 'merged' }, false)).toBe('waiting');
  });

  it('open (a failed run merged by hand): waiting', () => {
    expect(splitRememberState(split(held(), opened()), { state: 'failed' }, false)).toBe('waiting');
  });

  it('merged by the factory or a person: remembered, and a later take-back leaves them', () => {
    const merged = row('context.merged', {
      pr: 9,
      codePr: 7,
      mergeSha: 'e'.repeat(40),
      setting: 'policy.spec.context.autoMerge',
    });
    expect(splitRememberState(split(held(), opened(), merged), { state: 'merged' }, true)).toBe('remembered');
    const byPerson = row('context.split_ended', { reason: 'merged-by-person' });
    expect(splitRememberState(split(held(), opened(), byPerson), { state: 'merged' }, false)).toBe('remembered');
  });

  it('declined, taken back, expired or lost: not-merged', () => {
    for (const reason of ['declined', 'taken-back', 'expired'] as const) {
      const ended = row('context.split_ended', { reason });
      expect(splitRememberState(split(held(), opened(), ended), { state: 'merged' }, false)).toBe('not-merged');
    }
    const lost = row('context.held_lost', { reason: 'head-moved' });
    expect(splitRememberState(split(held(), lost), { state: 'merged' }, false)).toBe('not-merged');
    expect(splitRememberState(split(held()), { state: 'merged' }, true)).toBe('not-merged');
  });
});

describe('needs-you (25)', () => {
  it('an open context pull request gets one line only after 3 days', () => {
    expect(splitNeedsYou(split(held(ago(5)), opened(ago(2))), { state: 'merged' }, false, NOW)).toBeNull();
    expect(splitNeedsYou(split(held(ago(5)), opened(ago(3.5))), { state: 'merged' }, false, NOW)).toEqual({
      state: 'open',
      since: ago(3.5),
    });
  });

  it('a merged or ended one has no line', () => {
    const ended = row('context.split_ended', { reason: 'declined' });
    expect(splitNeedsYou(split(held(ago(9)), opened(ago(8)), ended), { state: 'merged' }, false, NOW)).toBeNull();
  });

  it('a held run before its open has no line', () => {
    expect(splitNeedsYou(split(held(ago(9))), { state: 'merged' }, false, NOW)).toBeNull();
  });

  it('a loss gets a line at once, until 30 days pass, the item is cancelled, or it is taken back', () => {
    const lost = (at: Date) => row('context.held_lost', { reason: 'push-failed' }, at);
    expect(splitNeedsYou(split(held(ago(1)), lost(ago(1))), { state: 'in_review' }, false, NOW)).toEqual({
      state: 'lost',
      since: ago(1),
    });
    expect(splitNeedsYou(split(held(ago(31)), lost(ago(31))), { state: 'merged' }, false, NOW)).toBeNull();
    expect(splitNeedsYou(split(held(ago(1)), lost(ago(1))), { state: 'cancelled' }, false, NOW)).toBeNull();
    expect(splitNeedsYou(split(held(ago(1)), lost(ago(1))), { state: 'merged' }, true, NOW)).toBeNull();
  });
});
