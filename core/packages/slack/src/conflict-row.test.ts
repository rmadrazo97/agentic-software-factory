// AU-12: a pull request the service handed to a person for a conflict with its base says so plainly.
import type { NeedsYouRow } from '@asf/api';
import { describe, expect, it } from 'vitest';
import * as t from './templates.js';

const row = (needs?: 'conflict'): NeedsYouRow => ({
  kind: 'run-pr',
  id: 'run-pr:0b0d7a52-0000-4000-8000-000000000001:full-review',
  key: 'ASF-1',
  app: 'my-app',
  runId: '0b0d7a52-0000-4000-8000-000000000001',
  title: 'PR title',
  prNumber: 7,
  prUrl: 'https://github.com/o/r/pull/7',
  tier: 'full-review',
  tierReasons: [],
  state: 'waiting',
  waitKind: 'ci',
  ...(needs ? { needs } : {}),
});

describe('needs you: conflict (AU-12)', () => {
  it('the row names the conflict; without it the row is as before', () => {
    expect(t.needsYouRow(row('conflict'))).toContain('needs you: conflict');
    expect(t.needsYouRow(row())).not.toContain('conflict');
    expect(t.needsYouRow(row())).toBe(
      t.needsYouRow(row('conflict')).replace(' · needs you: conflict (merge the base branch and push)', ''),
    );
  });

  it("a row says the service's sentence: ready, or why it needs a decision (V1 plan, item 4)", () => {
    const ready = { state: 'ready', reason: 'Ready. Waiting for the owner to approve.' } as const;
    expect(t.rowAdded({ ...row(), handOver: ready } as t.NotifiedRow)).toMatch(
      /^Needs you: ASF-1 pull request · Ready\. Waiting for the owner to approve\. · tier full-review/,
    );
    const clash = "Needs the owner's decision: the change clashes with newer work and could not be fixed";
    const decision = { state: 'decision', reason: clash } as const;
    expect(t.needsYouRow({ ...row('conflict'), handOver: decision } as NeedsYouRow)).toBe(
      `ASF-1 pull request · ${clash} · tier full-review · run waiting (ci) · “PR title” · <https://github.com/o/r/pull/7|PR #7>`,
    );
    const failed = { kind: 'failed-run', key: 'ASF-1', reason: 'checks', title: 'x', prNumber: null, branchUrl: null };
    const why = "Needs the owner's decision: the tests still fail after the last fix";
    expect(t.needsYouRow({ ...failed, handOver: { state: 'decision', reason: why } } as never)).toMatch(
      new RegExp(`^ASF-1 failed · ${why} · reason checks`),
    );
  });
});
