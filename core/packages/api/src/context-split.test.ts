// Context pull request split, WP1 (docs/context/context-pr-split.md 3.2, 3.7, 3.8): the contract.
import { describe, expect, it } from 'vitest';
import { NeedsYouRowSchema } from './actions.js';
import { CONTEXT_AUTO_MERGE_SETTING } from './context-review.js';
import {
  CONTEXT_RUN_BRANCH_PREFIX,
  CONTEXT_SPLIT_ATTEMPT_DAYS,
  CONTEXT_SPLIT_ATTEMPT_SPACING_MINUTES,
  CONTEXT_SPLIT_DECIDED_REASONS,
  CONTEXT_SPLIT_MAX_ADDED_LINES,
  CONTEXT_SPLIT_MAX_FILES,
  CONTEXT_SPLIT_MAX_OPEN_PER_REPO,
  CONTEXT_SPLIT_MERGE_SPACING_MINUTES,
  CONTEXT_SPLIT_NEEDS_YOU_DAYS,
  CONTEXT_SPLIT_PASS_SPACING_MINUTES,
  CONTEXT_SPLIT_WINDOW_DAYS,
  contextRunBranch,
  isContextRunBranch,
} from './context-split.js';
import { LOG_EVENTS, RunLogEntryWireSchema } from './events.js';
import { EXPORT_MAP } from './export.js';
import { REMEMBER_STATES, RemembersSchema } from './notes.js';
import { FACTORY_BRANCH_PREFIX } from './paths.js';

const SHA = 'a'.repeat(40);
const SHA2 = 'b'.repeat(40);
const RUN = '0b0e7d4e-5c1f-4a4e-9a51-6f2b8f0f9d11';
const BRANCH = contextRunBranch('GH-12', RUN);

const ok = (event: keyof typeof LOG_EVENTS, data: unknown) => LOG_EVENTS[event].safeParse(data).success;

describe('context pull request split: contract (WP1)', () => {
  it('the branch is under factory/** and never under the curator prefix', () => {
    expect(CONTEXT_RUN_BRANCH_PREFIX).toBe('factory/context-run/');
    expect(BRANCH).toBe(`factory/context-run/GH-12-${RUN}`);
    expect(BRANCH.startsWith('factory/context-review/')).toBe(false);
    expect(isContextRunBranch(BRANCH)).toBe(true);
    expect(isContextRunBranch(CONTEXT_RUN_BRANCH_PREFIX)).toBe(false);
    expect(isContextRunBranch('factory/context-review/cur-1')).toBe(false);
    expect(isContextRunBranch(`factory/run/GH-12-${RUN}`)).toBe(false);
  });

  it('the App may push the branch', () => {
    expect(BRANCH.startsWith(FACTORY_BRANCH_PREFIX)).toBe(true);
  });

  it('the caps and spacing are the spec numbers', () => {
    expect({
      files: CONTEXT_SPLIT_MAX_FILES,
      lines: CONTEXT_SPLIT_MAX_ADDED_LINES,
      open: CONTEXT_SPLIT_MAX_OPEN_PER_REPO,
      merge: CONTEXT_SPLIT_MERGE_SPACING_MINUTES,
      attempt: CONTEXT_SPLIT_ATTEMPT_SPACING_MINUTES,
      stop: CONTEXT_SPLIT_ATTEMPT_DAYS,
      pass: CONTEXT_SPLIT_PASS_SPACING_MINUTES,
      needsYou: CONTEXT_SPLIT_NEEDS_YOU_DAYS,
      window: CONTEXT_SPLIT_WINDOW_DAYS,
    }).toEqual({ files: 6, lines: 80, open: 3, merge: 10, attempt: 5, stop: 7, pass: 5, needsYou: 3, window: 30 });
  });

  it('the six log events exist, are not exported, and the status wire names them', () => {
    const six = [
      'context.split_decided',
      'context.held',
      'context.held_lost',
      'context.split',
      'context.merged',
      'context.split_ended',
    ] as const;
    for (const e of six) {
      expect(Object.keys(LOG_EVENTS), e).toContain(e);
      expect(EXPORT_MAP[e], e).toBeNull();
      const wire = { id: 1, at: '2026-12-21T00:00:00Z', event: e, decision: 'ok', reason: null, actor: 'service' };
      expect(RunLogEntryWireSchema.safeParse({ ...wire, runId: RUN, stepId: null, data: {} }).success, e).toBe(true);
    }
  });

  it('context.split_decided: split exactly with reason split', () => {
    expect(ok('context.split_decided', { split: true, reason: 'split' })).toBe(true);
    for (const reason of CONTEXT_SPLIT_DECIDED_REASONS.filter((r) => r !== 'split')) {
      expect(ok('context.split_decided', { split: false, reason }), reason).toBe(true);
      expect(ok('context.split_decided', { split: true, reason }), reason).toBe(false);
    }
    expect(ok('context.split_decided', { split: false, reason: 'split' })).toBe(false);
    expect(ok('context.split_decided', { split: false, reason: 'off' })).toBe(false);
  });

  it('context.held: a context branch and two heads, nothing else', () => {
    expect(ok('context.held', { branch: BRANCH, headSha: SHA, codeHeadSha: SHA2 })).toBe(true);
    expect(ok('context.held', { branch: 'factory/context-review/x', headSha: SHA, codeHeadSha: SHA2 })).toBe(false);
    expect(ok('context.held', { branch: BRANCH, headSha: SHA, codeHeadSha: SHA2, note: 'text' })).toBe(false);
  });

  it('context.held_lost and context.split_ended: closed reason codes', () => {
    expect(ok('context.held_lost', { reason: 'push-failed' })).toBe(true);
    expect(ok('context.held_lost', { reason: 'head-moved' })).toBe(true);
    expect(ok('context.held_lost', { reason: 'other' })).toBe(false);
    for (const reason of ['declined', 'taken-back', 'expired', 'merged-by-person'])
      expect(ok('context.split_ended', { reason }), reason).toBe(true);
    expect(ok('context.split_ended', { reason: 'auto-merged' })).toBe(false);
  });

  it('context.split and context.merged', () => {
    expect(ok('context.split', { branch: BRANCH, headSha: SHA, pr: 7, codePr: 6, notes: 2 })).toBe(true);
    expect(ok('context.split', { branch: BRANCH, headSha: SHA, pr: 0, codePr: 6, notes: 2 })).toBe(false);
    const merged = { pr: 7, codePr: 6, mergeSha: SHA, setting: CONTEXT_AUTO_MERGE_SETTING };
    expect(ok('context.merged', merged)).toBe(true);
    expect(ok('context.merged', { ...merged, setting: 'mergeTiers.autoMerge' })).toBe(false);
    expect(ok('context.merged', { ...merged, agent: 'core:context-review' })).toBe(false);
  });

  it('the remember state waiting is served', () => {
    expect(REMEMBER_STATES).toContain('waiting');
    expect(RemembersSchema.safeParse({ count: 1, state: 'waiting' }).success).toBe(true);
  });

  it('a context-pr needs-you row: open has its pull request, lost may have none', () => {
    const base = {
      kind: 'context-pr',
      id: `context-pr:${RUN}:open`,
      key: 'GH-12',
      app: 'shop',
      runId: RUN,
      codePrNumber: 6,
      since: '2026-12-21T00:00:00Z',
    };
    expect(
      NeedsYouRowSchema.safeParse({ ...base, state: 'open', prNumber: 7, prUrl: 'https://github.com/o/r/pull/7' })
        .success,
    ).toBe(true);
    expect(NeedsYouRowSchema.safeParse({ ...base, state: 'open', prNumber: null, prUrl: null }).success).toBe(false);
    expect(
      NeedsYouRowSchema.safeParse({
        ...base,
        id: `context-pr:${RUN}:lost`,
        state: 'lost',
        prNumber: null,
        prUrl: null,
        codePrNumber: null,
      }).success,
    ).toBe(true);
    expect(
      NeedsYouRowSchema.safeParse({ ...base, state: 'open', prNumber: 7, prUrl: 'https://x/7', path: 'context/x.md' })
        .success,
    ).toBe(false);
  });
});
