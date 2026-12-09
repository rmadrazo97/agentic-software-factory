// Scenarios (bd), (be) and (bh), plan-v0.6 §9, inv-47, inv-50, inv-55: the microVM's life around
// its run proxy.
// (bd) No KVM: the run fails `isolation-unavailable` before any harness call; Slack says so.
// (be) The proxy dies mid-step: the sandbox is destroyed, `proxy.lost`, the run is requeued from its
//      last pushed commit (none yet: the base) and merges on the next attempt.
// (bh) The service stops with a live step. On restart the orphan pair goes (the crash sweep destroys
//      the microVM, the reaper then stops its proxy) and the run resumes on a new one.
import { type ProxyHandle, SANDBOX_CREATE_RULES } from '@asf/seams';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { crashMidBuild, doomedService, restart } from './support/crash.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import { BOTH_ROUTES } from './support/repo.js';
import { startSlackDoor } from './support/slack.js';
import { World } from './support/world.js';

describe.skipIf(!hasDatabase).each(BOTH_ROUTES)('(bd), (be), (bh) the sandbox and its proxy, route %s', (route) => {
  const tag = (t: string) => `${t}_${route.replace('-', '_')}`;
  let w: World;
  afterEach(async () => w?.close(), 30_000);
  afterAll(dropTemplates);

  it('(bd) no usable /dev/kvm: the run fails isolation-unavailable, no harness call; Slack says so', async () => {
    w = await World.create(tag('bd'), { route });
    const d = await startSlackDoor(w);
    d.slack.take();
    const { key, runId } = await w.accepted();
    await d.poll();
    const execsBefore = w.sandbox.execs.length;
    const hostBefore = (w.seatHost as unknown as { execs: unknown[] }).execs.length;

    // The adapter's fail-closed check (as `E2bSandbox.create` refuses with no usable KVM).
    w.sandbox.refuseCreate = [
      { rule: SANDBOX_CREATE_RULES.isolationUnavailable, message: 'no usable /dev/kvm: no microVM' },
    ];
    await w.tick();
    const failed = await w.item(key);
    expect(failed.run).toMatchObject({ id: runId, state: 'failed', reason: 'isolation-unavailable' });
    expect(failed.item.state).toBe('failed');
    // Zero harness calls: no version check, no step, on any host.
    expect(w.sandbox.execs.length).toBe(execsBefore);
    expect((w.seatHost as unknown as { execs: unknown[] }).execs.length).toBe(hostBefore);
    // Runtime 1: the create was asked with the run's live proxy, which is stopped again.
    const create = w.sandbox.creates.at(-1);
    expect(create?.runId).toBe(runId);
    expect(create?.proxy?.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(await w.proxy.list()).toEqual([]);
    const refused = (await w.events()).filter((e) => e.event === 'run.start_refused' || e.event === 'start.refused');
    expect(JSON.stringify(refused)).toContain('isolation-unavailable');

    const posts = (await d.poll()).join('\n');
    expect(posts).toContain(`${key} → failed`);
    expect(posts).toContain('isolation-unavailable');
  }, 120_000);

  it('(be) the proxy dies mid-step: sandbox destroyed, proxy.lost, requeued, merged on the next attempt', async () => {
    w = await World.create(tag('be'), { route });
    const { key, runId } = await w.accepted();
    // While the build step is live (its agent done, its result not yet read), the run proxy dies.
    const lostIds: string[] = [];
    w.sandbox.duringNext('build-or-fix', async () => {
      const [h] = await w.proxy.list(runId);
      if (!h) throw new Error('no live proxy for the run');
      lostIds.push(h.id);
      await w.proxy.crash(h);
    });
    await w.tick();
    const lost = await w.item(key);
    expect(lost.run).toMatchObject({ id: runId, state: 'queued', attempts: 1, startFrom: 'base' });
    const events = await w.events();
    expect(events.filter((e) => e.event === 'proxy.lost')).toHaveLength(1);
    expect(events.filter((e) => e.event === 'run.requeued').map((e) => e.data)).toEqual([
      expect.objectContaining({ attempt: 1 }),
    ]);
    // The step's sandbox is gone and nothing of the lost step was published.
    expect(await w.fakeSandbox.list(runId)).toEqual([]);
    expect(await w.forge.listOpenPRs(w.repo)).toHaveLength(0);

    // The next attempt runs on a new microVM behind a new proxy and merges. Proxies are told apart
    // by handle ID, not URL: the lost proxy's port is free again and the OS may hand it back.
    let nextLive: ProxyHandle[] = [];
    w.sandbox.duringNext('build-or-fix', async () => {
      nextLive = await w.proxy.list(runId);
    });
    await w.tick();
    const waiting = await w.item(key);
    expect(waiting.run).toMatchObject({ id: runId, state: 'waiting', waitKind: 'ci' });
    expect(lostIds).toHaveLength(1);
    expect(nextLive).toHaveLength(1);
    expect(nextLive[0]?.id).not.toBe(lostIds[0]);
    const creates = w.sandbox.creates.filter((c) => c.runId === runId);
    expect(creates).toHaveLength(2);
    expect(creates.at(-1)?.proxy?.url).toBe(nextLive[0]?.sandbox.url);
    await w.mergeOnApproval(key);
    expect((await w.item(key)).item.state).toBe('merged');
  }, 120_000);

  it('(bh) a restart reaps the orphan microVM and proxy; the run resumes on a new pair and merges', async () => {
    w = await World.create(tag('bh'), { route });
    w.script('hang');
    const { key, runId } = await w.accepted();
    await w.svc.stop();
    const dead = await doomedService(w);
    await crashMidBuild(dead);
    // The dead process left its step's pair behind.
    const orphanSandboxes = await w.fakeSandbox.list(runId);
    const orphanProxies = await w.proxy.list(runId);
    expect(orphanSandboxes).toHaveLength(1);
    expect(orphanProxies).toHaveLength(1);

    w.script('edit');
    const svc = await restart(w);
    // Inv-55: both are gone before anything runs. The crash sweep (v0.3) ends the stale step and
    // destroys its run's microVM first; the reaper, after it, stops the proxy no live step owns
    // (`sandbox.reaped {kind: proxy}`): the sandbox never outlives its proxy (runtime 1).
    expect(await w.fakeSandbox.list(runId)).toEqual([]);
    expect(await w.proxy.list(runId)).toEqual([]);
    const events = await w.events();
    const reaped = events.filter((e) => e.event === 'sandbox.reaped').map((e) => e.data);
    expect(reaped).toEqual([{ kind: 'proxy' }]);
    const names = events.map((e) => e.event);
    expect(names.lastIndexOf('run.requeued')).toBeLessThan(names.lastIndexOf('sandbox.reaped'));
    expect((await w.item(key)).run).toMatchObject({ id: runId, state: 'queued', attempts: 1 });

    // The run resumes on a new pair and merges. Proxies are told apart by handle ID, not URL: the
    // orphan's port is free again once the reaper stops it, and the OS may hand it back.
    const orphanId = orphanProxies[0]?.id;
    let resumedLive: ProxyHandle[] = [];
    w.sandbox.duringNext('build-or-fix', async () => {
      resumedLive = await w.proxy.list(runId);
    });
    await svc.tick();
    expect((await w.item(key)).run).toMatchObject({ id: runId, state: 'waiting', waitKind: 'ci' });
    expect(resumedLive).toHaveLength(1);
    expect(resumedLive[0]?.id).not.toBe(orphanId);
    expect((await w.proxy.list()).map((h) => h.id)).not.toContain(orphanId);
    const after = w.sandbox.creates.filter((c) => c.runId === runId).map((c) => c.proxy?.url);
    expect(after).toHaveLength(1);
    expect(after[0]).toBe(resumedLive[0]?.sandbox.url);
    await w.mergeOnApproval(key);
    expect((await w.item(key)).item.state).toBe('merged');
  }, 180_000);
});
