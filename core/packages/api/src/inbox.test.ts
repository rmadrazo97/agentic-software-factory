// Inbox reads: `whoami`, `history`, and the needs-you rows a list needs to act on.
import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  actionInputSchema,
  CONSOLE_ACTIONS,
  DigestViewSchema,
  HISTORY_LIMIT_MAX,
  HistoryRowSchema,
  MCP_SESSION_ACTION_NAMES,
  NeedsYouRowSchema,
  OpenItemRowSchema,
} from './actions.js';

const RUN = '7b0e7a40-9f3c-4b8e-8e57-1f2a3b4c5d6e';
const AT = '2026-12-17T10:00:00.000Z';

describe('Inbox reads (catalogue)', () => {
  it('whoami and history are reads on every door and the console, with an MCP tool, off /session', () => {
    for (const n of ['whoami', 'history'] as const) {
      expect([...ACTIONS[n].doors].sort(), n).toEqual(['cli', 'cli-https', 'console', 'mcp', 'slack']);
      expect(ACTIONS[n].mutates, n).toBe(false);
      expect(ACTIONS[n].mcpTool, n).toBe(n);
      expect(CONSOLE_ACTIONS, n).toContain(n);
      expect(MCP_SESSION_ACTION_NAMES, n).not.toContain(n);
    }
    expect(ACTIONS.whoami.path).toBe('/v1/whoami');
    expect(ACTIONS.history.path).toBe('/v1/history');
  });

  it('whoami takes signedInAt on the console only', () => {
    const at = { signedInAt: AT };
    expect(actionInputSchema('whoami', 'console').safeParse(at).success).toBe(true);
    for (const door of ['cli', 'mcp', 'slack'] as const) {
      expect(actionInputSchema('whoami', door).safeParse(at).success, door).toBe(false);
      expect(actionInputSchema('whoami', door).safeParse({}).success, door).toBe(true);
    }
    const out = ACTIONS.whoami.output;
    const nobody = {
      login: null,
      level: 'ship',
      owner: false,
      canDecide: false,
      canAct: false,
      decisionDoors: ['cli'],
    };
    expect(out.safeParse(nobody).success).toBe(true);
    expect(out.safeParse({ ...nobody, level: 'admin' }).success).toBe(false);
    expect(out.safeParse({ ...nobody, signInFreshUntil: AT }).success).toBe(true);
  });

  it('history: states, a cursor and a limit of at most 100', () => {
    const input = ACTIONS.history.input;
    expect(input.safeParse({}).success).toBe(true);
    expect(input.safeParse({ states: ['merged', 'taken-back', 'cancelled', 'expired', 'failed'] }).success).toBe(true);
    expect(input.safeParse({ states: ['running'] }).success).toBe(false);
    expect(input.safeParse({ states: [] }).success).toBe(false);
    expect(input.safeParse({ limit: HISTORY_LIMIT_MAX }).success).toBe(true);
    expect(input.safeParse({ limit: HISTORY_LIMIT_MAX + 1 }).success).toBe(false);
    expect(input.safeParse({ before: `1797502498448983_${RUN}` }).success).toBe(true);
    expect(input.safeParse({ before: 'drop table' }).success).toBe(false);
    // Past 16 digits the number may not fit Postgres' bigint: refused here, never a 500.
    expect(input.safeParse({ before: `9999999999999999_${RUN}` }).success).toBe(true);
    expect(input.safeParse({ before: `99999999999999999999_${RUN}` }).success).toBe(false);
    expect(input.safeParse({ before: `9223372036854775807_${RUN}` }).success).toBe(false);
    const row = {
      key: 'ASF-2',
      app: 'web',
      title: null,
      state: 'expired',
      reason: 'expired',
      actor: 'service',
      at: AT,
      prUrl: null,
    };
    expect(ACTIONS.history.output.safeParse({ items: [row], next: null }).success).toBe(true);
    expect(ACTIONS.history.output.safeParse({ items: [{ ...row, state: 'running' }], next: null }).success).toBe(false);
  });
});

describe('Inbox reads (run, origin and reported cost on rows)', () => {
  const HISTORY = {
    key: 'ASF-2',
    app: 'web',
    title: null,
    state: 'merged',
    reason: null,
    actor: 'service',
    at: AT,
    prUrl: null,
  };
  const OPEN = {
    key: 'ASF-3',
    app: 'web',
    state: 'running',
    reason: null,
    title: null,
    runState: 'running',
    waitKind: null,
    tier: null,
    prNumber: null,
    prUrl: null,
    updatedAt: AT,
  };

  it("an older service's rows still parse; a new one keeps the fields", () => {
    expect(HistoryRowSchema.parse(HISTORY)).toEqual(HISTORY);
    expect(OpenItemRowSchema.parse(OPEN)).toEqual(OPEN);
    for (const extra of [
      { runId: RUN, origin: 'agent', reportedCostUsd: 1.25 },
      { runId: null, origin: 'person', reportedCostUsd: null },
      { runId: RUN, origin: 'person', reportedCostUsd: 0 },
    ]) {
      expect(HistoryRowSchema.parse({ ...HISTORY, ...extra })).toEqual({ ...HISTORY, ...extra });
    }
    expect(OpenItemRowSchema.parse({ ...OPEN, reportedCostUsd: 0.5 })).toEqual({ ...OPEN, reportedCostUsd: 0.5 });
    expect(OpenItemRowSchema.parse({ ...OPEN, reportedCostUsd: null })).toEqual({ ...OPEN, reportedCostUsd: null });
  });

  it.each([
    ['a negative cost', { reportedCostUsd: -0.01 }],
    ['a cost as text', { reportedCostUsd: '1.00' }],
    ['a run id that is not a UUID', { runId: 'run-1' }],
    ['an unknown origin', { origin: 'bot' }],
  ])('history refuses %s', (_label, extra) => {
    expect(HistoryRowSchema.safeParse({ ...HISTORY, ...extra }).success).toBe(false);
  });

  it('status refuses a negative cost', () => {
    expect(OpenItemRowSchema.safeParse({ ...OPEN, reportedCostUsd: -1 }).success).toBe(false);
  });
});

describe('Inbox reads (needs-you rows)', () => {
  const base = { key: 'ASF-7', app: 'web', runId: RUN, title: 'Add dark mode', expiresAt: AT };

  it('a blocked row: the blocker kind, its reason optional (never on Slack), and the expiry', () => {
    const row = { kind: 'blocked', id: `blocked:${RUN}`, ...base, blocker: { kind: 'missing-access' } };
    expect(NeedsYouRowSchema.safeParse(row).success).toBe(true);
    expect(NeedsYouRowSchema.safeParse({ ...row, blocker: { kind: 'other', reason: 'no token' } }).success).toBe(true);
    expect(NeedsYouRowSchema.safeParse({ ...row, blocker: { kind: 'tired' } }).success).toBe(false);
    const { expiresAt: _, ...noExpiry } = row;
    expect(NeedsYouRowSchema.safeParse(noExpiry).success).toBe(false);
  });

  it('a level-wait row: the level needed and the expiry', () => {
    const row = { kind: 'level-wait', id: `level-wait:${RUN}`, ...base, levelNeeded: 'build' };
    expect(NeedsYouRowSchema.safeParse(row).success).toBe(true);
    expect(NeedsYouRowSchema.safeParse({ ...row, levelNeeded: 'owner' }).success).toBe(false);
  });

  it('a question row may carry the title; existing rows parse unchanged', () => {
    const q = {
      kind: 'question',
      id: `question:${RUN}:2`,
      key: 'ASF-7',
      app: 'web',
      runId: RUN,
      count: 2,
      expiresAt: AT,
    };
    expect(NeedsYouRowSchema.safeParse(q).success).toBe(true);
    expect(NeedsYouRowSchema.safeParse({ ...q, title: 'Add dark mode' }).success).toBe(true);
  });

  it('the digest counts the new kinds by key, app, kind and age', () => {
    const kind = DigestViewSchema.shape.needsYou.element.shape.kind;
    expect(kind.safeParse('blocked').success).toBe(true);
    expect(kind.safeParse('level-wait').success).toBe(true);
  });
});
