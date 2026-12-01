// Test world for the value module and the digest's v0.8 fields: a real FakeForge (git), a
// FakeTracker, a FakeClock, and an in-memory store holding only what these modules read and write
// (run-log rows, runs, items). Commits can be dated, so a test can place a merged change in a week.
import type { EffectiveConfig, LogEntryInput, OwnerActivity, Repo, Run, RunLogEntry, WorkItem } from '@asf/api';
import { commitFiles, git } from '@asf/seams';
import { FakeClock, FakeForge, FakeTracker } from '@asf/seams/fakes';
import type { ServiceContext } from '../../context.js';

export const OWNER = { login: 'owner', id: 1001 };
export const CONTROL: Repo = { owner: 'acme', name: 'factory' };
export const APP_REPO: Repo = { owner: 'acme', name: 'shop' };
export const APP = 'shop';

export function config(o: { apps?: string[]; plan?: 'seat' | 'api' } = {}): EffectiveConfig {
  const apps = o.apps ?? [APP];
  return {
    commit: 'c'.repeat(40),
    apps: Object.fromEntries(apps.map((a) => [a, { repo: a === APP ? APP_REPO : { owner: 'acme', name: a } }])),
    models: { provider: 'anthropic', plan: o.plan ?? 'seat', tiers: {} },
    policy: { name: 'local', apps: {}, areas: [], deny: [] },
  } as unknown as EffectiveConfig;
}

export interface World {
  ctx: ServiceContext;
  forge: FakeForge;
  tracker: FakeTracker;
  clock: FakeClock;
  rows: RunLogEntry[];
  runs: Run[];
  items: WorkItem[];
  activity: OwnerActivity[];
  /** Opaque ID → forge ID (`store.forgeIdOf`). */
  people: Map<string, number>;
  state: { config: EffectiveConfig | null };
  /** Adds a run-log row dated `at` (the store's clock). */
  row(r: Omit<RunLogEntry, 'id' | 'at' | 'decision' | 'reason' | 'actor' | 'stepId'> & Partial<RunLogEntry>, at: Date): void;
  /** Commits `files` on `repo`'s main with this committer time and message. */
  commitAt(repo: Repo, at: Date, message: string, files?: Record<string, string>): Promise<string>;
  cleanup(): Promise<void>;
}

export async function makeWorld(o: { now: string; config?: EffectiveConfig | null; codeowners?: string }): Promise<World> {
  const forge = new FakeForge({ owner: OWNER });
  await forge.addRepo(CONTROL, { '.factory/factory.yaml': 'x\n', CODEOWNERS: o.codeowners ?? `* @${OWNER.login}\n` });
  await forge.addRepo(APP_REPO, { 'README.md': '# shop\n' });
  const tracker = new FakeTracker();
  const clock = new FakeClock(o.now);
  const rows: RunLogEntry[] = [];
  const runs: Run[] = [];
  const items: WorkItem[] = [];
  const activity: OwnerActivity[] = [];
  const people = new Map<string, number>();
  const state = { config: o.config === undefined ? config() : o.config };
  let id = 0;
  const add = (e: LogEntryInput, at: Date) => {
    id += 1;
    rows.push({ ...e, id, at } as RunLogEntry);
    rows.sort((a, b) => a.at.getTime() - b.at.getTime() || a.id - b.id);
  };
  const store = {
    digestRows: async (i: { from: Date; to: Date; events?: readonly string[]; limit?: number }) =>
      rows
        .filter((r) => r.at >= i.from && r.at < i.to && (i.events === undefined || i.events.includes(r.event)))
        .slice(0, i.limit ?? 50_000),
    listLog: async (f: { workItemId?: string; runId?: string; limit?: number }) =>
      rows
        .filter(
          (r) =>
            (f.workItemId === undefined || r.workItemId === f.workItemId) &&
            (f.runId === undefined || r.runId === f.runId),
        )
        .slice(0, f.limit ?? 1000),
    appendLog: async (e: LogEntryInput) => {
      add(e, clock.now());
      return id;
    },
    getRun: async (rid: string) => runs.find((r) => r.id === rid) ?? null,
    getWorkItem: async (wid: string) => items.find((i) => i.id === wid) ?? null,
    listWorkItems: async (f: { states?: readonly string[]; app?: string }) =>
      items.filter((i) => (!f.states || f.states.includes(i.state)) && (!f.app || i.app === f.app)),
    budgetQueued: async () => [],
    ownerActivity: async (since: Date) => activity.filter((a) => a.at >= since),
    forgeIdOf: async (p: string) => people.get(p) ?? null,
  };
  const log = { info: () => {}, warn: () => {}, error: () => {} };
  const ctx = {
    store,
    forge,
    tracker,
    clock,
    log,
    config: { controlRepo: CONTROL, owner: OWNER },
    factory: { current: () => state.config },
    people: {
      levelOf: async () => ({ kind: 'non-member' }),
      authorize: async () => ({ ok: false, rule: 'level-unreadable' }),
      stepStart: async () => ({ go: false, why: 'level-unreadable' }),
    },
    budget: { view: () => null },
  } as unknown as ServiceContext;
  return {
    ctx,
    forge,
    tracker,
    clock,
    rows,
    runs,
    items,
    activity,
    people,
    state,
    row(r, at) {
      add(
        { stepId: null, decision: 'info', reason: null, actor: 'service', ...r } as unknown as LogEntryInput,
        at,
      );
    },
    async commitAt(repo, at, message, files = {}) {
      const origin = forge.originDir(repo);
      const parent = (await git(['rev-parse', 'refs/heads/main'], { gitDir: origin })).stdout.trim();
      const stamp = `${Math.floor(at.getTime() / 1000)} +0000`;
      const sha = await commitFiles(origin, {
        parent,
        files,
        message,
        env: { GIT_COMMITTER_DATE: stamp, GIT_AUTHOR_DATE: stamp },
      });
      await git(['update-ref', 'refs/heads/main', sha], { gitDir: origin });
      return sha;
    },
    cleanup: () => forge.cleanup(),
  };
}
