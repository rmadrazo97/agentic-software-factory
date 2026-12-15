// plan-ofs WP8c: the examples in docs/factory-as-code/examples are profile-1 trees. hello-world and
// startup are accepted. multi-app and pack are refused, each exactly as listed here, so a reader
// sees what profile 1 and a pack may not do. (The legacy examples this replaces are frozen in
// @asf/spec's test fixtures, read by the legacy reader's own tests until WP9.)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BUILT_IN_PACKS_ALLOW } from './allow.js';
import { type FetchedPack, type PackPin, planInstall } from './install.js';
import { loadFactory } from './load.js';

const EXAMPLES = fileURLToPath(new URL('../../../../docs/factory-as-code/examples/', import.meta.url));
const PACKS = fileURLToPath(new URL('../../../../packs/', import.meta.url));
const CONTROL = { owner: 'acme', name: 'factory-control' } as const;
const COMMIT = 'c'.repeat(40);
const HASH = `sha256:${'a'.repeat(64)}`;

function walk(dir: string, rel = ''): string[] {
  return readdirSync(join(dir, rel)).flatMap((n) => {
    const p = rel ? `${rel}/${n}` : n;
    return statSync(join(dir, p)).isDirectory() ? walk(dir, p) : [p];
  });
}

/** An example's `.factory/` as apply reads it: every file, by path relative to `.factory/`. */
function tree(name: string): Map<string, Uint8Array> {
  const root = join(EXAMPLES, name, '.factory');
  return new Map(walk(root).map((p) => [p, readFileSync(join(root, p))]));
}

const load = (name: string) => loadFactory({ files: tree(name), commit: COMMIT, controlRepo: CONTROL });

describe('docs/factory-as-code/examples: the accepted trees', () => {
  it('hello-world is what `factory init --no-lock` writes: valid, one app, lock-less', () => {
    const r = load('hello-world');
    expect(r.ok ? [] : r.problems.map((p) => `${p.file} ${p.rule} ${p.message}`)).toEqual([]);
    if (!r.ok) return;
    expect(Object.keys(r.loaded.config.apps)).toEqual(['hello']);
    expect(r.loaded.lock).toBeNull();
    expect(r.loaded.notices).toEqual([]);
  });

  it('startup is valid: two apps, the visual pack, a local skill, ask and a nightly context review', () => {
    const r = load('startup');
    expect(r.ok ? [] : r.problems.map((p) => `${p.file} ${p.rule} ${p.message}`)).toEqual([]);
    if (!r.ok) return;
    expect(Object.keys(r.loaded.config.apps).sort()).toEqual(['console', 'web']);
    expect(r.loaded.lock).toBeNull();
    expect(r.loaded.notices.map((n) => `${n.file} ${n.rule}`)).toEqual([
      '.factory/skills/checkout-flow/SKILL.md skill-loaded',
    ]);
  });
});

// Each expected refusal, with the profile-1 rule behind it (plan-ofs §6.2).
const MULTI_APP: string[] = [
  'unsupported-in-profile repositories[].deferred', // repositories are mounted per App.readers
  'unsupported-in-profile mcpServers', // no MCP servers in runs
  'unsupported-in-profile networkPolicy.deniedHosts[]', // egress is an allowlist
  'unsupported-in-profile workerDefaults.harness.reasoningLevel', // not on the harness route
  'foreign-extension x-acme', // only x-asf
];

describe('docs/factory-as-code/examples: the refused examples', () => {
  it('multi-app is refused exactly for the leaves profile 1 refuses', () => {
    const r = load('multi-app');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems.every((p) => p.file === '.factory/factory.yaml' && p.layer === 'subset')).toBe(true);
    expect(r.problems.map((p) => `${p.rule} ${p.message.split(' ')[0]?.replace(/:$/, '')}`)).toEqual(MULTI_APP);
  });

  it('pack: a third-party pack is not loaded, and a pack may not ship automations or runners', () => {
    const files = new Map(
      walk(join(EXAMPLES, 'pack')).map((p) => [p, new Uint8Array(readFileSync(join(EXAMPLES, 'pack', p)))]),
    );
    const git = 'https://github.com/asf-packs/review-kit';
    const pin: PackPin = { alias: 'review-kit', git, ref: 'v0.1.0' };
    const coreFiles = new Map<string, Uint8Array>();
    for (const top of ['ofs', 'x-asf']) {
      for (const p of walk(join(PACKS, 'core'), top)) coreFiles.set(p, readFileSync(join(PACKS, 'core', p)));
    }
    const core: FetchedPack = {
      pin: { alias: 'core', git: 'https://github.com/asf-packs/core', ref: 'v0.9.0' },
      commit: '1'.repeat(40),
      contentHash: HASH,
      files: coreFiles,
    };
    const reviewKit: FetchedPack = { pin, commit: '2'.repeat(40), contentHash: HASH, files };
    const codes = (pins: PackPin[]) => {
      const r = planInstall({
        pins,
        allow: BUILT_IN_PACKS_ALLOW,
        fetched: [core, reviewKit],
        oldLock: null,
        existing: new Map(),
      });
      return r.ok ? [] : r.diagnostics.map((d) => `${d.code} ${d.file}`);
    };
    // Pinned: the service loads core and its named add-ons only, so the pin is refused before any fetch.
    expect(codes([core.pin, pin])).toEqual(['lock-pack-pin factory.yaml']);
    // Its files, checked as install checks a fetched pack: the automation and the runner govern.
    expect(codes([core.pin])).toEqual([
      'pack-cannot-govern review-kit:ofs/automations/nightly-review/automation.md',
      'pack-cannot-govern review-kit:ofs/runners/review.yaml',
    ]);
  });
});
