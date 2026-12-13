// AU-12: a pull request the service handed to a person for a conflict with its base says so plainly.
import type { ActionOutput, NeedsYouRow } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { renderNeedsYou } from './render.js';
import { summarizeNeedsYou } from './render-topdown.js';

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
const out = (r: NeedsYouRow) =>
  renderNeedsYou({ rows: [r], briefsTotal: 0, openSessionPrs: 0, forgeUnavailable: false } as ActionOutput<'needsYou'>);

describe('needs you: conflict (AU-12)', () => {
  it('the row names the conflict; without it the row is as before', () => {
    expect(out(row('conflict'))).toContain('ASF-1');
    expect(out(row('conflict'))).toContain('needs you: conflict (merge the base branch and push)');
    expect(out(row())).not.toContain('conflict');
  });

  it("says the service's sentence, short and with --detail (V1 plan, item 4)", () => {
    const reason = 'Ready. Waiting for the owner to approve.';
    const r = { ...row(), handOver: { state: 'ready', reason } } as NeedsYouRow;
    expect(out(r)).toContain(`${reason}  https://github.com/o/r/pull/7`);
    const n = { rows: [r], briefsTotal: 0, openSessionPrs: 0, forgeUnavailable: false };
    expect(summarizeNeedsYou(n, 'more')).toContain(
      `  ASF-1     my-app  PR title  → ${reason} · review: https://github.com/o/r/pull/7`,
    );
    // The sentence alone: no second wording of the same conflict.
    const clash = "Needs the owner's decision: the change clashes with newer work and could not be fixed";
    const conflict = { ...row('conflict'), handOver: { state: 'decision', reason: clash } } as NeedsYouRow;
    for (const text of [out(conflict), summarizeNeedsYou({ ...n, rows: [conflict] }, 'more').join('\n')]) {
      expect(text).toContain(clash);
      expect(text).not.toContain('merge the base branch');
    }
    const why = "Needs the owner's decision: the tests still fail after the last fix";
    const failed = {
      kind: 'failed-run',
      id: 'failed-run:0b0d7a52-0000-4000-8000-000000000001',
      key: 'ASF-1',
      app: 'my-app',
      runId: '0b0d7a52-0000-4000-8000-000000000001',
      title: 'PR title',
      reason: 'checks',
      branch: null,
      branchUrl: null,
      prNumber: null,
      prUrl: null,
      handOver: { state: 'decision', reason: why },
    } as NeedsYouRow;
    expect(out(failed)).toContain(`failed (checks)  ${why}  factory retry ASF-1`);
    expect(summarizeNeedsYou({ ...n, rows: [failed] }, 'more')).toContain(
      `  ASF-1     my-app  PR title  → ${why} · factory retry ASF-1`,
    );
  });
});
