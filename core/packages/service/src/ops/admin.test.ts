// V8-11's `factory-admin` commands and binary entry (plan-v0.8 3.1), and `GET /healthz`'s fixed
// fields: usage, the restore check from stdin (exit 0 only when it passed), the dump, the health
// JSON, and the entry's fail-closed adapters when wiring exports none.
import { Readable } from 'node:stream';
import type { Store } from '@asf/api';
import { ageFile } from '@asf/seams/contract';
import { FakeDumpStore } from '@asf/seams/fakes';
import { describe, expect, it } from 'vitest';
import { ADMIN_EXIT, type AdminDeps, runAdmin } from '../admin.js';
import type { ServiceConfig } from '../context.js';
import { createHealthz, HealthzSchema, runningRelease } from '../health.js';
import { notWiredLaunchParts } from '../launch-context.js';
import {
  makeDumpCommand,
  makeHealthCommand,
  makeReleaseOfferedCommand,
  makeRestoreCheckCommand,
  OPS_ADMIN_COMMANDS,
} from './admin.js';
import type { DbTools } from './db-tools.js';
import { adminMain, wiredAdminAdapters } from './factory-admin.js';
import { FakeOpsStore } from './testing/fake-ops-store.js';

const T = new Date('2026-12-01T12:00:00Z');
const IDENTITY = `AGE-SECRET-KEY-1${'Q'.repeat(58)}`;
const COUNTS = { 'public.runs': 3 };
const DIGEST = `sha256:${'a'.repeat(64)}`;

const tools: DbTools = {
  async snapshot() {
    return { id: '00000003-00000002-1', counts: COUNTS, release: async () => undefined };
  },
  dumpEncrypted() {
    return { data: Readable.from([ageFile()]), done: Promise.resolve() };
  },
  async restoreScratch(encrypted) {
    for await (const _ of encrypted) {
      // drain
    }
    return COUNTS;
  },
  async dropScratch() {},
};

function deps(o: { dump?: boolean } = {}) {
  const store = new FakeOpsStore(() => T);
  const dumpStore = new FakeDumpStore(() => T);
  const out: string[] = [];
  const err: string[] = [];
  const config = {
    postgres: { url: 'postgresql://asf@localhost/asf?host=/run/postgresql' },
    deploy: o.dump === false ? {} : { dump: { recipients: [`age1${'q'.repeat(58)}`], at: '02:30' } },
    telemetry: { enabled: false },
  } as unknown as ServiceConfig;
  const d = {
    store: store as unknown as Store,
    config,
    tracker: notWiredLaunchParts().tracker,
    dumpStore,
    clock: { now: () => T, sleep: async () => undefined },
    io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) },
  } satisfies AdminDeps;
  return { d, store, dumpStore, out, err };
}

const opts = { tools: () => tools, readStdin: async () => Buffer.from(`${IDENTITY}\n`) };

describe('factory-admin: the ops commands', () => {
  it('restore --check --identity -: exit 0 only when it passed; the identity from stdin', async () => {
    const e = deps();
    const restore = makeRestoreCheckCommand(opts);
    const dump = makeDumpCommand(opts);
    expect(await restore.run(['--check', '--identity', '-'], e.d)).toEqual({
      code: ADMIN_EXIT.failed,
      out: 'restore check failed: no-dump',
    });
    expect((await dump.run([], e.d)).code).toBe(ADMIN_EXIT.ok);
    const r = await restore.run(['--check', '--identity', '-'], e.d);
    expect(r.code).toBe(ADMIN_EXIT.ok);
    expect(r.out).toMatch(/^restore check passed: asf-20261201T120000Z\.dump\.age \(1 tables, row counts equal\)$/);
    expect(e.store.state.restoreCheckedAt).toEqual(T);
  });

  it('restore: bad usage, an unreadable identity, a wrong one', async () => {
    const e = deps();
    for (const args of [
      [],
      ['--check'],
      ['--identity', '-'],
      ['--check', '--identity'],
      ['--check', '--identity', '-', 'x'],
    ]) {
      expect((await makeRestoreCheckCommand(opts).run(args, e.d)).code, args.join(' ')).toBe(ADMIN_EXIT.usage);
    }
    const tty = makeRestoreCheckCommand({ ...opts, readStdin: async () => Promise.reject(new Error('tty')) });
    expect((await tty.run(['--check', '--identity', '-'], e.d)).code).toBe(ADMIN_EXIT.usage);
    // Security review 7: a file is refused (it would sit in the container's writable layer); stdin only.
    expect(await makeRestoreCheckCommand(opts).run(['--check', '--identity', '/media/usb/key.txt'], e.d)).toEqual({
      code: ADMIN_EXIT.usage,
      out: 'pipe the identity on stdin (--identity -); a file is refused',
    });
  });

  it('release-offered records the offer patch.stale counts from (correctness review 3)', async () => {
    const e = deps();
    const cmd = makeReleaseOfferedCommand();
    expect(await cmd.run(['v0.8.1'], e.d)).toEqual({
      code: ADMIN_EXIT.ok,
      out: `offered release recorded: v0.8.1 on ${e.d.clock.now().toISOString().slice(0, 10)}`,
    });
    let state = await e.d.store.getFactoryState();
    expect(state.lastOfferedRelease).toBe('v0.8.1');
    expect(state.offeredAt?.getTime()).toBe(e.d.clock.now().getTime());
    expect((await cmd.run(['v0.8.2', '--at', '2026-11-20'], e.d)).code).toBe(ADMIN_EXIT.ok);
    state = await e.d.store.getFactoryState();
    expect(state.offeredAt?.toISOString()).toBe('2026-11-20T00:00:00.000Z');
    for (const args of [
      [],
      ['bad release'],
      ['v1', '--at'],
      ['v1', '--at', '2026-13-40'],
      ['v1', '--at', '2999-01-01'],
    ]) {
      expect((await cmd.run(args, e.d)).code, args.join(' ')).toBe(ADMIN_EXIT.usage);
    }
  });

  it('dump [--if-older-hours N]: stored, skipped, or failed with a code', async () => {
    const e = deps();
    const dump = makeDumpCommand(opts);
    expect(await dump.run([], e.d)).toEqual({
      code: ADMIN_EXIT.ok,
      out: 'dump stored: asf-20261201T120000Z.dump.age (1 tables)',
    });
    expect(await dump.run(['--if-older-hours', '20'], e.d)).toEqual({
      code: ADMIN_EXIT.ok,
      out: 'dump skipped: the last is 0 h old',
    });
    for (const args of [['--if-older-hours'], ['--if-older-hours', '-1'], ['--force']]) {
      expect((await dump.run(args, e.d)).code).toBe(ADMIN_EXIT.usage);
    }
    expect(await dump.run([], deps({ dump: false }).d)).toEqual({
      code: ADMIN_EXIT.failed,
      out: 'dump failed: no-dump-config',
    });
  });

  it('health: the fixed fields as JSON', async () => {
    const e = deps();
    const h = makeHealthCommand({
      env: { ASF_RELEASE: '0.8.0', ASF_SERVICE_IMAGE: `r.example/asf/service@${DIGEST}` },
    });
    const r = await h.run([], e.d);
    expect(r.code).toBe(ADMIN_EXIT.ok);
    const v = HealthzSchema.parse(JSON.parse(r.out));
    expect(v).toMatchObject({
      version: '0.8.0',
      imageDigest: DIGEST,
      isolation: { status: 'unknown', rule: 'not-probed' },
      export: { on: false, backlog: 0, oldestAgeSeconds: null },
      lastDumpAgeHours: null,
      restoreCheckAgeHours: null,
      lastOfferedRelease: null,
    });
    expect((await h.run(['x'], e.d)).code).toBe(ADMIN_EXIT.usage);
  });

  it("the three commands, by name, for admin.ts's table", () => {
    expect(OPS_ADMIN_COMMANDS.map((c) => c.name)).toEqual(['restore', 'dump', 'health', 'release-offered']);
  });
});

describe('the factory-admin binary', () => {
  function io() {
    const out: string[] = [];
    const err: string[] = [];
    return { out, err, io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) } };
  }

  it('help needs no config or store; a bad config or store fails with fixed text', async () => {
    const a = io();
    expect(await adminMain(['help'], { io: a.io, configPath: '/nonexistent' })).toBe(ADMIN_EXIT.ok);
    expect(a.out.length).toBeGreaterThan(0);
    const b = io();
    expect(
      await adminMain(['restore', '--check', '--identity', '-'], {
        io: b.io,
        loadConfig: async () => Promise.reject(new Error('/etc/asf/service.yaml: secret-ish detail')),
      }),
    ).toBe(ADMIN_EXIT.failed);
    expect(b.err).toEqual(['factory-admin: service.yaml could not be loaded']);
    const c = io();
    expect(await adminMain(['--config'], { io: c.io })).toBe(ADMIN_EXIT.usage);
  });

  it('without wired adapters, the dump store is the fail-closed placeholder; the store is closed', async () => {
    const e = deps();
    let closed = false;
    const store = Object.assign(e.store, {
      close: async () => {
        closed = true;
      },
    }) as unknown as Store;
    const a = io();
    const code = await adminMain(['--config', '/x/service.yaml', 'dump'], {
      io: a.io,
      loadConfig: async () => e.d.config,
      openStore: async () => store,
      adapters: wiredAdminAdapters({}),
    });
    // The table's `dump` is admin.ts's (request V8-11 §2); until then it is an unknown command.
    expect([ADMIN_EXIT.failed, ADMIN_EXIT.usage]).toContain(code);
    expect(closed).toBe(true);
    expect(e.dumpStore.received).toEqual([]);
    expect(
      await notWiredLaunchParts()
        .dumpStore.latest()
        .catch((x: Error) => x.message),
    ).toMatch(/unavailable/);
  });

  it("wiredAdminAdapters takes wiring's export when it has one", async () => {
    const dumpStore = new FakeDumpStore();
    const f = wiredAdminAdapters({ adminAdapters: async () => ({ dumpStore }) });
    expect(await f({} as ServiceConfig)).toEqual({ dumpStore });
    expect(await wiredAdminAdapters({})({} as ServiceConfig)).toEqual({});
  });

  it('runAdmin lists the table; V8-0 imports restoreCheckCommand from ops', async () => {
    const a = io();
    await runAdmin(['help'], { io: a.io } as unknown as AdminDeps);
    expect(a.out.some((l) => l.startsWith('restore --check --identity'))).toBe(true);
  });
});

describe('GET /healthz: fixed fields', () => {
  const report = async () => ({
    vm: { status: 'fail' as const, rule: 'vm-unreachable' },
    export: { on: true, backlog: 4, oldestAgeSeconds: 30 },
  });

  it('ages in whole hours, the offered release with its age in days, the image digest only', async () => {
    const store = new FakeOpsStore(() => T);
    store.state.lastDumpAt = new Date('2026-12-01T02:30:00Z');
    store.state.restoreCheckedAt = new Date('2026-11-30T12:00:00Z');
    store.state.lastOfferedRelease = '0.8.1';
    store.state.offeredAt = new Date('2026-11-20T00:00:00Z');
    const v = await createHealthz({
      health: { report },
      store,
      now: () => T,
      env: {
        ASF_RELEASE: '0.8.0',
        ASF_BUILT_AT: '2026-11-29T12:00:00Z',
        ASF_SERVICE_IMAGE: `registry.acme.example/asf/service@${DIGEST}`,
      },
      hostUpdatedAt: async () => new Date('2026-12-01T06:00:00Z'),
    }).read();
    expect(v).toEqual({
      version: '0.8.0',
      imageDigest: DIGEST,
      isolation: { status: 'fail', rule: 'vm-unreachable' },
      export: { on: true, backlog: 4, oldestAgeSeconds: 30 },
      lastDumpAgeHours: 9,
      restoreCheckAgeHours: 24,
      hostUpdateAgeHours: 6,
      imageAgeHours: 48,
      lastOfferedRelease: { release: '0.8.1', offeredAgeDays: 11 },
    });
    // No registry host or path: the digest alone.
    expect(JSON.stringify(v)).not.toContain('registry.acme.example');
  });

  it('nothing known reads null; a store down never fails the read', async () => {
    const v = await createHealthz({
      health: { report: async () => ({ vm: { status: 'unknown' as const, rule: 'not-probed' } }) },
      store: { getFactoryState: async () => Promise.reject(new Error('down')) },
      now: () => T,
      env: { ASF_RELEASE: 'has spaces', ASF_SERVICE_IMAGE: 'asf-service:local', ASF_BUILT_AT: 'nope' },
      hostUpdatedAt: async () => null,
    }).read();
    expect(v).toEqual({
      version: null,
      imageDigest: null,
      isolation: { status: 'unknown', rule: 'not-probed' },
      export: null,
      lastDumpAgeHours: null,
      restoreCheckAgeHours: null,
      hostUpdateAgeHours: null,
      imageAgeHours: null,
      lastOfferedRelease: null,
    });
    expect(runningRelease({})).toBeNull();
  });
});
