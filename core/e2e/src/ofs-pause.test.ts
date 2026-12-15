// plan-ofs WP7a (§7.4, §14.4 `ofs-pause`, §10 S21): operations as code and the emergency stop on an
// OFS install. The owner's control repo is the lock-less tree `factory init --no-lock` writes
// (`OfsGenerator`), applied by the real apply (`createAppliedConfig`) over a FakeForge into a real
// Postgres store. The run module's own handlers (`pause`, `kill`, `resume`) are called as the doors
// call them; its `EmergencyStops` pass opens, closes and reconciles the stop and resume pull requests.
// "Merged" is the owner's own merge on the forge, then an apply, then a pass (what the loop does).
//
// Stopping is instant and never depends on the forge; starting needs code: each test checks the
// effective pause the store's guarded claim reads (`getFactoryState().paused`, `Control.paused`,
// `Control.appKilled`).
import { type Actor, briefSha256, HostConfigSchema, type Repo, type Store } from '@asf/api';
import { ForgeError } from '@asf/seams';
import { FakeForge } from '@asf/seams/fakes';
import { createAppliedConfig, createRunModule, type RunModule, type ServiceContext } from '@asf/service';
import { spec } from '@asf/spec';
import { openStore } from '@asf/store';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { type Database, dropTemplates, freshDatabase, hasDatabase } from './support/db.js';
import { initAnswers, OfsGenerator } from './support/ofs-repo.js';
import { APP, OWNER } from './support/repo.js';

const OWNER_ACTOR: Actor = `owner:${OWNER.id}@cli`;
/** A Build-level person on the Slack door (ACTION_LEVELS: `pause` and `kill` are Build). */
const BUILD_ACTOR: Actor = 'person:0f8b7a52-0b7e-4c47-9d0e-3d4b8e5a6c71@slack';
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

interface Install {
  repo: Repo;
  store: Store;
  run: RunModule;
  handle(name: 'pause' | 'kill' | 'resume', input: unknown, actor?: Actor): Promise<unknown>;
  /** The loop: an apply, then a pass of the stops. */
  loop(): Promise<void>;
  /** The owner merges PR `n` by hand on the forge. */
  merge(n: number): Promise<void>;
  /** The forge is down for the service's own calls (the apply's reads stay up when `apply` is set). */
  down: { value: boolean };
  /** `closePR` fails while set (every other call works). */
  failClose: { value: boolean };
  /** The service's own forge calls, by name. */
  calls: string[];
  /** The next call of each named method fails once. */
  failNext: Set<string>;
  flag(): Promise<boolean>;
  paused(): Promise<boolean>;
  open(): Promise<{ number: number; title: string; headRef: string }[]>;
  ops(): Promise<Record<string, unknown>>;
}

/** An OFS install on a fresh control repo and database, applied once. */
async function install(): Promise<Install> {
  n += 1;
  const repo: Repo = { owner: OWNER.login, name: `factory-control-${n}` };
  await forge.addRepo(repo, { ...tree, '.github/CODEOWNERS': `* @${OWNER.login}\n` });
  const db = await freshDatabase(`ofs_pause_${n}`);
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
  const first = await applied.refresh();
  expect(first.problems).toEqual([]);
  expect(first.applied).toBe(true);

  const down = { value: false };
  const failClose = { value: false };
  const calls: string[] = [];
  const failNext = new Set<string>();
  // The service's own forge: every call throws while `down` (the apply above uses the real one).
  const serviceForge = new Proxy(forge, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver);
      if (typeof v !== 'function') return v;
      return (...args: unknown[]) => {
        calls.push(String(prop));
        if (down.value) throw new ForgeError('unavailable', 'forge unavailable');
        if (failClose.value && prop === 'closePR') throw new ForgeError('unavailable', 'close failed');
        if (failNext.delete(String(prop))) throw new ForgeError('unavailable', `${String(prop)} failed`);
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  const ctx = {
    store,
    forge: serviceForge,
    log: quiet,
    clock: { now: () => new Date(), sleep: async () => undefined },
    config: { controlRepo: repo, owner: OWNER, dailyRunCap: 1000 },
    factory: applied,
  } as unknown as ServiceContext;
  const run = createRunModule({ ctx: () => ctx, stops: { backoffMs: 0, maxBackoffMs: 0, intervalMs: 0 } });
  const handlers = new Map<string, Handler>();
  run.module.register(ctx, { handle: (name: string, fn: Handler) => handlers.set(name, fn) } as never);
  const caller = (actor: Actor) => ({ door: 'cli', owner: OWNER, actor });
  return {
    repo,
    store,
    run,
    down,
    failClose,
    calls,
    failNext,
    handle: async (name, input, actor = OWNER_ACTOR) => {
      const out = await (handlers.get(name) as Handler)(input, caller(actor));
      await run.stops.sync(); // the pass the handler kicked, finished
      return out;
    },
    loop: async () => {
      await applied.refresh();
      await run.stops.sync();
    },
    merge: async (num) => {
      const pr = await forge.getPR(repo, num);
      // The owner's review (the control repo's ruleset needs it: CODEOWNERS is the owner).
      forge.addReview(repo, num, { authorId: OWNER.id, state: 'approved', commitSha: pr.headSha });
      await forge.mergeByOwner(repo, num, pr.headSha, pr.title);
    },
    flag: async () => (await store.getFactoryState()).operations?.emergency === true,
    paused: () => run.control.paused(),
    open: async () =>
      (await forge.listOpenPRs(repo)).map((p) => ({ number: p.number, title: p.title, headRef: p.headRef })),
    ops: async () => {
      const head = await forge.readProtected(repo, ['.factory/factory.yaml']);
      const doc = parse(head.files.get('.factory/factory.yaml')?.toString('utf8') ?? '') as {
        'x-asf': { operations?: Record<string, unknown> };
      };
      return doc['x-asf'].operations ?? {};
    },
  };
}

describe.skipIf(!hasDatabase)('ofs-pause: operations as code and the emergency stop (plan-ofs §7.4)', () => {
  it('the happy path: pause → stop PR merged → applied → flag dropped → resume PR merged → running', async () => {
    const f = await install();
    expect(await f.paused()).toBe(false);
    expect(await f.handle('pause', {})).toEqual({ paused: true });
    // Stopped at once, by the flag; the stop PR is open.
    expect(await f.flag()).toBe(true);
    expect(await f.paused()).toBe(true);
    const [stop] = await f.open();
    expect(stop?.title).toBe('Factory operations: emergency stop');
    expect(stop?.headRef).toMatch(/^factory\/operations-stop-factory-/);
    // Merged and applied: the code holds the stop, so the flag is dropped (reconcile).
    await f.merge(stop?.number as number);
    await f.loop();
    expect(await f.ops()).toMatchObject({
      paused: true,
      pauseReason: expect.stringContaining('Emergency stop (owner)'),
    });
    expect(await f.flag()).toBe(false);
    expect(await f.paused()).toBe(true);
    expect(await f.store.getFactoryState()).toMatchObject({ pauseReason: 'code' });
    // resume: the code still says paused, so the answer says paused; a resume PR is opened.
    expect(await f.handle('resume', {})).toEqual({ paused: true });
    expect(await f.paused()).toBe(true);
    const [resume] = await f.open();
    expect(resume?.title).toBe('Factory operations: resume (factory and every app)');
    await f.merge(resume?.number as number);
    await f.loop();
    expect(await f.paused()).toBe(false);
    expect(await f.ops()).toMatchObject({ paused: false });
    expect(await f.store.getPausePrs?.()).toBeNull();
    expect(await f.open()).toEqual([]);
  }, 180_000);

  it('pause while the code already says paused: no PR, the flag dropped by reconcile; a later resume PR restarts runs', async () => {
    const f = await install();
    await f.handle('pause', {});
    await f.merge(((await f.open())[0] as { number: number }).number);
    await f.loop();
    expect(await f.flag()).toBe(false);
    // A second stop while the applied code holds it: no PR, and the flag goes at once.
    await f.handle('kill', { all: true });
    expect(await f.open()).toEqual([]);
    expect(await f.flag()).toBe(false);
    expect(await f.paused()).toBe(true);
    await f.handle('resume', {});
    const [resume] = await f.open();
    await f.merge(resume?.number as number);
    await f.loop();
    expect(await f.paused()).toBe(false);
  }, 180_000);

  it('an edited stop PR merged with paused: false leaves the factory stopped', async () => {
    const f = await install();
    await f.handle('pause', {});
    const [stop] = await f.open();
    const head = await forge.readProtected(f.repo, ['.factory/factory.yaml']);
    const doc = parse(head.files.get('.factory/factory.yaml')?.toString('utf8') ?? '');
    doc['x-asf'].operations = { ...(doc['x-asf'].operations ?? {}), paused: false };
    await forge.pushAs(f.repo, stop?.headRef as string, {
      authorId: OWNER.id,
      files: { '.factory/factory.yaml': stringify(doc) },
    });
    await f.merge(stop?.number as number);
    await f.loop();
    expect(await f.ops()).toMatchObject({ paused: false });
    expect(await f.flag()).toBe(true);
    expect(await f.paused()).toBe(true);
    // No stop PR is open any more: "emergency stop not in code".
    expect(f.run.stops.view().find((v) => v.scope.kind === 'factory')).toMatchObject({
      emergency: true,
      codePaused: false,
      notInCode: true,
    });
  }, 180_000);

  it('a stale resume PR merged after a new stop leaves the factory stopped', async () => {
    const f = await install();
    await f.handle('pause', {});
    await f.merge(((await f.open())[0] as { number: number }).number);
    await f.loop();
    await f.handle('resume', {});
    const [resume] = await f.open();
    // The owner merges the resume PR; before it applies, a new stop arrives.
    await f.merge(resume?.number as number);
    await f.handle('pause', {});
    expect(await f.flag()).toBe(true); // not reconciled: a resume that could still apply is out
    await f.loop(); // the resume applies: the code no longer holds the stop
    expect(await f.ops()).toMatchObject({ paused: false });
    expect(await f.paused()).toBe(true);
    expect(await f.flag()).toBe(true);
    // The stop goes back into code by a new stop PR.
    const [stop] = await f.open();
    expect(stop?.title).toBe('Factory operations: emergency stop');
  }, 180_000);

  it('a resume asked again after its PR merged keeps that PR on record: a new stop still holds', async () => {
    const f = await install();
    await f.handle('pause', {});
    await f.merge(((await f.open())[0] as { number: number }).number);
    await f.loop();
    await f.handle('resume', {});
    const [resume] = await f.open();
    await f.merge(resume?.number as number);
    await f.handle('resume', {}); // asked again before the merge applies
    await f.handle('pause', {});
    expect(await f.flag()).toBe(true);
    await f.loop();
    expect(await f.ops()).toMatchObject({ paused: false });
    expect(await f.paused()).toBe(true);
  }, 180_000);

  it('an app stop in the same pass as a factory resume closes the resume PR the pass just opened', async () => {
    const f = await install();
    await f.handle('pause', {});
    await f.merge(((await f.open())[0] as { number: number }).number);
    await f.loop();
    await f.handle('kill', { app: APP });
    await f.merge(((await f.open())[0] as { number: number }).number);
    await f.loop();
    // resume asked (not opened yet), and a new app kill, then one pass.
    await f.store.updatePausePrs?.(() => ({ factory: { resume: { pending: true } } }));
    await f.run.control.killApp(APP, OWNER_ACTOR);
    await f.run.stops.sync();
    // The resume PR the factory scope opened was withdrawn by the app's stop: none left open.
    expect(await f.open()).toEqual([]);
    expect(await f.run.control.appKilled(APP)).toBe(true);
  }, 180_000);

  it('a new stop closes an open resume PR', async () => {
    const f = await install();
    await f.handle('pause', {});
    await f.merge(((await f.open())[0] as { number: number }).number);
    await f.loop();
    await f.handle('resume', {});
    const [resume] = await f.open();
    await f.handle('pause', {});
    expect((await forge.getPR(f.repo, resume?.number as number)).state).toBe('closed');
    // The code still holds the stop and no resume can merge: the flag is dropped.
    expect(await f.flag()).toBe(false);
    expect(await f.paused()).toBe(true);
    expect(await f.open()).toEqual([]);
  }, 180_000);

  it('resume with only the flag set: running at once, the stop PR closed', async () => {
    const f = await install();
    await f.handle('pause', {});
    const [stop] = await f.open();
    expect(await f.handle('resume', {})).toEqual({ paused: false });
    expect(await f.paused()).toBe(false);
    expect((await forge.getPR(f.repo, stop?.number as number)).state).toBe('closed');
    expect(await f.open()).toEqual([]);
    expect(await f.store.getPausePrs?.()).toBeNull();
  }, 180_000);

  it('kill --app and resume --app: the app is stopped at once and in code; resume --app restarts only it', async () => {
    const f = await install();
    await f.handle('kill', { app: APP });
    expect(await f.run.control.appKilled(APP)).toBe(true);
    expect(await f.paused()).toBe(false);
    const [stop] = await f.open();
    expect(stop?.title).toBe(`Factory operations: emergency stop of app ${APP}`);
    await f.merge(stop?.number as number);
    await f.loop();
    expect(await f.ops()).toMatchObject({ pausedApps: [APP] });
    // The code holds it: the block row is lifted in the log, the app stays stopped by code.
    expect(f.run.control.killedApps.has(APP)).toBe(false);
    expect(await f.run.control.appKilled(APP)).toBe(true);
    await f.handle('resume', { app: APP });
    const [resume] = await f.open();
    expect(resume?.title).toBe(`Factory operations: resume of app ${APP}`);
    await f.merge(resume?.number as number);
    await f.loop();
    expect(await f.ops()).toMatchObject({ pausedApps: [] });
    expect(await f.run.control.appKilled(APP)).toBe(false);
  }, 180_000);

  it('resume with no app clears the factory and every app, in one resume PR', async () => {
    const f = await install();
    await f.handle('pause', {});
    await f.merge(((await f.open())[0] as { number: number }).number);
    await f.loop();
    await f.handle('kill', { app: APP });
    await f.merge(((await f.open())[0] as { number: number }).number);
    await f.loop();
    expect(await f.ops()).toMatchObject({ paused: true, pausedApps: [APP] });
    await f.handle('resume', {});
    const prs = await f.open();
    expect(prs.map((p) => p.title)).toEqual(['Factory operations: resume (factory and every app)']);
    await f.merge(prs[0]?.number as number);
    await f.loop();
    expect(await f.ops()).toMatchObject({ paused: false, pausedApps: [] });
    expect(await f.paused()).toBe(false);
    expect(await f.run.control.appKilled(APP)).toBe(false);
  }, 180_000);

  it('kill {key}: no flag, no PR', async () => {
    const f = await install();
    const { key } = await queuedItem(f.store, f.repo);
    const out = (await f.handle('kill', { key })) as { paused: boolean; cancelled: unknown[] };
    expect(out.paused).toBe(false);
    expect(out.cancelled).toHaveLength(1);
    expect(await f.flag()).toBe(false);
    expect(await f.open()).toEqual([]);
    expect(await f.store.getPausePrs?.()).toBeNull();
  }, 180_000);

  it('with the forge down the stop succeeds at once, and its PR is opened later', async () => {
    const f = await install();
    f.down.value = true;
    expect(await f.handle('pause', {})).toEqual({ paused: true });
    expect(await f.paused()).toBe(true);
    expect(f.run.stops.view().find((v) => v.scope.kind === 'factory')).toMatchObject({
      stopPrPending: true,
      notInCode: true,
    });
    f.down.value = false;
    expect(await f.open()).toEqual([]);
    await f.loop();
    expect((await f.open()).map((p) => p.title)).toEqual(['Factory operations: emergency stop']);
    expect(await f.paused()).toBe(true);
  }, 180_000);

  it('review of #208: pause → resume → pause, a resume recorded just before the reconcile keeps the flag', async () => {
    const f = await install();
    await f.handle('pause', {});
    await f.merge(((await f.open())[0] as { number: number }).number);
    await f.loop();
    await f.handle('resume', {});
    expect((await f.open()).map((p) => p.title)).toEqual(['Factory operations: resume (factory and every app)']);
    // The second stop's pass: a resume lands in pause_pr after the pass settled the scope and just
    // before it reconciles (a concurrent `resume`). The store's own check refuses the reconcile.
    const store = f.store as { reconcilePause?: Store['reconcilePause'] };
    const original = store.reconcilePause?.bind(f.store);
    let injected = false;
    const answers: boolean[] = [];
    let flagAfterRefusal: boolean | null = null;
    store.reconcilePause = async (i, actor) => {
      if (!injected) {
        injected = true;
        await f.store.updatePausePrs?.((cur) => ({ ...(cur as object), factory: { resume: { pending: true } } }));
        const r = await (original as NonNullable<Store['reconcilePause']>)(i, actor);
        answers.push(r);
        flagAfterRefusal = await f.flag();
        return r;
      }
      const r = await (original as NonNullable<Store['reconcilePause']>)(i, actor);
      answers.push(r);
      return r;
    };
    await f.handle('pause', {});
    await f.run.stops.sync();
    expect(injected).toBe(true);
    // Refused first; the next pass withdraws that resume (a new stop is in force), then reconciles.
    expect(answers).toEqual([false, true]);
    expect(flagAfterRefusal).toBe(true);
    expect(await f.flag()).toBe(false);
    expect(await f.paused()).toBe(true);
    expect(await f.open()).toEqual([]);
    expect(await f.store.getPausePrs?.()).toBeNull();
  }, 180_000);

  it('review of #208: a new stop closes an open resume PR found on the forge even with no record of it', async () => {
    const f = await install();
    await f.handle('pause', {});
    await f.merge(((await f.open())[0] as { number: number }).number);
    await f.loop();
    await f.handle('resume', {});
    const [resume] = await f.open();
    await f.store.updatePausePrs?.(() => null); // the record is lost
    await f.handle('pause', {});
    expect((await forge.getPR(f.repo, resume?.number as number)).state).toBe('closed');
    expect(await f.open()).toEqual([]);
    expect(await f.flag()).toBe(false);
    expect(await f.paused()).toBe(true);
  }, 180_000);

  it('review of #208: a branch of the stop PR’s name holding anything else is never opened', async () => {
    const f = await install();
    const head = await forge.defaultBranch(f.repo);
    const planted = `factory/operations-stop-factory-${head.sha.slice(0, 12)}`;
    await forge.pushAs(f.repo, planted, {
      authorId: OWNER.id,
      files: { '.github/CODEOWNERS': '* @someone-else\n' },
    });
    await f.handle('pause', {});
    const prs = await f.open();
    expect(prs.map((p) => p.headRef)).toEqual([`${planted}-r1`]);
    const pr = await forge.getPR(f.repo, (prs[0] as { number: number }).number);
    expect(pr.files).toEqual(['.factory/factory.yaml']);
  }, 180_000);

  it('review of #208: the branch a failed pass pushed (the very edit) is adopted under its own name', async () => {
    const f = await install();
    const head = await forge.defaultBranch(f.repo);
    f.failNext.add('openOrUpdatePR');
    // The first pass pushes the branch and fails to open the PR; the pass after it (kicked by the
    // handler) finds the branch, checks its tip is the very edit, and opens the PR on it.
    await f.handle('pause', {});
    await f.run.stops.sync();
    const name = `factory/operations-stop-factory-${head.sha.slice(0, 12)}`;
    expect(f.calls.filter((c) => c === 'openOrUpdatePR')).toHaveLength(2);
    expect(f.calls.filter((c) => c === 'push')).toHaveLength(1);
    expect((await f.open()).map((p) => p.headRef)).toEqual([name]);
  }, 180_000);

  it('review of #208: a stop PR whose close failed stays on record, with no comment, and is closed later', async () => {
    const f = await install();
    await f.handle('pause', {});
    const [stop] = await f.open();
    f.failClose.value = true;
    await f.handle('resume', {});
    expect(await f.paused()).toBe(false);
    expect((await forge.getPR(f.repo, stop?.number as number)).state).toBe('open');
    expect(f.calls).not.toContain('comment');
    expect(await f.store.getPausePrs?.()).toMatchObject({ factory: { stop: { number: stop?.number } } });
    f.failClose.value = false;
    await f.run.stops.sync();
    expect((await forge.getPR(f.repo, stop?.number as number)).state).toBe('closed');
    expect(f.calls).toContain('comment');
    expect(await f.store.getPausePrs?.()).toBeNull();
  }, 180_000);

  it('review of #208 (Q5): an app block named outside the DNS label pattern opens no PR and records nothing', async () => {
    const f = await install();
    await f.run.control.killApp('Bad_App', OWNER_ACTOR);
    await f.run.stops.sync();
    await f.run.stops.sync();
    expect(await f.run.control.appKilled('Bad_App')).toBe(true);
    expect(await f.open()).toEqual([]);
    expect(await f.store.getPausePrs?.()).toBeNull();
    expect(f.calls.filter((c) => c === 'openOrUpdatePR' || c === 'push')).toEqual([]);
  }, 180_000);

  it('a Build-level stop opens its PR (the service opens it as itself)', async () => {
    const f = await install();
    await f.handle('pause', {}, BUILD_ACTOR);
    expect(await f.paused()).toBe(true);
    expect((await f.open()).map((p) => p.title)).toEqual(['Factory operations: emergency stop']);
    expect((await forge.getPR(f.repo, ((await f.open())[0] as { number: number }).number)).authorId).toBe(forge.appId);
  }, 180_000);
});

/** A queued run of `APP` (a door's item with an accepted brief), for `kill {key}`. */
async function queuedItem(store: Store, repo: Repo): Promise<{ key: string }> {
  const key = `GH-${9000 + n}`;
  const requester = (await store.personId(OWNER.id)).id;
  const { ref } = await store.putItemRef({
    key,
    trackerId: `test-${key.toLowerCase()}`,
    app: APP,
    gated: false,
    eventKind: null,
    requester,
    requesterId: OWNER.id,
    actor: OWNER_ACTOR,
  });
  const body = {
    route: 'direct',
    title: 'Add a --json flag to export',
    intent: 'the export command prints JSON when --json is given.',
    acceptance: ['`export --json` prints valid JSON'],
    questions: [],
  };
  const draft = await store.insertDraftBrief({
    workItemId: ref.workItemId,
    body: body as never,
    sha256: briefSha256(body as never),
    expiresAt: new Date(Date.now() + 86_400_000),
    actor: 'service',
  });
  const head = await forge.defaultBranch(repo);
  await store.acceptBrief({
    briefId: draft.id,
    version: draft.version,
    sha256: draft.sha256,
    acceptedBy: OWNER.id,
    at: new Date(),
    run: {
      workItemId: ref.workItemId,
      app: APP,
      lane: 'development',
      agent: 'core:implementer',
      route: 'seat',
      spendNote: 'seat, uncounted',
      isolationDelivered: 'poc-vm',
      egressDelivered: 'open',
      harnessType: 'claude-code',
      harnessVersion: '2.1.7',
      modelTier: 'tier/coding-mid',
      modelId: 'model-test',
      factoryCommit: head.sha,
      appCommit: head.sha,
      branch: `factory/${key}-pending`,
      startClass: 'person-accepted',
    } as never,
    actor: OWNER_ACTOR,
  });
  return { key };
}
