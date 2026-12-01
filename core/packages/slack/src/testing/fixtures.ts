// Canned answers shaped by the catalogue (the stub validates them again). Test code only.
import type { ActionOutput, BriefView, ConfigView, DigestView, NeedsYouRow, OpenItemRow } from '@asf/api';
import { createLogger, type DoorLogger } from '../log.js';

export const RUN_ID = '0b0d7a52-4f7c-4e43-9a51-6f1d2c3b4a59';
export const T0 = '2026-11-30T10:00:00.000Z';
export const LATER = '2026-12-14T10:00:00.000Z';
export const PR_URL = 'https://github.com/owner/my-app/pull/12';

type FactoryStatus = Extract<ActionOutput<'status'>, { kind: 'factory' }>;
type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;

export function factoryStatus(over: Partial<FactoryStatus> = {}): FactoryStatus {
  const ok = { status: 'ok' as const };
  return {
    kind: 'factory',
    health: {
      postgres: ok,
      vm: ok,
      harnessPin: { status: 'ok', pinned: '2.1.0', found: '2.1.0' },
      config: { status: 'ok', appliedCommit: 'a'.repeat(40), lastFailedCommit: null },
      ciCheck: [{ status: 'ok', app: 'my-app', failures: [] }],
      extraUsageOffConfirmedAt: '2026-11-29',
    },
    paused: false,
    pauseReason: null,
    dailyRuns: { used: 2, cap: 10 },
    liveStep: null,
    items: [],
    ...over,
  };
}

export function openItem(over: Partial<OpenItemRow> = {}): OpenItemRow {
  return {
    key: 'ASF-1',
    app: 'my-app',
    state: 'created',
    reason: null,
    title: null,
    runState: null,
    waitKind: null,
    tier: null,
    prNumber: null,
    prUrl: null,
    updatedAt: T0,
    ...over,
  };
}

export function briefView(over: Partial<BriefView> = {}): BriefView {
  return {
    route: 'direct',
    title: 'Add a --json flag to the export command',
    intent: 'SECRET-INTENT: the export command prints a table.',
    acceptance: ['SECRET-CRITERION one', 'SECRET-CRITERION two'],
    questions: [],
    version: 1,
    status: 'draft',
    sha256: 'b'.repeat(64),
    acceptable: true,
    expiresAt: LATER,
    ...over,
  };
}

export function itemStatus(
  over: Partial<Omit<ItemStatus, 'item'>> & { item?: Partial<ItemStatus['item']> } = {},
): ItemStatus {
  const { item, ...rest } = over;
  return {
    kind: 'item',
    item: { ...openItem(), route: null, createdAt: T0, ...item },
    brief: null,
    run: null,
    step: null,
    events: [],
    lastLogId: 0,
    ...rest,
  };
}

export function briefRow(
  over: Partial<Extract<NeedsYouRow, { kind: 'brief' }>> = {},
): Extract<NeedsYouRow, { kind: 'brief' }> {
  return {
    kind: 'brief',
    id: `brief:${over.key ?? 'ASF-1'}:${over.version ?? 1}`,
    key: 'ASF-1',
    app: 'my-app',
    title: 'Add a --json flag to the export command',
    route: 'direct',
    acceptable: true,
    version: 1,
    acceptanceCount: 2,
    questionCount: 0,
    expiresAt: LATER,
    ...over,
  };
}

export function runPrRow(
  over: Partial<Extract<NeedsYouRow, { kind: 'run-pr' }>> = {},
): Extract<NeedsYouRow, { kind: 'run-pr' }> {
  return {
    kind: 'run-pr',
    id: `run-pr:${RUN_ID}:full-review`,
    key: 'ASF-1',
    app: 'my-app',
    runId: RUN_ID,
    title: 'Add a --json flag to the export command',
    prNumber: 12,
    prUrl: PR_URL,
    tier: 'full-review',
    tierReasons: [],
    state: 'waiting',
    waitKind: 'review',
    ...over,
  };
}

export function sessionPrRow(
  over: Partial<Extract<NeedsYouRow, { kind: 'session-pr' }>> = {},
): Extract<NeedsYouRow, { kind: 'session-pr' }> {
  return {
    kind: 'session-pr',
    id: 'session-pr:my-app:7',
    app: 'my-app',
    key: 'ASF-2',
    prNumber: 7,
    prUrl: 'https://github.com/owner/my-app/pull/7',
    branch: 'session/ASF-2',
    title: 'My own change',
    states: ['in_review'],
    sharedFiles: [{ path: 'src/secret-path.ts', prNumbers: [12] }],
    ...over,
  };
}

export const SESSION_HEAD = 'c'.repeat(40);

/** The reviewer's row (v0.2): a slotted session pull request with a posted review brief. */
export function sessionReviewRow(
  over: Partial<Extract<NeedsYouRow, { kind: 'session-review' }>> = {},
): Extract<NeedsYouRow, { kind: 'session-review' }> {
  return {
    kind: 'session-review',
    id: 'session-review:my-app:7',
    app: 'my-app',
    key: 'ASF-2',
    prNumber: 7,
    prUrl: 'https://github.com/owner/my-app/pull/7',
    branch: 'session/ASF-2',
    title: 'My own change',
    headSha: SESSION_HEAD,
    reviewBrief: { verdict: 'concerns', url: 'https://github.com/owner/my-app/pull/7#issuecomment-1' },
    ...over,
  };
}

export function needsYou(rows: NeedsYouRow[] = [], over: Partial<ActionOutput<'needsYou'>> = {}) {
  return {
    rows,
    briefsTotal: rows.filter((r) => r.kind === 'brief').length,
    openSessionPrs: rows.filter((r) => r.kind === 'session-pr').length,
    forgeUnavailable: false,
    ...over,
  } satisfies ActionOutput<'needsYou'>;
}

/**
 * A digest of week 2026-W49 shaped like scenario (aq): five merged changes, one limit failure and
 * four items waiting (three rows and "1 more"), `unverified: 0`, a small export backlog.
 */
export function digestView(over: Partial<DigestView> = {}): DigestView {
  return {
    window: {
      week: '2026-W49',
      start: '2026-11-30T00:00:00.000Z',
      end: '2026-12-07T00:00:00.000Z',
      weeks: 4,
      countsOnly: false,
      early: true,
    },
    heartbeat: [
      { n: 1, label: 'changes released', value: 5, count: 5, note: 'merged, not released' },
      { n: 2, label: 'lead time, median', value: 18.25, count: 5, note: 'merged, not released' },
      { n: 3, label: 'change fail rate', value: 0, count: 5, note: 'reverts only' },
      { n: 5, label: 'merge rate', value: 5 / 6, count: 6 },
      {
        n: 6,
        label: 'model cost per accepted change',
        value: 1.2,
        count: 7,
        note: 'harness-reported, at list price, not a bill',
      },
      { n: 8, label: 'health-gate trips', value: null, count: 0, note: 'not measured' },
    ],
    needsYou: [
      { key: 'ASF-12', app: 'my-app', kind: 'brief', ageDays: 0 },
      { key: 'ASF-9', app: 'my-app', kind: 'failed-run', ageDays: 1 },
      { key: null, app: 'my-app', kind: 'session-branch', ageDays: 3 },
    ],
    needsYouMore: 1,
    limitFailures: [{ key: 'ASF-9', app: 'my-app', branch: 'asf/ASF-9' }],
    refusals: [
      { check: 'forbidden-path', count: 2 },
      { check: 'door-auth', count: 1 },
    ],
    unverified: 0,
    export: { on: true, backlog: 3, oldestAgeSeconds: 125 },
    ...over,
  };
}

export function configView(apps: string[] = ['my-app']): ConfigView {
  return {
    controlRepo: { owner: 'owner', name: 'my-app' },
    owner: { login: 'owner', id: 101 },
    appliedCommit: 'a'.repeat(40),
    lastFailedCommit: null,
    problems: [],
    apps: apps.map((name) => ({
      name,
      repo: { owner: 'owner', name },
      url: `https://github.com/owner/${name}`,
    })),
    runner: null,
    lanes: null,
    dailyRunCap: 10,
    paused: false,
    session: { kitText: 'kit', mcpUrl: 'http://127.0.0.1:7462/mcp' },
  };
}

/** A logger that keeps every line it was given (after masking), for "no token in any log" checks. */
export function memoryLogger(): DoorLogger & { lines: string[] } {
  const lines: string[] = [];
  return Object.assign(
    createLogger((level, line) => {
      lines.push(`${level} ${line}`);
    }),
    { lines },
  );
}

/** A logger that keeps the raw lines, before masking: proves the door never builds a line with a token. */
export function rawLogger(): DoorLogger & { lines: string[] } {
  const lines: string[] = [];
  return {
    lines,
    info: (l) => lines.push(`info ${l}`),
    warn: (l) => lines.push(`warn ${l}`),
    error: (l) => lines.push(`error ${l}`),
  };
}
