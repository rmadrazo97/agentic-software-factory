// GH-105: a build step that made no change. Its reason is recorded, masked, on a `run.no_change`
// row; the run fails `no-change` or `blocked-prerequisite`, never `harness`; one next action is
// suggested; a step that gave no reason is recorded as missing. Stub stores: no database needed.
import {
  LOG_EVENTS,
  type LogEntryInput,
  NO_CHANGE_REASON_MISSING,
  noChangeLine,
  type Run,
  type RunMove,
  STEP_LIMITS,
  StepReportSchema,
  type Store,
  type WorkItem,
} from '@asf/api';
import { describe, expect, it } from 'vitest';
import { failedRunNoChange } from '../intake/needs-you.js';
import { endNoChange, noChangeOutcome } from './no-change.js';

const TOKEN = 'ghp_0123456789abcdefghijABCDEFGHIJ012345';

function stubStore(): { store: Store; moves: RunMove[]; logs: LogEntryInput[] } {
  const moves: RunMove[] = [];
  const logs: LogEntryInput[] = [];
  const run = { id: 'r1', workItemId: 'i1', state: 'running' } as unknown as Run;
  const item = { id: 'i1', state: 'running' } as unknown as WorkItem;
  const store = {
    getRun: async () => run,
    getWorkItem: async () => item,
    appendLog: async (e: LogEntryInput) => {
      logs.push(e);
    },
    moveRun: async (_id: string, m: RunMove) => {
      moves.push(m);
      return { ...run, state: m.to } as Run;
    },
  } as unknown as Store;
  return { store, moves, logs };
}

describe('GH-105: the build report contract', () => {
  it('takes a no-change reason, and stays valid without one', () => {
    const base = { summary: 'done', testsRun: [] };
    expect(StepReportSchema.safeParse(base).success).toBe(true);
    expect(
      StepReportSchema.safeParse({ ...base, noChange: { kind: 'blocked-prerequisite', reason: 'GH-90 not on main' } })
        .success,
    ).toBe(true);
    expect(StepReportSchema.safeParse({ ...base, noChange: { kind: 'harness', reason: 'x' } }).success).toBe(false);
    expect(StepReportSchema.safeParse({ ...base, noChange: { kind: 'no-change', reason: '' } }).success).toBe(false);
  });
});

describe('GH-105: noChangeOutcome', () => {
  it('masks sensitive values and folds the reason to one line', () => {
    const o = noChangeOutcome({ kind: 'no-change', reason: `fetch failed with\n token ${TOKEN}` });
    expect(o).toEqual({ kind: 'no-change', reason: 'fetch failed with token [github-token]', next: 'close' });
    expect(JSON.stringify(o)).not.toContain(TOKEN);
  });

  it('caps the reason to the log schema', () => {
    const o = noChangeOutcome({ kind: 'no-change', reason: '😀'.repeat(STEP_LIMITS.noChangeReason) });
    expect(o.reason?.length).toBeLessThanOrEqual(STEP_LIMITS.noChangeReason);
    expect(LOG_EVENTS['run.no_change'].safeParse(o).success).toBe(true);
  });

  it('labels a missing prerequisite blocked-prerequisite, suggesting a retry later', () => {
    expect(noChangeOutcome({ kind: 'blocked-prerequisite', reason: 'needs GH-90 merged' })).toEqual({
      kind: 'blocked-prerequisite',
      reason: 'needs GH-90 merged',
      next: 'retry-later',
    });
  });

  it("keeps the step's own next action", () => {
    expect(noChangeOutcome({ kind: 'no-change', reason: 'which API?', next: 'answer' }).next).toBe('answer');
  });

  it('flags a step that gave no reason as missing, not silent', () => {
    expect(noChangeOutcome(undefined)).toEqual({ kind: 'no-change', reason: null, next: 'retry-later' });
  });
});

describe('GH-105: endNoChange', () => {
  it('records the masked reason in the run log, then fails the run no-change (not harness)', async () => {
    const { store, moves, logs } = stubStore();
    await endNoChange({ store }, { id: 'r1', workItemId: 'i1' }, 's1', {
      kind: 'no-change',
      reason: `already done; key ${TOKEN}`,
    });
    expect(logs).toEqual([
      {
        event: 'run.no_change',
        data: { kind: 'no-change', reason: 'already done; key [github-token]', next: 'close' },
        workItemId: 'i1',
        runId: 'r1',
        stepId: 's1',
        decision: 'info',
        reason: null,
        actor: 'service',
      },
    ]);
    expect(LOG_EVENTS['run.no_change'].safeParse(logs[0]?.data).success).toBe(true);
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ to: 'failed', reason: 'no-change', check: 'no-change' });
    expect(JSON.stringify({ logs, moves })).not.toContain(TOKEN);
    expect(JSON.stringify({ logs, moves })).not.toContain('harness');
  });

  it('fails blocked-prerequisite when the brief depends on work not yet on main', async () => {
    const { store, moves, logs } = stubStore();
    await endNoChange({ store }, { id: 'r1', workItemId: 'i1' }, 's1', {
      kind: 'blocked-prerequisite',
      reason: 'GH-90 is not merged',
    });
    expect(logs[0]?.data).toEqual({ kind: 'blocked-prerequisite', reason: 'GH-90 is not merged', next: 'retry-later' });
    expect(moves[0]).toMatchObject({ to: 'failed', reason: 'blocked-prerequisite' });
  });

  it('records a step with no reason as no-change with the reason missing', async () => {
    const { store, moves, logs } = stubStore();
    await endNoChange({ store }, { id: 'r1', workItemId: 'i1' }, 's1', undefined);
    expect(logs[0]?.data).toEqual({ kind: 'no-change', reason: null, next: 'retry-later' });
    expect(moves[0]).toMatchObject({ to: 'failed', reason: 'no-change' });
  });
});

describe('GH-105: the status and needs-you lines', () => {
  it('say the outcome, the reason and one next action, never failed (harness)', () => {
    const l = noChangeLine('no-change', 'already done', 'close', 'GH-7');
    expect(l).toBe(
      'no-change: already done  next: close (factory close GH-7 --reason <wrong|not-worth-it|duplicate|later>)',
    );
    expect(noChangeLine('blocked-prerequisite', 'GH-90 not on main', 'retry-later', 'GH-7')).toBe(
      'blocked-prerequisite: GH-90 not on main  next: retry later (factory retry GH-7)',
    );
    expect(noChangeLine('no-change', 'which API?', 'answer', 'GH-7')).toBe(
      'no-change: which API?  next: answer what the step needs, then factory retry GH-7',
    );
    const missing = noChangeLine('no-change', null, 'retry-later', 'GH-7');
    expect(missing).toBe(`no-change: ${NO_CHANGE_REASON_MISSING}  next: retry later (factory retry GH-7)`);
    for (const x of [l, missing]) expect(x).not.toContain('harness');
  });

  function logStore(rows: unknown[]): Store {
    return { listLog: async () => rows } as unknown as Store;
  }

  it("needs-you's failed-run row carries the recorded reason and next action", async () => {
    const store = logStore([
      { id: 1, event: 'run.transition', data: { from: 'queued', to: 'running', waitKind: null } },
      { id: 2, event: 'run.no_change', data: { kind: 'no-change', reason: 'already met', next: 'close' } },
    ]);
    expect(await failedRunNoChange({ store }, { id: 'r1', reason: 'no-change' })).toEqual({
      noChange: { reason: 'already met', next: 'close' },
    });
  });

  it("needs-you's failed-run row says the reason is missing when none was recorded", async () => {
    expect(await failedRunNoChange({ store: logStore([]) }, { id: 'r1', reason: 'blocked-prerequisite' })).toEqual({
      noChange: { reason: null, next: 'retry-later' },
    });
  });

  it('leaves the rows of other failed runs as they were', async () => {
    const store = logStore([]);
    expect(await failedRunNoChange({ store }, { id: 'r1', reason: 'limit' })).toEqual({});
    expect(await failedRunNoChange({ store }, { id: 'r1', reason: 'harness' })).toEqual({});
  });
});
