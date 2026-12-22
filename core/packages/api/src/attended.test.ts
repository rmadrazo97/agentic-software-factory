// v0.2 Attended contract deltas (plan-v0.2 §5): item transitions, hand-over checks, the new log
// events, the `needsYou` and `status` wire additions and the refusal rules.
import { describe, expect, it } from 'vitest';
import {
  ACTION_NAMES,
  ACTIONS,
  doorHolds,
  NeedsYouRowSchema,
  NO_ACCEPTED_BRIEF_RULE,
  SESSION_HEAD_REFUSAL_RULES,
  SESSION_ROW_STATES,
} from './actions.js';
import { ApiErrorBodySchema } from './errors.js';
import { type LogEntryInput, parseLogEntry } from './events.js';
import { isFactoryStatusContext, REVIEW_SLOT_STATUS_CONTEXT, VERIFY_STATUS_CONTEXT } from './paths.js';
import {
  canMoveItem,
  HANDOVER_CHECKS,
  ITEM_STATES,
  ITEM_TRANSITIONS,
  RUN_START_FROM,
  TERMINAL_ITEM_STATES,
} from './states.js';

const RUN = '11111111-1111-4111-8111-111111111111';
const BRIEF = '22222222-2222-4222-8222-222222222222';
const SHA = 'a'.repeat(40);

describe('item transitions (v0.2 §3.5)', () => {
  it('retry also leaves cancelled; merged stays final', () => {
    expect(canMoveItem('cancelled', 'queued')).toBe(true);
    expect(canMoveItem('failed', 'queued')).toBe(true);
    expect(ITEM_TRANSITIONS.cancelled).toEqual(['queued']);
    expect(ITEM_TRANSITIONS.merged).toEqual([]);
    for (const to of ITEM_STATES) if (to !== 'queued') expect(canMoveItem('cancelled', to)).toBe(false);
  });
  it('TERMINAL_ITEM_STATES is unchanged', () => {
    expect(TERMINAL_ITEM_STATES).toEqual(['merged', 'failed', 'cancelled']);
  });
  it('names the hand-over checks and start points', () => {
    expect(HANDOVER_CHECKS).toEqual(['forbidden-path', 'hidden-text', 'unreadable']);
    expect(RUN_START_FROM).toEqual(['base', 'session-head']);
  });
});

describe('log events (v0.2 §5)', () => {
  const cols = { workItemId: null, runId: null, stepId: null, decision: 'ok', reason: null, actor: 'service' } as const;
  const entry = (event: string, data: Record<string, unknown>) => ({ ...cols, event, data }) as LogEntryInput;

  it('run.created carries startFrom and sessionPr, and still reads a v0.1 row', () => {
    expect(() => parseLogEntry(entry('run.created', { trigger: 'request', briefId: BRIEF }))).not.toThrow();
    expect(() =>
      parseLogEntry(entry('run.created', { trigger: 'retry', briefId: BRIEF, startFrom: 'base', sessionPr: null })),
    ).not.toThrow();
    expect(() =>
      parseLogEntry(
        entry('run.created', { trigger: 'retry', briefId: BRIEF, startFrom: 'session-head', sessionPr: 12 }),
      ),
    ).not.toThrow();
  });
  it.each([
    ['a session-head start without its pull request', { startFrom: 'session-head', sessionPr: null }],
    ['a session-head start with no sessionPr field', { startFrom: 'session-head' }],
    ['a base start naming a pull request', { startFrom: 'base', sessionPr: 3 }],
    ['an unknown start', { startFrom: 'branch', sessionPr: null }],
    ['free text', { startFrom: 'base', sessionPr: null, note: 'hi' }],
  ])('run.created refuses %s', (_l, extra) => {
    expect(() => parseLogEntry(entry('run.created', { trigger: 'request', briefId: BRIEF, ...extra }))).toThrow();
  });

  it('handover.refused holds a check, a pull request number or null, and a count', () => {
    for (const check of HANDOVER_CHECKS) {
      expect(() =>
        parseLogEntry({ ...entry('handover.refused', { check, sessionPr: 4, paths: 2 }), decision: 'refused' }),
      ).not.toThrow();
    }
    expect(() =>
      parseLogEntry(entry('handover.refused', { check: 'unreadable', sessionPr: null, paths: 0 })),
    ).not.toThrow();
    expect(() => parseLogEntry(entry('handover.refused', { check: 'other', sessionPr: 4, paths: 0 }))).toThrow();
    expect(() =>
      parseLogEntry(entry('handover.refused', { check: 'forbidden-path', sessionPr: 4, paths: ['.github/x'] })),
    ).toThrow();
  });

  it('session.review: a verdict exactly when posted', () => {
    const ok = { prNumber: 5, headSha: SHA };
    expect(() => parseLogEntry(entry('session.review', { ...ok, outcome: 'posted', verdict: 'pass' }))).not.toThrow();
    expect(() => parseLogEntry(entry('session.review', { ...ok, outcome: 'failed', verdict: null }))).not.toThrow();
    expect(() =>
      parseLogEntry(entry('session.review', { ...ok, outcome: 'attempts-exhausted', verdict: null })),
    ).not.toThrow();
    expect(() => parseLogEntry(entry('session.review', { ...ok, outcome: 'posted', verdict: null }))).toThrow();
    expect(() => parseLogEntry(entry('session.review', { ...ok, outcome: 'failed', verdict: 'fail' }))).toThrow();
    expect(() =>
      parseLogEntry(entry('session.review', { ...ok, headSha: 'main', outcome: 'failed', verdict: null })),
    ).toThrow();
  });
});

describe('needsYou (v0.2 §3.4)', () => {
  const base = { rows: [], briefsTotal: 0, openSessionPrs: 0, forgeUnavailable: false };
  const sessionPr = {
    kind: 'session-pr',
    id: 'session-pr:my-app:7',
    app: 'my-app',
    key: 'ASF-7',
    prNumber: 7,
    prUrl: 'https://github.com/o/my-app/pull/7',
    branch: 'session/ASF-7',
    title: 'My change',
    states: ['waiting_slot'],
    sharedFiles: [],
  };

  it('a v0.1 answer still parses (sessionLane, slot and reviewBrief are additive)', () => {
    expect(ACTIONS.needsYou.output.safeParse(base).success).toBe(true);
    expect(NeedsYouRowSchema.safeParse({ ...sessionPr, states: ['in_review'] }).success).toBe(true);
  });

  it('session rows gain waiting_slot, the slot and the brief', () => {
    expect(SESSION_ROW_STATES).toContain('waiting_slot');
    const row = {
      ...sessionPr,
      slot: { ahead: 1, max: 2 },
      reviewBrief: { verdict: 'concerns', url: sessionPr.prUrl },
    };
    expect(NeedsYouRowSchema.safeParse(row).success).toBe(true);
    expect(NeedsYouRowSchema.safeParse({ ...row, slot: { ahead: -1, max: 2 } }).success).toBe(false);
    expect(NeedsYouRowSchema.safeParse({ ...row, reviewBrief: { verdict: 'ok', url: sessionPr.prUrl } }).success).toBe(
      false,
    );
  });

  it('the session-review row is the reviewer’s row, with its brief and head', () => {
    const row = {
      kind: 'session-review',
      id: 'session-review:my-app:7',
      app: 'my-app',
      key: 'ASF-7',
      prNumber: 7,
      prUrl: sessionPr.prUrl,
      branch: 'session/ASF-7',
      title: 'My change',
      headSha: SHA,
      reviewBrief: { verdict: 'pass', url: sessionPr.prUrl },
    };
    expect(NeedsYouRowSchema.safeParse(row).success).toBe(true);
    expect(NeedsYouRowSchema.safeParse({ ...row, key: null }).success).toBe(false);
    const { reviewBrief: _omit, ...noBrief } = row;
    expect(NeedsYouRowSchema.safeParse(noBrief).success).toBe(false);
    expect(
      ACTIONS.needsYou.output.safeParse({
        ...base,
        rows: [row],
        sessionLane: [{ app: 'my-app', max: 2, held: 2, waiting: 1 }],
      }).success,
    ).toBe(true);
  });
});

describe('status (v0.2 §5)', () => {
  const run = {
    id: RUN,
    state: 'cancelled',
    waitKind: null,
    reason: 'killed',
    branch: 'factory/ASF-7-run',
    prNumber: 3,
    prUrl: 'https://github.com/o/my-app/pull/3',
    tier: null,
    fixSteps: 0,
    turns: 4,
    harnessVersion: '2.1.3',
    modelId: 'm',
    createdAt: '2026-12-01T00:00:00.000Z',
    elapsedMs: 10,
  };
  const item = {
    kind: 'item',
    item: {
      key: 'ASF-7',
      app: 'my-app',
      state: 'cancelled',
      reason: 'killed',
      title: 't',
      runState: 'cancelled',
      waitKind: null,
      tier: null,
      prNumber: 3,
      prUrl: run.prUrl,
      updatedAt: run.createdAt,
      route: 'direct',
      createdAt: run.createdAt,
    },
    brief: null,
    step: null,
    events: [],
    lastLogId: 0,
  };
  it('run gains headSha and startFrom; a v0.1 answer still parses', () => {
    expect(ACTIONS.status.output.safeParse({ ...item, run }).success).toBe(true);
    expect(ACTIONS.status.output.safeParse({ ...item, run: { ...run, headSha: SHA, startFrom: 'base' } }).success).toBe(
      true,
    );
    expect(
      ACTIONS.status.output.safeParse({ ...item, run: { ...run, headSha: null, startFrom: 'session-head' } }).success,
    ).toBe(true);
    expect(ACTIONS.status.output.safeParse({ ...item, run: { ...run, headSha: 'HEAD' } }).success).toBe(false);
  });
});

describe('refusal rules and the catalogue (v0.2 §5)', () => {
  it('one session-head rule per hand-over check, each a valid ApiError rule', () => {
    expect(Object.keys(SESSION_HEAD_REFUSAL_RULES).sort()).toEqual([...HANDOVER_CHECKS].sort());
    for (const rule of [...Object.values(SESSION_HEAD_REFUSAL_RULES), NO_ACCEPTED_BRIEF_RULE]) {
      expect(ApiErrorBodySchema.safeParse({ error: { code: 'refused', rule, message: 'refused' } }).success).toBe(true);
    }
    expect(SESSION_HEAD_REFUSAL_RULES['forbidden-path']).toBe('session-head-forbidden-path');
  });
  it('v0.2 added no action; v0.3 adds answer, onboard and takeover and puts retry on every door', () => {
    // v0.4 adds digest, v0.5 close, v0.8 replay, GH-115 part 3 adjust and cancel, the Inbox reads whoami and history.
    expect(ACTION_NAMES).toHaveLength(20);
    expect(doorHolds('slack', 'retry')).toBe(true);
    // The console door (2026-12-16) holds it too, with the person's sign-in.
    expect([...ACTIONS.retry.doors].sort()).toEqual(['cli', 'cli-https', 'console', 'mcp', 'slack']);
  });
  it('the review-slot status is a factory context, ignored by the check maths', () => {
    expect(REVIEW_SLOT_STATUS_CONTEXT).toBe('factory/review-slot');
    expect(isFactoryStatusContext(REVIEW_SLOT_STATUS_CONTEXT)).toBe(true);
    expect(isFactoryStatusContext(VERIFY_STATUS_CONTEXT)).toBe(true);
    expect(isFactoryStatusContext('ci/test')).toBe(false);
  });
});
