// plan-ofs WP7b (§7.5, §7.1a, §7.4, §7.7): the optional `operations` action on an OFS install. The
// control repo is the lock-less tree `factory init --no-lock` writes, applied by the real apply over
// a FakeForge into a real Postgres store, with the run module's own `pause`, `kill` and `resume`
// handlers and its `EmergencyStops` pass (as e2e `ofs-pause`). Each answer is parsed by the action's
// own output schema, as the HTTP route and the MCP door check it.
import { type Actor, HostConfigSchema, OPTIONAL_ACTIONS, type OperationsView, type Repo, type Store } from '@asf/api';
import { ForgeError } from '@asf/seams';
import { FakeForge } from '@asf/seams/fakes';
import {
  createAppliedConfig,
  createRunModule,
  operationsServed,
  operationsView,
  type ServiceContext,
} from '@asf/service';
import { spec } from '@asf/spec';
import { openStore } from '@asf/store';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Database, dropTemplates, freshDatabase, hasDatabase } from './support/db.js';
import { initAnswers, OfsGenerator } from './support/ofs-repo.js';
import { APP, OWNER } from './support/repo.js';

const OWNER_ACTOR: Actor = `owner:${OWNER.id}@cli`;
const quiet = { info() {}, warn() {}, error() {} };
type Handler = (input: unknown, caller: unknown) => Promise<unknown>;

let gen: OfsGenerator;
let tree: Record<string, string>;
let forge: FakeForge;
let n = 0;
const dbs: Database[] = [];
const stores: Store[] = [];

beforeAll(async () => {
  gen = await OfsGenerator.create();
  const files = await gen.init(initAnswers());
  tree = Object.fromEntries([...files].map(([p, t]) => [`.factory/${p}`, t]));
  forge = new FakeForge({ owner: OWNER });
}, 180_000);

afterAll(async () => {
  for (const s of stores) await s.close();
  for (const d of dbs) await d.drop();
  await dropTemplates();
  await forge?.cleanup();
  await gen?.close();
});

async function install() {
  n += 1;
  const repo: Repo = { owner: OWNER.login, name: `factory-ops-${n}` };
  await forge.addRepo(repo, { ...tree, '.github/CODEOWNERS': `* @${OWNER.login}\n` });
  const db = await freshDatabase(`ofs_ops_${n}`);
  dbs.push(db);
  const store = await openStore({ databaseUrl: db.url, poolMax: 4 });
  stores.push(store);
  const host = HostConfigSchema.parse({
    controlRepo: `${repo.owner}/${repo.name}`,
    owner: OWNER,
    githubApp: { appId: 12, clientId: 'Iv1.abc123' },
    postgres: { url: db.url },
    vm: { sshTarget: 'asf-ctl@lima-asf', sshKeyPath: '/nonexistent/vm-key' },
    harnessBinaryPath: '/opt/asf/harness/2.1.7/claude',
    secrets: { GITHUB_APP_PRIVATE_KEY: { file: '/nonexistent/fake-app.pem', use: 'github-app' } },
  });
  const applied = createAppliedConfig({ controlRepo: repo, forge, spec, store, log: quiet, host: async () => host });
  expect((await applied.refresh()).applied).toBe(true);
  const down = { value: false };
  const serviceForge = new Proxy(forge, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver);
      if (typeof v !== 'function') return v;
      return (...args: unknown[]) => {
        if (down.value) throw new ForgeError('unavailable', 'forge unavailable');
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  const ctx = {
    store,
    forge: serviceForge,
    log: quiet,
    clock: { now: () => new Date(), sleep: async () => undefined },
    config: { controlRepo: repo, owner: OWNER, dailyRunCap: 1000, sessionPollSeconds: 60, run: { maxLiveSteps: 1 } },
    factory: applied,
  } as unknown as ServiceContext;
  const run = createRunModule({ ctx: () => ctx, stops: { backoffMs: 0, maxBackoffMs: 0, intervalMs: 0 } });
  const handlers = new Map<string, Handler>();
  run.module.register(ctx, { handle: (name: string, fn: Handler) => handlers.set(name, fn) } as never);
  const drift = { notices: [] as { check: 'app-installation' | 'rulesets-weaker'; app: string; reason: string }[] };
  const view = async (): Promise<OperationsView> =>
    OPTIONAL_ACTIONS.operations.output.parse(
      await operationsView({
        ctx,
        restartNeeded: () => applied.restartNeeded(),
        killedApps: () => run.control.killedAppList(),
        appDrift: () => ({ notices: drift.notices, checkedAt: '2026-12-15T10:00:00.000Z', failedAt: null }),
      }),
    );
  return {
    repo,
    applied,
    down,
    drift,
    view,
    handle: async (name: 'pause' | 'kill' | 'resume', input: unknown) => {
      const out = await (handlers.get(name) as Handler)(input, { door: 'cli', owner: OWNER, actor: OWNER_ACTOR });
      await run.stops.sync();
      return out;
    },
    /** Without the pass the handler kicked (the view must not depend on it). */
    handleOnly: async (name: 'pause', input: unknown) =>
      (handlers.get(name) as Handler)(input, { door: 'cli', owner: OWNER, actor: OWNER_ACTOR }),
    loop: async () => {
      await applied.refresh();
      await run.stops.sync();
    },
    merge: async (num: number) => {
      const pr = await forge.getPR(repo, num);
      forge.addReview(repo, num, { authorId: OWNER.id, state: 'approved', commitSha: pr.headSha });
      await forge.mergeByOwner(repo, num, pr.headSha, pr.title);
    },
    open: async () => (await forge.listOpenPRs(repo)).map((p) => ({ number: p.number, headRef: p.headRef })),
  };
}

const factoryScope = (v: OperationsView) => v.scopes.find((s) => s.scope.kind === 'factory');
const appScope = (v: OperationsView, app: string) =>
  v.scopes.find((s) => s.scope.kind === 'app' && s.scope.app === app);

describe.skipIf(!hasDatabase)('ofs-operations: the operations action (plan-ofs WP7b)', () => {
  it('served once the applied tree is OFS; a running install shows the defaults and no stop', async () => {
    const f = await install();
    expect(operationsServed(f.applied)).toBe(true);
    const v = await f.view();
    expect(v.appliedCommit).toMatch(/^[0-9a-f]{40}$/);
    expect(v.operations).toEqual({
      paused: false,
      pauseReason: '',
      pausedApps: [],
      // No `dailyRunCap` in code: the mode's default (local), not the host's legacy value.
      dailyRunCap: 10,
      liveSteps: 1,
      sessionPollSeconds: 60,
    });
    expect(v.scopes).toEqual([
      {
        scope: { kind: 'factory' },
        paused: false,
        emergency: false,
        codePaused: false,
        stopPr: null,
        resumePr: null,
        stopPrPending: false,
        notInCode: false,
      },
    ]);
    // No `startedWith` here: as a process started on service.yaml, the apply says it waits for a restart.
    expect(v.restartNeeded).toEqual(['host.yaml']);
    expect(v.drift).toEqual({ checkedAt: '2026-12-15T10:00:00.000Z', items: [] });
  }, 180_000);

  it('the stop as it goes: flag at once, its stop PR linked, then held by code, then a resume PR', async () => {
    const f = await install();
    // Read at call time: right after `pause`, before any pass, the flag shows and no PR is open yet.
    await f.handleOnly('pause', {});
    let v = await f.view();
    expect(factoryScope(v)).toMatchObject({ paused: true, emergency: true, stopPrPending: true, notInCode: true });
    expect(v.operations).toMatchObject({ paused: true, pauseReason: 'owner' });
    // The pass opens the stop PR: linked, and the stop is no longer "not in code".
    await f.loop();
    v = await f.view();
    const [stop] = await f.open();
    expect(factoryScope(v)).toMatchObject({
      emergency: true,
      codePaused: false,
      stopPr: {
        number: stop?.number,
        url: `https://github.com/${f.repo.owner}/${f.repo.name}/pull/${stop?.number}`,
        state: 'open',
      },
      stopPrPending: false,
      notInCode: false,
    });
    // Merged and applied: the code holds the stop; the flag is dropped.
    await f.merge(stop?.number as number);
    await f.loop();
    v = await f.view();
    expect(v.code).toMatchObject({ paused: true });
    expect(factoryScope(v)).toMatchObject({ paused: true, emergency: false, codePaused: true, notInCode: false });
    // Review of #213: the reason the code wrote, not the store's `code` marker.
    expect(v.operations).toMatchObject({
      paused: true,
      pauseReason: expect.stringContaining('Emergency stop (owner)'),
    });
    // resume: the code still holds it; the resume PR is recorded, then opened and linked.
    expect(await f.handle('resume', {})).toEqual({ paused: true });
    v = await f.view();
    const [resume] = await f.open();
    expect(factoryScope(v)?.resumePr).toEqual({
      number: resume?.number,
      url: `https://github.com/${f.repo.owner}/${f.repo.name}/pull/${resume?.number}`,
      state: 'open',
    });
    await f.merge(resume?.number as number);
    await f.loop();
    v = await f.view();
    expect(factoryScope(v)).toMatchObject({ paused: false, emergency: false, codePaused: false, resumePr: null });
    expect(v.operations.paused).toBe(false);
  }, 180_000);

  it('with the forge down: the stop holds, "stop PR pending" and "emergency stop not in code"', async () => {
    const f = await install();
    f.down.value = true;
    await f.handle('kill', { app: APP });
    const v = await f.view();
    expect(appScope(v, APP)).toMatchObject({
      paused: true,
      emergency: true,
      codePaused: false,
      stopPr: null,
      stopPrPending: true,
      notInCode: true,
    });
    expect(v.operations.pausedApps).toEqual([APP]);
    f.down.value = false;
    await f.loop();
    expect(appScope(await f.view(), APP)).toMatchObject({ stopPrPending: false, notInCode: false });
  }, 180_000);

  it('drift: a real codeowners refusal blocks (the last valid config stays); app notices are notices', async () => {
    const f = await install();
    // The owner pushes a CODEOWNERS with another rule: apply refuses it (§7.8) and keeps the last config.
    await forge.pushAs(f.repo, 'main', {
      authorId: OWNER.id,
      files: { '.github/CODEOWNERS': `* @${OWNER.login}\n/docs @someone-else\n` },
      message: 'codeowners',
    });
    const r = await f.applied.refresh();
    expect(r.applied).toBe(false);
    f.drift.notices = [{ check: 'app-installation', app: APP, reason: 'the App is not installed on the repository' }];
    const v = await f.view();
    expect(v.drift.items).toEqual([
      expect.objectContaining({ check: 'codeowners', level: 'blocks' }),
      { check: 'app-installation', level: 'notice', app: APP, reason: 'the App is not installed on the repository' },
    ]);
    expect(v.drift.items[0]?.reason).toBe(r.problems[0]?.message);
  }, 180_000);
});
