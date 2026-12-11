// GH-105: a build step that changed no files. Its reason is recorded masked on a `run.no_change`
// row, the run fails with `no-change` or `blocked-prerequisite` (never `harness`), a step that gave
// no reason is still recorded with the reason missing, and the status and needs-you lines say the
// reason and one next action. A stub store: no database needed.
import {
  type LogEntryInput,
  mask,
  NO_CHANGE_REASON_MISSING,
  noChangeLine,
  noChangeNextLine,
  type Run,
  type RunLogEntry,
  type RunMove,
  STEP_LIMITS,
  StepReportSchema,
  type Store,
  type WorkItem,
} from '@asf/api';
import { describe, expect, it } from 'vitest';
import { noChangeRow } from '../intake/needs-you.js';
import { failNoChange, noChangeFacts, noChangeOf } from './no-change.js';

const RUN = { id: 'r1', workItemId: 'i1' } as const;
const TOKEN = `ghp_${'a'.repeat(36)}`;

function stubStore(state: Run['state'] = 'running') {
  const moves: RunMove[] = [];
  const rows: RunLogEntry[] = [];
  const run = { ...RUN, state } as unknown as Run;
  const item = { id: 'i1', state: 'running' } as unknown as WorkItem;
  const store = {
    getRun: async () => run,
    getWorkItem: async () => item,
    appendLog: async (e: LogEntryInput) => {
      rows.push({ ...e, id: rows.length + 1, at: new Date(0) } as RunLogEntry);
      return rows.length;
    },
    listLog: async (f: { afterId?: number; limit?: number }) =>
      rows.filter((r) => r.id > (f.afterId ?? 0)).slice(0, f.limit ?? 1000),
    moveRun: async (_id: string, m: RunMove) => {
      moves.push(m);
      return { ...run, state: m.to } as Run;
    },
  } as unknown as Store;
  return { store, moves, rows };
}

describe('GH-105: the build report may say why nothing changed', () => {
  it('takes noChange beside the claim, and a report without it as before', () => {
    const claim = { summary: 'Nothing to do.', testsRun: [] };
    expect(StepReportSchema.safeParse(claim).success).toBe(true);
    const nc = { outcome: 'blocked-prerequisite', reason: 'GH-90 is not on main yet', next: 'retry-later' };
    expect(StepReportSchema.parse({ ...claim, noChange: nc }).noChange).toEqual(nc);
    expect(StepReportSchema.safeParse({ ...claim, noChange: { ...nc, outcome: 'harness' } }).success).toBe(false);
    expect(StepReportSchema.safeParse({ ...claim, noChange: { outcome: 'no-change', reason: '' } }).success).toBe(
      false,
    );
  });
});

describe('GH-105: failNoChange records the reason, masked, and fails the run with its outcome', () => {
  it('writes a masked, one-line reason on run.no_change, then fails no-change (never harness)', async () => {
    const { store, moves, rows } = stubStore();
    const facts = await failNoChange({ store, mask }, RUN, 's1', {
      outcome: 'no-change',
      reason: `The brief is already met.\nfetch with token ${TOKEN} not needed`,
    });
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row).toMatchObject({ event: 'run.no_change', runId: 'r1', workItemId: 'i1', stepId: 's1' });
    const reason = (row?.data as { reason: string } | undefined)?.reason;
    expect(reason).not.toContain(TOKEN);
    expect(reason).toContain('[github-token]');
    expect(reason).not.toContain('\n');
    expect(reason).toMatch(/^The brief is already met\. fetch with token/);
    expect(row?.data).toEqual({ outcome: 'no-change', reason, next: 'close' });
    expect(facts).toEqual(row?.data);
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ to: 'failed', reason: 'no-change', check: 'no-change' });
    expect(moves[0]?.reason).not.toBe('harness');
  });

  it('a missing prerequisite fails blocked-prerequisite and is retried later', async () => {
    const { store, moves, rows } = stubStore();
    await failNoChange({ store, mask }, RUN, 's1', {
      outcome: 'blocked-prerequisite',
      reason: 'The brief needs GH-90, which is not on main yet.',
    });
    expect(rows[0]?.data).toEqual({
      outcome: 'blocked-prerequisite',
      reason: 'The brief needs GH-90, which is not on main yet.',
      next: 'retry-later',
    });
    expect(moves[0]).toMatchObject({ to: 'failed', reason: 'blocked-prerequisite' });
  });

  it("keeps the step's own next action", async () => {
    const { store, rows } = stubStore();
    await failNoChange({ store, mask }, RUN, 's1', { outcome: 'no-change', reason: 'Which API?', next: 'answer' });
    expect(rows[0]?.data).toMatchObject({ next: 'answer' });
  });

  it('a step that gave no reason is still a no-change, with the reason missing (not a silent failure)', async () => {
    const { store, moves, rows } = stubStore();
    await failNoChange({ store, mask }, RUN, 's1', undefined);
    expect(rows[0]).toMatchObject({
      event: 'run.no_change',
      data: { outcome: 'no-change', reason: null, next: 'retry-later' },
    });
    expect(moves[0]).toMatchObject({ to: 'failed', reason: 'no-change' });
  });

  it('a reason the mask leaves empty reads as missing; a long one is capped', () => {
    expect(noChangeFacts(() => '  \n ', { outcome: 'no-change', reason: 'x' }).reason).toBeNull();
    const long = noChangeFacts(mask, { outcome: 'no-change', reason: 'y'.repeat(STEP_LIMITS.noChangeReason) });
    expect(long.reason?.length).toBeLessThanOrEqual(STEP_LIMITS.noChangeReason);
    const masked = noChangeFacts((t) => t.replace('secret', '[masked]'), { outcome: 'no-change', reason: 'a secret' });
    expect(masked.reason).toBe('a [masked]');
  });

  it('writes nothing when the run already left running (a kill meanwhile)', async () => {
    const { store, moves, rows } = stubStore('cancelled');
    expect(await failNoChange({ store, mask }, RUN, 's1', { outcome: 'no-change', reason: 'r' })).toBeNull();
    expect(rows).toEqual([]);
    expect(moves).toEqual([]);
  });
});

describe('GH-105: the status and needs-you lines', () => {
  it('needs-you: a no-change run carries its recorded reason and next action', async () => {
    const { store, rows } = stubStore();
    await failNoChange({ store, mask }, RUN, 's1', { outcome: 'no-change', reason: `already met ${TOKEN}` });
    const out = await noChangeRow({ store }, { id: 'r1', reason: 'no-change' });
    expect(out.noChange).toEqual(rows[0]?.data);
    expect(out.noChange?.reason).not.toContain(TOKEN);
    expect(noChangeOf(rows)).toEqual(out.noChange);
  });

  it('needs-you: a no-change run whose row is missing still says the reason is missing', async () => {
    const { store } = stubStore();
    expect(await noChangeRow({ store }, { id: 'r1', reason: 'blocked-prerequisite' })).toEqual({
      noChange: { outcome: 'blocked-prerequisite', reason: null, next: 'retry-later' },
    });
  });

  it('needs-you: other failed runs keep their row as before (no noChange)', async () => {
    const { store } = stubStore();
    for (const reason of ['harness', 'limit', 'checks'] as const) {
      expect(await noChangeRow({ store }, { id: 'r1', reason })).toEqual({});
    }
  });

  it('the lines name the outcome and the reason, or that it is missing, and one next action', () => {
    expect(noChangeLine({ outcome: 'no-change', reason: 'the brief is already met' })).toBe(
      'no-change: the brief is already met',
    );
    expect(noChangeLine({ outcome: 'blocked-prerequisite', reason: 'GH-90 is not merged' })).toBe(
      'blocked-prerequisite: GH-90 is not merged',
    );
    expect(noChangeLine({ outcome: 'no-change', reason: null })).toBe(`no-change: ${NO_CHANGE_REASON_MISSING}`);
    expect(noChangeNextLine('retry-later', 'GH-98')).toBe('next: retry later: factory retry GH-98');
    expect(noChangeNextLine('answer', 'GH-98')).toMatch(/^next: answer: .*factory retry GH-98$/);
    expect(noChangeNextLine('close', 'GH-98')).toBe('next: close: factory close GH-98 --reason <reason>');
    for (const l of [noChangeLine({ outcome: 'no-change', reason: null }), noChangeNextLine('close', 'GH-98')]) {
      expect(l).not.toContain('harness');
    }
  });
});
