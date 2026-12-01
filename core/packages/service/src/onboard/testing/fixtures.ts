// Test support for `onboard/` and `program/` (V3-14): an applied config, an onboard report, a
// recording logger, a run and an item as the store returns them, and one database per test file
// (DATABASE_URL, as the review tests). Cross-module calls are stubbed (plan-v0.3 §8, wave B).
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import type { EffectiveConfig, OnboardReport, Repo, Run, Store, WorkItem } from '@asf/api';
import { migrate, openStore } from '@asf/store';
import type { ServiceLogger } from '../../context.js';

export const OWNER = { login: 'owner', id: 1001 } as const;
export const RUN_ID = '00000000-0000-4000-8000-000000000001';
export const ITEM_ID = '00000000-0000-4000-8000-000000000002';
export const BRIEF_ID = '00000000-0000-4000-8000-000000000003';
export const TEXT_ID = '00000000-0000-4000-8000-000000000004';

export function appliedConfig(control: Repo, apps: Record<string, Repo> = {}): EffectiveConfig {
  return {
    commit: 'a'.repeat(40),
    runner: {
      harness: { type: 'claude-code', version: '2.1.3' },
      model: 'tier/coding-mid',
      maxTurns: 60,
      timeoutMinutes: 45,
    },
    lane: {
      name: 'development',
      triggers: ['request'],
      agent: 'core:implementer',
      intake: 'core:triage',
      maxOpenPRs: 2,
    },
    attended: null,
    apps: Object.fromEntries(Object.entries({ core: control, ...apps }).map(([k, repo]) => [k, { repo }])),
    policy: {
      name: 'local',
      apps: Object.fromEntries(Object.keys({ core: control, ...apps }).map((k) => [k, { triggers: ['request'] }])),
      areas: [],
      approveMerge: null,
      ceilings: { maxTurns: 40, timeoutMinutes: 60, maxOpenPRs: 2, models: ['tier/coding-mid'] },
      deny: [],
      history: 'aggregates',
    },
    models: { provider: 'anthropic', plan: 'seat', tiers: { 'tier/coding-mid': 'model-x' } },
  };
}

export function report(over: Partial<OnboardReport> = {}): OnboardReport {
  return {
    level: 2,
    commands: [
      { kind: 'build', command: 'pnpm build' },
      { kind: 'test', command: 'pnpm test' },
    ],
    baseline: { build: true, failing: 0, flaky: 1 },
    secretFindings: 0,
    gaps: ['no CODEOWNERS file'],
    agentsMd: ['AGENTS.md'],
    ...over,
  };
}

export interface LogLine {
  level: 'info' | 'warn' | 'error';
  event: string;
  fields?: Record<string, string | number | boolean | null>;
}

export function recordingLog(): ServiceLogger & { lines: LogLine[] } {
  const lines: LogLine[] = [];
  return {
    lines,
    info: (event, fields) => lines.push({ level: 'info', event, fields }),
    warn: (event, fields) => lines.push({ level: 'warn', event, fields }),
    error: (event, fields) => lines.push({ level: 'error', event, fields }),
  };
}

export function workItem(over: Partial<WorkItem> = {}): WorkItem {
  return {
    id: ITEM_ID,
    key: 'ASF-7',
    app: 'shop',
    requesterId: OWNER.id,
    requesterLogin: OWNER.login,
    state: 'running',
    route: 'onboard',
    requestTextId: TEXT_ID,
    reason: null,
    parentId: null,
    createdAt: new Date('2026-12-01T09:00:00Z'),
    updatedAt: new Date('2026-12-01T09:00:00Z'),
    ...over,
  };
}

export function run(over: Partial<Run> = {}): Run {
  return {
    id: RUN_ID,
    workItemId: ITEM_ID,
    briefId: BRIEF_ID,
    app: 'shop',
    lane: 'development',
    agent: 'core:implementer',
    trigger: 'request',
    state: 'running',
    waitKind: null,
    reason: null,
    route: 'seat',
    spendNote: 'seat, uncounted',
    isolationDelivered: 'poc-vm',
    egressDelivered: 'open',
    harnessType: 'claude-code',
    harnessVersion: '2.1.3',
    modelTier: 'tier/coding-mid',
    modelId: 'model-x',
    factoryCommit: 'a'.repeat(40),
    appCommit: 'b'.repeat(40),
    branch: `factory/ASF-7-${RUN_ID}`,
    headSha: null,
    prNumber: null,
    tier: null,
    fixSteps: 0,
    turns: 0,
    wallMs: 0,
    claimedBy: null,
    claimedAt: null,
    expiresAt: null,
    attempts: 0,
    questionTextId: null,
    answerTextId: null,
    controlPrNumber: null,
    specsTextId: null,
    createdAt: new Date('2026-12-01T09:00:00Z'),
    ...over,
  };
}

// ---- one database per test file (dev-pg) ----

const exec = promisify(execFile);
export const baseUrl = process.env.DATABASE_URL;
if (!baseUrl && process.env.CI) throw new Error('DATABASE_URL must be set in CI');

function urlFor(database: string): string {
  const url = new URL(baseUrl ?? '');
  url.pathname = `/${database}`;
  return url.toString();
}

async function psql(sql: string, database = 'postgres'): Promise<void> {
  await exec('psql', [urlFor(database), '-v', 'ON_ERROR_STOP=1', '-qc', sql]);
}

export interface TestDb {
  store: Store;
  drop(): Promise<void>;
}

export async function freshDatabase(tag: string): Promise<TestDb> {
  const name = `asf_v314_${tag}_${randomBytes(5).toString('hex')}`;
  await psql(`CREATE DATABASE ${name}`);
  const url = urlFor(name);
  await migrate({ databaseUrl: url });
  const store = await openStore({ databaseUrl: url, poolMax: 4 });
  return {
    store,
    async drop() {
      await store.close().catch(() => undefined);
      await psql(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    },
  };
}
