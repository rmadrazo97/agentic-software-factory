// Pure mappings, on response shapes copied from GitHub's REST documentation.
import { describe, expect, it } from 'vitest';
import {
  checkRunStatus,
  classicBlocks,
  commitStatusState,
  failedRuns,
  mapBranchRules,
  mapFailures,
  mapPull,
  mapReview,
  mergeChecks,
  requiredChecksOf,
  withClassicBlocks,
} from './mapping.js';
import { isFactoryBranch, isSha, isTreePath, isValidBranchName } from './names.js';

describe('checks', () => {
  it('only a completed success passes; unknown conclusions fail', () => {
    expect(checkRunStatus({ status: 'queued', conclusion: null })).toBe('pending');
    expect(checkRunStatus({ status: 'in_progress', conclusion: null })).toBe('pending');
    expect(checkRunStatus({ status: 'completed', conclusion: 'success' })).toBe('success');
    expect(checkRunStatus({ status: 'completed', conclusion: 'skipped' })).toBe('neutral');
    expect(checkRunStatus({ status: 'completed', conclusion: 'neutral' })).toBe('neutral');
    expect(checkRunStatus({ status: 'completed', conclusion: 'stale' })).toBe('pending');
    for (const c of ['failure', 'cancelled', 'timed_out', 'action_required', 'startup_failure', 'brand_new', null]) {
      expect(checkRunStatus({ status: 'completed', conclusion: c })).toBe('failure');
    }
    expect(commitStatusState('error')).toBe('failure');
    expect(commitStatusState('weird')).toBe('failure');
  });

  it('latest run per name by ID; a status and a run with one name keep the worse', () => {
    const rows = mergeChecks(
      [
        { id: 2, name: 'ci', status: 'completed', conclusion: 'success' },
        { id: 1, name: 'ci', status: 'completed', conclusion: 'failure' },
        { id: 3, name: 'both', status: 'completed', conclusion: 'success' },
      ],
      [
        { context: 'both', state: 'pending' },
        { context: 'factory/verify', state: 'success' },
      ],
    );
    expect(rows).toEqual([
      { name: 'both', status: 'pending' },
      { name: 'ci', status: 'success' },
      { name: 'factory/verify', status: 'success' },
    ]);
  });

  it('item 3b: the failed runs are the ones a row says `failure` for: the latest of its name, any failed conclusion', () => {
    const run = (id: number, name: string, conclusion: string | null, status = 'completed') => ({
      id,
      name,
      status,
      conclusion,
    });
    const runs = [
      run(2, 'fixed', 'success'),
      run(1, 'fixed', 'failure'),
      run(3, 'broke', 'success'),
      run(4, 'broke', 'failure'),
      run(5, 'slow', 'timed_out'),
      run(6, 'again', 'failure'),
      run(7, 'again', null, 'in_progress'),
      run(8, 'skipped', 'skipped'),
    ];
    expect(failedRuns(runs).map((r) => r.id)).toEqual([4, 5]);
    const red = mergeChecks(runs, []).filter((c) => c.status === 'failure');
    expect(red.map((c) => c.name)).toEqual(failedRuns(runs).map((r) => r.name));
  });

  it('item 3b: keeps the failures only; an empty title is none; a long message is cut at the limit', () => {
    // As GitHub gives the rows of a failed Actions job whose test reporter wrote one of its own.
    const exit = {
      path: '.github',
      start_line: 1563,
      annotation_level: 'failure',
      title: '',
      message: 'Process completed with exit code 1.',
    };
    const test = { ...exit, path: 'src/a.test.ts', start_line: 12, title: 'a > adds', message: 'x'.repeat(2001) };
    const rows = [
      exit,
      { ...test, annotation_level: 'warning' },
      { ...test, annotation_level: 'notice' },
      { ...test, annotation_level: null },
      test,
      { ...test, start_line: null, title: null, message: null },
    ];
    expect(mapFailures('test', rows)).toEqual([
      { check: 'test', path: '.github', line: 1563, title: null, message: exit.message },
      { check: 'test', path: 'src/a.test.ts', line: 12, title: 'a > adds', message: 'x'.repeat(2000) },
      { check: 'test', path: 'src/a.test.ts', line: null, title: null, message: '' },
    ]);
  });

  it('item 3b: a cut through a surrogate pair leaves no half of it, at the full limit', () => {
    const cut = (message: string) =>
      mapFailures('test', [{ path: 'a', start_line: 1, annotation_level: 'failure', title: null, message }])[0]
        ?.message;
    expect(cut(`${'x'.repeat(1999)}\u{1F600}`)).toBe(`${'x'.repeat(1999)}\uFFFD`);
    // A whole pair at the end stays.
    expect(cut(`${'x'.repeat(1998)}\u{1F600}y`)).toBe(`${'x'.repeat(1998)}\u{1F600}`);
  });
});

describe('reviews', () => {
  const base = { id: 80, user: { id: 1001 }, commit_id: 'a'.repeat(40), body: 'Here is the body for the review.' };
  it('maps states; dismissed is its own state; drafts and ghosts are dropped', () => {
    expect(mapReview({ ...base, state: 'APPROVED' })).toEqual({
      id: 80,
      authorId: 1001,
      state: 'approved',
      commitSha: 'a'.repeat(40),
      body: 'Here is the body for the review.',
    });
    expect(mapReview({ ...base, state: 'CHANGES_REQUESTED' })?.state).toBe('changes_requested');
    expect(mapReview({ ...base, state: 'COMMENTED' })?.state).toBe('commented');
    expect(mapReview({ ...base, state: 'DISMISSED' })).toEqual({
      id: 80,
      authorId: 1001,
      state: 'dismissed',
      commitSha: 'a'.repeat(40),
      body: 'Here is the body for the review.',
    });
    expect(mapReview({ ...base, state: 'PENDING' })).toBeNull();
    expect(mapReview({ ...base, state: 'APPROVED', user: null })).toBeNull();
    expect(mapReview({ ...base, state: 'APPROVED', commit_id: null, body: null })).toMatchObject({
      commitSha: '',
      body: '',
    });
  });

  it('RV-4: keeps the author login, time and web page for the history, each only when well formed', () => {
    const at = '2026-12-22T10:00:00Z';
    const url = 'https://github.com/o/r/pull/3#pullrequestreview-80';
    expect(
      mapReview({ ...base, user: { id: 1001, login: 'octo-cat' }, state: 'APPROVED', submitted_at: at, html_url: url }),
    ).toEqual({
      id: 80,
      authorId: 1001,
      state: 'approved',
      commitSha: 'a'.repeat(40),
      body: 'Here is the body for the review.',
      authorLogin: 'octo-cat',
      submittedAt: new Date(at),
      url,
    });
    for (const [login, submitted_at, html_url] of [
      ['bad login/../x', 'yesterday', 'http://github.com/o/r'],
      [42, null, 'javascript:alert(1)'],
      ['', '2026-13-45T99:00:00Z', 'https://user:pw@github.com/o/r'],
      [undefined, undefined, 'not a url'],
    ]) {
      const m = mapReview({ ...base, user: { id: 1001, login }, state: 'APPROVED', submitted_at, html_url });
      expect(m).not.toHaveProperty('authorLogin');
      expect(m).not.toHaveProperty('submittedAt');
      expect(m).not.toHaveProperty('url');
    }
  });
});

describe('pull requests', () => {
  const pull = {
    number: 1347,
    title: 'Add the thing',
    state: 'closed',
    merged: true,
    merged_at: '2011-01-26T19:01:12Z',
    draft: false,
    user: { id: 1 },
    head: { ref: 'factory/ASF-1-r', sha: 'b'.repeat(40) },
    base: { sha: 'c'.repeat(40) },
    additions: 100,
    deletions: 3,
    mergeable: null,
  };
  it('lists both paths of a rename; base is the merge base; null mergeable stays null', () => {
    const pr = mapPull(
      pull,
      [{ filename: 'src/new.ts', previous_filename: '.github/workflows/ci.yml' }, { filename: 'README.md' }],
      'd'.repeat(40),
    );
    expect(pr).toEqual({
      number: 1347,
      title: 'Add the thing',
      headRef: 'factory/ASF-1-r',
      headSha: 'b'.repeat(40),
      baseSha: 'd'.repeat(40),
      state: 'merged',
      draft: false,
      authorId: 1,
      files: ['src/new.ts', '.github/workflows/ci.yml', 'README.md'],
      additions: 100,
      deletions: 3,
      mergeable: null,
    });
    expect(mapPull({ ...pull, merged: false, merged_at: null }, [], 'd'.repeat(40)).state).toBe('closed');
    expect(mapPull({ ...pull, state: 'open', merged: false, merged_at: null, mergeable: true }, [], 'x').state).toBe(
      'open',
    );
  });

  it('item 3b: the merge commit of a merged pull request only, never the trial merge of another', () => {
    const merge_commit_sha = 'e'.repeat(40);
    const at = (p: Partial<Parameters<typeof mapPull>[0]>) => mapPull({ ...pull, merge_commit_sha, ...p }, [], 'x');
    expect(at({}).mergeSha).toBe(merge_commit_sha);
    expect(at({ state: 'open', merged: false, merged_at: null })).not.toHaveProperty('mergeSha');
    expect(at({ merged: false, merged_at: null })).not.toHaveProperty('mergeSha');
    // Merged, and GitHub does not say which commit: left out.
    expect(at({ merge_commit_sha: null })).not.toHaveProperty('mergeSha');
  });
});

describe('branch rules', () => {
  // GET /repos/{owner}/{repo}/rules/branches/{branch}, as GitHub documents it.
  const rules = [
    { type: 'deletion', ruleset_source_type: 'Repository', ruleset_source: 'o/r', ruleset_id: 42 },
    {
      type: 'pull_request',
      ruleset_source_type: 'Repository',
      ruleset_source: 'o/r',
      ruleset_id: 42,
      parameters: {
        required_approving_review_count: 1,
        dismiss_stale_reviews_on_push: true,
        require_code_owner_review: true,
        require_last_push_approval: true,
        required_review_thread_resolution: false,
      },
    },
  ];
  it('reads the pull-request rule and the App’s bypass view', () => {
    expect(mapBranchRules(rules, new Map([[42, 'never']]))).toEqual({
      requiresPR: true,
      approvals: 1,
      codeOwnerReview: true,
      appCanBypass: false,
      requiredChecks: [],
      blocksForcePush: false,
      blocksDeletion: true,
    });
    expect(mapBranchRules(rules, new Map([[42, 'pull_requests_only']])).appCanBypass).toBe(true);
    expect(mapBranchRules(rules, new Map([[42, 'always']])).appCanBypass).toBe(true);
    expect(mapBranchRules(rules, new Map([[42, 'exempt']])).appCanBypass).toBe(true);
    expect(mapBranchRules(rules, new Map()).appCanBypass).toBeNull();
  });

  it('two pull-request rulesets: the strongest requirement, and any bypass, count', () => {
    const org = {
      type: 'pull_request',
      ruleset_id: 7,
      parameters: { required_approving_review_count: 2, require_code_owner_review: false },
    };
    expect(
      mapBranchRules(
        [...rules, org],
        new Map([
          [42, 'never'],
          [7, 'always'],
        ]),
      ),
    ).toEqual({
      requiresPR: true,
      approvals: 2,
      codeOwnerReview: true,
      appCanBypass: true,
      requiredChecks: [],
      blocksForcePush: false,
      blocksDeletion: true,
    });
    expect(mapBranchRules([...rules, org], new Map([[42, 'always']])).appCanBypass).toBe(true);
  });

  it('issue #35: require_last_push_approval asks for one approval even at a count of 0', () => {
    const lastPush = (count: number, lastPushApproval: boolean) => [
      {
        type: 'pull_request',
        ruleset_id: 42,
        parameters: {
          required_approving_review_count: count,
          dismiss_stale_reviews_on_push: true,
          require_code_owner_review: false,
          require_last_push_approval: lastPushApproval,
          required_review_thread_resolution: false,
        },
      },
    ];
    const never = new Map<number, 'never'>([[42, 'never']]);
    expect(mapBranchRules(lastPush(0, true), never)).toMatchObject({ approvals: 1, codeOwnerReview: false });
    expect(mapBranchRules(lastPush(0, false), never)).toMatchObject({ approvals: 0 });
    // With code-owner review kept too: one approval and a code owner's (the CI check's rule 2 then
    // passes, and onboarding marks the repo `required`).
    const withOwner = lastPush(0, true);
    (withOwner[0] as { parameters: Record<string, unknown> }).parameters.require_code_owner_review = true;
    expect(mapBranchRules(withOwner, never)).toMatchObject({ approvals: 1, codeOwnerReview: true });
    // A higher count stands; the flag adds nothing to it.
    expect(mapBranchRules(lastPush(2, true), never)).toMatchObject({ approvals: 2 });
    // Only `true` counts (GitHub spells the flag out as a boolean).
    const odd = lastPush(0, false);
    (odd[0] as { parameters: Record<string, unknown> }).parameters.require_last_push_approval = 'true';
    expect(mapBranchRules(odd, never)).toMatchObject({ approvals: 0 });
  });

  it('issue #35: the Copilot-only extra approval changes nothing (it never applies to the factory)', () => {
    const rule = (extra: boolean) => [
      {
        type: 'pull_request',
        ruleset_id: 42,
        parameters: {
          required_approving_review_count: 0,
          require_code_owner_review: false,
          require_last_push_approval: false,
          require_extra_approval_for_unattributed_changes: extra,
        },
      },
    ];
    const never = new Map<number, 'never'>([[42, 'never']]);
    expect(mapBranchRules(rule(true), never)).toEqual(mapBranchRules(rule(false), never));
    expect(mapBranchRules(rule(true), never).approvals).toBe(0);
  });

  it('no pull-request rule: nothing required', () => {
    expect(mapBranchRules([{ type: 'deletion', ruleset_id: 1 }], new Map())).toEqual({
      requiresPR: false,
      approvals: 0,
      codeOwnerReview: false,
      appCanBypass: false,
      requiredChecks: [],
      blocksForcePush: false,
      blocksDeletion: true,
    });
  });

  it('decision 75: a non_fast_forward or deletion rule from any ruleset blocks; none, nothing blocks', () => {
    const org = [
      { type: 'non_fast_forward', ruleset_id: 9 },
      { type: 'deletion', ruleset_id: 9 },
    ];
    expect(mapBranchRules([...rules, ...org], new Map([[42, 'never']]))).toMatchObject({
      blocksForcePush: true,
      blocksDeletion: true,
    });
    expect(mapBranchRules([], new Map())).toMatchObject({ blocksForcePush: false, blocksDeletion: false });
  });

  it('decision 75: classic branch protection fills a block the rulesets do not hold', () => {
    expect(classicBlocks('none')).toEqual({ forcePush: false, deletion: false });
    expect(classicBlocks('unreadable')).toEqual({ forcePush: null, deletion: null });
    expect(classicBlocks({ allow_force_pushes: { enabled: false }, allow_deletions: { enabled: true } })).toEqual({
      forcePush: true,
      deletion: false,
    });
    // A setting GitHub does not spell out as a boolean: the forge does not say.
    expect(classicBlocks({ allow_force_pushes: { enabled: 'no' }, allow_deletions: null })).toEqual({
      forcePush: null,
      deletion: null,
    });
    const onlyDeletion = mapBranchRules([{ type: 'deletion', ruleset_id: 1 }], new Map());
    expect(withClassicBlocks(onlyDeletion, { forcePush: true, deletion: false })).toMatchObject({
      blocksForcePush: true,
      blocksDeletion: true,
    });
    expect(withClassicBlocks(onlyDeletion, { forcePush: null, deletion: null })).toMatchObject({
      blocksForcePush: null,
      blocksDeletion: true,
    });
  });
});

describe('required status checks (v0.5 §5)', () => {
  // A `required_status_checks` rule as `GET /rules/branches/{branch}` documents it.
  const checks = (ruleset_id: number, list: unknown) => ({
    type: 'required_status_checks',
    ruleset_source_type: 'Repository',
    ruleset_source: 'o/r',
    ruleset_id,
    parameters: { strict_required_status_checks_policy: false, required_status_checks: list },
  });
  const pr = { type: 'pull_request', ruleset_id: 42, parameters: { required_approving_review_count: 1 } };

  it('reads the context names beside the pull-request rule', () => {
    const rules = [pr, checks(42, [{ context: 'code-health' }, { context: 'diff-coverage', integration_id: 15368 }])];
    expect(mapBranchRules(rules, new Map([[42, 'never']]))).toEqual({
      requiresPR: true,
      approvals: 1,
      codeOwnerReview: false,
      appCanBypass: false,
      requiredChecks: ['code-health', 'diff-coverage'],
      blocksForcePush: false,
      blocksDeletion: false,
    });
  });

  it('several rulesets: the union, sorted, each name once', () => {
    const rules = [
      checks(42, [{ context: 'test' }, { context: 'code-health' }]),
      checks(7, [{ context: 'code-health', integration_id: 1 }, { context: 'build' }]),
    ];
    expect(requiredChecksOf(rules)).toEqual(['build', 'code-health', 'test']);
  });

  it('no such rule, or an empty list: none required (never null)', () => {
    expect(requiredChecksOf([pr, { type: 'deletion', ruleset_id: 42 }])).toEqual([]);
    expect(requiredChecksOf([checks(42, [])])).toEqual([]);
    expect(requiredChecksOf([])).toEqual([]);
  });

  it('a rule GitHub does not spell out is unreadable: the forge does not say (null), never a partial list', () => {
    const good = checks(42, [{ context: 'code-health' }]);
    const unreadable = [
      { type: 'required_status_checks', ruleset_id: 7 },
      { type: 'required_status_checks', ruleset_id: 7, parameters: {} },
      checks(7, 'code-health'),
      checks(7, [{ context: 'diff-coverage' }, null]),
      checks(7, ['diff-coverage']),
      checks(7, [{ integration_id: 1 }]),
      checks(7, [{ context: '' }]),
      checks(7, [{ context: '  ' }]),
      checks(7, [{ context: 42 }]),
    ];
    for (const bad of unreadable) {
      expect(requiredChecksOf([good, bad])).toBeNull();
      expect(requiredChecksOf([bad, good])).toBeNull();
      // The rest of the rules are still read.
      expect(mapBranchRules([pr, bad], new Map([[42, 'never']]))).toMatchObject({
        requiresPR: true,
        appCanBypass: false,
        requiredChecks: null,
      });
    }
  });

  it('a required check counts whoever may bypass it', () => {
    const rules = [pr, checks(42, [{ context: 'code-health' }])];
    expect(mapBranchRules(rules, new Map([[42, 'always']]))).toMatchObject({
      appCanBypass: true,
      requiredChecks: ['code-health'],
    });
  });
});

describe('names', () => {
  it('factory branches: the prefix plus a valid name', () => {
    for (const b of ['factory/ASF-1-0b6c', 'factory/x', 'factory/a/b']) expect(isFactoryBranch(b)).toBe(true);
    for (const b of [
      'factory/',
      'factory',
      'main',
      'session/ASF-1',
      'factory/../main',
      'factory//x',
      'factory/x/',
      'factory/a..b',
      'factory/x.lock',
      'factory/.x',
      'factory/a b',
      'factory/a~1',
      'factory/a^',
      'factory/a:b',
      'factory/a?',
      'factory/a*',
      'factory/a[',
      'factory/a\\b',
      'factory/a@{1}',
      'factory/a.',
      'Factory/x',
      `factory/${'x'.repeat(300)}`,
    ]) {
      expect(isFactoryBranch(b), b).toBe(false);
    }
    expect(isValidBranchName('-x')).toBe(false);
  });

  it('SHAs and tree paths', () => {
    expect(isSha('a'.repeat(40))).toBe(true);
    expect(isSha('a'.repeat(64))).toBe(true);
    expect(isSha('main')).toBe(false);
    expect(isSha('A'.repeat(40))).toBe(false);
    expect(isTreePath('.factory/factory.yaml')).toBe(true);
    for (const p of ['', '/etc/passwd', '../x', 'a/../b', 'a//b', 'a/./b', 'a\\b', 'a\0b'])
      expect(isTreePath(p)).toBe(false);
  });
});
