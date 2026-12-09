// Issue #12: `factory status <key>` says which service check failed a run, in fixed words (the
// `check` on the run's `run.transition` to `failed`), and nothing when no check is named.
import { type ActionOutput, RUN_FAIL_CHECK_LINES, RUN_FAIL_CHECKS } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { failureLine } from './commands/status.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';
import { itemStatus, RUN_ID, run, T0 } from './testing/fixtures.js';

type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;
type Wire = ItemStatus['events'][number];

const OTHER_RUN = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';

function failedRow(
  id: number,
  data: Record<string, unknown>,
  runId = RUN_ID,
  reason: Wire['reason'] = 'harness',
): Wire {
  return {
    id,
    at: T0,
    event: 'run.transition',
    decision: 'failed',
    reason,
    actor: 'service',
    runId,
    stepId: null,
    data: { from: 'running', to: 'failed', waitKind: null, ...data },
  };
}

function failed(events: Wire[], lastLogId = events.at(-1)?.id ?? 0): ItemStatus {
  return itemStatus({
    key: 'ASF-12',
    state: 'failed',
    reason: 'harness',
    run: run({ state: 'failed', reason: 'harness' }),
    events,
    lastLogId,
  });
}

let t: TestEnv;
beforeEach(async () => {
  t = await makeTestEnv();
});
afterEach(async () => {
  await t.cleanup();
});

describe('issue #12: the failure reason in factory status <key>', () => {
  it('every check has one fixed line', () => {
    for (const c of RUN_FAIL_CHECKS) expect(RUN_FAIL_CHECK_LINES[c]).toMatch(/^[a-z].{10,120}$/);
  });

  it('prints the reason, the check and its line above the events (through the schema-checking stub)', async () => {
    t.server.on('status', () => failed([failedRow(7, { check: 'report-parse' })]));
    expect(await t.run('status', 'ASF-12')).toBe(0);
    const out = t.stdout().split('\n');
    const line = `failed: harness (report-parse): ${RUN_FAIL_CHECK_LINES['report-parse']}`;
    expect(out).toContain(line);
    expect(out.indexOf(line)).toBeLessThan(out.indexOf('events'));
    // The event row itself carries the code too.
    expect(t.stdout()).toContain('check=report-parse');
  });

  it('nothing when the row names no check, belongs to an earlier run, or the run did not fail', () => {
    expect(failureLine(failed([failedRow(7, {})]))).toBeUndefined();
    expect(failureLine(failed([failedRow(7, { check: 'no-change' }, OTHER_RUN)]))).toBeUndefined();
    expect(failureLine(failed([failedRow(7, { check: 'not-a-check' })]))).toBeUndefined();
    const running = itemStatus({ run: run(), events: [failedRow(7, { check: 'no-change' })] });
    expect(failureLine(running)).toBeUndefined();
    // The latest run's row wins over an earlier run's.
    expect(
      failureLine(failed([failedRow(3, { check: 'no-report' }, OTHER_RUN), failedRow(7, { check: 'no-change' })])),
    ).toBe(`failed: harness (no-change): ${RUN_FAIL_CHECK_LINES['no-change']}`);
  });

  it('--watch: a failure that arrives live is said once, after its event', async () => {
    const answers = [
      itemStatus({ key: 'ASF-12', state: 'running', run: run(), lastLogId: 1 }),
      failed([failedRow(2, { check: 'secret-findings' }, RUN_ID, 'checks')]),
    ];
    t.server.on('status', (_i, n) => answers[Math.min(n, answers.length) - 1] as ItemStatus);
    expect(await t.run('status', 'ASF-12', '--watch')).toBe(1);
    const out = t.stdout();
    const line = `failed: checks (secret-findings): ${RUN_FAIL_CHECK_LINES['secret-findings']}`;
    expect(out.split(line)).toHaveLength(2);
    expect(out.indexOf(line)).toBeGreaterThan(out.indexOf('check=secret-findings'));
  });

  it('a failure row past the first page of events is found on a later page (read, not printed)', async () => {
    const other = (id: number): Wire => ({
      ...failedRow(id, {}),
      event: 'step.started',
      decision: 'info',
      reason: null,
      data: { kind: 'build', seq: id },
    });
    const pages: Record<number, ItemStatus> = {
      0: failed([other(1), other(2)], 2),
      2: failed([other(3)], 3),
      3: failed([failedRow(4, { check: 'no-change' })], 4),
      4: failed([], 4),
    };
    t.server.on('status', (i) => pages[(i as { sinceLogId?: number }).sinceLogId ?? 0] as ItemStatus);
    expect(await t.run('status', 'ASF-12')).toBe(0);
    expect(t.stdout()).toContain(`failed: harness (no-change): ${RUN_FAIL_CHECK_LINES['no-change']}`);
    // Only the first page is printed as events.
    expect(t.stdout()).not.toContain('check=no-change');
    expect(t.server.callsOf('status').map((c) => (c.body as { sinceLogId?: number }).sinceLogId)).toEqual([
      undefined,
      2,
      3,
    ]);
  });

  it('a failed run whose row is on the first page costs no further read', async () => {
    t.server.on('status', () => failed([failedRow(7, {})]));
    expect(await t.run('status', 'ASF-12')).toBe(0);
    expect(t.stdout()).not.toContain('failed: harness (');
    expect(t.server.callsOf('status')).toHaveLength(1);
  });
});
