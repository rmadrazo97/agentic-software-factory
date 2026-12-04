// Scenario (cu), decision 80: `deploy.mode: local` on the seat route, the owner's Mac. The shipped
// local parts (`localModeParts`: the open-local proxy, the in-VM `sandbox` host of draft decision 85)
// and the shipped route map over the scripted VM, which delivers what the Lima VM does (`poc-vm`,
// open egress, decision 66).
// (cu) start: the log line names what is off; `GET /healthz`, `status` (the real CLI bin) and the
//      digest show local mode first.
// (cu) refusals: client work (unstated or true), a key route, the cloud sandbox parts, a tracker
//      outside the owner's account: the service never starts.
// (cu) a request to merge on the seat route: the run row records `poc-vm` and `open`; nothing ran
//      through E2B, Envoy or the seat box; the build had Claude's built-in tools and the MCP config
//      (draft decision 85). Needs the sandbox gate's local branch
//      (`core/.build/requests/local-mode.md`): skipped, with the reason, until it is applied.
import {
  DEFAULT_EFFECTIVE_SANDBOX,
  LOCAL_MODE_PROTECTIONS_OFF,
  LOCAL_OPEN_PROXY_ADAPTER,
  localModeView,
} from '@asf/api';
import { FAKE_CLAUDE_EDIT_FILE } from '@asf/seams/fakes';
import { sandboxStartGate } from '@asf/service';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ensureCliBuilt, factory } from './support/cli.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import { OWNER } from './support/repo.js';
import { World } from './support/world.js';

/** Local mode runs the seat route only (decision 69), whatever route the suite runs (`ASF_E2E_ROUTE`). */
const LOCAL = { local: true, route: 'seat' } as const;

/** True once the sandbox gate holds decision 80's local branch (request `local-mode.md` applied). */
const LOCAL_GATE = sandboxStartGate({
  config: {
    lane: { sandbox: { ...DEFAULT_EFFECTIVE_SANDBOX } },
    policy: { ceilings: { isolation: 'vm', egress: 'none', allowHosts: [] } },
  } as never,
  delivered: { isolation: 'poc-vm', egress: 'open' },
  deploy: { mode: 'local', clientWork: false, sandbox: null, proxy: null },
  proxy: { adapter: LOCAL_OPEN_PROXY_ADAPTER },
}).ok;

describe.skipIf(!hasDatabase)('(cu) local mode on the seat route', () => {
  let w: World | null = null;
  beforeAll(ensureCliBuilt, 180_000);
  afterEach(async () => {
    await w?.close();
    w = null;
  });
  afterAll(dropTemplates);

  it('(cu) starts local: the log line says what is off; healthz, status and the digest say local mode first', async () => {
    w = await World.create('cu_start', LOCAL);
    const line = w.log.lines.map((l) => JSON.parse(l)).find((l) => l.event === 'startup.local_mode');
    expect(line).toMatchObject({
      level: 'warn',
      mode: 'local',
      route: 'seat',
      microVm: false,
      egressProxy: false,
      loginSeparated: false,
      protectionsOff: LOCAL_MODE_PROTECTIONS_OFF.join(','),
    });
    expect((await w.healthz()).localMode).toEqual(localModeView());
    expect(w.svc.ctx.sandbox.delivers()).toEqual({ isolation: 'poc-vm', egress: 'open' });
    expect(w.svc.ctx.proxy.adapter).toBe(LOCAL_OPEN_PROXY_ADAPTER);
    expect(Object.keys(w.svc.ctx.routes)).toEqual(['seat']);
    expect((await w.svc.ctx.routes.seat?.prepare({ runId: 'r', modelId: 'm' }))?.harnessHost).toBe('sandbox');

    const st = await factory(w, ['status']);
    expect(st.code).toBe(0);
    expect(st.stdout.split('\n')[0]).toMatch(/^mode +LOCAL MODE \(seat route; owner's own repos only; off: no microVM/);
    expect(st.stdout).toContain('open egress: no run proxy');

    const digest = await w.client.digest({});
    expect(digest.localMode).toEqual(localModeView());
  }, 240_000);

  it('(cu) never starts on client work, a key route, the cloud sandbox parts or a tracker outside the owner’s account', async () => {
    for (const [extra, text] of [
      [{ clientWork: undefined }, 'deploy.clientWork must be false'],
      [{ clientWork: true }, 'never for client work'],
      [{ modelKey: { file: '/nonexistent/model-key', secretRef: 'anthropic-key' } }, 'seat route only'],
      [{ seatBox: { sshTarget: 'asf-seat@vm', sshKeyPath: '/nonexistent/seat-key' } }, 'Lima VM'],
      [
        {
          tracker: { adapter: 'github-issues', repo: { owner: 'acme', name: 't' }, label: 'factory', keyPrefix: 'GH' },
        },
        'deploy.tracker.repo',
      ],
    ] as const) {
      const err = await World.create('cu_refused', { ...LOCAL, deployExtra: { ...extra } }).catch((e: unknown) => e);
      expect(err).toMatchObject({ name: 'ServiceStartError', code: 'config' });
      expect(String((err as Error).message)).toMatch(/^local mode: /);
      expect(String((err as Error).message)).toContain(text);
    }
  }, 240_000);

  it.skipIf(!LOCAL_GATE)(
    '(cu) request to merge on the seat route: the run records poc-vm and open egress (needs request local-mode.md)',
    async () => {
      w = await World.create('cu_run', LOCAL);
      const { key, runId } = await w.accepted();
      await w.tick();
      // The build ran in the VM, through the in-VM `sandbox` host, behind the open-local proxy.
      const build = w.sandbox.of('build-or-fix');
      expect(build).toHaveLength(1);
      expect(build[0]?.input).toMatchObject({ kind: 'build', key });
      // Draft decision 85: Claude's built-in tools (v0.5's table), the task over MCP; never the four
      // seat tools, which the VM runner refuses.
      const argv = build[0]?.argv ?? [];
      expect(argv[argv.indexOf('--tools') + 1]).toBe('Read,Grep,Glob,Edit,Write,Bash');
      expect(argv[argv.indexOf('--allowedTools') + 1]).toBe(
        'Read,Grep,Glob,Edit,Write,Bash,mcp__factory__get_step_input',
      );
      expect(argv).toContain('--mcp-config');
      expect(w.seatHost.name).toBe('sandbox');
      const run = await w.store.getRun(runId);
      expect(run).toMatchObject({ isolationDelivered: 'poc-vm', egressDelivered: 'open', route: 'seat' });
      const pr = await w.pr(key);
      expect(pr.files).toEqual([FAKE_CLAUDE_EDIT_FILE]);
      expect(pr.authorId).toBe(w.forge.appId);
      await w.mergeOnApproval(key);
      expect((await w.item(key)).item.state).toBe('merged');
      // Nothing is left: no VM folder, no open-local handle.
      expect(await w.fakeSandbox.list()).toEqual([]);
      expect(await w.svc.ctx.proxy.list()).toEqual([]);
      expect(OWNER.login).toBe(w.repo.owner);
    },
    120_000,
  );

  it.skipIf(LOCAL_GATE)(
    '(cu) until request local-mode.md is applied, the gate refuses every local step: no harness runs',
    async () => {
      w = await World.create('cu_gate', LOCAL);
      await w.client.request({ app: w.app, text: 'Add a --json flag to the export command' });
      await w.tick();
      expect(w.sandbox.of('triage')).toEqual([]);
      expect(await w.fakeSandbox.list()).toEqual([]);
    },
    120_000,
  );
});
