// Pure rules of intake (WP-11): the triage output gate, the accept door check, session states,
// overlap, display lines.
import { briefSha256, type DraftBrief, mask, STEP_LIMITS } from '@asf/api';
import type { Review } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { acceptDoorCheck, acceptHandOver } from './accept.js';
import { displayLine, requestApp } from './common.js';
import { keyFromBranch, sessionStates, sharedFiles } from './session-rows.js';
import { effectiveConfig } from './testing/harness.js';
import { triageOutcome } from './triage.js';

const GOOD: DraftBrief = {
  route: 'direct',
  title: 'Add a --json flag',
  intent: 'The export command prints JSON when --json is given.',
  acceptance: ['`export --json` prints valid JSON'],
  questions: [],
};

function step(structured: unknown, more: { ok?: boolean; timedOut?: boolean; killed?: boolean } = {}) {
  return {
    result: { ok: more.ok ?? true, turns: 1, permissionDenials: 0, structured },
    timedOut: more.timedOut ?? false,
    killed: more.killed ?? false,
  };
}

describe('triageOutcome: bad output fails, never guessed', () => {
  it('a valid draft passes, masked, with the hash of what is stored', () => {
    const o = triageOutcome(step({ ...GOOD, intent: 'Mail ops@example.com when done.' }), mask);
    expect(o.kind).toBe('draft');
    if (o.kind !== 'draft') return;
    expect(o.body.intent).not.toContain('ops@example.com');
    expect(o.sha256).toBe(briefSha256(o.body));
  });

  it.each([
    ['missing field', { ...GOOD, acceptance: undefined }],
    ['extra field', { ...GOOD, runThis: 'rm -rf /' }],
    ['unknown route', { ...GOOD, route: 'yolo' }],
    ['empty acceptance', { ...GOOD, acceptance: [] }],
    ['eleven criteria', { ...GOOD, acceptance: Array.from({ length: 11 }, (_, i) => `c${i}`) }],
    ['title over 80', { ...GOOD, title: 'x'.repeat(STEP_LIMITS.title + 1) }],
    ['six questions', { ...GOOD, questions: ['a', 'b', 'c', 'd', 'e', 'f'] }],
    ['not an object', 'route: direct'],
    ['array', [GOOD]],
    ['null', null],
  ])('%s → failed (harness)', (_name, structured) => {
    expect(triageOutcome(step(structured), mask)).toEqual({ kind: 'failed', reason: 'harness' });
  });

  it('no structured output → failed (harness)', () => {
    expect(triageOutcome(step(undefined), mask)).toEqual({ kind: 'failed', reason: 'harness' });
  });

  it('a harness error with a parseable body still fails', () => {
    expect(triageOutcome(step(GOOD, { ok: false }), mask)).toEqual({ kind: 'failed', reason: 'harness' });
  });

  it('timeout fails with limit; kill cancels, even with a good body', () => {
    expect(triageOutcome(step(GOOD, { timedOut: true }), mask)).toEqual({ kind: 'failed', reason: 'limit' });
    expect(triageOutcome(step(GOOD, { killed: true }), mask)).toEqual({ kind: 'cancelled', reason: 'killed' });
  });

  it('masking that pushes a field past its cap fails rather than truncating', () => {
    const lengthen = (s: string) => s.replace('SECRET', '[a-much-longer-replacement-marker]');
    const title = `${'t'.repeat(STEP_LIMITS.title - 6)}SECRET`;
    expect(triageOutcome(step({ ...GOOD, title }), lengthen)).toEqual({ kind: 'failed', reason: 'harness' });
  });

  it('a control, bidi or invisible character in any brief string fails the item (review M3)', () => {
    const hostile = [
      { ...GOOD, title: 'Fix \u001b]52;c;cm0gLXJm\u0007 it' },
      { ...GOOD, intent: 'Looks fine\u202e but is not' },
      { ...GOOD, acceptance: ['ok\u200b'] },
      { ...GOOD, questions: ['why\u009b2J?'] },
    ];
    for (const b of hostile) expect(triageOutcome(step(b), mask)).toEqual({ kind: 'failed', reason: 'hidden-text' });
    // Ordinary text with tabs, newlines and non-ASCII letters still passes.
    expect(triageOutcome(step({ ...GOOD, intent: 'Line one\n\tGrüße 🙂' }), mask).kind).toBe('draft');
  });
});

describe('accept door check (decision 24)', () => {
  it('only the CLI completes accept; Slack and MCP get the hand-over', () => {
    expect(acceptDoorCheck('cli', 'ASF-7')).toBeNull();
    expect(acceptDoorCheck('slack', 'ASF-7')).toEqual({ key: 'ASF-7', command: 'factory accept ASF-7' });
    expect(acceptDoorCheck('mcp', 'ASF-7')).toEqual(acceptHandOver('ASF-7'));
  });
});

describe('requestApp (invariant 1)', () => {
  const repo = { owner: 'owner', name: 'app' };
  it('refuses with no applied config, an unknown app, or an app without the request trigger', () => {
    expect(requestApp(null, 'my-app')).toMatchObject({ ok: false, refusal: { rule: 'config-invalid' } });
    const cfg = effectiveConfig({ 'my-app': repo, quiet: repo }, ['quiet']);
    expect(requestApp(cfg, 'nope')).toMatchObject({ ok: false, refusal: { rule: 'unknown-app' } });
    expect(requestApp(cfg, 'quiet')).toMatchObject({ ok: false, refusal: { rule: 'trigger-not-allowed' } });
    expect(requestApp(cfg, 'my-app')).toEqual({ ok: true, repo });
    expect(requestApp(cfg, '__proto__')).toMatchObject({ ok: false });
  });
});

describe('session rows', () => {
  const head = 'a'.repeat(40);
  const old = 'b'.repeat(40);
  const pr = { draft: false, headSha: head, mergeable: true, authorId: 1 };
  const review = (id: number, authorId: number, state: Review['state'], commitSha = head): Review => ({
    id,
    authorId,
    state,
    commitSha,
    body: '',
  });

  it('draft, in review, changes requested, approved on the head only', () => {
    expect(sessionStates({ ...pr, draft: true }, [], [])).toEqual(['draft']);
    expect(sessionStates(pr, [], [])).toEqual(['in_review']);
    expect(sessionStates(pr, [review(1, 2, 'changes_requested')], [])).toEqual(['changes_requested']);
    expect(sessionStates(pr, [review(1, 2, 'approved')], [])).toEqual(['approved']);
    expect(sessionStates(pr, [review(1, 2, 'approved', old)], [])).toEqual(['in_review']);
    // The latest word per reviewer counts; comments and the author's own reviews do not.
    expect(sessionStates(pr, [review(1, 2, 'changes_requested'), review(2, 2, 'approved')], [])).toEqual(['approved']);
    expect(sessionStates(pr, [review(1, 2, 'approved'), review(2, 2, 'commented')], [])).toEqual(['approved']);
    expect(sessionStates(pr, [review(1, 1, 'approved')], [])).toEqual(['in_review']);
  });

  it('checks red and base conflict are flags; an unknown mergeable is not a conflict', () => {
    expect(
      sessionStates(
        { ...pr, mergeable: false },
        [],
        [
          { name: 'ci', status: 'failure' },
          { name: 'lint', status: 'success' },
        ],
      ),
    ).toEqual(['in_review', 'checks_red', 'base_conflict']);
    expect(sessionStates({ ...pr, mergeable: null }, [], [{ name: 'ci', status: 'pending' }])).toEqual(['in_review']);
  });

  it("the service's own factory/* statuses are not checks (v0.2 §3.2 step 4)", () => {
    const own = [
      { name: 'factory/verify', status: 'failure' as const },
      { name: 'factory/review-slot', status: 'pending' as const },
    ];
    expect(sessionStates(pr, [], own)).toEqual(['in_review']);
    expect(sessionStates(pr, [], [...own, { name: 'ci', status: 'failure' }])).toEqual(['in_review', 'checks_red']);
  });

  it('overlap lists each shared path with the other PR numbers', () => {
    const me = { number: 3, files: ['b.ts', 'a.ts', 'c.ts', 'a.ts'] };
    const others = [
      me,
      { number: 9, files: ['a.ts'] },
      { number: 5, files: ['a.ts', 'b.ts'] },
      { number: 4, files: [] },
    ];
    expect(sharedFiles(me, others)).toEqual([
      { path: 'a.ts', prNumbers: [5, 9] },
      { path: 'b.ts', prNumbers: [5] },
    ]);
    expect(sharedFiles(me, [me])).toEqual([]);
  });

  it('a session branch names its key only when it follows the convention', () => {
    expect(keyFromBranch('session/ASF-12')).toBe('ASF-12');
    expect(keyFromBranch('session/ASF-0')).toBeNull();
    expect(keyFromBranch('session/ASF-12/more')).toBeNull();
    expect(keyFromBranch('feature/ASF-12')).toBeNull();
  });
});

describe('displayLine', () => {
  it('masks, collapses whitespace and caps at 80 UTF-16 units', () => {
    expect(displayLine('a\n\tb   c')).toBe('a b c');
    expect(displayLine('mail me@example.com')).not.toContain('me@example.com');
    expect(displayLine('x'.repeat(200)).length).toBeLessThanOrEqual(80);
    const astral = '😀'.repeat(79);
    expect(displayLine(astral).length).toBeLessThanOrEqual(80);
    expect(displayLine('   ')).toBe('-');
  });
});
