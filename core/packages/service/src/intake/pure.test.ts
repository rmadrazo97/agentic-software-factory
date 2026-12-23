// Pure rules of intake (WP-11): the triage output gate, the accept door check, session states,
// overlap, display lines.

import type { NeedsYouRow, Verdict } from '@asf/api';
import { briefSha256, type DraftBrief, mask, STEP_LIMITS } from '@asf/api';
import type { Pr, Review } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import type { SessionLaneSnapshot } from '../context.js';
import { acceptDoorCheck, acceptHandOver } from './accept.js';
import { displayLine, requestApp } from './common.js';
import { briefCandidates, laneRows, withWaitingSlot } from './lane-rows.js';
import { keyFromBranch, sessionStates, sharedFiles } from './session-rows.js';
import { effectiveConfig } from './testing/harness.js';
import { QUESTIONS_AND_ASSUMPTIONS_MAX, triageOutcome } from './triage.js';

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
    ['assumptions the step was not offered', { ...GOOD, assumptions: ['Amounts are in euros.'] }],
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

  it('GH-121 spec 2: a draft with network sources keeps them, masked and hashed', () => {
    const network = {
      sources: [{ url: 'https://git.example.org/upstream/icons.git', pin: '3f9c2a7b8d1e4f60a5b2c9d8e7f6a1b2c3d4e5f6' }],
    };
    const o = triageOutcome(step({ ...GOOD, network }), mask);
    expect(o.kind).toBe('draft');
    if (o.kind !== 'draft') return;
    expect(o.body.network).toEqual(network);
    expect(o.sha256).toBe(briefSha256(o.body));
    expect(o.sha256).not.toBe(briefSha256(GOOD));
  });

  it('GH-121 spec 2: a draft without network has no network field (the hash as before)', () => {
    const o = triageOutcome(step(GOOD), mask);
    expect(o.kind).toBe('draft');
    if (o.kind !== 'draft') return;
    expect('network' in o.body).toBe(false);
    expect(o.sha256).toBe(briefSha256(GOOD));
  });

  const offered = (structured: unknown) => ({ ...step(structured), assumptionsOffered: true as const });

  it('offered: assumptions are kept, masked and hashed; a draft without them hashes as before', () => {
    const assumptions = ['Amounts are in euros.', 'Reports go to ops@example.com.'];
    const o = triageOutcome(offered({ ...GOOD, assumptions }), mask);
    if (o.kind !== 'draft') throw new Error('no draft');
    expect(o.body.assumptions).toEqual([assumptions[0], mask(assumptions[1] as string)]);
    expect(o.body.assumptions?.[1]).not.toContain('ops@example.com');
    expect(o.sha256).toBe(briefSha256(o.body));
    expect(o.sha256).not.toBe(briefSha256(GOOD));
    expect(triageOutcome(offered(GOOD), mask)).toEqual(triageOutcome(step(GOOD), mask));
  });

  it.each([
    ['an empty list', []],
    ['six entries', ['a', 'b', 'c', 'd', 'e', 'f']],
    ['an entry over its length', ['x'.repeat(STEP_LIMITS.assumption + 1)]],
    ['an entry that masking makes too long', [`${'x'.repeat(STEP_LIMITS.assumption - 6)}SECRET`]],
  ])('offered: %s → failed (harness)', (_name, assumptions) => {
    const lengthen = (s: string) => s.replace('SECRET', '[a-much-longer-replacement-marker]');
    expect(triageOutcome(offered({ ...GOOD, assumptions }), lengthen)).toEqual({ kind: 'failed', reason: 'harness' });
  });

  it('the total leaves room for an assumption beside the most questions a draft may have', () => {
    expect(QUESTIONS_AND_ASSUMPTIONS_MAX).toBeGreaterThan(STEP_LIMITS.questionsMax);
  });

  it.each([0, 1, 3, 5])('%i questions: questions stay, questions and assumptions together are at most 6', (n) => {
    const questions = ['q1', 'q2', 'q3', 'q4', 'q5'].slice(0, n);
    const assumptions = ['a1', 'a2', 'a3', 'a4', 'a5'];
    const o = triageOutcome(offered({ ...GOOD, questions, assumptions }), mask);
    if (o.kind !== 'draft') throw new Error('no draft');
    const kept = assumptions.slice(0, 6 - n);
    expect(o.body).toEqual({ ...GOOD, questions, assumptions: kept });
    expect(o.sha256).toBe(briefSha256(o.body));
    expect(o.assumptionsDropped).toBe(5 - kept.length);
  });

  it.each([
    ['an empty source list', { sources: [] }],
    ['a non-https URL', { sources: [{ url: 'http://files.example.org/a.csv', pin: 'v1' }] }],
    ['a URL with credentials', { sources: [{ url: 'https://u:p@files.example.org/a.csv', pin: 'v1' }] }],
    ['a git source pinned to a tag', { sources: [{ url: 'https://git.example.org/x.git', pin: 'v1.0.0' }] }],
  ])('GH-121 spec 2: %s → failed (harness)', (_name, network) => {
    expect(triageOutcome(step({ ...GOOD, network }), mask)).toEqual({ kind: 'failed', reason: 'harness' });
  });

  it('GH-121 spec 2: a URL that masking changes into an invalid one fails rather than being kept', () => {
    const network = { sources: [{ url: 'https://files.example.org/SECRET.csv', pin: 'v1' }] };
    const breaking = (s: string) => s.replace('https://files.example.org/SECRET.csv', '[masked]');
    expect(triageOutcome(step({ ...GOOD, network }), breaking)).toEqual({ kind: 'failed', reason: 'harness' });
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
    // In an assumption too, also in one the total would leave out.
    const questions = ['q1', 'q2', 'q3', 'q4', 'q5'];
    const assumptions = ['Amounts are in euros.', 'Looks fine\u202e but is not'];
    expect(triageOutcome(offered({ ...GOOD, questions, assumptions }), mask)).toEqual({
      kind: 'failed',
      reason: 'hidden-text',
    });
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
    // Dismissed: no word of theirs is left, and an earlier one does not come back.
    for (const s of ['approved', 'changes_requested'] as const) {
      expect(sessionStates(pr, [review(1, 2, s), review(2, 2, 'dismissed')], [])).toEqual(['in_review']);
    }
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

describe('session lane rows (v0.2 §3.4, inv-19): rows for each state from a stubbed snapshot', () => {
  const repo = { owner: 'owner', name: 'app' };
  const sha = (c: string) => c.repeat(40);
  type PrRow = Extract<NeedsYouRow, { kind: 'session-pr' }>;

  function pr(n: number, more: Partial<Pr> = {}): Pr {
    return {
      number: n,
      title: `PR ${n}`,
      headRef: `session/ASF-${n}`,
      headSha: sha(String(n % 10)),
      baseSha: sha('f'),
      state: 'open',
      draft: false,
      authorId: 1001,
      files: [`f${n}.ts`, 'shared.ts'],
      additions: 1,
      deletions: 0,
      mergeable: true,
      ...more,
    };
  }
  function row(p: Pr, states: PrRow['states']): PrRow {
    return {
      kind: 'session-pr',
      id: `session-pr:app:${p.number}`,
      app: 'app',
      key: keyFromBranch(p.headRef),
      prNumber: p.number,
      prUrl: `https://github.com/owner/app/pull/${p.number}`,
      branch: p.headRef,
      title: p.title,
      states,
      sharedFiles: [{ path: 'shared.ts', prNumbers: [99] }],
    };
  }
  function snap(max: number, prs: Pr[], keyOf: (p: Pr) => string | null = (p) => keyFromBranch(p.headRef)) {
    const ready = prs.filter((p) => !p.draft);
    const out: SessionLaneSnapshot = {
      app: 'app',
      max,
      held: Math.min(max, ready.length),
      waiting: Math.max(0, ready.length - max),
      prs: ready.map((p, n) => ({
        pr: p,
        itemKey: keyOf(p),
        slot: n < max ? 'held' : 'waiting',
        ahead: n < max ? 0 : n - max + 1,
      })),
    };
    return out;
  }
  function briefs(posted: Record<string, Verdict>) {
    return (key: string, n: number, head: string) => posted[`${key}:${n}:${head}`] ?? null;
  }
  function merge(prs: Pr[], states: PrRow['states'][], snapshot: SessionLaneSnapshot, posted = {}) {
    return laneRows({
      app: 'app',
      repo,
      rows: {
        prs: prs.map((p, i) => row(p, states[i] ?? ['in_review'])),
        heads: new Map(prs.map((p) => [p.number, p.headSha])),
      },
      snapshot,
      briefOf: briefs(posted),
    });
  }

  it('waiting_slot replaces in_review; a reviewer word stands first; flags follow', () => {
    expect(withWaitingSlot(['in_review'])).toEqual(['waiting_slot']);
    expect(withWaitingSlot(['in_review', 'checks_red', 'base_conflict'])).toEqual([
      'waiting_slot',
      'checks_red',
      'base_conflict',
    ]);
    expect(withWaitingSlot(['changes_requested', 'checks_red'])).toEqual([
      'changes_requested',
      'waiting_slot',
      'checks_red',
    ]);
    expect(withWaitingSlot(['approved'])).toEqual(['approved', 'waiting_slot']);
    expect(withWaitingSlot(['waiting_slot'])).toEqual(['waiting_slot']);
  });

  it('lane number 2, three ready: two hold a slot, the third waits (1 ahead); a draft has no slot', () => {
    const prs = [pr(1), pr(2), pr(3), pr(4, { draft: true })];
    const out = merge(prs, [['in_review'], ['approved'], ['in_review', 'checks_red'], ['draft']], snap(2, prs));
    expect(out.prs.map((r) => [r.prNumber, r.states, r.slot])).toEqual([
      [1, ['in_review'], { ahead: 0, max: 2 }],
      [2, ['approved'], { ahead: 0, max: 2 }],
      [3, ['waiting_slot', 'checks_red'], { ahead: 1, max: 2 }],
      [4, ['draft'], undefined],
    ]);
    expect(out.lane).toEqual({ app: 'app', max: 2, held: 2, waiting: 1 });
    // Overlap is left exactly as read (names by read rights unchanged).
    for (const r of out.prs) expect(r.sharedFiles).toEqual([{ path: 'shared.ts', prNumbers: [99] }]);
    expect(out.reviews).toEqual([]);
  });

  it('the n-th waiting pull request has n ahead; no attended lane (0) means every one waits', () => {
    const prs = [pr(1), pr(2), pr(3)];
    expect(merge(prs, [], snap(1, prs)).prs.map((r) => r.slot?.ahead)).toEqual([0, 1, 2]);
    const none = merge(prs, [], snap(0, prs), { 'ASF-1:1:1111111111111111111111111111111111111111': 'pass' });
    expect(none.prs.map((r) => [r.states, r.slot])).toEqual([
      [['waiting_slot'], { ahead: 1, max: 0 }],
      [['waiting_slot'], { ahead: 2, max: 0 }],
      [['waiting_slot'], { ahead: 3, max: 0 }],
    ]);
    expect(none.reviews).toEqual([]);
    expect(none.lane).toEqual({ app: 'app', max: 0, held: 0, waiting: 3 });
  });

  it('session-review only when slotted and posted on the current head (inv-19)', () => {
    const prs = [pr(1), pr(2), pr(3), pr(4)];
    const out = merge(prs, [], snap(3, prs.slice(0, 3).concat(pr(4))), {
      [`ASF-1:1:${sha('1')}`]: 'pass', // held, posted on the head: a reviewer row
      [`ASF-2:2:${sha('9')}`]: 'fail', // held, posted on an older head only: no brief now
      [`ASF-4:4:${sha('4')}`]: 'concerns', // posted, then displaced (waiting): the brief stays, no reviewer row
    });
    expect(out.reviews).toEqual([
      {
        kind: 'session-review',
        id: 'session-review:app:1',
        app: 'app',
        key: 'ASF-1',
        prNumber: 1,
        prUrl: 'https://github.com/owner/app/pull/1',
        branch: 'session/ASF-1',
        title: 'PR 1',
        headSha: sha('1'),
        reviewBrief: { verdict: 'pass', url: 'https://github.com/owner/app/pull/1' },
      },
    ]);
    expect(out.prs.map((r) => r.reviewBrief?.verdict ?? null)).toEqual(['pass', null, null, 'concerns']);
    expect(out.prs[3]?.states).toEqual(['waiting_slot']);
  });

  it('a held pull request with no item (or a key the snapshot did not confirm) gets no reviewer row', () => {
    const noItem = pr(1, { headRef: 'spike' });
    const fork = pr(2);
    const prs = [noItem, fork];
    const posted = { [`ASF-2:2:${sha('2')}`]: 'pass' as const };
    const out = merge(
      prs,
      [],
      snap(2, prs, () => null),
      posted,
    );
    expect(out.prs.map((r) => r.slot)).toEqual([
      { ahead: 0, max: 2 },
      { ahead: 0, max: 2 },
    ]);
    expect(out.reviews).toEqual([]);
    // A snapshot key that disagrees with the branch is not trusted either.
    expect(
      merge(
        [fork],
        [],
        snap(1, [fork], () => 'ASF-7'),
        posted,
      ).reviews,
    ).toEqual([]);
  });

  it('a title is masked and capped in the reviewer row', () => {
    const p = pr(1, { title: `Fix sk-ant-api03-${'A'.repeat(40)} ${'x'.repeat(200)}` });
    const out = merge([p], [], snap(1, [p]), { [`ASF-1:1:${p.headSha}`]: 'pass' });
    expect(out.reviews[0]?.title).not.toContain('sk-ant-api03');
    expect(out.reviews[0]?.title.length).toBeLessThanOrEqual(80);
  });

  it('a pull request read as ready but missing from the snapshot gets no slot; candidates cover both reads', () => {
    const prs = [pr(1), pr(2)];
    const out = merge(prs, [], snap(2, [pr(1)]));
    expect(out.prs.map((r) => r.slot)).toEqual([{ ahead: 0, max: 2 }, undefined]);
    const moved = pr(1, { headSha: sha('e') });
    const rows = { prs: [row(pr(1), ['in_review'])], heads: new Map([[1, sha('1')]]) };
    expect(briefCandidates(rows, snap(1, [moved]))).toEqual([
      { key: 'ASF-1', prNumber: 1, headSha: sha('1') },
      { key: 'ASF-1', prNumber: 1, headSha: sha('e') },
    ]);
  });
});
