// GH-105: a build step that changed no files. `factory status <key>` (full output) and needs-you
// say the outcome, the step's recorded reason (or that it gave none) and one next action, never
// `failed (harness)`. Other failed runs keep their lines.
import { type ActionOutput, type NeedsYouRow, NO_CHANGE_REASON_MISSING } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { failureLine } from './commands/status.js';
import { renderNeedsYou } from './render.js';
import { summarizeNeedsYou } from './render-topdown.js';
import { itemStatus, RUN_ID, run, T0 } from './testing/fixtures.js';

type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;
type Wire = ItemStatus['events'][number];

function noChangeRow(id: number, data: Record<string, unknown>): Wire {
  return {
    id,
    at: T0,
    event: 'run.no_change',
    decision: 'info',
    reason: null,
    actor: 'service',
    runId: RUN_ID,
    stepId: null,
    data,
  };
}

function failedRow(id: number, reason: Wire['reason']): Wire {
  return {
    ...noChangeRow(id, {}),
    event: 'run.transition',
    decision: 'failed',
    reason,
    data: { from: 'running', to: 'failed', waitKind: null, check: 'no-change' },
  };
}

function failed(reason: 'no-change' | 'blocked-prerequisite', events: Wire[]): ItemStatus {
  return itemStatus({
    key: 'GH-98',
    state: 'failed',
    reason,
    run: run({ state: 'failed', reason }),
    events,
    lastLogId: events.at(-1)?.id ?? 0,
  });
}

describe('GH-105: factory status <key> for a run that changed nothing', () => {
  it('prints the recorded reason and the next action, not failed (harness)', () => {
    const events = [
      noChangeRow(6, { outcome: 'no-change', reason: 'the brief is already met', next: 'close' }),
      failedRow(7, 'no-change'),
    ];
    const out = failureLine(failed('no-change', events));
    expect(out).toBe('no-change: the brief is already met\nnext: close: factory close GH-98 --reason <reason>');
    expect(out).not.toContain('harness');
  });

  it('a missing prerequisite is blocked-prerequisite and retried later', () => {
    const events = [
      noChangeRow(6, { outcome: 'blocked-prerequisite', reason: 'needs GH-90', next: 'retry-later' }),
      failedRow(7, 'blocked-prerequisite'),
    ];
    expect(failureLine(failed('blocked-prerequisite', events))).toBe(
      'blocked-prerequisite: needs GH-90\nnext: retry later: factory retry GH-98',
    );
  });

  it('a step that gave no reason is flagged as no-change with the reason missing', () => {
    const withRow = [
      noChangeRow(6, { outcome: 'no-change', reason: null, next: 'retry-later' }),
      failedRow(7, 'no-change'),
    ];
    const line = `no-change: ${NO_CHANGE_REASON_MISSING}\nnext: retry later: factory retry GH-98`;
    expect(failureLine(failed('no-change', withRow))).toBe(line);
    // Even with no row at all, it never fails silently.
    expect(failureLine(failed('no-change', [failedRow(7, 'no-change')]))).toBe(line);
  });

  it('a reason with terminal control characters is cleaned', () => {
    const events = [noChangeRow(6, { outcome: 'no-change', reason: 'met\u001b[31m', next: 'close' })];
    expect(failureLine(failed('no-change', events))).not.toContain('\u001b');
  });
});

const BASE = { briefsTotal: 0, openSessionPrs: 0, forgeUnavailable: false };

function failedRun(over: Partial<Extract<NeedsYouRow, { kind: 'failed-run' }>>): NeedsYouRow {
  return {
    kind: 'failed-run',
    id: `failed-run:${RUN_ID}`,
    key: 'GH-98',
    app: 'factory',
    runId: RUN_ID,
    title: 'Record why a build made no change',
    reason: 'no-change',
    branch: null,
    branchUrl: null,
    prNumber: null,
    prUrl: null,
    ...over,
  };
}

describe('GH-105: needs-you for a run that changed nothing', () => {
  it('the full list gives the reason and the next action instead of failed (harness)', () => {
    const n = {
      ...BASE,
      rows: [failedRun({ noChange: { outcome: 'no-change', reason: 'the brief is already met', next: 'close' } })],
    };
    const out = renderNeedsYou(n);
    expect(out).toContain('no-change: the brief is already met  next: close: factory close GH-98 --reason <reason>');
    expect(out).not.toContain('failed (');
  });

  it('the summary does too, and says when the reason is missing', () => {
    const n = {
      ...BASE,
      rows: [failedRun({ noChange: { outcome: 'no-change', reason: null, next: 'retry-later' } })],
    };
    const out = summarizeNeedsYou(n, 'factory needs-you --detail').join('\n');
    expect(out).toContain(`no-change: ${NO_CHANGE_REASON_MISSING}`.slice(0, 30));
    expect(out).not.toContain('harness');
  });

  it('a failed run with a change keeps its line as before', () => {
    const n = { ...BASE, rows: [failedRun({ reason: 'limit', branch: 'factory/GH-98-0b0d7a52' })] };
    expect(renderNeedsYou(n)).toContain('failed (limit)  branch factory/GH-98-0b0d7a52  factory retry GH-98');
  });
});
