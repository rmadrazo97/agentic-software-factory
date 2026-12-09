// AU-7 (plan-autonomy §3): `apps.<app>.toolchains` in factory.yaml. Absent stays absent in the
// effective config (X1); a valid block reaches it whole; one VM holds one Node major and one Rust
// version, so two apps that disagree are refused by name; anything the VM script could not pin or
// would read as an option is refused by the schema.
import { APT_PACKAGE_RE, RUST_COMPONENTS, RUST_VERSION_RE, VM_NODE_MAJORS, VM_POSTGRES_MAJORS } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { validateFactory } from './loader.js';
import { schemaOf } from './schemas.js';
import type { V01Docs } from './testing/v01.js';
import { v01Files } from './testing/v01.js';

const target = { commit: 'c'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };

const withToolchains =
  (toolchains: Record<string, unknown>, second?: Record<string, unknown>) =>
  (d: V01Docs): void => {
    const apps = d.factory.spec.apps as unknown as Record<string, Record<string, unknown>>;
    apps['my-app'] = { ...apps['my-app'], toolchains };
    if (second) {
      apps.other = { repo: 'https://github.com/octocat/other', toolchains: second };
      const gates = d.policy.spec.apps as unknown as Record<string, Record<string, unknown>>;
      gates.other = { triggers: ['request'] };
    }
  };

describe('AU-7: apps.<app>.toolchains', () => {
  it('absent: the effective app has no toolchains key (the default install is unchanged)', () => {
    const r = validateFactory(v01Files(), target);
    expect(r.problems).toEqual([]);
    expect(r.config?.apps['my-app']).not.toHaveProperty('toolchains');
  });

  it('a Rust GUI app: node, rust, components and apt packages reach the effective config', () => {
    const toolchains = {
      node: 24,
      rust: '1.91.1',
      rustComponents: ['clippy', 'rustfmt'],
      packages: ['libxkbcommon-dev', 'libgtk-3-dev', 'libxcb-render0-dev'],
    };
    const r = validateFactory(v01Files(withToolchains(toolchains)), target);
    expect(r.problems).toEqual([]);
    expect(r.config?.apps['my-app']?.toolchains).toEqual(toolchains);
  });

  it.each([
    ['a Node major with no pinned checksum', { node: 20 }],
    ['a Rust channel name', { rust: 'stable' }],
    ['a Rust version range', { rust: '^1.91' }],
    ['an unknown component', { rust: '1.91.1', rustComponents: ['miri'] }],
    ['a package that reads as an option', { packages: ['--allow-unauthenticated'] }],
    ['a package with a version', { packages: ['libgtk-3-dev=3.24'] }],
    ['a package path', { packages: ['./evil.deb'] }],
    ['an unknown key', { python: '3.12' }],
    ['a Postgres major Ubuntu 24.04 does not ship', { postgres: 15 }],
    ['a Postgres version string', { postgres: '16.4' }],
  ])('refused by the schema: %s', (_what, toolchains) => {
    const r = validateFactory(v01Files(withToolchains(toolchains)), target);
    expect(r.problems.length).toBeGreaterThan(0);
    expect(r.config).toBeNull();
  });

  // Issue #5: the Postgres server binaries for an app's store tests.
  it('postgres 16 reaches the effective config', () => {
    const r = validateFactory(v01Files(withToolchains({ postgres: 16, packages: ['libpq-dev'] })), target);
    expect(r.problems).toEqual([]);
    expect(r.config?.apps['my-app']?.toolchains).toEqual({ postgres: 16, packages: ['libpq-dev'] });
  });

  it('rustComponents without rust is refused', () => {
    const r = validateFactory(v01Files(withToolchains({ rustComponents: ['clippy'] })), target);
    expect(r.config).toBeNull();
    expect(r.problems.map((p) => p.message).join('\n')).toContain('rustComponents needs rust');
  });

  it('two apps that want different Node majors or Rust versions are refused, naming both', () => {
    const node = validateFactory(v01Files(withToolchains({ node: 24 }, { node: 22 })), target);
    expect(node.config).toBeNull();
    expect(node.problems.map((p) => p.message).join('\n')).toMatch(
      /apps (my-app and other|other and my-app) want node/,
    );
    const rust = validateFactory(v01Files(withToolchains({ rust: '1.91.1' }, { rust: '1.80.0' })), target);
    expect(rust.config).toBeNull();
    expect(rust.problems.some((p) => p.rule === 'toolchain-conflict')).toBe(true);
    const same = validateFactory(v01Files(withToolchains({ rust: '1.91.1' }, { rust: '1.91.1', node: 24 })), target);
    expect(same.problems).toEqual([]);
  });
});

describe('AU-7: the schema and @asf/api agree', () => {
  it('node majors, Rust components, the version and package patterns', () => {
    const p = (schemaOf('factory').$defs?.toolchains?.properties ?? {}) as Record<
      string,
      { enum?: unknown[]; pattern?: string; items?: { enum?: unknown[]; pattern?: string } }
    >;
    expect(p.node?.enum).toEqual([...VM_NODE_MAJORS]);
    expect(p.postgres?.enum).toEqual([...VM_POSTGRES_MAJORS]);
    expect(p.rustComponents?.items?.enum).toEqual([...RUST_COMPONENTS]);
    expect(p.rust?.pattern).toBe(RUST_VERSION_RE.source);
    expect(p.packages?.items?.pattern).toBe(APT_PACKAGE_RE.source);
  });
});
