// GH-136: `factory retry` is suggested only for a failed triage that still has its request text;
// one whose text expired or is hidden gets no retry hint (retry would refuse it).
import type { ActionOutput, NeedsYouRow, RunReason } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { renderNeedsYou, triageHasText } from './render.js';
import { summarizeItemStatus } from './render-topdown.js';

type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;

const row = (reason: RunReason): NeedsYouRow => ({
  kind: 'failed-triage',
  id: 'failed-triage:ASF-6',
  key: 'ASF-6',
  app: 'my-app',
  reason,
});
const needsYou = (r: NeedsYouRow) =>
  renderNeedsYou({ rows: [r], briefsTotal: 0, openSessionPrs: 0, forgeUnavailable: false } as ActionOutput<'needsYou'>);

const failedTriage = (reason: RunReason): ItemStatus =>
  ({
    kind: 'item',
    item: {
      key: 'ASF-6',
      app: 'my-app',
      state: 'failed',
      reason,
      title: null,
      runState: null,
      waitKind: null,
      tier: null,
      prNumber: null,
      prUrl: null,
      updatedAt: '2026-12-01T09:00:00.000Z',
    },
    brief: null,
    run: null,
    step: null,
    events: [],
    lastLogId: 0,
  }) as unknown as ItemStatus;
const summary = (s: ItemStatus) => summarizeItemStatus(s, new Date('2026-12-01T10:00:00Z'), 'more').join('\n');

describe('GH-136: the retry hint of a failed triage', () => {
  it('only a failed triage that still has its request text is retried', () => {
    expect(triageHasText('harness')).toBe(true);
    expect(triageHasText('interrupted')).toBe(true);
    expect(triageHasText('expired')).toBe(false);
    expect(triageHasText('hidden-text')).toBe(false);
  });

  it('needs you: the hint for a failed triage with its text, none when the text expired or is hidden', () => {
    expect(needsYou(row('harness'))).toContain('factory retry ASF-6');
    for (const reason of ['expired', 'hidden-text'] as const) {
      const out = needsYou(row(reason));
      expect(out).toContain(`triage failed (${reason})`);
      expect(out).toContain('factory status ASF-6');
      expect(out).not.toContain('factory retry');
    }
  });

  it('status: next is retry for a failed triage with its text, nothing when the text expired or is hidden', () => {
    expect(summary(failedTriage('harness'))).toContain('next: factory retry ASF-6');
    for (const reason of ['expired', 'hidden-text'] as const) {
      expect(summary(failedTriage(reason))).not.toContain('factory retry');
    }
  });
});
