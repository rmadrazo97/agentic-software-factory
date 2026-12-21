// The machines read: the Lima list parser on the real shape (invented names and sizes), the allow-list
// against a leak fixture, the host command's limits, which VMs are kept, the usage probes and caches,
// and that only the `cli` and `console` doors reach it over HTTP.
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ApiError,
  createApiClient,
  createConsoleApiClient,
  HTTP_ACTION_NAMES,
  MACHINES_LIMITS,
  type MachinesOutput,
  MachinesOutputSchema,
} from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACTION_OWNERS, type ServiceLogger } from '../context.js';
import { createHttpApi } from '../http.js';
import { createMachinesRead, type MachinesCtx, type SlotStats, vmNameOf, workspaceSlots } from './index.js';
import { type LimaListResult, parseLimaList, pickLimaVm, runLimactlList } from './lima.js';

const GIB = 1024 ** 3;
const IGNORE_ALL = {
  guestIPMustBeZero: false,
  guestIP: '0.0.0.0',
  guestPortRange: [1, 65535],
  hostIP: '127.0.0.1',
  hostPortRange: [1, 65535],
  proto: 'any',
  ignore: true,
};
/** A workspace slot VM as Lima lists one: plain, host loopback on, no mounts or portForwards keys. */
const workspaceVm = (name: string, status = 'Running') => ({
  name,
  status,
  dir: `/Users/someone/.lima/${name}`,
  vmType: 'vz',
  arch: 'aarch64',
  cpus: 2,
  memory: 2 * GIB,
  disk: 20 * GIB,
  config: { plain: true, networkOpts: { hostLoopback: true } },
  sshLocalPort: 60001,
  limaVersion: '9.8.7',
});
/** A ci-local VM: not plain, host loopback off, the ignore-every-port rule. */
const ciVm = (name: string, status = 'Running') => ({
  name,
  status,
  vmType: 'vz',
  arch: 'aarch64',
  cpus: 3,
  memory: 3 * GIB,
  disk: 30 * GIB,
  config: { plain: false, networkOpts: { hostLoopback: false }, portForwards: [IGNORE_ALL] },
  limaVersion: '9.8.7',
});
const lines = (...o: unknown[]) => o.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n');

describe('parseLimaList', () => {
  it('reads the real shape: absent keys, plain workspaces with host loopback, CI VMs with the ignore rule', () => {
    const vms = parseLimaList(lines(workspaceVm('asf'), ciVm('asf-ci-base', 'Stopped'), ciVm('asf-ci-2-1700000000')));
    expect(vms).toEqual([
      {
        name: 'asf',
        state: 'running',
        arch: 'aarch64',
        cpus: 2,
        memoryBytes: 2 * GIB,
        diskBytes: 20 * GIB,
        vmType: 'vz',
        limaVersion: '9.8.7',
        plain: true,
        hostMounts: 0,
        hostLoopback: true,
        portForwardsBlocked: true,
      },
      expect.objectContaining({ name: 'asf-ci-base', state: 'stopped', plain: false, hostMounts: 0 }),
      expect.objectContaining({ name: 'asf-ci-2-1700000000', hostLoopback: false, portForwardsBlocked: true }),
    ]);
  });

  it('keeps only the allow-list: no path, key, port, host name, user, provision script or PID', () => {
    const leak = {
      ...workspaceVm('asf'),
      dir: '/Users/leaky-user/.lima/asf',
      identityFile: '/Users/leaky-user/.lima/_config/user',
      IdentityFile: '/Users/leaky-user/.ssh/id_leak',
      sshConfigFile: '/Users/leaky-user/.lima/asf/ssh.config',
      sshAddress: '127.0.0.1',
      sshLocalPort: 61234,
      hostname: 'lima-leaky-host',
      HostAgentPID: 4242,
      DriverPID: 4343,
      errors: ['leak-error-text'],
      config: {
        plain: false,
        user: { name: 'leaky-user', home: '/home/leaky-user.linux' },
        provision: [{ mode: 'system', script: 'echo leak-provision-script' }],
        mounts: [{ location: '/Users/leaky-user/secret-folder', writable: true }, { location: '~' }],
        networkOpts: { hostLoopback: false },
        portForwards: [{ guestPort: 8080, hostPort: 18080 }],
        env: { TOKEN: 'fake-leak-token' },
      },
    };
    const vms = parseLimaList(lines(leak));
    expect(vms[0]).toMatchObject({ hostMounts: 2, portForwardsBlocked: false, plain: false, hostLoopback: false });
    const text = JSON.stringify(vms);
    for (const s of ['leaky', 'id_leak', 'ssh.config', '61234', '4242', '4343', 'leak-', '18080', 'secret-folder']) {
      expect(text).not.toContain(s);
    }
    expect(Object.keys(vms[0] ?? {}).sort()).toEqual(
      [
        'arch',
        'cpus',
        'diskBytes',
        'hostLoopback',
        'hostMounts',
        'limaVersion',
        'memoryBytes',
        'name',
        'plain',
        'portForwardsBlocked',
        'state',
        'vmType',
      ].sort(),
    );
  });

  it('skips a malformed line, a bad name and a repeat; reads at most 64 lines', () => {
    const vms = parseLimaList(
      lines('{not json', '[]', '"asf"', { name: '../x' }, { name: '' }, { status: 'Running' }, workspaceVm('asf'), {
        ...workspaceVm('asf'),
        cpus: 99,
      }),
    );
    expect(vms.map((v) => [v.name, v.cpus])).toEqual([['asf', 2]]);
    const many = Array.from({ length: MACHINES_LIMITS.machines + 6 }, (_, i) => JSON.stringify(ciVm(`vm-${i}`))).join(
      '\n',
    );
    const read = parseLimaList(many);
    expect(read).toHaveLength(MACHINES_LIMITS.machines);
    expect(read.at(-1)?.name).toBe(`vm-${MACHINES_LIMITS.machines - 1}`);
  });

  it('a malformed value is null, never a throw; an unknown status is `other`', () => {
    const v = pickLimaVm({
      name: 'asf',
      status: 'Broken',
      cpus: -1,
      memory: 1.5,
      disk: '20GiB',
      arch: 'x'.repeat(MACHINES_LIMITS.text + 1),
      config: { plain: 'yes', mounts: 'all', networkOpts: [], portForwards: {} },
    });
    expect(v).toMatchObject({
      state: 'other',
      cpus: null,
      memoryBytes: null,
      diskBytes: null,
      arch: null,
      plain: null,
      hostMounts: null,
      hostLoopback: null,
      portForwardsBlocked: null,
    });
    expect(pickLimaVm({ name: 'asf', status: 'Running' })).toMatchObject({
      hostMounts: null,
      plain: null,
      portForwardsBlocked: null,
    });
    // A rule that leaves some ports forwarded does not block forwards.
    const narrow = { ...IGNORE_ALL, guestPortRange: [1, 1024] };
    expect(pickLimaVm({ name: 'a', config: { plain: false, portForwards: [narrow] } })?.portForwardsBlocked).toBe(
      false,
    );
    expect(pickLimaVm({ name: 'a', config: { plain: false } })?.portForwardsBlocked).toBe(false);
  });

  it('the ignore-every-port rule blocks forwards only as the first rule (Lima applies the first match)', () => {
    const forward = { guestIP: '0.0.0.0', guestIPMustBeZero: false, guestPortRange: [8000, 8100], proto: 'any' };
    const blocked = (portForwards: unknown[]) =>
      pickLimaVm({ name: 'a', config: { plain: false, portForwards } })?.portForwardsBlocked;
    expect(blocked([IGNORE_ALL])).toBe(true);
    expect(blocked([IGNORE_ALL, forward])).toBe(true);
    expect(blocked([forward, IGNORE_ALL])).toBe(false);
    expect(blocked([{ ...IGNORE_ALL, guestPortRange: [1, 1024] }, IGNORE_ALL])).toBe(false);
    expect(blocked([])).toBe(false);
  });
});

describe('runLimactlList (the host command)', () => {
  let dir: string;
  const fake = async (name: string, body: string) => {
    const p = join(dir, name);
    await writeFile(p, `#!/bin/sh\n${body}\n`);
    await chmod(p, 0o755);
    return p;
  };
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'asf-machines-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('runs `list --json` with HOME and PATH only and no stdin', async () => {
    const bin = await fake('limactl', 'echo "args=$*"; env | sort; cat; echo end');
    const r = await runLimactlList({
      bin,
      env: { HOME: dir, PATH: '/usr/bin:/bin', ASF_FAKE_SECRET: 'fake-secret-value' },
    });
    expect(r.ok).toBe(true);
    const text = r.ok ? r.text : '';
    expect(text).toContain('args=list --json');
    expect(text).toContain(`HOME=${dir}`);
    expect(text).not.toContain('fake-secret-value');
    expect(text.trim().endsWith('end')).toBe(true);
  });

  it('no binary is `no-lima`; a failure, a timeout or too much output is `failed`', async () => {
    expect(await runLimactlList({ bin: join(dir, 'missing') })).toMatchObject({ ok: false, reason: 'no-lima' });
    const exit1 = await fake('exit1', 'echo "/Users/someone: broken" >&2; exit 1');
    expect(await runLimactlList({ bin: exit1 })).toMatchObject({ ok: false, reason: 'failed', code: 'exit-1' });
    const slow = await fake('slow', 'exec sleep 30');
    const t0 = Date.now();
    expect(await runLimactlList({ bin: slow, timeoutMs: 200 })).toMatchObject({ ok: false, code: 'timeout' });
    expect(Date.now() - t0).toBeLessThan(5000);
    const loud = await fake('loud', 'head -c 2000000 /dev/zero | tr "\\0" "x"');
    expect(await runLimactlList({ bin: loud })).toMatchObject({ ok: false, code: 'too-long' });
  }, 20_000);
});

describe('which VMs', () => {
  it('a workspace is the ssh host minus `-vm`; slots in config order', () => {
    expect(vmNameOf('asf-ctl@asf-vm')).toBe('asf');
    expect(vmNameOf('asf-ctl@asf-2-vm')).toBe('asf-2');
    expect(vmNameOf('asf-ctl@localhost')).toBeNull();
    expect(vmNameOf('asf-ctl@-vm')).toBeNull();
    const slots = workspaceSlots({
      vm: {
        sshTarget: 'asf-ctl@asf-vm',
        slots: [{ sshTarget: 'asf-ctl@asf-2-vm' }, { sshTarget: 'asf-ctl@asf-3-vm' }],
      },
    });
    expect([...slots]).toEqual([
      ['asf', 1],
      ['asf-2', 2],
      ['asf-3', 3],
    ]);
  });
});

const NO_STATS: SlotStats = {
  os: null,
  memTotalBytes: null,
  memAvailableBytes: null,
  diskTotalBytes: null,
  diskUsedBytes: null,
  uptimeSeconds: null,
};

function harness(o: {
  list?: LimaListResult;
  sshTarget?: string;
  slots?: string[];
  adapter?: string;
  stats?: { count: number; stats(slot: number): Promise<SlotStats> };
  mask?: (s: string) => string;
}) {
  let now = Date.parse('2026-01-01T00:00:00.000Z');
  const logged: { event: string; fields?: Record<string, unknown> }[] = [];
  let listCalls = 0;
  const ctx: MachinesCtx = {
    config: {
      vm: { sshTarget: o.sshTarget ?? 'asf-ctl@asf-vm', slots: (o.slots ?? []).map((sshTarget) => ({ sshTarget })) },
    },
    sandbox: { adapter: o.adapter ?? 'poc-vm' },
    clock: { now: () => new Date(now), sleep: async () => {} },
    mask: o.mask ?? ((s) => s),
    log: {
      info: (event, fields) => logged.push({ event, ...(fields ? { fields } : {}) }),
      warn: (event, fields) => logged.push({ event, ...(fields ? { fields } : {}) }),
      error: (event, fields) => logged.push({ event, ...(fields ? { fields } : {}) }),
    },
    ...(o.stats ? { slotStats: o.stats } : {}),
    limaList: async () => {
      listCalls++;
      return o.list ?? { ok: true, text: '' };
    },
  };
  return {
    read: createMachinesRead(ctx),
    logged,
    listCalls: () => listCalls,
    setList: (list: LimaListResult) => {
      o.list = list;
    },
    advance: (ms: number) => {
      now += ms;
    },
  };
}

const ALL = lines(
  workspaceVm('asf'),
  workspaceVm('asf-2', 'Stopped'),
  ciVm('asf-ci-base', 'Stopped'),
  ciVm('asf-ci-2-1700000000'),
  ciVm('asf-ci-1-1700000300'),
  workspaceVm('my-dev-box'),
  workspaceVm('asf-staging'),
  workspaceVm('asf-ci-9'),
);

describe('the machines read', () => {
  it('not local: answers `not-local` and runs nothing', async () => {
    const h = harness({ adapter: 'e2b', list: { ok: true, text: ALL } });
    const v = await h.read({});
    expect(v).toEqual({ at: '2026-01-01T00:00:00.000Z', source: null, reason: 'not-local', machines: [] });
    expect(h.listCalls()).toBe(0);
  });

  it('no limactl, or limactl failed: the reason, no machines; the log has codes only', async () => {
    const h = harness({ list: { ok: false, reason: 'no-lima', code: 'no-limactl' } });
    expect(await h.read({})).toMatchObject({ source: null, reason: 'no-lima', machines: [] });
    const f = harness({ list: { ok: false, reason: 'failed', code: 'timeout' } });
    expect(await f.read({})).toMatchObject({ source: null, reason: 'failed', machines: [] });
    expect(f.logged).toEqual([{ event: 'machines.lima-failed', fields: { reason: 'failed', code: 'timeout' } }]);
  });

  it('keeps this config’s workspaces and ci-local’s VMs; drops a foreign VM and other factory instances', async () => {
    const h = harness({ list: { ok: true, text: ALL }, slots: ['asf-ctl@asf-2-vm'] });
    const v = await h.read({});
    expect(MachinesOutputSchema.parse(v)).toEqual(v);
    expect(v.source).toBe('lima');
    expect(v.machines.map((m) => [m.id, m.role, m.slot, m.ciSlot, m.state])).toEqual([
      ['asf', 'workspace', 1, null, 'running'],
      ['asf-2', 'workspace', 2, null, 'stopped'],
      ['asf-ci-base', 'ci-template', null, null, 'stopped'],
      ['asf-ci-1-1700000300', 'ci-runner', null, 1, 'running'],
      ['asf-ci-2-1700000000', 'ci-runner', null, 2, 'running'],
    ]);
    expect(v.machines[3]?.createdAt).toBe('2023-11-14T22:18:20.000Z');
    expect(v.machines[0]).toMatchObject({ kind: 'lima-vm', host: 'this-machine', createdAt: null });
    expect(JSON.stringify(v)).not.toMatch(/my-dev-box|asf-staging|asf-ci-9|\/Users/);
  });

  it('an instance named ci-base: its slot VM `asf-ci-base` is its workspace, not the CI template', async () => {
    const h = harness({ list: { ok: true, text: ALL }, sshTarget: 'asf-ctl@asf-ci-base-vm' });
    const v = await h.read({});
    expect(v.machines.find((m) => m.id === 'asf-ci-base')).toMatchObject({ role: 'workspace', slot: 1 });
    expect(v.machines.some((m) => m.id === 'asf')).toBe(false);
  });

  it('usage: each workspace from its own slot; CI VMs never probed; a failed probe is null', async () => {
    const asked: number[] = [];
    const stats = {
      count: 2,
      stats: async (k: number): Promise<SlotStats> => {
        asked.push(k);
        if (k === 2) throw new Error('runner stats failed (exit 2): unknown verb');
        return {
          os: 'Example Linux 1',
          memTotalBytes: 2 * GIB,
          memAvailableBytes: 0.5 * GIB,
          diskTotalBytes: 20 * GIB,
          diskUsedBytes: 4 * GIB,
          uptimeSeconds: 600,
        };
      },
    };
    const h = harness({ list: { ok: true, text: ALL }, slots: ['asf-ctl@asf-2-vm'], stats });
    const v = await h.read({});
    expect(asked.sort()).toEqual([1, 2]);
    expect(v.machines[0]).toMatchObject({
      os: 'Example Linux 1',
      memoryUsedBytes: 1.5 * GIB,
      diskUsedBytes: 4 * GIB,
      uptimeSeconds: 600,
    });
    expect(v.machines[1]).toMatchObject({ os: null, memoryUsedBytes: null, diskUsedBytes: null, uptimeSeconds: null });
    for (const m of v.machines.slice(2))
      expect(m).toMatchObject({ os: null, memoryUsedBytes: null, uptimeSeconds: null });
    expect(JSON.stringify(h.logged)).not.toContain('unknown verb');
  });

  it('one slot: slot 2 in the config but not in the sandbox is not probed, and is null', async () => {
    const asked: number[] = [];
    const stats = {
      count: 1,
      stats: async (k: number) => {
        asked.push(k);
        return { ...NO_STATS, uptimeSeconds: 5 };
      },
    };
    const h = harness({ list: { ok: true, text: ALL }, slots: ['asf-ctl@asf-2-vm'], stats });
    const v = await h.read({});
    expect(asked).toEqual([1]);
    expect(v.machines[0]?.uptimeSeconds).toBe(5);
    expect(v.machines[1]?.uptimeSeconds).toBeNull();
  });

  it('memory used is null when the guest reports more available than total', async () => {
    const stats = {
      count: 1,
      stats: async () => ({ ...NO_STATS, memTotalBytes: GIB, memAvailableBytes: 2 * GIB }),
    };
    const v = await harness({ list: { ok: true, text: ALL }, stats }).read({});
    expect(v.machines[0]?.memoryUsedBytes).toBeNull();
  });

  it('caches the list 15 s and the stats 60 s, single-flight', async () => {
    let probes = 0;
    const stats = {
      count: 1,
      stats: async () => {
        probes++;
        return NO_STATS;
      },
    };
    const h = harness({ list: { ok: true, text: ALL }, stats });
    await Promise.all([h.read({}), h.read({}), h.read({})]);
    expect([h.listCalls(), probes]).toEqual([1, 1]);
    h.advance(14_000);
    await h.read({});
    expect([h.listCalls(), probes]).toEqual([1, 1]);
    h.advance(2_000);
    await h.read({});
    expect([h.listCalls(), probes]).toEqual([2, 1]);
    h.advance(45_000);
    await h.read({});
    expect([h.listCalls(), probes]).toEqual([3, 2]);
  });

  it('a stopped VM shows no usage, even inside the 60 s stats cache; a restart reads afresh', async () => {
    let probes = 0;
    const stats = {
      count: 1,
      stats: async (): Promise<SlotStats> => {
        probes++;
        return { ...NO_STATS, os: 'Example Linux 1', uptimeSeconds: 600 + probes };
      },
    };
    const h = harness({ list: { ok: true, text: lines(workspaceVm('asf')) }, stats });
    expect((await h.read({})).machines[0]).toMatchObject({
      state: 'running',
      os: 'Example Linux 1',
      uptimeSeconds: 601,
    });
    // Stopped: the list (15 s) says so before the stats (60 s) expire; no usage is shown.
    h.setList({ ok: true, text: lines(workspaceVm('asf', 'Stopped')) });
    h.advance(16_000);
    expect((await h.read({})).machines[0]).toMatchObject({ state: 'stopped', os: null, uptimeSeconds: null });
    expect(probes).toBe(1);
    // Started again inside the 60 s: the numbers from before the stop are not shown, a new probe runs.
    h.setList({ ok: true, text: lines(workspaceVm('asf')) });
    h.advance(16_000);
    expect((await h.read({})).machines[0]).toMatchObject({ state: 'running', uptimeSeconds: 602 });
    expect(probes).toBe(2);
  });

  it('a stopped VM is not probed on every request: its failed probe is kept for 60 s', async () => {
    let probes = 0;
    const stats = {
      count: 1,
      stats: async (): Promise<SlotStats> => {
        probes++;
        throw new Error('ssh: connect refused');
      },
    };
    const h = harness({ list: { ok: true, text: lines(workspaceVm('asf', 'Stopped')) }, stats });
    for (let i = 0; i < 3; i++) {
      expect((await h.read({})).machines[0]).toMatchObject({ state: 'stopped', os: null });
      h.advance(10_000);
    }
    expect(probes).toBe(1);
  });

  it('a VM read while stopped reads afresh once it runs again, inside the 60 s stats cache', async () => {
    let probes = 0;
    let up = false;
    const stats = {
      count: 1,
      stats: async (): Promise<SlotStats> => {
        probes++;
        if (!up) throw new Error('ssh: connect refused');
        return { ...NO_STATS, os: 'Example Linux 1', uptimeSeconds: 30 };
      },
    };
    const h = harness({ list: { ok: true, text: lines(workspaceVm('asf', 'Stopped')) }, stats });
    expect((await h.read({})).machines[0]).toMatchObject({ state: 'stopped', os: null });
    expect(probes).toBe(1);
    // Started inside the 60 s that keep the failed read: it is dropped and a fresh read is waited for.
    up = true;
    h.setList({ ok: true, text: lines(workspaceVm('asf')) });
    h.advance(16_000);
    expect((await h.read({})).machines[0]).toMatchObject({
      state: 'running',
      os: 'Example Linux 1',
      uptimeSeconds: 30,
    });
    expect(probes).toBe(2);
    // Then the usual 60 s cache again: no probe per request.
    h.advance(16_000);
    await h.read({});
    expect(probes).toBe(2);
  });

  it('a stopped VM does not hold the answer for its probe', async () => {
    const stats = { count: 1, stats: () => new Promise<SlotStats>(() => {}) };
    const h = harness({ list: { ok: true, text: lines(workspaceVm('asf', 'Stopped')) }, stats });
    expect((await h.read({})).machines[0]).toMatchObject({ state: 'stopped', uptimeSeconds: null });
  });

  it('masks every string; a VM whose name the mask would change is dropped', async () => {
    const stats = { count: 1, stats: async () => ({ ...NO_STATS, os: 'Example Linux tok_ABC' }) };
    const mask = (s: string) => s.replace(/tok_[A-Z]+/g, '[masked]').replace('asf-ci-base', '[masked]');
    const v = await harness({ list: { ok: true, text: ALL }, stats, mask }).read({});
    expect(v.machines[0]?.os).toBe('Example Linux [masked]');
    expect(v.machines.some((m) => m.role === 'ci-template')).toBe(false);
  });
});

describe('the doors', () => {
  const TOKEN = 'T'.repeat(48);
  const SLACK = 'S'.repeat(48);
  const CONSOLE = 'C'.repeat(48);
  const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };

  it('the cli and the console reach it over HTTP; mcp, the session door and slack are refused before any handler', async () => {
    const seen: string[] = [];
    const h = harness({ list: { ok: true, text: ALL }, slots: ['asf-ctl@asf-2-vm'] });
    const api = createHttpApi({
      apiToken: TOKEN,
      slackApiToken: SLACK,
      consoleApiToken: CONSOLE,
      owner: { login: 'octo', id: 4242 },
      log: quiet,
      optional: {
        machines: async (input, caller) => {
          seen.push(`machines@${caller.door}`);
          return h.read(input);
        },
      },
    });
    for (const name of HTTP_ACTION_NAMES) {
      api.forModule(ACTION_OWNERS[name]).handle(name, async () => {
        throw new ApiError('not-found', 'stub');
      });
    }
    const url = await api.listen(0);
    try {
      expect(api.optionalActions()).toContain('machines');
      const cli = createApiClient({ baseUrl: url, apiToken: TOKEN, door: { kind: 'cli' } });
      const v = (await cli.machines?.({})) as MachinesOutput;
      expect(MachinesOutputSchema.parse(v)).toEqual(v);
      expect(v.machines.map((m) => m.id)).toEqual([
        'asf',
        'asf-2',
        'asf-ci-base',
        'asf-ci-1-1700000300',
        'asf-ci-2-1700000000',
      ]);
      expect(JSON.stringify(v)).not.toMatch(/my-dev-box|asf-staging|\/Users/);
      const con = createConsoleApiClient({ baseUrl: url, apiToken: CONSOLE });
      expect(await con.machines({})).toEqual(v);
      for (const who of [
        { door: 'mcp' as const },
        { door: 'mcp' as const, sessionUserId: 4242 },
        { door: 'slack' as const },
      ]) {
        await expect(api.invokeOptional('machines', {}, who)).rejects.toMatchObject({
          code: 'forbidden',
          rule: 'door',
        });
      }
      const post = (token: string | null, body: unknown) =>
        fetch(`${url}/v1/machines`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify(body),
        });
      expect((await post(SLACK, {})).status).toBe(403);
      expect((await post(null, {})).status).toBe(401);
      // The input is `{}`, strict: nothing from a request reaches the host command.
      expect((await post(TOKEN, { bin: '/bin/sh' })).status).toBe(400);
      expect(seen).toEqual(['machines@cli', 'machines@console']);
    } finally {
      await api.close();
    }
  });
});
