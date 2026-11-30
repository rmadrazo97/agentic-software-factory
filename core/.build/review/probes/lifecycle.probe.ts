import pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import {
  hasDatabase,
  makeWorld,
  queuedRun,
  type World,
} from '/home/user/agentic-software-factory/core/packages/service/src/run/testing/env.ts';

describe.skipIf(!hasDatabase)('review probes', () => {
  let w: World | null = null;
  afterEach(async () => {
    await w?.close();
    w = null;
  });

  async function sql(tag: string, q: string, params: unknown[] = []): Promise<void> {
    const base = new URL(process.env.DATABASE_URL ?? '');
    const admin = new pg.Client({ connectionString: base.toString().replace(/\/[^/?]*(\?|$)/, '/postgres$1') });
    await admin.connect();
    const r = await admin.query("SELECT datname FROM pg_database WHERE datname LIKE $1 ORDER BY oid DESC LIMIT 1", [`asf_wp12_${tag}_%`]);
    await admin.end();
    base.pathname = `/${r.rows[0].datname}`;
    const c = new pg.Client({ connectionString: base.toString() });
    await c.connect();
    await c.query(q, params);
    await c.end();
  }

  it('P1 head-of-line: one queued run with a stale model id blocks every newer run', async () => {
    w = await makeWorld('p1');
    const a = await queuedRun(w);
    const b = await queuedRun(w);
    await sql('p1', "UPDATE runs SET model_id = 'claude-model-old' WHERE id = $1", [a.run.id]);
    await w.run.worker.tick();
    const rows = (await w.store.listLog({})).filter((e) => e.event === 'run.start_refused');
    console.log('P1 refusals', JSON.stringify(rows.map((r) => [r.runId === a.run.id ? 'A' : 'B', r.data])));
    console.log('P1 B state', (await w.store.getRun(b.run.id))?.state);
    expect((await w.store.getRun(b.run.id))?.state).not.toBe('queued');
  }, 60_000);

  it('P2 maxOpenPRs counts per app, not per lane', async () => {
    w = await makeWorld('p2');
    const cfg = w.applied.config!;
    w.applied.config = {
      ...cfg,
      lane: { ...cfg.lane, maxOpenPRs: 1 },
      apps: { ...cfg.apps, 'other-app': { repo: w.repo } },
      policy: { ...cfg.policy, apps: { ...cfg.policy.apps, 'other-app': { triggers: ['request'] } } },
    };
    const a = await queuedRun(w);
    await w.run.worker.tick();
    expect((await w.store.getRun(a.run.id))?.state).toBe('waiting');
    const b = await queuedRun(w);
    await sql('p2', "UPDATE work_items SET app = 'other-app' WHERE id = $1", [b.item.id]);
    await sql('p2', "UPDATE runs SET app = 'other-app' WHERE id = $1", [b.run.id]);
    await w.run.worker.tick();
    const bRun = await w.store.getRun(b.run.id);
    console.log('P2 lane max 1, A open PR on my-app; B on other-app:', bRun?.state, bRun?.prNumber);
    expect(bRun?.state).toBe('queued');
  }, 60_000);

  it('P3 pause during the start checks does not stop the build step', async () => {
    w = await makeWorld('p3');
    const world = w;
    const a = await queuedRun(w);
    const orig = w.gates.ciCheck.bind(w.gates);
    w.gates.ciCheck = async (app: string) => {
      // The owner pauses (HTTP, concurrent with the loop) while the forge answers the CI check.
      await world.http.call('pause', {});
      return orig(app);
    };
    await w.run.worker.tick();
    const st = await w.store.getFactoryState();
    const run = await w.store.getRun(a.run.id);
    const steps = await w.store.listSteps({ runId: a.run.id });
    console.log('P3 paused=', st.paused, 'run=', run?.state, run?.waitKind, 'steps=', steps.map((s) => s.kind));
    expect(st.paused).toBe(true);
    expect(steps.length).toBe(0); // fails if a build step ran after the pause
  }, 60_000);

  it('P4 kill --all during the start checks leaves the run running a build', async () => {
    w = await makeWorld('p4');
    const world = w;
    const a = await queuedRun(w);
    const orig = w.gates.ciCheck.bind(w.gates);
    w.gates.ciCheck = async (app: string) => {
      const out = await world.http.call('kill', { all: true });
      console.log('P4 kill --all answered', JSON.stringify(out));
      return orig(app);
    };
    await w.run.worker.tick();
    const run = await w.store.getRun(a.run.id);
    const steps = await w.store.listSteps({ runId: a.run.id });
    console.log('P4 run=', run?.state, 'steps=', steps.map((s) => `${s.kind}:${s.state}`));
    expect(steps.length).toBe(0);
  }, 60_000);

  it('P5 VM down at start: recovery throws and running runs are not failed', async () => {
    w = await makeWorld('p5');
    w.sandbox.list = async () => {
      throw new Error('vm down');
    };
    let threw = false;
    try {
      await w.run.module.start?.(w.ctx);
    } catch {
      threw = true;
    }
    console.log('P5 start threw:', threw);
    expect(threw).toBe(false);
  }, 60_000);
});

describe.skipIf(!hasDatabase)('review probes 2', () => {
  let w: World | null = null;
  afterEach(async () => {
    await w?.close();
    w = null;
  });
  it('P6 one failed finishStep wedges the worker silently', async () => {
    w = await makeWorld('p6');
    const a = await queuedRun(w);
    const orig = w.store.finishStep;
    let failed = false;
    (w.store as { finishStep: typeof orig }).finishStep = async (...args) => {
      if (!failed) {
        failed = true;
        throw new Error('connection reset');
      }
      return orig(...args);
    };
    await w.run.worker.tick();
    const b = await queuedRun(w);
    for (let i = 0; i < 3; i++) await w.run.worker.tick();
    const running = await w.store.getRunningStep();
    console.log('P6 A=', (await w.store.getRun(a.run.id))?.state, 'B=', (await w.store.getRun(b.run.id))?.state, 'orphan running step=', running?.kind, 'log=', JSON.stringify(w.log.lines.filter((l) => l.level !== 'info').map((l) => l.event)));
    expect(running).toBeNull();
  }, 60_000);
});
