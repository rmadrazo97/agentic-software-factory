// GH-105: a build step that made no change. `factory status <key>` (--detail and the summary) and
// `factory needs-you` say the outcome (`no-change` or `blocked-prerequisite`), the step's masked
// reason (or that it is missing) and one next action, never `failed (harness)`. A run that failed
// otherwise keeps its lines. The renderers are called directly: no stub server needed.
import { type ActionOutput, type NeedsYouRow, NO_CHANGE_REASON_MISSING } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { failureLine } from './commands/status.js';
import { renderNeedsYou } from './render.js';
import { summarizeItemStatus, summarizeNeedsYou } from './render-topdown.js';
import { itemStatus, RUN_ID, run, T0 } from './testing/fixtures.js';

type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;
type Wire = ItemStatus['events'][number];
type Reason = 'no-change' | 'blocked-prerequisite';
type FailedRunRow = Extract<NeedsYouRow, { kind: 'failed-run' }>;

const CLOSE = 'next: close (factory close GH-7 --reason <wrong|not-worth-it|duplicate|later>)';
const RETRY = 'next: retry later (factory retry GH-7)';

function noChangeRow(id: number, data: { kind: Reason; reason: string | null; next: string }): Wire {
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
    id,
    at: T0,
    event: 'run.transition',
    decision: 'failed',
    reason,
    actor: 'service',
    runId: RUN_ID,
    stepId: null,
    data: { from: 'running', to: 'failed', waitKind: null, check: 'no-change' },
  };
}

function failedItem(reason: Reason | 'harness', events: Wire[]): ItemStatus {
  return itemStatus({
    key: 'GH-7',
    state: 'failed',
    reason,
    run: run({ state: 'failed', reason }),
    events,
    lastLogId: events.at(-1)?.id ?? 0,
  });
}

function needs(reason: FailedRunRow['reason'], noChange?: FailedRunRow['noChange']): ActionOutput<'needsYou'> {
  return {
    rows: [
      {
        kind: 'failed-run',
        id: `failed-run:${RUN_ID}`,
        key: 'GH-7',
        app: 'my-app',
        runId: RUN_ID,
        title: 'Add export',
        reason,
        branch: null,
        branchUrl: null,
        prNumber: null,
        prUrl: null,
        ...(noChange ? { noChange } : {}),
      },
    ],
    briefsTotal: 0,
    openSessionPrs: 0,
    forgeUnavailable: false,
  };
}

describe('GH-105: factory status <key> for a run with no change', () => {
  it('--detail says the reason and one next action, not failed (harness)', () => {
    const s = failedItem('no-change', [
      noChangeRow(5, { kind: 'no-change', reason: 'the brief is already met by GH-3', next: 'close' }),
      failedRow(6, 'no-change'),
    ]);
    const l = failureLine(s);
    expect(l).toBe(`failed: no-change: the brief is already met by GH-3  ${CLOSE}`);
    expect(l).not.toContain('harness');
  });

  it('says blocked-prerequisite with a retry later', () => {
    const s = failedItem('blocked-prerequisite', [
      noChangeRow(5, { kind: 'blocked-prerequisite', reason: 'needs GH-90 on main', next: 'retry-later' }),
      failedRow(6, 'blocked-prerequisite'),
    ]);
    expect(failureLine(s)).toBe(`failed: blocked-prerequisite: needs GH-90 on main  ${RETRY}`);
  });

  it('the summary says the outcome, the reason and one next action', () => {
    const s = failedItem('blocked-prerequisite', [
      noChangeRow(5, { kind: 'blocked-prerequisite', reason: 'needs GH-90 on main', next: 'retry-later' }),
      failedRow(6, 'blocked-prerequisite'),
    ]);
    const lines = summarizeItemStatus(s, new Date(T0), 'factory status GH-7 --detail');
    expect(lines[0]).toMatch(/^failed \(blocked-prerequisite\) · GH-7/);
    expect(lines).toContain(`failed: blocked-prerequisite: needs GH-90 on main  ${RETRY}`);
    expect(lines.join('\n')).not.toContain('harness');
    expect(lines.filter((l) => l.trim().startsWith('next: factory retry'))).toEqual([]);
  });

  it('a step that gave no reason is flagged as missing, not silent', () => {
    const missing = `failed: no-change: ${NO_CHANGE_REASON_MISSING}  ${RETRY}`;
    const s = failedItem('no-change', [
      noChangeRow(5, { kind: 'no-change', reason: null, next: 'retry-later' }),
      failedRow(6, 'no-change'),
    ]);
    expect(failureLine(s)).toBe(missing);
    // No `run.no_change` row at all reads the same.
    expect(failureLine(failedItem('no-change', [failedRow(6, 'no-change')]))).toBe(missing);
  });

  it('a reason with terminal control characters is printed cleaned', () => {
    const s = failedItem('no-change', [
      noChangeRow(5, { kind: 'no-change', reason: 'done\u001b[31m red', next: 'close' }),
      failedRow(6, 'no-change'),
    ]);
    expect(failureLine(s)).not.toContain('\u001b');
  });

  it('an earlier harness failure keeps its line', () => {
    const s = failedItem('harness', [failedRow(6, 'harness')]);
    expect(failureLine(s)).toMatch(/^failed: harness \(no-change\): /);
  });
});

describe('GH-105: factory needs-you for a run with no change', () => {
  it('--detail and the summary say the reason and one next action', () => {
    const n = needs('no-change', { reason: 'already met', next: 'close' });
    const detail = renderNeedsYou(n);
    expect(detail).toContain(`GH-7      my-app  Add export  no-change: already met  ${CLOSE}`);
    expect(detail).not.toContain('failed (');
    expect(summarizeNeedsYou(n, 'more').join('\n')).toContain(`→ no-change: already met  ${CLOSE}`);
  });

  it('a missing reason is said, with a retry later', () => {
    const n = needs('blocked-prerequisite', { reason: null, next: 'retry-later' });
    expect(renderNeedsYou(n)).toContain(`blocked-prerequisite: ${NO_CHANGE_REASON_MISSING}  ${RETRY}`);
  });

  it('other failed runs keep their line', () => {
    const n = needs('limit');
    expect(renderNeedsYou(n)).toContain('GH-7      my-app  Add export  failed (limit)  factory retry GH-7');
    expect(summarizeNeedsYou(n, 'more').join('\n')).toContain('→ failed (limit): factory retry GH-7');
  });
});
