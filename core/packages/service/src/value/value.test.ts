// V8-6: the value pull requests (plan-v0.8 3.4, value §1, §4) and the no-owner notice, on a real
// FakeForge. inv-76: no run computes, writes or merges a value file (the service opens the pull
// requests; nothing merges them; a run's change under `.factory/value/` is a forbidden path), and
// the three words follow the table (`@asf/heartbeat`'s note tests; here the service's wiring of it).
// Scenario (ca), service side: baseline and criteria pull requests at onboarding; a week-12 note
// reads "cannot tell" on a short baseline; a criteria edit voids it.
import { forbiddenClass, type Run, ValueNoteDataSchema, type WorkItem } from '@asf/api';
import { seriesFromCsv, seriesToCsv, simulate } from '@asf/heartbeat';
import { parseCriteria } from '@asf/value';
import { afterEach, describe, expect, it } from 'vitest';
import { BASELINE_PATH, CRITERIA_PATH } from './files.js';
import { sendOwnerNotice } from './notice.js';
import { BASELINE_BRANCH, dueNote, noteBranch, openBaselinePr, openNotePr } from './prs.js';
import { APP, APP_REPO, CONTROL, config, makeWorld, type World } from './testing/world.js';
import { newValueMemory, valueTick } from './tick.js';

const DAY = 86_400_000;
const WEEK = 7 * DAY;
let w: World | null = null;
afterEach(async () => {
  await w?.cleanup();
  w = null;
});

/** An onboarded app: its onboarding item merged (the baseline pull request is due). */
function onboarded(world: World): void {
  world.items.push({ id: 'onb', key: 'ASF-1', app: APP, state: 'merged', route: 'onboard' } as WorkItem);
}

/** The app's first run row (week 0) at `at`. */
function firstRun(world: World, at: Date): void {
  world.items.push({
    id: 'w1',
    key: 'GH-1',
    app: APP,
    state: 'merged',
    route: 'build',
    trackerId: '1',
  } as unknown as WorkItem);
  world.runs.push({
    id: 'r1',
    app: APP,
    workItemId: 'w1',
    prNumber: null,
    headSha: null,
    meterMode: null,
  } as unknown as Run);
  world.row({ event: 'run.created', data: { trigger: 'request', briefId: 'b1' }, runId: 'r1', workItemId: 'w1' }, at);
}

describe('the baseline pull request, at onboarding (value §1)', () => {
  it('opens criteria.md and baseline.csv on a factory/value branch; the d line is computed; never merged', async () => {
    w = await makeWorld({ now: '2026-12-01T12:00:00Z' });
    onboarded(w);
    // A merged change and its revert in the history: the series counts them.
    const now = w.clock.now().getTime();
    const sha = await w.commitAt(APP_REPO, new Date(now - 10 * WEEK), 'Add cart (#4)', { 'cart.ts': '1\n' });
    await w.commitAt(APP_REPO, new Date(now - 9 * WEEK), `Revert "Add cart (#4)"\n\nThis reverts commit ${sha}.`, {
      'cart.ts': '',
    });
    const n = await openBaselinePr(w.ctx);
    expect(n).not.toBeNull();
    const pr = await w.forge.getPR(CONTROL, n as number);
    expect(pr.headRef).toBe(BASELINE_BRANCH);
    expect([...pr.files].sort()).toEqual([BASELINE_PATH, CRITERIA_PATH]);
    const files = await w.forge.mirror(CONTROL);
    const read = async (p: string) =>
      (await import('@asf/seams')).git(['cat-file', 'blob', `${pr.headSha}:${p}`], { gitDir: files.gitDir });
    const baseline = seriesFromCsv((await read(BASELINE_PATH)).stdout);
    expect(baseline.filter((r) => r.n === 3 && r.variant === 'all').reduce((a, r) => a + (r.denominator ?? 0), 0)).toBe(
      2,
    );
    expect(baseline.filter((r) => r.n === 3 && r.variant === 'all').reduce((a, r) => a + (r.numerator ?? 0), 0)).toBe(
      1,
    );
    const criteria = parseCriteria((await read(CRITERIA_PATH)).stdout);
    expect(criteria.ok).toBe(true);
    if (!criteria.ok) return;
    // Computed, never typed: the line is `simulate` over the committed series.
    expect(criteria.criteria.dLine).toBe(simulate(baseline, APP, criteria.criteria.judged));
    expect(w.forge.merges).toEqual([]);
    // Once: the branch exists now.
    expect(await openBaselinePr(w.ctx)).toBeNull();
  });

  it('not before onboarding, not after the first run row, not with two apps', async () => {
    w = await makeWorld({ now: '2026-12-01T12:00:00Z' });
    expect(await openBaselinePr(w.ctx)).toBeNull(); // configured by hand: no onboarding item
    onboarded(w);
    firstRun(w, new Date(w.clock.now().getTime() - DAY));
    expect(await openBaselinePr(w.ctx)).toBeNull();
    w.state.config = config({ apps: [APP, 'api'] });
    w.runs.length = 0;
    expect(await openBaselinePr(w.ctx)).toBeNull();
    expect(await w.forge.listOpenPRs(CONTROL)).toEqual([]);
  });
});

describe('the value note (value §4)', () => {
  it('due at weeks 12, 24, then every 12, counted from the first run row’s week', () => {
    const first = new Date('2026-03-04T10:00:00Z'); // 2026-W10
    expect(dueNote(first, new Date('2026-06-01T00:00:00Z'))).toEqual({ week: 12, lastWeek: '2026-W22' });
    // Correctness review 10: a missed week 12 stays due (judged as of week 12) until week 24.
    expect(dueNote(first, new Date('2026-06-08T00:00:00Z'))).toEqual({ week: 12, lastWeek: '2026-W22' });
    expect(dueNote(first, new Date('2026-08-17T00:00:00Z'))).toEqual({ week: 12, lastWeek: '2026-W22' });
    expect(dueNote(first, new Date('2026-05-25T00:00:00Z'))).toBeNull();
    expect(dueNote(first, new Date('2026-08-24T00:00:00Z'))?.week).toBe(24);
    expect(dueNote(null, new Date('2026-08-24T00:00:00Z'))).toBeNull();
    expect(noteBranch(12)).toBe('factory/value/week-12');
  });

  /** Criteria and a short baseline merged before the first run, then the clock at week 12. */
  async function agreed(world: World, o: { editAfterInstall?: boolean } = {}): Promise<Date> {
    const now = world.clock.now().getTime();
    const first = new Date(now - 12 * WEEK - 3 * DAY);
    const baseline = seriesFromCsv('week,app,n,variant,rule,value,count,numerator,denominator\n');
    const judged = {
      primary: { number: 3 as const, direction: 'down' as const },
      guard: { number: 3 as const, marginPoints: 2 },
    };
    const criteria = (judgedText: string) =>
      [
        `# Value criteria: ${APP}`,
        'Outcome: Fewer broken releases',
        `Judged numbers: ${judgedText}`,
        `Smallest detectable change: ${simulate(baseline, APP, judged)}`,
        'Excluded weeks: none',
        'Terms:',
        '- If no better: credited',
        '- If cannot tell or no history: credit if a fact fails',
        '',
      ].join('\n');
    await world.commitAt(CONTROL, new Date(first.getTime() - DAY), 'Value criteria (#2)', {
      [CRITERIA_PATH]: criteria('primary 3 down; guard 3 margin 2 points'),
      [BASELINE_PATH]: seriesToCsv(baseline),
    });
    if (o.editAfterInstall) {
      await world.commitAt(CONTROL, new Date(first.getTime() + 2 * WEEK), 'Edit criteria (#3)', {
        [CRITERIA_PATH]: criteria('primary 3 down; guard 3 margin 4 points'),
      });
    }
    firstRun(world, first);
    return first;
  }

  it('(ca) week 12 on a short baseline: one pull request, "cannot tell", one value.note row; no run, no merge', async () => {
    w = await makeWorld({ now: '2026-12-02T12:00:00Z' });
    await agreed(w);
    const runsBefore = w.runs.length;
    const data = await openNotePr(w.ctx);
    expect(data).not.toBeNull();
    expect(ValueNoteDataSchema.parse(data)).toEqual(data);
    expect(data).toMatchObject({ app: APP, week: 12, path: '.factory/value/week-12.md', governing: 'cannot tell' });
    expect(data?.words).toEqual([{ number: 3, word: 'cannot tell', standing: 'binding' }]);
    const prs = await w.forge.listOpenPRs(CONTROL);
    expect(prs.map((p) => [p.headRef, p.files])).toEqual([['factory/value/week-12', ['.factory/value/week-12.md']]]);
    expect(data?.prUrl).toBe(`https://github.com/acme/factory/pull/${prs[0]?.number}`);
    const notes = w.rows.filter((r) => r.event === 'value.note');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ actor: 'service', runId: null, workItemId: null });
    const { stdout } = await (await import('@asf/seams')).git(
      ['cat-file', 'blob', `${prs[0]?.headSha}:.factory/value/week-12.md`],
      {
        gitDir: (await w.forge.mirror(CONTROL)).gitDir,
      },
    );
    expect(stdout).toContain('the baseline is short');
    // Once per week; nothing merged; no run started (inv-76).
    expect(await openNotePr(w.ctx)).toBeNull();
    expect(w.forge.merges).toEqual([]);
    expect(w.runs.length).toBe(runsBefore);
  });

  it('(ca) a criteria edit after install voids it: "criteria changed"', async () => {
    w = await makeWorld({ now: '2026-12-02T12:00:00Z' });
    await agreed(w, { editAfterInstall: true });
    const data = await openNotePr(w.ctx);
    expect(data?.governing).toBe('cannot tell');
    const pr = (await w.forge.listOpenPRs(CONTROL))[0];
    const { stdout } = await (await import('@asf/seams')).git(
      ['cat-file', 'blob', `${pr?.headSha}:.factory/value/week-12.md`],
      {
        gitDir: (await w.forge.mirror(CONTROL)).gitDir,
      },
    );
    expect(stdout).toContain('Forced for every number: criteria changed.');
    expect(stdout).toMatch(/criteria\.md on .* by commit [0-9a-f]{7}: Judged numbers \(voids the verdict\)/);
  });

  it('nothing is due between notes', async () => {
    w = await makeWorld({ now: '2026-12-02T12:00:00Z' });
    firstRun(w, new Date(w.clock.now().getTime() - 5 * WEEK));
    expect(await openNotePr(w.ctx)).toBeNull();
    expect(await w.forge.listOpenPRs(CONTROL)).toEqual([]);
  });
});

describe('inv-76: no run writes a value file', () => {
  it('a run’s change under .factory/value/ is a forbidden path (publish refuses it)', () => {
    for (const p of ['.factory/value/criteria.md', '.factory/value/baseline.csv', '.factory/value/week-12.md']) {
      expect(forbiddenClass(p, [])).toBe('factory-config');
    }
  });
});

describe('the no-owner notice: one row when it starts, one when it lifts (inv-75)', () => {
  it('absent once, nothing per tick, returned after an owner’s act', async () => {
    w = await makeWorld({ now: '2026-12-02T12:00:00Z' });
    w.people.set('p-owner', 1001);
    w.activity.push({ person: 'p-owner', kind: 'merge', at: new Date(w.clock.now().getTime() - 9 * WEEK) });
    expect(await sendOwnerNotice(w.ctx)).toBe('absent');
    expect(await sendOwnerNotice(w.ctx)).toBeNull();
    expect(w.rows.filter((r) => r.event === 'owner.absent').map((r) => r.data)).toEqual([{ reason: 'inactive' }]);
    w.activity.push({ person: 'p-owner', kind: 'merge', at: w.clock.now() });
    expect(await sendOwnerNotice(w.ctx)).toBe('returned');
    expect(await sendOwnerNotice(w.ctx)).toBeNull();
    expect(w.rows.map((r) => r.event)).toEqual(['owner.absent', 'owner.returned']);
  });

  it('an unreadable reading sends nothing', async () => {
    w = await makeWorld({ now: '2026-12-02T12:00:00Z' });
    w.forge.failReads(new Set(['codeowners']));
    expect(await sendOwnerNotice(w.ctx)).toBeNull();
    expect(w.rows).toEqual([]);
  });
});

describe('the hourly tick', () => {
  it('runs its parts once an hour, and a failing part does not stop the others', async () => {
    w = await makeWorld({ now: '2026-12-02T12:00:00Z' });
    onboarded(w);
    const mem = newValueMemory();
    w.forge.failReads(new Set(['codeowners']));
    expect(await valueTick(w.ctx, mem)).toBe(true);
    expect((await w.forge.listOpenPRs(CONTROL)).map((p) => p.headRef)).toEqual([BASELINE_BRANCH]);
    expect(await valueTick(w.ctx, mem)).toBe(false);
    w.clock.advance(60 * 60 * 1000);
    expect(await valueTick(w.ctx, mem)).toBe(true);
  });
});
