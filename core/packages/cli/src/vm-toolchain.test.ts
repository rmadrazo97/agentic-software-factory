// AU-7 (plan-autonomy §3; issue #5): `factory vm toolchain sync`, the status and config lines, and
// the VM script's refusals (`vm/toolchain.sh plan`: no root, no network, nothing changed). AU-9
// (issues #3, #7): the portable token check and the local-mode sandbox line.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localModeView, type VmToolchainsView } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_MODE_SANDBOX_LINE, localModeSandboxLine } from './render-sandbox.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';
import { configView, factoryStatus } from './testing/fixtures.js';

const CORE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const TOOLCHAIN_SH = join(CORE, 'vm', 'toolchain.sh');
const LOCK = join(CORE, 'vm', 'toolchains.lock');
const POC_SH = join(CORE, 'scripts', 'poc.sh');

let t: TestEnv;
beforeEach(async () => {
  t = await makeTestEnv();
});
afterEach(async () => {
  await t.cleanup();
});

const rusty = {
  name: 'getrusty',
  toolchains: {
    rust: '1.91.1',
    rustComponents: ['clippy' as const, 'rustfmt' as const],
    packages: ['libxkbcommon-dev', 'libgtk-3-dev'],
  },
};
const COMMIT = 'c'.repeat(40);

/** The PoC VM's optional `vmToolchains` action, as a service on that adapter serves it. */
function serveVm(apps: VmToolchainsView['apps'], check: VmToolchainsView['check'] = null): void {
  t.server.onOptional('vmToolchains', () => ({ appliedCommit: COMMIT, apps, check }));
}

describe('AU-7: factory vm toolchain sync', () => {
  it('runs poc.sh toolchain-sync with the merged plan (Node 24, Rust, the GUI libraries)', async () => {
    serveVm([rusty]);
    expect(await t.run('vm', 'toolchain', 'sync')).toBe(0);
    expect(t.scripts).toEqual([
      {
        path: '/fake/scripts/poc.sh',
        args: [
          '--instance',
          'default',
          'toolchain-sync',
          'node=24',
          'rust=1.91.1',
          'rust_components=clippy,rustfmt',
          'packages=build-essential,libgtk-3-dev,libxkbcommon-dev,pkg-config',
        ],
      },
    ]);
    expect(t.stdout()).toContain('VM plan: node 24, rust 1.91.1 (clippy, rustfmt)');
  });

  it('no app declares anything: the sync still holds the VM at Node 24 (an older VM gets it too)', async () => {
    serveVm([]);
    expect(await t.run('vm', 'toolchain', 'sync')).toBe(0);
    expect(t.scripts[0]?.args).toEqual([
      '--instance',
      'default',
      'toolchain-sync',
      'node=24',
      'rust=',
      'rust_components=',
      'packages=',
    ]);
  });

  // Issue #5: Postgres for store tests travels as its apt package; poc.sh's keys are unchanged.
  it('an app that asks for postgres gets its server package in the sync, and config shows it', async () => {
    serveVm([{ name: 'store', toolchains: { postgres: 16 } }]);
    expect(await t.run('vm', 'toolchain', 'sync')).toBe(0);
    expect(t.scripts[0]?.args).toEqual([
      '--instance',
      'default',
      'toolchain-sync',
      'node=24',
      'rust=',
      'rust_components=',
      'packages=postgresql-16',
    ]);
    expect(t.stdout()).toContain('store            postgres 16');
  });

  it('--dry-run prints the plan and runs nothing', async () => {
    serveVm([rusty]);
    expect(await t.run('vm', 'toolchain', 'sync', '--dry-run')).toBe(0);
    expect(t.scripts).toEqual([]);
    expect(t.stdout()).toContain('Dry run: nothing was installed.');
  });

  it('apps that disagree are refused by name and nothing runs', async () => {
    serveVm([rusty, { name: 'older', toolchains: { rust: '1.80.0' } }]);
    expect(await t.run('vm', 'toolchain', 'sync')).not.toBe(0);
    expect(t.scripts).toEqual([]);
    expect(t.stderr()).toContain('apps getrusty and older want Rust 1.91.1 and 1.80.0');
  });

  it('a service not on the PoC VM (no such route) is refused and nothing runs', async () => {
    expect(await t.run('vm', 'toolchain', 'sync')).not.toBe(0);
    expect(t.scripts).toEqual([]);
    expect(t.stderr()).toContain('the service does not run on the PoC VM');
  });

  it('a failing script is reported, never shown as synced', async () => {
    await t.cleanup();
    t = await makeTestEnv({ scriptExit: 1 });
    serveVm([rusty]);
    expect(await t.run('vm', 'toolchain', 'sync')).not.toBe(0);
    expect(t.stdout()).not.toContain('Synced.');
  });
});

describe('AU-7: status and config lines', () => {
  it('status shows wanted against found only when the VM action answers with a check', async () => {
    t.server.on('status', () => factoryStatus());
    expect(await t.run('status')).toBe(0);
    expect(t.stdout()).not.toContain('toolchains');
    serveVm([rusty], {
      status: 'fail',
      rule: 'toolchain-missing',
      wanted: { node: 24, rust: '1.91.1' },
      found: { node: '24.23.0', rust: null },
    });
    expect(await t.run('status')).toBe(0);
    expect(t.stdout()).toContain(
      'toolchains   fail (toolchain-missing)  wanted node 24, rust 1.91.1; found node 24.23.0, rust -  run: factory vm toolchain sync',
    );
  });

  it('status --json stays status’s own answer (no toolchain field)', async () => {
    t.server.on('status', () => factoryStatus());
    serveVm([rusty], {
      status: 'ok',
      wanted: { node: 24, rust: '1.91.1' },
      found: { node: '24.23.0', rust: '1.91.1' },
    });
    expect(await t.run('status', '--json')).toBe(0);
    expect(t.stdout()).not.toContain('toolchain');
  });

  it('config lists an app’s declared toolchains', async () => {
    t.server.on('config', () =>
      configView({
        apps: [
          { name: 'getrusty', repo: { owner: 'owner', name: 'getrusty' }, url: 'https://github.com/owner/getrusty' },
        ],
      }),
    );
    serveVm([rusty]);
    expect(await t.run('config')).toBe(0);
    expect(t.stdout()).toContain('toolchains: rust 1.91.1 (clippy, rustfmt), packages libxkbcommon-dev libgtk-3-dev');
  });
});

describe('AU-9 (issue #7): the sandbox line of factory config', () => {
  it('local mode names the Lima VM instead of "no run starts"', async () => {
    t.server.on('config', () => configView({ sandbox: null }));
    t.server.on('status', () => {
      const s = factoryStatus();
      s.health.localMode = localModeView();
      return s;
    });
    expect(await t.run('config')).toBe(0);
    expect(t.stdout()).toContain(LOCAL_MODE_SANDBOX_LINE);
    expect(t.stdout()).not.toContain('no run starts');
  });

  it('names the instance’s own VM (AU-11): asf for default, asf-<name> otherwise', () => {
    expect(localModeSandboxLine()).toBe(LOCAL_MODE_SANDBOX_LINE);
    expect(localModeSandboxLine('default')).toBe(LOCAL_MODE_SANDBOX_LINE);
    expect(localModeSandboxLine('work')).toBe("sandbox        Lima VM 'asf-work' (poc-vm), open egress — local mode");
  });

  it('cloud mode with no sandbox block keeps the refusal line', async () => {
    t.server.on('config', () => configView({ sandbox: null }));
    t.server.on('status', () => factoryStatus());
    expect(await t.run('config')).toBe(0);
    expect(t.stdout()).toContain('sandbox        none configured: no run starts (isolation-unavailable)');
  });
});

// ---- the shell scripts, under this machine's bash, grep and coreutils ----

function tmp(): string {
  return mkdtempSync(join(tmpdir(), 'asf-au7-'));
}

describe('AU-7: vm/toolchain.sh plan (the VM script, checked without root or network)', () => {
  let dir: string;
  beforeEach(() => {
    dir = tmp();
    copyFileSync(LOCK, join(dir, 'toolchains.lock'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const plan = (env: string, arch = 'x86_64') => {
    writeFileSync(join(dir, 'toolchains.env'), env);
    return spawnSync('bash', [TOOLCHAIN_SH, 'plan', '--src', dir, '--arch', arch], { encoding: 'utf8' });
  };

  it('pins each download to the table: URL and sha256 per machine', () => {
    const r = plan('node=24\nrust=1.91.1\nrust_components=clippy,rustfmt\npackages=libxkbcommon-dev,libgtk-3-dev\n');
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(
      /^node 24\.\d+\.\d+ x86_64 [0-9a-f]{64} https:\/\/nodejs\.org\/dist\/v24\.\d+\.\d+\/node-v24\.\d+\.\d+-linux-x64\.tar\.xz$/m,
    );
    expect(r.stdout).toMatch(
      /^rustup \d+\.\d+\.\d+ x86_64 [0-9a-f]{64} https:\/\/static\.rust-lang\.org\/rustup\/archive\/\d+\.\d+\.\d+\/x86_64-unknown-linux-gnu\/rustup-init$/m,
    );
    expect(r.stdout).toContain('rust 1.91.1 components clippy,rustfmt');
    expect(r.stdout).toContain('apt libxkbcommon-dev libgtk-3-dev');
    expect(plan('node=default\n', 'aarch64').stdout).toMatch(/^node 24\.\d+\.\d+ aarch64 [0-9a-f]{64} .*linux-arm64/m);
  });

  // Issue #5: the pinned pnpm for the corepack cache, on every plan, and Postgres binaries only.
  it('pins pnpm for the corepack cache on both machines (the same tarball)', () => {
    const x = plan('node=default\n').stdout;
    const a = plan('node=default\n', 'aarch64').stdout;
    const re =
      /^pnpm (\d+\.\d+\.\d+) (x86_64|aarch64) ([0-9a-f]{64}) https:\/\/registry\.npmjs\.org\/pnpm\/-\/pnpm-\1\.tgz$/m;
    expect(x).toMatch(re);
    expect(a).toMatch(re);
    expect(re.exec(x)?.[3]).toBe(re.exec(a)?.[3]);
    expect(x).not.toContain('postgres');
  });

  it('a postgresql-<major> package is the server binaries, no cluster; two majors are refused', () => {
    const r = plan('node=24\npackages=libpq-dev,postgresql-16\n');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('apt libpq-dev postgresql-16');
    expect(r.stdout).toContain('postgres 16 binaries only, no cluster');
    const two = plan('node=24\npackages=postgresql-16,postgresql-17\n');
    expect(two.status).toBe(1);
    expect(two.stderr).toContain('one Postgres major at most');
  });

  it('refuses a table with no pnpm pin, rather than let corepack fetch pnpm unchecked', () => {
    writeFileSync(join(dir, 'toolchains.lock'), `node 24.1.0 x86_64 ${'a'.repeat(64)}\n`);
    const r = plan('node=24\n');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('pnpm has no single pinned checksum');
  });

  it('refuses a Node major the table does not pin, rather than download it unchecked', () => {
    const r = plan('node=20\n');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('Node 20 has no single pinned checksum');
  });

  it('refuses a machine with no rustup pin, a bad lock line, a short checksum', () => {
    writeFileSync(join(dir, 'toolchains.lock'), `node 24.1.0 x86_64 ${'a'.repeat(64)}\n`);
    expect(plan('node=24\nrust=1.91.1\n').stderr).toContain('rustup-init has no single pinned checksum');
    writeFileSync(join(dir, 'toolchains.lock'), `node 24.1.0 x86_64 ${'a'.repeat(63)}\n`);
    expect(plan('node=24\n').stderr).toContain('bad sha256');
    writeFileSync(join(dir, 'toolchains.lock'), 'node 24.1.0 x86_64 deadbeef; rm -rf /\n');
    expect(plan('node=24\n').status).toBe(1);
  });

  it.each([
    ['an option as a package', 'node=24\npackages=--allow-unauthenticated\n', 'not a plain Ubuntu package name'],
    ['a package with a version', 'node=24\npackages=libgtk-3-dev=3.24\n', 'bad toolchains.env line'],
    ['a Rust channel', 'node=24\nrust=stable\n', 'rust must be an exact release'],
    ['components without Rust', 'node=24\nrust_components=clippy\n', 'rust_components needs rust'],
    ['an unknown component', 'node=24\nrust=1.91.1\nrust_components=miri\n', 'unknown rust component'],
    ['an unknown key', 'node=24\npython=3\n', 'unknown toolchains.env key'],
    ['a key twice', 'node=24\nnode=22\n', 'sets node twice'],
    ['shell text', 'node=$(id)\n', 'bad toolchains.env line'],
  ])('refuses %s', (_what, env, message) => {
    const r = plan(env);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(message);
  });
});

describe('AU-9 (issue #3): asf_token_ok, the API token check, under this machine’s bash and tools', () => {
  let dir: string;
  beforeEach(() => {
    dir = tmp();
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const ok = (content: string) => {
    const f = join(dir, 'tok');
    writeFileSync(f, content);
    // Sourcing poc.sh runs nothing (it only defines the shared functions).
    return spawnSync('bash', ['-c', 'source "$1"; asf_token_ok "$2"', 'x', POC_SH, f]).status === 0;
  };

  it('accepts 32 to 256 token characters (the 256 bound BSD grep could not express)', () => {
    expect(ok('a'.repeat(64))).toBe(true);
    expect(ok(`${'a'.repeat(64)}\n`)).toBe(true);
    expect(ok('A0._~+/=-'.repeat(4))).toBe(true);
    expect(ok('b'.repeat(256))).toBe(true);
  });

  it('refuses short, long, empty, multi-line and foreign-character tokens', () => {
    expect(ok('a'.repeat(31))).toBe(false);
    expect(ok('a'.repeat(257))).toBe(false);
    expect(ok('')).toBe(false);
    expect(ok(`${'a'.repeat(40)}\n${'b'.repeat(40)}\n`)).toBe(false);
    expect(ok(`${'a'.repeat(40)} b`)).toBe(false);
    expect(ok(`${'a'.repeat(40)}$`)).toBe(false);
  });

  it('no script in core/scripts asks grep for a repetition bound over 255 (RE_DUP_MAX)', () => {
    const r = spawnSync(
      'bash',
      [
        '-c',
        'grep -nE "\\{[0-9]*,?(2(5[6-9]|[6-9][0-9])|[3-9][0-9]{2}|[0-9]{4,})\\}" "$1"/*.sh || true',
        'x',
        join(CORE, 'scripts'),
      ],
      { encoding: 'utf8' },
    );
    expect(r.stdout.split('\n').filter((l) => /grep/.test(l))).toEqual([]);
  });
});
