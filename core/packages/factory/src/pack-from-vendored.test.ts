// plan-ofs §8.6, WP4: `packFromVendored` over the committed pack output, read as install vendors it.
// The deep-equal proof against the legacy loaders is `core/e2e/src/ofs-pack-from-vendored.test.ts`
// (this package never imports the legacy reader); this file checks the reading rules.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  addOnPackFromVendored,
  corePackFromVendored,
  newProductFilesFromVendored,
  packFromVendored,
  type VendoredLock,
} from './pack-from-vendored.js';
import { vendorPack } from './vendor.js';

const PACKS = fileURLToPath(new URL('../../../../packs/', import.meta.url));

function walk(dir: string, rel = ''): string[] {
  return readdirSync(join(dir, rel)).flatMap((n) => {
    const p = rel ? `${rel}/${n}` : n;
    return statSync(join(dir, p)).isDirectory() ? walk(dir, p) : [p];
  });
}

/** A pack's committed `ofs/` and `x-asf/`, vendored. */
function vendored(pack: string): Map<string, string> {
  const dir = join(PACKS, pack);
  const files = new Map<string, string>();
  for (const top of ['ofs', 'x-asf']) {
    let paths: string[] = [];
    try {
      paths = walk(dir, top);
    } catch {
      // no x-asf/ output
    }
    for (const p of paths) files.set(p, readFileSync(join(dir, p), 'utf8'));
  }
  return vendorPack(pack, files);
}

const tree = (...packs: string[]) => new Map(packs.flatMap((p) => [...vendored(p)]));
const codes = (r: { ok: boolean; diagnostics?: { code: string; message: string }[] }) =>
  r.ok ? [] : (r.diagnostics ?? []).map((d) => `${d.code}: ${d.message}`);
const PIN = {
  git: 'https://github.com/asf-packs/core',
  ref: 'v0.9.0',
  commit: 'c'.repeat(40),
  contentHash: `sha256:${'0'.repeat(64)}`,
};

describe('plan-ofs §8.6: packFromVendored reads the vendored files', () => {
  it('a lock-less read is a local pack (no source); a pinned read takes the tag as its version', () => {
    const local = corePackFromVendored(tree('core'), null);
    if (!local.ok) throw new Error(codes(local).join('\n'));
    expect(local.value.version).toBe('0.0.0-local');
    expect(local.value.source).toBeNull();
    const pinned = corePackFromVendored(tree('core'), PIN);
    if (!pinned.ok) throw new Error(codes(pinned).join('\n'));
    expect(pinned.value.version).toBe('0.9.0');
    expect(pinned.value.source).toEqual({ commit: PIN.commit, contentHash: PIN.contentHash });
    const commit = corePackFromVendored(tree('core'), { ...PIN, ref: PIN.commit });
    expect(commit.ok && commit.value.version).toBe(`0.0.0+${'c'.repeat(12)}`);
  });

  it('composes each step kind from its stage: prompt, then body, then skills, joined by a blank line', () => {
    const r = corePackFromVendored(tree('core'), null);
    if (!r.ok) throw new Error(codes(r).join('\n'));
    const p = r.value;
    expect(Object.keys(p.kitText).sort()).toEqual([
      'ask',
      'build',
      'fix',
      'onboard',
      'scan',
      'spec',
      'triage',
      'verify',
    ]);
    expect(p.kitText.build.endsWith(p.agents.implementer.card)).toBe(true);
    expect(p.kitText.verify.endsWith(p.skills.verify.body)).toBe(true);
    expect(p.kitText.spec.endsWith(`${p.skills.interview.body.trimEnd()}\n\n${p.skills.spec.body}`)).toBe(true);
    expect(p.autonomy?.review?.kitText.endsWith(p.skills.review?.body as string)).toBe(true);
    expect(p.autonomy?.checksRule).toMatch(/weaken/i);
    expect(p.agents.implementer.tools).toEqual(['raise']);
    expect(p.agents.answer?.tools).toBeUndefined();
  });

  it('refuses an empty part, a missing kit skill, a broken triage template and a tool beyond raise', () => {
    const t = tree('core');
    const bad = (patch: Record<string, string | null>) => {
      const m = new Map(t);
      for (const [k, v] of Object.entries(patch)) {
        if (v === null) m.delete(k);
        else m.set(k, v);
      }
      return codes(corePackFromVendored(m, null));
    };
    const card = t.get('workers/implement/worker.md') as string;
    expect(bad({ 'workers/implement/worker.md': card.slice(0, card.indexOf('---\n', 4) + 4) })).toContain(
      'vendored-pack-invalid: workers/implement/worker.md: the agent card is empty',
    );
    expect(bad({ 'workers/triage/skills/core-kit-triage/SKILL.md': null }).join('\n')).toMatch(
      /core-kit-triage\/SKILL\.md is missing/,
    );
    expect(bad({ 'x-asf/kit/triage-stdin.txt': 'Frame it.\n{{request}}\nafter' }).join('\n')).toMatch(/must end with/);
    expect(bad({ 'workers/implement/worker.md': card.replace('    - raise', '    - shell') })).toContain(
      "vendored-pack-invalid: workers/implement/worker.md: a pack worker's tools are raise only",
    );
    expect(bad({ 'x-asf/kit/stdin.yaml': 'build: one line\n' }).join('\n')).toMatch(/must map exactly/);
  });

  it('add-ons: workers by x-asf.pack, skills by their pack prefix, named <alias>:<name>', () => {
    const sec = addOnPackFromVendored('security', tree('core', 'security'), null);
    if (!sec.ok) throw new Error(codes(sec).join('\n'));
    expect(Object.keys(sec.value.agents).sort()).toEqual(['log-triage', 'scanner', 'script-triage']);
    expect(sec.value.agents.scanner?.name).toBe('security:scanner');
    expect(Object.keys(sec.value.skills).sort()).toEqual(['log-triage', 'scan', 'script-audit', 'script-triage']);
    const np = addOnPackFromVendored('new-product', tree('new-product'), null);
    expect(np.ok && Object.keys(np.value.skills)).toEqual(['new-product']);
    const files = newProductFilesFromVendored(tree('new-product'));
    expect(files.ok && Object.keys(files.value).sort()).toEqual([
      'checklists/baseline.md',
      'checklists/go-live.md',
      'references/stack-nextjs.md',
      'templates/HANDOVER.md',
      'templates/pitch.md',
    ]);
    expect(codes(addOnPackFromVendored('visual', tree('core'), null))).toEqual([
      'vendored-pack-invalid: the visual pack vendors no worker and no skill',
    ]);
  });

  it('a lock-listed file that is missing or changed refuses everything (vendored-file-changed)', () => {
    const t = tree('core');
    const lock: VendoredLock = {
      packs: { core: { ...PIN, files: { 'stages/build.md': `sha256:${'1'.repeat(64)}`, 'stages/nope.md': 'x' } } },
    };
    expect(codes(packFromVendored(t, lock)).map((c) => c.split(':')[0])).toEqual([
      'vendored-file-changed',
      'vendored-file-changed',
    ]);
  });
});
