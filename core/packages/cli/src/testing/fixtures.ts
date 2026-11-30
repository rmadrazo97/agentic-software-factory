// Canned answers shaped by the catalogue (the stub server validates them again). Test code only.
import { type ActionOutput, type BriefView, briefSha256, type ConfigView, type DraftBrief } from '@asf/api';

export const RUN_ID = '0b0d7a52-4f7c-4e43-9a51-6f1d2c3b4a59';
export const BRIEF_ID = '7c1e5f0a-2b3d-4c5e-8f9a-0b1c2d3e4f50';
export const T0 = '2026-11-30T10:00:00.000Z';
export const LATER = '2026-12-07T10:00:00.000Z';

export const DRAFT: DraftBrief = {
  route: 'direct',
  title: 'Add a --json flag to the export command',
  intent: 'The export command prints a table.\nAdd a --json flag that prints the same rows as JSON.',
  acceptance: ['`export --json` prints valid JSON', 'Without the flag the output is unchanged'],
  questions: [],
};

export function briefView(over: Partial<BriefView> = {}, body: DraftBrief = DRAFT): BriefView {
  return {
    ...body,
    version: 1,
    status: 'draft',
    sha256: briefSha256(body),
    acceptable: true,
    expiresAt: LATER,
    ...over,
  };
}

type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;
type FactoryStatus = Extract<ActionOutput<'status'>, { kind: 'factory' }>;

export function itemStatus(over: {
  key?: string;
  state?: ItemStatus['item']['state'];
  brief?: BriefView | null;
  run?: ItemStatus['run'];
  step?: ItemStatus['step'];
  events?: ItemStatus['events'];
  lastLogId?: number;
  reason?: ItemStatus['item']['reason'];
}): ItemStatus {
  const brief = over.brief === undefined ? null : over.brief;
  return {
    kind: 'item',
    item: {
      key: over.key ?? 'ASF-1',
      app: 'my-app',
      state: over.state ?? 'created',
      reason: over.reason ?? null,
      title: brief ? brief.title : null,
      runState: over.run?.state ?? null,
      waitKind: over.run?.waitKind ?? null,
      tier: over.run?.tier ?? null,
      prNumber: over.run?.prNumber ?? null,
      prUrl: over.run?.prUrl ?? null,
      updatedAt: T0,
      route: brief ? brief.route : null,
      createdAt: T0,
    },
    brief,
    run: over.run ?? null,
    step: over.step ?? null,
    events: over.events ?? [],
    lastLogId: over.lastLogId ?? 0,
  };
}

export function run(over: Partial<NonNullable<ItemStatus['run']>> = {}): NonNullable<ItemStatus['run']> {
  return {
    id: RUN_ID,
    state: 'running',
    waitKind: null,
    reason: null,
    branch: 'factory/ASF-1-0b0d7a52',
    prNumber: null,
    prUrl: null,
    tier: null,
    fixSteps: 0,
    turns: 3,
    harnessVersion: '2.1.0',
    modelId: 'claude-sonnet-x',
    createdAt: T0,
    elapsedMs: 95_000,
    ...over,
  };
}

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

/** What the `config` action serves for `factory start`. */
export const SESSION_KIT_TEXT = 'Fixed session kit text.\n';
export const SESSION_MCP_URL = 'http://127.0.0.1:7462/mcp';

export function configView(over: Partial<ConfigView> = {}): ConfigView {
  return {
    controlRepo: { owner: 'owner', name: 'my-app' },
    owner: { login: 'owner', id: 101 },
    appliedCommit: 'a'.repeat(40),
    lastFailedCommit: null,
    problems: [],
    apps: [
      { name: 'my-app', repo: { owner: 'Owner', name: 'my-app' }, url: 'https://github.com/Owner/my-app' },
      { name: 'other', repo: { owner: 'owner', name: 'other' }, url: 'https://github.com/owner/other' },
    ],
    runner: {
      harnessType: 'claude-code',
      harnessVersion: '2.1.0',
      modelTier: 'tier/standard',
      modelId: 'claude-sonnet-x',
      maxTurns: 40,
      timeoutMinutes: 30,
    },
    lanes: { development: { maxOpenPRs: 3 }, attended: { maxOpenPRs: 2 } },
    dailyRunCap: 10,
    paused: false,
    session: { kitText: SESSION_KIT_TEXT, mcpUrl: SESSION_MCP_URL },
    ...over,
  };
}
