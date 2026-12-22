// AU-7 (plan-autonomy §3): the VM toolchain plan, the pinned checksum table's format, and the
// status check. The table is read from the repo (`core/vm/toolchains.lock`): its format is checked
// here because its values cannot be checked offline.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ACTION_NAMES, ACTIONS, OPTIONAL_ACTIONS } from './actions.js';
import { OnboardInputSchema } from './steps.js';
import {
  APT_PACKAGE_RE,
  parseToolchainLock,
  parseToolchainProbe,
  planVmToolchains,
  TOOLCHAIN_LOCK_ARCHES,
  toolchainSyncArgs,
  toolchainsCheck,
  VM_DEFAULT_NODE_MAJOR,
  VM_NODE_MAJORS,
  VM_POSTGRES_MAJORS,
} from './toolchains.js';

const CORE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const VM_DIR = join(CORE_DIR, 'vm');
const LOCK = readFileSync(join(VM_DIR, 'toolchains.lock'), 'utf8');

describe('AU-7: vm/toolchains.lock, the pinned checksum table', () => {
  it('every line is a comment or "<node|rustup|pnpm> <x.y.z> <x86_64|aarch64> <sha256>", none twice', () => {
    const { entries, problems } = parseToolchainLock(LOCK);
    expect(problems).toEqual([]);
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) expect(e.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('pins exactly the Node majors VM_NODE_MAJORS names, one version each, on both machines', () => {
    const { entries } = parseToolchainLock(LOCK);
    const majors = [...new Set(entries.filter((e) => e.kind === 'node').map((e) => Number(e.version.split('.')[0])))];
    expect(majors.sort()).toEqual([...VM_NODE_MAJORS].sort());
    expect(VM_NODE_MAJORS).toContain(VM_DEFAULT_NODE_MAJOR);
    for (const major of VM_NODE_MAJORS) {
      for (const arch of TOOLCHAIN_LOCK_ARCHES) {
        const n = entries.filter((e) => e.kind === 'node' && e.arch === arch && e.version.startsWith(`${major}.`));
        expect(n, `node ${major} ${arch}`).toHaveLength(1);
      }
    }
    for (const arch of TOOLCHAIN_LOCK_ARCHES) {
      expect(entries.filter((e) => e.kind === 'rustup' && e.arch === arch)).toHaveLength(1);
    }
  });

  // Issue #5: the VM's corepack cache holds the pnpm the factory itself pins, so a factory run's
  // `pnpm install` never downloads pnpm; the tarball is one file, the same on both machines.
  it('pins one pnpm, the version core/package.json names, with one checksum for both machines', () => {
    const { entries } = parseToolchainLock(LOCK);
    const pnpm = entries.filter((e) => e.kind === 'pnpm');
    expect(pnpm.map((e) => e.arch).sort()).toEqual([...TOOLCHAIN_LOCK_ARCHES].sort());
    expect(new Set(pnpm.map((e) => `${e.version} ${e.sha256}`)).size).toBe(1);
    const pkg = JSON.parse(readFileSync(join(CORE_DIR, 'package.json'), 'utf8')) as { packageManager?: string };
    expect(pkg.packageManager).toBe(`pnpm@${pnpm[0]?.version}`);
  });

  // AU fixes S-L5: a package name ends in a letter or digit, in the schema, the API and the VM script.
  it('an apt package name must end in a letter or digit (API, factory schema and toolchain.sh agree)', () => {
    for (const ok of ['libgtk-3-dev', 'pkg-config', 'python3.12', 'xz-utils', 'ab', 'x'.repeat(63)])
      expect(APT_PACKAGE_RE.test(ok), ok).toBe(true);
    // A trailing `-` asks apt to remove the package, a trailing `+` to install another one; `g++`
    // is refused with them (`build-essential` brings it).
    for (const bad of ['libfoo-', 'gcc+', 'g++', 'lib.', 'a', '-o', 'x'.repeat(64), 'Foo', 'a b'])
      expect(APT_PACKAGE_RE.test(bad), bad).toBe(false);
    const sh = readFileSync(join(VM_DIR, 'toolchain.sh'), 'utf8');
    expect(sh).toContain(`readonly PACKAGE_RE='${APT_PACKAGE_RE.source}'`);
  });

  it('toolchain.sh defaults to VM_DEFAULT_NODE_MAJOR', () => {
    const sh = readFileSync(join(VM_DIR, 'toolchain.sh'), 'utf8');
    expect(sh).toContain(`readonly DEFAULT_NODE_MAJOR=${VM_DEFAULT_NODE_MAJOR} `);
  });

  it('the parser refuses a bad line, a short checksum, an unknown kind or machine and a repeat', () => {
    const sha = 'a'.repeat(64);
    expect(parseToolchainLock(`node 24.1.0 x86_64 ${sha}\n`).problems).toEqual([]);
    expect(parseToolchainLock(`node 24.1.0 x86_64 ${sha.slice(1)}\n`).problems).toHaveLength(1);
    expect(parseToolchainLock(`python 3.12.0 x86_64 ${sha}\n`).problems).toHaveLength(1);
    expect(parseToolchainLock(`node 24.1.0 riscv64 ${sha}\n`).problems).toHaveLength(1);
    expect(parseToolchainLock(`node 24 x86_64 ${sha}\n`).problems).toHaveLength(1);
    expect(parseToolchainLock(`node 24.1.0 x86_64 ${sha}\nnode 24.1.0 x86_64 ${sha}\n`).problems).toHaveLength(1);
    expect(parseToolchainLock(`node 24.1.0 x86_64 ${sha}\nnode 24.2.0 x86_64 ${sha}\n`).problems).toEqual([
      'node 24 has more than one version for x86_64',
    ]);
    expect(parseToolchainLock(`pnpm 10.28.0 aarch64 ${sha}\n`).problems).toEqual([]);
    expect(parseToolchainLock(`pnpm 10.28.0 x86_64 ${sha}\npnpm 9.15.0 x86_64 ${sha}\n`).problems).toEqual([
      'pnpm has more than one version for x86_64',
    ]);
  });
});

describe('AU-7: planVmToolchains', () => {
  it('no declaration: Node 24 only, nothing else', () => {
    expect(planVmToolchains([{ name: 'a' }])).toEqual({
      ok: true,
      plan: { node: 24, rust: null, rustComponents: [], packages: [] },
    });
  });

  it('the getrusty case: Rust 1.91.1 with the GUI -dev libraries, plus the implied C toolchain', () => {
    const r = planVmToolchains([
      {
        name: 'getrusty',
        toolchains: {
          rust: '1.91.1',
          rustComponents: ['rustfmt', 'clippy'],
          packages: ['libxkbcommon-dev', 'libgtk-3-dev', 'libxcb1-dev'],
        },
      },
      { name: 'web', toolchains: { node: 24, packages: ['libgtk-3-dev'] } },
    ]);
    expect(r).toEqual({
      ok: true,
      plan: {
        node: 24,
        rust: '1.91.1',
        rustComponents: ['clippy', 'rustfmt'],
        packages: ['build-essential', 'libgtk-3-dev', 'libxcb1-dev', 'libxkbcommon-dev', 'pkg-config'],
      },
    });
    if (r.ok) {
      expect(toolchainSyncArgs(r.plan)).toEqual([
        'node=24',
        'rust=1.91.1',
        'rust_components=clippy,rustfmt',
        'packages=build-essential,libgtk-3-dev,libxcb1-dev,libxkbcommon-dev,pkg-config',
      ]);
    }
  });

  it('apps that disagree are refused by name; an invalid block is refused', () => {
    const r = planVmToolchains([
      { name: 'a', toolchains: { node: 22, rust: '1.80.0' } },
      { name: 'b', toolchains: { node: 24, rust: '1.91.1' } },
    ]);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.problems).toEqual([
        'apps a and b want Node 22 and 24: one VM holds one Node major',
        'apps a and b want Rust 1.80.0 and 1.91.1: one VM holds one Rust version',
      ]);
    }
    expect(planVmToolchains([{ name: 'a', toolchains: { node: 20 } as never }]).ok).toBe(false);
    expect(planVmToolchains([{ name: 'a', toolchains: { packages: ['-o=APT::x'] } }]).ok).toBe(false);
    expect(planVmToolchains([{ name: 'a', toolchains: { rustComponents: ['clippy'] } }]).ok).toBe(false);
  });

  // Issue #5: Postgres for store tests travels as its apt package (the sync's keys are unchanged).
  it('postgres: the server package of that major joins the packages; another major is refused', () => {
    const r = planVmToolchains([
      { name: 'store', toolchains: { postgres: 16, packages: ['libpq-dev'] } },
      { name: 'web', toolchains: { postgres: 16 } },
    ]);
    expect(r).toEqual({
      ok: true,
      plan: { node: 24, rust: null, rustComponents: [], packages: ['libpq-dev', 'postgresql-16'] },
    });
    if (r.ok) expect(toolchainSyncArgs(r.plan)).toContain('packages=libpq-dev,postgresql-16');
    expect(VM_POSTGRES_MAJORS).toEqual([16]);
    expect(planVmToolchains([{ name: 'a', toolchains: { postgres: 15 } as never }]).ok).toBe(false);
    expect(planVmToolchains([{ name: 'a', toolchains: { postgres: '16' } as never }]).ok).toBe(false);
  });

  it('vm/toolchain.sh links the binaries of the package name the plan sends', () => {
    const sh = readFileSync(join(VM_DIR, 'toolchain.sh'), 'utf8');
    const re = /readonly POSTGRES_PACKAGE_RE='([^']+)'/.exec(sh)?.[1];
    expect(re).toBeDefined();
    for (const major of VM_POSTGRES_MAJORS) expect(new RegExp(re as string).test(`postgresql-${major}`)).toBe(true);
    expect(new RegExp(re as string).test('postgresql-client-16')).toBe(false);
  });
});

describe('AU-7: the status check', () => {
  const plan = { node: 24, rust: '1.91.1', rustComponents: [], packages: [] };

  it('reads only the manifest lines the runner prints', () => {
    expect(parseToolchainProbe('node 24.23.0\nrust 1.91.1\n')).toEqual({ node: '24.23.0', rust: '1.91.1' });
    expect(parseToolchainProbe('node v24.23.0\nrust 1.91.1-nightly\n')).toEqual({ node: null, rust: null });
    expect(parseToolchainProbe('')).toEqual({ node: null, rust: null });
  });

  it('ok when the major and the exact Rust match; toolchain-missing otherwise; unknown before a probe', () => {
    expect(toolchainsCheck(plan, { node: '24.23.0', rust: '1.91.1' }).status).toBe('ok');
    expect(toolchainsCheck(plan, { node: '24.23.0', rust: null })).toMatchObject({
      status: 'fail',
      rule: 'toolchain-missing',
    });
    expect(toolchainsCheck(plan, { node: '22.23.5', rust: '1.91.1' }).rule).toBe('toolchain-missing');
    expect(toolchainsCheck(plan, null, 'vm-unavailable')).toMatchObject({ status: 'unknown', rule: 'vm-unavailable' });
  });
});

describe('AU-7: vmToolchains is an optional action (inv-X-1: no served schema grows)', () => {
  it('in the static catalogue only, cli and console doors (and cli-https, sign-in plan item 18), read only; status, config and the onboard input carry nothing new', () => {
    expect(ACTION_NAMES as readonly string[]).not.toContain('vmToolchains');
    expect(Object.values(ACTIONS).map((a) => a.path)).not.toContain('/v1/vm/toolchains');
    expect(OPTIONAL_ACTIONS.vmToolchains).toMatchObject({ path: '/v1/vm/toolchains', mcpTool: null, mutates: false });
    // The console door (2026-12-16) reads it too.
    expect(OPTIONAL_ACTIONS.vmToolchains.doors).toEqual(['cli', 'console', 'cli-https']);
    expect(JSON.stringify(z.toJSONSchema(ACTIONS.status.output))).not.toContain('toolchain');
    expect(JSON.stringify(z.toJSONSchema(ACTIONS.config.output))).not.toContain('toolchain');
    expect(JSON.stringify(z.toJSONSchema(OnboardInputSchema))).not.toContain('appCommit');
  });
});
