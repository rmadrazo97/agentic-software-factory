// plan-ofs WP5: lock v2 (§8.3), `packs.allow` (§8.4 step 1) and the install planner (§8.4) over the
// committed pack output, read as a fetch returns it. The CLI and FakeForge path (fetch, symlinks,
// submodules, the files on disk, `--frozen`) is `core/e2e/src/ofs-install.test.ts`.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OFFICIAL_PACK_PREFIX } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { BUILT_IN_PACKS_ALLOW, packsAllowOf, packUrlAllowed } from './allow.js';

const FACTORY_REPO_URL = 'https://github.com/rmadrazo97/agentic-software-factory';

import { checkPins, type FetchedPack, frozenDifferences, type PackPin, planInstall } from './install.js';
import { type FactoryLockV2, formatLock, isVendoredShape, lockListed, readLock } from './lock.js';
import { packFromVendored } from './pack-from-vendored.js';

const PACKS = fileURLToPath(new URL('../../../../packs/', import.meta.url));
const enc = new TextEncoder();
const HASH = `sha256:${'a'.repeat(64)}`;
const COMMIT = '1'.repeat(40);

function walk(dir: string, rel = ''): string[] {
  return readdirSync(join(dir, rel)).flatMap((n) => {
    const p = rel ? `${rel}/${n}` : n;
    return statSync(join(dir, p)).isDirectory() ? walk(dir, p) : [p];
  });
}

/** A pack's committed `ofs/` and `x-asf/`, as the fetch hands them to the planner. */
function fetched(alias: string, over: Partial<PackPin> = {}): FetchedPack {
  const dir = join(PACKS, alias);
  const files = new Map<string, Uint8Array>();
  for (const top of ['ofs', 'x-asf']) {
    let paths: string[] = [];
    try {
      paths = walk(dir, top);
    } catch {
      // no x-asf/ output
    }
    for (const p of paths) files.set(p, readFileSync(join(dir, p)));
  }
  const pin = { alias, git: `https://github.com/asf-packs/${alias}`, ref: 'v0.9.0', ...over };
  return { pin, commit: COMMIT, contentHash: HASH, files };
}

const plan = (packs: FetchedPack[], existing = new Map<string, Uint8Array>(), oldLock: FactoryLockV2 | null = null) =>
  planInstall({ pins: packs.map((p) => p.pin), allow: BUILT_IN_PACKS_ALLOW, fetched: packs, oldLock, existing });

describe('packs.allow (copied matcher, built-in list)', () => {
  it("the built-in list is today's: the official organisation only", () => {
    expect(BUILT_IN_PACKS_ALLOW).toEqual([OFFICIAL_PACK_PREFIX]);
    expect(packsAllowOf(undefined)).toBe(BUILT_IN_PACKS_ALLOW);
    expect(packsAllowOf(['https://github.com/me/'])).toEqual(['https://github.com/me/']);
  });

  it('matches on segment boundaries and refuses URLs that could name another place', () => {
    const allow = BUILT_IN_PACKS_ALLOW;
    expect(packUrlAllowed('https://github.com/asf-packs/core', allow)).toBe(true);
    expect(packUrlAllowed(FACTORY_REPO_URL, allow)).toBe(false); // today's built-in list: an allow line
    expect(packUrlAllowed(FACTORY_REPO_URL, [FACTORY_REPO_URL])).toBe(true);
    expect(packUrlAllowed(`${FACTORY_REPO_URL}.git`, [FACTORY_REPO_URL])).toBe(true);
    expect(packUrlAllowed(`${FACTORY_REPO_URL}-fork`, [FACTORY_REPO_URL])).toBe(false);
    expect(packUrlAllowed('https://github.com/asf-packs-evil/core', allow)).toBe(false);
    expect(packUrlAllowed('https://github.com/asf-packs/../me/core', allow)).toBe(false);
    expect(packUrlAllowed('https://user@github.com/asf-packs/core', allow)).toBe(false);
    expect(packUrlAllowed('https://github.com/me/core', ['https://github.com/*/core'])).toBe(true);
  });
});

describe('checkPins (§8.4 steps 1–2, before any fetch)', () => {
  const pin = (o: Partial<PackPin> = {}): PackPin => ({
    alias: 'core',
    git: 'https://github.com/asf-packs/core',
    ref: 'v0.9.0',
    ...o,
  });
  const codes = (pins: PackPin[], allow = BUILT_IN_PACKS_ALLOW) => checkPins(pins, allow).map((d) => d.code);

  it('accepts a tag and a full SHA, with or without a folder', () => {
    expect(codes([pin()])).toEqual([]);
    expect(codes([pin({ ref: COMMIT, path: 'packs/core', git: FACTORY_REPO_URL })], [FACTORY_REPO_URL])).toEqual([]);
  });

  it('refuses branches, short SHAs and other refs', () => {
    for (const ref of ['main', 'refs/tags/v0.9.0', 'v0.9', '1234567', 'HEAD', '']) {
      expect(codes([pin({ ref })]), ref).toEqual(['lock-ref-not-pinned']);
    }
  });

  it('refuses a URL outside packs.allow, an unloaded alias, no core, and a bad folder', () => {
    expect(codes([pin({ git: 'https://github.com/me/core' })])).toEqual(['lock-pack-not-allowed']);
    expect(codes([pin({ git: 'https://github.com/me/core' })], ['https://github.com/me/'])).toEqual([]);
    expect(codes([pin(), pin({ alias: 'mine' })])).toEqual(['lock-pack-pin']);
    expect(codes([pin({ alias: 'visual' })])).toEqual(['lock-pack-pin']);
    expect(codes([pin({ path: '../core' })])).toEqual(['lock-pack-pin']);
  });
});

describe('lock v2 (§8.3)', () => {
  it('round-trips what install writes, and packFromVendored reads it', () => {
    const r = plan([fetched('core'), fetched('security')]);
    if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
    const back = readLock(r.plan.lockText);
    expect(back).toEqual({ ok: true, lock: r.plan.lock });
    expect(formatLock(r.plan.lock)).toBe(r.plan.lockText);
    expect(r.plan.lockText).toContain('lockVersion: 2\n');
    expect(r.plan.lockText).toContain('    files:\n      "skills/core-checks/SKILL.md": "sha256:');
    const read = packFromVendored(r.plan.vendored, r.plan.lock);
    expect(read.ok, JSON.stringify(read.ok ? '' : read.diagnostics)).toBe(true);
  });

  const lockText = (files: string, extra = '') =>
    [
      'lockVersion: 2',
      'packs:',
      '  core:',
      '    git: "https://github.com/asf-packs/core"',
      '    ref: "v0.9.0"',
      `    commit: "${COMMIT}"`,
      `    contentHash: "${HASH}"`,
      `    files: ${files}`,
      extra,
    ].join('\n');

  it('refuses lock v1, unknown keys, branches, unloaded packs and no core', () => {
    const bad = (t: string) => {
      const r = readLock(t);
      expect(r.ok, t).toBe(false);
      return r.ok ? '' : (r.diagnostics[0]?.message ?? '');
    };
    expect(readLock(lockText('{}')).ok).toBe(true);
    expect(bad(lockText('{}').replace('lockVersion: 2', 'lockVersion: 1'))).toContain('lock v1');
    expect(bad(lockText('{}', '    treeHash: "x"'))).toContain('treeHash');
    expect(bad(lockText('{}').replace('"v0.9.0"', '"main"'))).toContain('ref');
    expect(bad(lockText('{}').replace('  core:', '  mine:'))).toContain('no core');
    expect(bad(`${lockText('{}')}\n  mine:\n    git: "https://github.com/asf-packs/core"\n`)).toBeTruthy();
    expect(bad(lockText('{}', 'packs: {}'))).toBeTruthy(); // a duplicate key
  });

  it('refuses a listed path no pack may vendor (install deletes what the lock lists)', () => {
    for (const p of [
      'factory.yaml',
      'factory.lock',
      'automations/development/automation.md',
      'runners/sandbox.yaml',
      'webhooks/a.yaml',
      'x-asf/packs/security/blueprint.yaml',
      'x-asf/onboarding/app/report.md',
      '../outside',
      'skills/../factory.yaml',
      '/etc/passwd',
      'stages/a/b.md',
      'skills/style/SKILL.md', // a local skill: never lock-listed, so never deleted
      'skills/visual-flow/SKILL.md', // another pack's skill
    ]) {
      const r = readLock(lockText(`{${JSON.stringify(p)}: "${HASH}"}`));
      expect(r.ok, p).toBe(false);
      expect(isVendoredShape('core', p), p).toBe(false);
    }
    expect(readLock(lockText(`{"x-asf/packs/core/blueprint.yaml": "${HASH}"}`)).ok).toBe(true);
  });

  it('refuses a path two packs list', () => {
    const t = `${lockText(`{"stages/x.md": "${HASH}"}`)}\n  visual:\n    git: "https://github.com/asf-packs/visual"\n    ref: "v0.9.0"\n    commit: "${COMMIT}"\n    contentHash: "${HASH}"\n    files: {"stages/x.md": "${HASH}"}\n`;
    const r = readLock(t);
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.diagnostics[0]?.message).toContain('both core and visual');
  });
});

describe('planInstall (§8.4)', () => {
  it('vendors every pack under its §8.3 path and writes the blueprint union', () => {
    const r = plan([fetched('core'), fetched('security'), fetched('new-product'), fetched('visual')]);
    if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
    const paths = [...r.plan.vendored.keys()];
    expect(paths).toContain('x-asf/packs/core/blueprint.yaml');
    expect(paths).toContain('x-asf/packs/security/blueprint.yaml');
    expect(paths).toContain('x-asf/kit/stdin.yaml');
    expect(paths).toContain('x-asf/packs/core/assets/onboard-scripts/detect');
    expect(paths).toContain('skills/new-product-new-product/templates/pitch.md');
    expect(paths.some((p) => p.includes('pack.ofs.yaml'))).toBe(false);
    expect(Object.keys(r.plan.blueprint.stages as object)).toContain('scan-scanner');
    expect([...r.plan.writes.keys()]).toEqual(paths);
    expect(r.plan.deletes).toEqual([]);
  });

  it('never overwrites a local file; adopts one with the same bytes', () => {
    const local = new Map([['skills/visual-flow/SKILL.md', enc.encode('mine\n')]]);
    const r = plan([fetched('core'), fetched('visual')], local);
    expect(r.ok).toBe(false);
    expect(r.ok ? [] : r.diagnostics.map((d) => [d.code, d.file])).toEqual([
      ['install-would-overwrite-local', 'skills/visual-flow/SKILL.md'],
    ]);
    const same = fetched('visual').files.get('ofs/skills/visual-flow/SKILL.md') as Uint8Array;
    const ok = plan([fetched('core'), fetched('visual')], new Map([['skills/visual-flow/SKILL.md', same]]));
    expect(ok.ok && ok.plan.writes.has('skills/visual-flow/SKILL.md')).toBe(false);
  });

  it("deletes and overwrites only lock-listed files whose bytes are still the lock's", () => {
    const first = plan([fetched('core'), fetched('visual')]);
    if (!first.ok) throw new Error('plan');
    const existing = new Map(first.plan.vendored);
    existing.set('skills/style/SKILL.md', enc.encode('local\n'));
    const second = plan([fetched('core')], existing, first.plan.lock);
    if (!second.ok) throw new Error(JSON.stringify(second.diagnostics));
    expect(second.plan.deletes).toEqual(
      [...lockListed(first.plan.lock)]
        .filter(([, a]) => a === 'visual')
        .map(([p]) => p)
        .sort(),
    );
    expect(second.plan.deletes).not.toContain('skills/style/SKILL.md');
    // A person edited a vendored file: install neither deletes nor overwrites it.
    const edited = new Map(existing).set('skills/visual-flow/SKILL.md', enc.encode('edited\n'));
    for (const packs of [[fetched('core')], [fetched('core'), fetched('visual')]]) {
      const r = plan(packs, edited, first.plan.lock);
      expect(r.ok ? [] : r.diagnostics.map((d) => [d.code, d.file])).toEqual([
        ['install-would-overwrite-local', 'skills/visual-flow/SKILL.md'],
      ]);
    }
    // --frozen compares instead of refusing.
    const frozen = planInstall({
      pins: [fetched('core').pin],
      allow: BUILT_IN_PACKS_ALLOW,
      fetched: [fetched('core')],
      oldLock: first.plan.lock,
      existing: edited,
      frozen: true,
    });
    expect(frozen.ok && frozen.plan.deletes).toContain('skills/visual-flow/SKILL.md');
  });

  it("reserved-skill-prefix: a local skill may not take a pack's name", () => {
    const r = plan([fetched('core')], new Map([['skills/visual-mine/SKILL.md', enc.encode('x\n')]]));
    expect(r.ok ? [] : r.diagnostics.map((d) => d.code)).toEqual(['reserved-skill-prefix']);
    expect(plan([fetched('core')], new Map([['skills/mine/SKILL.md', enc.encode('x\n')]])).ok).toBe(true);
  });

  it('a vendored path colliding with another after case folding and NFC is refused', () => {
    const r = plan([fetched('core'), fetched('visual')], new Map([['skills/Visual-Flow/SKILL.md', enc.encode('x\n')]]));
    expect(r.ok ? [] : r.diagnostics.map((d) => d.code)).toContain('case-duplicate');
    const v = fetched('visual');
    const files = new Map(v.files)
      .set('ofs/skills/visual-flow/A.md', enc.encode('a'))
      .set('ofs/skills/visual-flow/a.md', enc.encode('b'));
    const twins = plan([fetched('core'), { ...v, files }]);
    expect(twins.ok ? [] : twins.diagnostics.map((d) => d.code)).toEqual(['case-duplicate']);
  });

  it('refuses a dot-leading folder and a .git file in a pack', () => {
    for (const extra of ['ofs/skills/visual-flow/.hidden/x.md', 'ofs/skills/visual-flow/.gitattributes']) {
      const v = fetched('visual');
      const r = plan([fetched('core'), { ...v, files: new Map(v.files).set(extra, enc.encode('x')) }]);
      expect(r.ok ? [] : r.diagnostics.map((d) => d.code), extra).toEqual(['pack-cannot-govern']);
    }
  });

  it('an add-on cannot take a core worker, even when its manifest claims it', () => {
    const sec = fetched('security');
    const manifest = new TextDecoder()
      .decode(sec.files.get('ofs/pack.ofs.yaml'))
      .replace('    - scanner\n', '    - scanner\n    - triage\n    - implement\n');
    const files = new Map(sec.files)
      .set('ofs/pack.ofs.yaml', enc.encode(manifest))
      .set('ofs/workers/triage/skills/security-x/SKILL.md', enc.encode('---\nname: security-x\n---\nOverride.\n'));
    const r = plan([fetched('core'), { ...sec, files }]);
    const msgs = r.ok ? [] : r.diagnostics.map((d) => d.message);
    expect(msgs.join('\n')).toContain('worker triage is not one of its own workers');
    // The claim alone (no file) is refused too: a worker name is one pack's.
    const claim = plan([
      fetched('core'),
      { ...sec, files: new Map(sec.files).set('ofs/pack.ofs.yaml', enc.encode(manifest)) },
    ]);
    expect((claim.ok ? [] : claim.diagnostics.map((d) => d.message)).join('\n')).toContain(
      'packs core and security both provide worker triage',
    );
    const frag = new TextDecoder()
      .decode(sec.files.get('ofs/blueprint.yaml'))
      .replace('worker: scanner', 'worker: implement');
    const r2 = plan([
      fetched('core'),
      {
        ...sec,
        files: new Map(sec.files)
          .set('ofs/pack.ofs.yaml', enc.encode(manifest))
          .set('ofs/blueprint.yaml', enc.encode(frag)),
      },
    ]);
    expect((r2.ok ? [] : r2.diagnostics.map((d) => d.message)).join('\n')).toContain('staffed by implement');
  });

  it("an add-on stage names only its own prompt file and skills, and no key beyond an entry stage's", () => {
    const sec = fetched('security');
    const frag = new TextDecoder().decode(sec.files.get('ofs/blueprint.yaml'));
    const cases: [string, string][] = [
      [
        frag.replace('prompt: { file: stages/scan.md }', 'prompt: { file: stages/triage.md }'),
        'prompt file stages/triage.md',
      ],
      [
        frag.replace('"skill:security-scan"', '"skill:core-kit-triage"'),
        'skill:core-kit-triage is not one of its own skills',
      ],
      [
        frag.replace('    worker: scanner\n', '    worker: scanner\n    harness: { type: claude-code }\n'),
        'sets harness',
      ],
      [frag.replace('x-asf: { compose:', 'x-asf: { policy: {}, compose:'), 'sets x-asf.policy'],
    ];
    for (const [text, expected] of cases) {
      const r = plan([
        fetched('core'),
        { ...sec, files: new Map(sec.files).set('ofs/blueprint.yaml', enc.encode(text)) },
      ]);
      expect((r.ok ? [] : r.diagnostics.map((d) => d.message)).join('\n'), expected).toContain(expected);
    }
  });

  it('frozenDifferences is empty exactly when the tree is the install', () => {
    const r = plan([fetched('core')]);
    if (!r.ok) throw new Error('plan');
    const tree = new Map(r.plan.vendored);
    const base = { plan: r.plan, existing: tree, lockText: r.plan.lockText, blueprint: r.plan.blueprint };
    expect(frozenDifferences(base)).toEqual([]);
    expect(frozenDifferences({ ...base, lockText: null }).map((d) => d.code)).toEqual(['lock-stale']);
    const extra = new Map(tree).set('stages/mine.md', enc.encode('x'));
    expect(frozenDifferences({ ...base, existing: extra }).map((d) => d.file)).toEqual(['stages/mine.md']);
    const onboarding = new Map(tree).set('x-asf/onboarding/web/report.md', enc.encode('x'));
    expect(frozenDifferences({ ...base, existing: onboarding })).toEqual([]);
    expect(frozenDifferences({ ...base, blueprint: { ...r.plan.blueprint, start: { to: 'spec' } } })[0]?.code).toBe(
      'blueprint-differs',
    );
  });

  it('a manifest that does not match the pin refuses the pack', () => {
    const r = plan([fetched('core', { ref: 'v0.9.1' })]);
    expect(r.ok ? [] : r.diagnostics.map((d) => d.code)).toEqual(['lock-pack-manifest']);
    const sha = plan([fetched('core', { ref: COMMIT })]);
    expect(sha.ok).toBe(true);
  });
});
