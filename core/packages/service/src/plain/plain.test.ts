// V1 plan, item 8: one plain sentence, who acts next and one percentage for every request. A code
// with no row fails the build (`Record` types) and the loops over the code lists below.
import {
  ITEM_STATES,
  PUBLISH_CHECKS,
  RUN_FAIL_CHECKS,
  RUN_REASONS,
  RUN_STATES,
  type RunReason,
  START_CHECKS,
  type StepKind,
  WAIT_KINDS,
  type WaitKind,
} from '@asf/api';
import { describe, expect, it } from 'vitest';
import { plainOf } from './plain.js';
import { type Facts, progressOf } from './progress.js';
import {
  DECISIONS,
  FAILURES,
  type FailCheck,
  READY,
  REASONS,
  REFUSALS,
  type Row,
  refusalRow,
  STATES,
  WAITS,
} from './table.js';

type RunFacts = NonNullable<Facts['run']>;
const run = (over: Partial<RunFacts> = {}): RunFacts => ({
  state: 'running',
  waitKind: null,
  reason: null,
  prNumber: null,
  ...over,
});
const facts = (over: Partial<Facts> & { route?: Facts['item']['route'] } = {}): Facts => {
  const { route = 'direct', ...rest } = over;
  return { item: { state: 'running', route, reason: null }, run: run(), step: null, handOver: null, ...rest };
};
const waiting = (waitKind: WaitKind, over: Parameters<typeof facts>[0] = {}): Facts =>
  facts({ run: run({ state: 'waiting', waitKind, prNumber: 7 }), ...over });
const ended = (state: 'failed' | 'cancelled', reason: RunReason | null, prNumber: number | null = null): Facts =>
  facts({ item: { state, route: 'direct', reason }, run: run({ state, reason, prNumber }) });
const step = (kind: StepKind, state: 'running' | 'ok' | 'failed' = 'running') => ({ kind, state });
const OWNER = { owner: true };

/** No command, path or file name, and no word of the factory's own; within the field's 300. */
function expectPlain(text: string): void {
  expect(text).not.toMatch(/harness|lane|brief|verif|sandbox|config|schema|commit|pull request/i);
  expect(text).not.toMatch(
    /[`/<>_]|--|\bfactory (status|answer|accept|retry|approve)\b|\w\.\w|undefined|AGENTS|CODEOWNERS/,
  );
  expect(text.length).toBeGreaterThan(0);
  expect(text.length).toBeLessThanOrEqual(300);
}

describe('the table', () => {
  it('has a row for every wait, refusal, reason and failure check', () => {
    expect(Object.keys(WAITS).sort()).toEqual([...WAIT_KINDS].sort());
    expect(Object.keys(REFUSALS).sort()).toEqual([...START_CHECKS].sort());
    expect(Object.keys(REASONS).sort()).toEqual([...RUN_REASONS].sort());
    expect(Object.keys(FAILURES).sort()).toEqual([...RUN_FAIL_CHECKS, ...PUBLISH_CHECKS, 'tests', 'changes'].sort());
  });

  it('holds no command, file name or factory word, and fits the field', () => {
    const rows: Row[] = [WAITS, REFUSALS, REASONS, FAILURES, DECISIONS, READY, STATES].flatMap((t) => Object.values(t));
    rows.push(refusalRow('app-busy', 10), refusalRow('lane-full', 1));
    for (const r of rows) for (const text of [r.text, r.you]) if (text) expectPlain(text);
  });
});

describe('plainOf', () => {
  it('says something plain for every item state, run state and reason', () => {
    const fixes = [
      null,
      { cause: 'checks' },
      { cause: 'review' },
      { cause: 'review', by: 'agent' },
      { cause: 'conflict' },
    ];
    for (const state of ITEM_STATES)
      for (const runState of [null, ...RUN_STATES])
        for (const reason of [null, ...RUN_REASONS])
          for (const fix of fixes as Facts['fix'][]) {
            const f = facts({
              item: { state, route: null, reason },
              run: runState && run({ state: runState, prNumber: 7 }),
              step: step('fix'),
              fix: fix ?? null,
            });
            for (const reader of [{}, { owner: true, requester: true }]) expectPlain(plainOf(f, reader).text);
            const { percent, back } = progressOf(f);
            expect(Number.isInteger(percent)).toBe(true);
            if (back) expectPlain(back);
          }
  });

  it('a queued request says why it waits', () => {
    const queued = (over: Partial<Facts> = {}) =>
      plainOf(
        facts({ item: { state: 'queued', route: 'direct', reason: null }, run: run({ state: 'queued' }), ...over }),
      );
    expect(queued()).toEqual({ text: 'Waiting for a free machine', who: 'factory' });
    const busy = { text: 'Waiting: this app already has 10 changes in progress', who: 'factory' };
    expect(queued({ refusal: { check: 'app-busy', limit: 10 } })).toEqual(busy);
    expect(queued({ refusal: { check: 'lane-full', limit: 10 } })).toEqual(busy);
    expect(queued({ refusal: { check: 'app-busy', limit: 1 } }).text).toMatch(/has 1 change in progress$/);
    expect(queued({ refusal: { check: 'app-busy' } }).text).not.toMatch(/\d|undefined/);
    // A number belongs to the two limits only.
    expect(queued({ refusal: { check: 'paused', limit: 10 } })).toEqual({
      text: 'Waiting: the factory is paused',
      who: 'owner',
    });
    expect(queued({ run: run({ state: 'queued', budgetQueuedAt: new Date() }) }).text).toMatch(/spending limit/);
  });

  it('says ready only once the change is handed over, and to the owner in other words', () => {
    expect(plainOf(waiting('review'), OWNER)).toEqual({
      text: 'Checking that the change does what was asked',
      who: 'factory',
    });
    const ready = waiting('review', { handOver: 'ready' });
    expect(plainOf(ready)).toEqual({ text: 'Ready. Waiting for the owner to approve.', who: 'owner' });
    expect(plainOf(ready, { requester: true })).toEqual(plainOf(ready));
    expect(plainOf(ready, OWNER)).toEqual({ text: 'Ready for you: approve it on GitHub', who: 'owner' });
    const program = { ...ready, item: { ...ready.item, route: 'program' as const } };
    expect(plainOf(program, OWNER).text).toBe('The plan files are ready to read');
    // The factory never merges an onboarding: approving alone would do nothing.
    const onboard = { ...ready, item: { ...ready.item, route: 'onboard' as const } };
    expect(plainOf(onboard, OWNER).text).toBe('Ready for you: merge the setup on GitHub');
    expect(plainOf(waiting('review', { handOver: 'conflict' }), OWNER).text).toMatch(/^Needs your decision: /);
    expect(plainOf(waiting('review', { handOver: 'conflict' })).text).toMatch(/^Needs the owner's decision: /);
  });

  it('a question waits for the person who asked, before the accept too', () => {
    const draft = facts({ item: { state: 'triaged', route: 'direct', reason: null }, run: null });
    expect(plainOf(draft).who).toBe('owner');
    expect(plainOf({ ...draft, questions: true }, { requester: true })).toEqual({
      text: 'Waiting for your answer to its questions',
      who: 'requester',
    });
    expect(plainOf(waiting('answer'), OWNER).text).toMatch(/person who asked/);
  });

  it('a failed run whose change is still on GitHub says that approving it does nothing', () => {
    const dead = / Approving its change on GitHub does nothing\.$/;
    expect(plainOf(ended('failed', 'checks', 7), OWNER).text).toMatch(dead);
    expect(plainOf(ended('cancelled', 'killed', 7)).text).toMatch(dead);
    expect(plainOf(ended('failed', 'checks')).text).not.toMatch(dead);
    expect(plainOf(ended('cancelled', 'closed', 7)).text).not.toMatch(dead);
  });

  it('blames the tests only when the tests failed the run', () => {
    const said = (reason: RunReason, check?: FailCheck, pr: number | null = 7) =>
      plainOf({ ...ended('failed', reason, pr), ...(check ? { check } : {}) }, OWNER).text;
    expect(said('checks', 'tests')).toMatch(/^Needs your decision: the tests still fail after the last fix\. /);
    // The owner asked for changes and no fix was left: the tests may be green.
    expect(said('checks', 'changes')).toMatch(/^Needs your decision: more changes were asked for/);
    // A first build whose publish was refused: no test and no fix ran, and nothing is on GitHub.
    expect(said('checks', 'secret-finding', null)).toBe(
      "This didn't work: a secret was found in the change, so it was not sent to GitHub",
    );
    // The same refusal of a fix ends the run `harness`.
    expect(said('harness', 'secret-finding')).toMatch(/a secret was found in the change/);
    for (const check of PUBLISH_CHECKS) expect(said('checks', check)).not.toMatch(/\btests?\b/);
    // Cause not known: true for every one of them.
    expect(said('checks')).toMatch(/a check did not pass, or it needed more fixes than/);
    expect(said('harness')).toMatch(/did not finish, or its work could not be used/);
  });

  it('a request that could not be read did not wait too long', () => {
    expect(plainOf({ ...ended('failed', 'expired'), run: null })).toEqual({
      text: "This didn't work: the request could not be read",
      who: 'owner',
    });
    expect(plainOf({ ...ended('cancelled', 'expired'), run: null })).toEqual({
      text: 'Closed: it waited too long',
      who: 'nobody',
    });
  });

  it('a failed item the owner cancelled is closed: the failed run’s reason is not borrowed', () => {
    const cancelledAfterFailure = (reason: RunReason, prNumber: number | null = null, check?: FailCheck): Facts => ({
      ...facts({
        item: { state: 'cancelled', route: 'direct', reason: null },
        run: run({ state: 'failed', reason, prNumber }),
      }),
      ...(check ? { check } : {}),
    });
    for (const reason of ['checks', 'harness', 'limit', 'expired', 'review'] as const) {
      expect(plainOf(cancelledAfterFailure(reason), OWNER)).toEqual({ text: 'Closed', who: 'nobody' });
    }
    expect(plainOf(cancelledAfterFailure('checks', null, 'tests'), OWNER)).toEqual({ text: 'Closed', who: 'nobody' });
    // Its change may still be on GitHub: approving it there does nothing.
    expect(plainOf(cancelledAfterFailure('checks', 7), OWNER)).toEqual({
      text: 'Closed. Approving its change on GitHub does nothing.',
      who: 'nobody',
    });
    // A run cancelled with the item still lends its reason.
    expect(plainOf(ended('cancelled', 'review'), OWNER).text).toMatch(/a new request carries on/);
    const killedRun = {
      ...ended('cancelled', 'killed'),
      item: { state: 'cancelled', route: 'direct', reason: null },
    } as Facts;
    expect(plainOf(killedRun).text).toBe('Stopped by a person');
  });

  it('a failure names its check, and a hand-over to a new request is no failure', () => {
    expect(plainOf({ ...ended('failed', 'harness'), check: 'more-questions' }).text).toMatch(/asked questions again/);
    // Also a blocker or a changed plan: not only questions.
    expect(plainOf({ ...ended('failed', 'harness'), check: 'park-failed' }).text).not.toMatch(/question/);
    expect(plainOf(ended('failed', 'review')).who).toBe('owner');
    expect(plainOf(ended('cancelled', 'review'))).toEqual({
      text: 'Closed: a new request carries on with the changes that were asked for',
      who: 'nobody',
    });
  });

  it('the running step says what happens now', () => {
    expect(plainOf(facts({ route: 'spec', step: step('spec') })).text).toBe('Writing the plan');
    expect(plainOf(facts({ step: step('build') })).text).toBe('Building the change');
    expect(plainOf(facts({ step: step('fix'), fix: { cause: 'checks' } })).text).toBe(
      'Fixing the change: the tests failed',
    );
    expect(plainOf(waiting('ci', { step: step('build', 'ok') })).text).toBe('Testing the change');
    expect(plainOf(waiting('ci', { step: step('verify') })).text).toMatch(/^Checking /);
  });
});

describe('progressOf', () => {
  const at = (f: Facts) => {
    const { percent, step: s } = progressOf(f);
    return `${percent} ${s}`;
  };

  it('counts the finished steps out of six, rounded down', () => {
    const item = (state: Facts['item']['state']) => ({ state, route: 'direct' as const, reason: null });
    expect(at(facts({ item: { ...item('created'), route: null }, run: null }))).toBe('0 understand');
    expect(at(facts({ item: item('triaged'), run: null }))).toBe('16 plan');
    expect(at(facts({ item: item('queued'), run: run({ state: 'queued' }) }))).toBe('33 build');
    expect(at(facts({ step: step('build') }))).toBe('33 build');
    expect(at(waiting('ci'))).toBe('50 check');
    expect(at(waiting('review'))).toBe('50 check');
    expect(at(waiting('review', { handOver: 'risk' }))).toBe('50 check');
    expect(at(waiting('review', { handOver: 'ready' }))).toBe('66 ready');
    expect(at(facts({ item: item('merged'), run: run({ state: 'done' }) }))).toBe('100 live');
  });

  it('has a step for every wait', () => {
    const steps: Record<WaitKind, string> = {
      ci: '50 check',
      review: '50 check',
      answer: '16 plan',
      accept: '16 plan',
      blocked: '33 build',
      level: '33 build',
    };
    for (const kind of WAIT_KINDS) expect(at(waiting(kind)), kind).toBe(steps[kind]);
    // `level` can come before any step: the newest one says how far the work is.
    expect(at(waiting('level', { route: 'spec' }))).toBe('16 plan');
    expect(at(waiting('level', { step: step('build', 'ok') }))).toBe('50 check');
  });

  it('a written plan comes before the build, and is all of a program', () => {
    expect(at(facts({ route: 'spec', run: run({ state: 'queued' }) }))).toBe('16 plan');
    expect(at(waiting('answer', { step: step('spec', 'ok') }))).toBe('16 plan');
    // Answered: the plan step runs again, although the last one ended well and was published.
    const answered = run({ state: 'queued', prNumber: 7 });
    expect(at(facts({ route: 'spec', run: answered, step: step('spec', 'ok') }))).toBe('16 plan');
    expect(at(facts({ route: 'program', run: run({ prNumber: 7 }), step: step('spec', 'ok') }))).toBe('50 check');
  });

  it('goes back to Build for a fix, and says why', () => {
    const fixing = facts({ run: run({ prNumber: 7 }), step: step('fix') });
    expect(progressOf({ ...fixing, fix: { cause: 'checks' } })).toEqual({
      percent: 33,
      step: 'build',
      back: 'Back to Build: the tests failed',
    });
    expect(progressOf({ ...fixing, fix: { cause: 'review', by: 'agent' } }).back).toMatch(
      /the review asked for changes$/,
    );
    expect(progressOf(fixing).back).toMatch(/something must be fixed$/);
    // A fix that stopped on a blocker is not done, although its step ended well.
    expect(progressOf(waiting('blocked', { step: step('fix', 'ok') })).back).toBeDefined();
    expect(progressOf(waiting('ci', { step: step('fix', 'ok') }))).toEqual({ percent: 50, step: 'check' });
  });

  it('a request that ended keeps its percentage', () => {
    const unplanned = (f: Facts): Facts => ({ ...f, item: { ...f.item, route: null }, run: null });
    expect(at(unplanned(ended('failed', 'limit')))).toBe('0 understand');
    expect(at(unplanned(ended('cancelled', 'killed')))).toBe('0 understand');
    expect(at({ ...ended('cancelled', 'expired'), run: null })).toBe('16 plan');
    expect(at({ ...ended('failed', 'harness'), step: step('build', 'failed') })).toBe('33 build');
    expect(at({ ...ended('failed', 'checks', 7), step: step('fix', 'ok') })).toBe('50 check');
    expect(at({ ...ended('cancelled', 'closed', 7), step: step('verify', 'ok') })).toBe('50 check');
  });
});
