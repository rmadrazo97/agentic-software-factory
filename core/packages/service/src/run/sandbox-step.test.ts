// v0.6 (plan-v0.6 §3.4 to §3.6, V6-9): a step's proxy, microVM and harness host on the fakes and
// the real store. inv-47 (one live step, one sandbox, one proxy; no sandbox outlives its proxy;
// proxy loss requeues), inv-50 (the isolation floor, no KVM fails closed before any harness call),
// inv-51's structural half (no harness file or run token enters the microVM; the seat launch has
// no built-in tool), inv-54 (no secret, no inject rule), the kill switch's order, `status`.

import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hashRunToken, MAX_ATTEMPTS, type Run, SEAT_BOX_STEP_TOOLS, type Store } from '@asf/api';
import { type ProxyHandle, proxyEnvFor, readTar, type SandboxHandle, tarFromEntries } from '@asf/seams';
import { FAKE_SEAT_PASS_THROUGH, FakeSandbox } from '@asf/seams/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import { ProxyLost } from './places.js';
import { PM_DIR, stepPackageConfig } from './pm-files.js';
import { hasDatabase, makeWorld, OWNER_ACTOR, queuedRun, until, type World } from './testing/env.js';
import { SeparateSeatHost } from './testing/seat-host.js';

let w: World | undefined;
const extra: (() => Promise<void>)[] = [];
afterEach(async () => {
  await w?.close();
  w = undefined;
  for (const f of extra.splice(0)) await f();
});

async function logOf(store: Store, runId: string) {
  return store.listLog({ runId, limit: 1000 });
}

/** Records the order of the three ends across the proxy, the harness host and the sandbox. */
function recordEnds(world: World): string[] {
  const order: string[] = [];
  const stop = world.proxy.stop.bind(world.proxy);
  world.proxy.stop = async (h: ProxyHandle) => {
    order.push('proxy.stop');
    return stop(h);
  };
  const kill = world.seatHost.kill.bind(world.seatHost);
  (world.seatHost as { kill: typeof kill }).kill = async (r: string, s: string) => {
    order.push('host.kill');
    return kill(r, s);
  };
  const destroy = world.sandbox.destroy.bind(world.sandbox);
  world.sandbox.destroy = async (h: SandboxHandle) => {
    order.push('sandbox.destroy');
    return destroy(h);
  };
  return order;
}

describe.skipIf(!hasDatabase)('v0.6 step: proxy, microVM, harness host', () => {
  it('3.5 order: the proxy before the sandbox, the pair on the step row, candidate A; all gone after', async () => {
    w = await makeWorld('v6order');
    const order = recordEnds(w);
    const { run } = await queuedRun(w);
    await w.run.worker.tick();

    const after = await w.store.getRun(run.id);
    expect(after).toMatchObject({ state: 'waiting', waitKind: 'ci', containment: 'candidate-a' });
    // inv-47: one proxy, then one create naming its sandbox listener.
    expect(w.proxy.starts).toHaveLength(1);
    const started = w.proxy.starts[0];
    const proxy = started?.handle as ProxyHandle;
    expect(w.sandbox.createLog).toEqual([{ runId: run.id, stepId: expect.any(String), proxy: proxy.sandbox }]);
    // inv-54: no secret and no inject rule; the model and login hosts on the seat listener only.
    expect(started?.secretNames).toEqual([]);
    expect(started?.plan).toMatchObject({
      runId: run.id,
      sandbox: { inject: [], open: false, tunnels: [] },
      seat: { passThrough: [...FAKE_SEAT_PASS_THROUGH] },
    });
    for (const h of FAKE_SEAT_PASS_THROUGH) expect(JSON.stringify(started?.plan.sandbox)).not.toContain(h);

    // The store knows the pair (the reaper's owned set) and nothing is live now.
    const [step] = await w.store.listSteps({ runId: run.id });
    expect(step).toMatchObject({ state: 'ok', proxyId: proxy.id, adapter: w.sandbox.adapter });
    expect(step?.sandboxId).toEqual(expect.any(String));
    expect(await w.store.liveSteps()).toEqual([]);
    expect(await w.sandbox.list()).toEqual([]);
    expect(await w.proxy.list()).toEqual([]);
    // Normal end: harness, sandbox, then the proxy, last (the co-located test host's kill destroys
    // the microVM too, so `destroy` comes twice; it is idempotent).
    expect([...new Set(order)]).toEqual(['host.kill', 'sandbox.destroy', 'proxy.stop']);
    expect(order.at(-1)).toBe('proxy.stop');

    // The four tools were bound to this step's microVM with the sandbox listener's variables, and unbound.
    expect(w.stepTools.bindings).toEqual([
      {
        tokenHash: expect.stringMatching(/^[0-9a-f]{64}$/),
        handleId: step?.sandboxId,
        stepId: step?.id,
        kind: 'build',
        // v0.8 agentic defence (VS-3, VS-6): and the package managers' variables (no exception here).
        env: { ...proxyEnvFor(proxy.sandbox), ...stepPackageConfig(null).env },
        ended: true,
      },
    ]);
  }, 30_000);

  it('inv-51: the seat launch has no built-in tool; no harness file or run token enters the microVM', async () => {
    const seatRoot = await realpath(await mkdtemp(join(tmpdir(), 'asf-v69-seat-')));
    const seatBox = new FakeSandbox({ root: seatRoot });
    extra.push(async () => {
      await seatBox.cleanup().catch(() => undefined);
      await rm(seatRoot, { recursive: true, force: true });
    });
    let host: SeparateSeatHost | null = null;
    w = await makeWorld('v6seat', {
      seatHost: () => {
        host = new SeparateSeatHost(seatBox);
        return host;
      },
    });
    const microPuts: { destRel: string; paths: string[]; bytes: string }[] = [];
    const put = w.sandbox.putFiles.bind(w.sandbox);
    w.sandbox.putFiles = async (h, tar, destRel) => {
      const entries = await readTar(tar);
      microPuts.push({
        destRel,
        paths: entries.map((e) => e.path),
        bytes: entries.map((e) => (e.type === 'file' ? e.content.toString('latin1') : '')).join('\n'),
      });
      return put(h, tarFromEntries(entries), destRel);
    };
    const { run } = await queuedRun(w);
    await w.run.worker.tick();

    const seat = host as unknown as SeparateSeatHost;
    // The harness ran in the seat box (version, then the launch), never in the microVM.
    expect(seat.execs.map((x) => x.argv[1])).toEqual(['--version', '-p']);
    expect(w.sandbox.execLog).toEqual([]);
    const launch = seat.execs[1];
    const tools = launch?.argv[launch.argv.indexOf('--tools') + 1];
    expect(tools).toBe('');
    const allowed = (launch?.argv[launch.argv.indexOf('--allowedTools') + 1] ?? '').split(',');
    expect(allowed).toEqual([...(SEAT_BOX_STEP_TOOLS.build.allowedTools ?? [])]);
    for (const id of allowed) expect(id.startsWith('mcp__factory__')).toBe(true);
    expect(launch?.files).toContain('mcp.json');

    // The token is in the seat box's MCP config; the microVM got the worktree and (v0.8 agentic
    // defence, VS-3) the package managers' user-level files beside it, nothing else.
    const binding = w.stepTools.bindings[0];
    expect(binding).toBeDefined();
    expect(microPuts.map((p) => p.destRel)).toEqual(['worktree', PM_DIR]);
    for (const p of microPuts) {
      expect(p.paths).not.toContain('mcp.json');
      expect(p.paths).not.toContain('kit.md');
      expect(p.bytes).not.toContain('Bearer');
    }
    const steps = await w.store.listSteps({ runId: run.id });
    expect(steps[0]?.mcpTokenHash).toBe(binding?.tokenHash);
    // The seat box's step folder (and its run token) is gone with the step.
    expect(seat.kills).toEqual([{ runId: run.id, stepId: steps[0]?.id }]);
    expect(await seatBox.list()).toEqual([]);
  }, 30_000);

  it('inv-51: the run token reaches the seat box only (its MCP file), never a microVM exec or file', async () => {
    const seatRoot = await realpath(await mkdtemp(join(tmpdir(), 'asf-v69-seat-')));
    const seatBox = new FakeSandbox({ root: seatRoot });
    extra.push(async () => {
      await seatBox.cleanup().catch(() => undefined);
      await rm(seatRoot, { recursive: true, force: true });
    });
    w = await makeWorld('v6token', { seatHost: () => new SeparateSeatHost(seatBox) });
    let mcpFile = '';
    const put = seatBox.putFiles.bind(seatBox);
    seatBox.putFiles = async (h, tar, destRel) => {
      const entries = await readTar(tar);
      for (const e of entries) if (e.path === 'mcp.json' && e.type === 'file') mcpFile = e.content.toString('utf8');
      return put(h, tarFromEntries(entries), destRel);
    };
    await queuedRun(w);
    await w.run.worker.tick();
    const token = /Bearer ([A-Za-z0-9._~+/=-]+)/.exec(mcpFile)?.[1] ?? '';
    expect(token).not.toBe('');
    expect(hashRunToken(token)).toBe(w.stepTools.bindings[0]?.tokenHash);
    const microText = JSON.stringify(w.sandbox.execLog.map((x) => x.req));
    expect(microText).not.toContain(token);
    expect(JSON.stringify(w.stepTools.bindings[0]?.env)).not.toContain(token);
  }, 30_000);

  it('inv-47: the proxy dies mid-step → harness killed, sandbox destroyed, proxy.lost, requeue, then publish', async () => {
    w = await makeWorld('v6lost');
    w.harness.setScript({ behaviour: 'sleep' });
    const { run } = await queuedRun(w);
    const world = w;
    const ticking = w.run.worker.tick();
    await until(async () => (await world.proxy.list()).length === 1 && (await world.store.liveSteps())[0]?.proxyId);
    const [handle] = await w.proxy.list();
    // Let the harness reach its launch, then the proxy exits by itself.
    await until(async () => (world.seatHost as { execs?: unknown[] }).execs?.length === 2);
    await w.proxy.crash(handle as ProxyHandle);
    await ticking;

    expect(await w.sandbox.list()).toEqual([]);
    expect(await w.proxy.list()).toEqual([]);
    const after = (await w.store.getRun(run.id)) as Run;
    expect(after).toMatchObject({ state: 'queued', attempts: 1 });
    const steps = await w.store.listSteps({ runId: run.id });
    expect(steps.map((s) => s.state)).toEqual(['killed']);
    const lost = (await logOf(w.store, run.id)).filter((e) => e.event === 'proxy.lost');
    expect(lost).toEqual([expect.objectContaining({ decision: 'failed', stepId: steps[0]?.id, data: {} })]);
    expect(w.stepTools.open()).toEqual([]);
    // No create without a live proxy: one create per start.
    expect(w.sandbox.createLog).toHaveLength(1);

    // The requeue resumes on a new pair and publishes.
    w.harness.setScript(undefined);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci', prNumber: 1 });
    expect(w.proxy.starts).toHaveLength(2);
    expect(w.sandbox.createLog.map((c) => c.proxy?.url)).toEqual(w.proxy.starts.map((s) => s.handle?.sandbox.url));
  }, 40_000);

  it('inv-47: a proxy lost when attempts ran out fails the run `proxy-lost`', async () => {
    w = await makeWorld('v6lostmax');
    w.harness.setScript({ behaviour: 'sleep' });
    const { run } = await queuedRun(w);
    await w.db.admin('UPDATE runs SET attempts = $2 WHERE id = $1', [run.id, MAX_ATTEMPTS]);
    const world = w;
    const ticking = w.run.worker.tick();
    await until(async () => (world.seatHost as { execs?: unknown[] }).execs?.length === 2);
    const [handle] = await w.proxy.list();
    await w.proxy.crash(handle as ProxyHandle);
    await ticking;
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'proxy-lost' });
    expect(await w.sandbox.list()).toEqual([]);
  }, 30_000);

  it('a run-less step that loses its proxy throws `ProxyLost`; nothing is left', async () => {
    w = await makeWorld('v6lostrunless');
    w.harness.setScript({ behaviour: 'sleep' });
    const { item } = await queuedRun(w);
    const world = w;
    const p = w.ctx.steps.runStep({ kind: 'triage', workItemId: item.id, stdinText: 'x', budgetMs: 60_000 });
    p.catch(() => undefined);
    await until(async () => (world.seatHost as { execs?: unknown[] }).execs?.length === 2);
    const [handle] = await w.proxy.list();
    await w.proxy.crash(handle as ProxyHandle);
    await expect(p).rejects.toBeInstanceOf(ProxyLost);
    expect(await w.sandbox.list()).toEqual([]);
    expect(await w.store.getRunningStep()).toBeNull();
  }, 30_000);

  it('kill switch: the proxy first, then the harness host, then the sandbox; nothing published', async () => {
    w = await makeWorld('v6kill');
    w.harness.setScript({ behaviour: 'sleep' });
    const order = recordEnds(w);
    const { run } = await queuedRun(w);
    const world = w;
    const ticking = w.run.worker.tick();
    await until(async () => (world.seatHost as { execs?: unknown[] }).execs?.length === 2);
    await w.run.control.kill(run.id, 'killed', OWNER_ACTOR);
    await ticking;
    expect(order.slice(0, 3)).toEqual(['proxy.stop', 'host.kill', 'sandbox.destroy']);
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'killed' });
    expect(w.publisher.published).toEqual([]);
    expect(await w.proxy.list()).toEqual([]);
    expect(await w.sandbox.list()).toEqual([]);
    expect((await logOf(w.store, run.id)).some((e) => e.event === 'proxy.lost')).toBe(false);
  }, 30_000);

  it('inv-47 (review M1): a destroy that fails keeps the proxy; the reaper then ends the sandbox, then the proxy', async () => {
    w = await makeWorld('v6m1end');
    const order = recordEnds(w);
    const destroy = w.sandbox.destroy.bind(w.sandbox);
    let failing = true;
    w.sandbox.destroy = async (h: SandboxHandle) => {
      if (failing) {
        order.push('sandbox.destroy(failed)');
        throw new Error('E2B answered 500');
      }
      return destroy(h);
    };
    const { run } = await queuedRun(w);
    await w.run.worker.tick();

    // The step ended, but the microVM may live: its proxy is still running (same plan, same port).
    expect(await w.sandbox.list()).toHaveLength(1);
    expect(await w.proxy.list()).toHaveLength(1);
    expect(order).not.toContain('proxy.stop');
    expect(w.log.lines.map((l) => l.event)).toEqual(
      expect.arrayContaining(['run.sandbox_quarantined', 'run.proxy_kept']),
    );
    expect(await w.store.liveSteps()).toEqual([]);

    // The reaper retries while E2B still fails: nothing is stopped.
    expect(await w.ctx.reaper.sweep()).toEqual({ sandboxes: 0, proxies: 0, harnesses: 0 });
    expect(await w.proxy.list()).toHaveLength(1);
    // E2B answers again: the sandbox goes first, then its proxy (runtime 1).
    failing = false;
    order.length = 0;
    expect(await w.ctx.reaper.sweep()).toEqual({ sandboxes: 1, proxies: 1, harnesses: 0 });
    expect(order).toEqual(['sandbox.destroy', 'proxy.stop']);
    expect(await w.sandbox.list()).toEqual([]);
    expect(await w.proxy.list()).toEqual([]);
    void run;
  }, 30_000);

  it('inv-47 (review M1): a failed destroy whose sandbox no longer lists stops the proxy at once', async () => {
    w = await makeWorld('v6m1gone');
    const destroy = w.sandbox.destroy.bind(w.sandbox);
    w.sandbox.destroy = async (h: SandboxHandle) => {
      await destroy(h);
      throw new Error('the answer timed out after the microVM went');
    };
    await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.sandbox.list()).toEqual([]);
    expect(await w.proxy.list()).toEqual([]);
    expect(w.log.lines.some((l) => l.event === 'run.proxy_kept')).toBe(false);
  }, 30_000);

  it('inv-47 (review M1): a kill whose destroy fails quarantines the sandbox; the reaper retries it', async () => {
    const seatRoot = await realpath(await mkdtemp(join(tmpdir(), 'asf-v6m1-seat-')));
    const seatBox = new FakeSandbox({ root: seatRoot });
    extra.push(async () => {
      await seatBox.cleanup().catch(() => undefined);
      await rm(seatRoot, { recursive: true, force: true });
    });
    // The harness in its own seat box: its kill does not depend on the microVM's destroy.
    w = await makeWorld('v6m1kill', { seatHost: () => new SeparateSeatHost(seatBox) });
    w.harness.setScript({ behaviour: 'sleep' });
    const destroy = w.sandbox.destroy.bind(w.sandbox);
    let failing = false;
    w.sandbox.destroy = async (h: SandboxHandle) => {
      if (failing) throw new Error('E2B answered 500');
      return destroy(h);
    };
    const { run } = await queuedRun(w);
    const world = w;
    const ticking = w.run.worker.tick();
    await until(async () => (world.seatHost as { execs?: unknown[] }).execs?.length === 2);
    failing = true;
    await w.run.control.kill(run.id, 'killed', OWNER_ACTOR);
    await ticking;
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'killed' });
    // The kill switch stopped egress first; the microVM is quarantined, not forgotten.
    expect(await w.proxy.list()).toEqual([]);
    expect(await w.sandbox.list()).toHaveLength(1);
    expect(w.log.lines.some((l) => l.event === 'run.sandbox_quarantined')).toBe(true);
    failing = false;
    expect(await w.ctx.reaper.sweep()).toMatchObject({ sandboxes: 1 });
    expect(await w.sandbox.list()).toEqual([]);
  }, 30_000);

  it('inv-50: no KVM → `isolation-unavailable` before any harness call; the proxy is stopped', async () => {
    w = await makeWorld('v6nokvm');
    w.sandbox.refuseNextCreate([{ rule: 'isolation-unavailable', message: 'no usable /dev/kvm' }]);
    const { run } = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'isolation-unavailable' });
    expect((w.seatHost as { execs?: unknown[] }).execs).toEqual([]);
    expect(await w.proxy.list()).toEqual([]);
    const refused = (await logOf(w.store, run.id)).filter((e) => e.event === 'run.start_refused');
    expect(refused.map((e) => e.data)).toEqual([{ check: 'sandbox-refused', rules: ['isolation-unavailable'] }]);
  }, 30_000);

  it('inv-50: an adapter below the floor (`poc-vm`) fails the run at the start checks; no proxy, no create', async () => {
    w = await makeWorld('v6floor');
    const delivers = { isolation: 'poc-vm' as const, egress: 'package-mirrors' as const };
    w.sandbox.delivers = () => delivers;
    const { run } = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'isolation-unavailable' });
    expect(w.proxy.starts).toEqual([]);
    expect(w.sandbox.createLog).toEqual([]);
    const refused = (await logOf(w.store, run.id)).filter((e) => e.event === 'run.start_refused');
    expect(refused[0]?.data).toMatchObject({ check: 'isolation-floor' });
  }, 30_000);

  it('runtime 1: no proxy configured keeps the run queued (`proxy-refused`); a refused start fails it', async () => {
    w = await makeWorld('v6noproxy', { config: { deploy: { sandbox: null, proxy: null } } });
    const { run } = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued' });
    expect(w.sandbox.createLog).toEqual([]);
    await w.close();

    w = await makeWorld('v6proxyrefused');
    w.proxy.refuseNextStart([{ rule: 'bad-plan', message: 'plan refused' }]);
    const second = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(second.run.id)).toMatchObject({ state: 'failed', reason: 'sandbox' });
    expect(w.sandbox.createLog).toEqual([]);
    const refused = (await logOf(w.store, second.run.id)).filter((e) => e.event === 'run.start_refused');
    expect(refused.map((e) => e.data)).toEqual([{ check: 'proxy-refused', rules: ['bad-plan'] }]);
  }, 40_000);

  it('inv-52: `egress: open` on a private repo is refused at the egress gate; nothing starts', async () => {
    w = await makeWorld('v6open');
    const config = w.applied.config;
    if (!config) throw new Error('no config');
    w.applied.config = {
      ...config,
      lane: { ...config.lane, sandbox: { isolation: 'vm', egress: 'open', allowHosts: [] } },
      policy: { ...config.policy, ceilings: { ...config.policy.ceilings, egress: 'open' } },
    };
    w.forge.setInstallation(w.repo, { private: true });
    const { run } = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'preflight' });
    expect(w.proxy.starts).toEqual([]);
    const refused = (await logOf(w.store, run.id)).filter((e) => e.event === 'run.start_refused');
    expect(refused[0]?.data).toMatchObject({ check: 'egress-open-private' });
  }, 30_000);

  it('status: containment, delivered levels and the denied count (counts only, never a host)', async () => {
    w = await makeWorld('v6status');
    const start = w.proxy.start.bind(w.proxy);
    const world = w;
    w.proxy.start = async (plan, secrets) => {
      const h = await start(plan, secrets);
      world.proxy.addDenial(h, 'evil-canary.example', 443, 2);
      world.proxy.addDenial(h, '169.254.169.254', 80, 1);
      return h;
    };
    const { item, run } = await queuedRun(w);
    await w.run.worker.tick();
    const out = await w.http.call('status', { key: item.key });
    if (out.kind !== 'item') throw new Error('item status expected');
    expect(out.item).toMatchObject({
      containment: 'candidate-a',
      deniedEgress: 3,
      isolation: 'poc-vm',
      egress: 'open',
    });
    expect(out.run).toMatchObject({ containment: 'candidate-a', deniedEgress: 3 });
    const factory = await w.http.call('status', {});
    if (factory.kind !== 'factory') throw new Error('factory status expected');
    expect(factory.items.find((r) => r.key === item.key)).toMatchObject({ deniedEgress: 3 });
    expect(JSON.stringify({ out: out.item, run: out.run, factory })).not.toContain('evil-canary');
    expect((await w.store.getRun(run.id))?.egressDenied).toBe(3);
  }, 30_000);

  it('a missing harness host refuses the step before any proxy or sandbox', async () => {
    w = await makeWorld('v6nohost');
    (w.ctx as { harnessHosts: object }).harnessHosts = {};
    const { run } = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'sandbox' });
    expect(w.proxy.starts).toEqual([]);
    const refused = (await logOf(w.store, run.id)).filter((e) => e.event === 'run.start_refused');
    expect(refused.map((e) => e.data)).toEqual([{ check: 'sandbox-refused', rules: ['harness-host-missing'] }]);
  }, 30_000);
});
