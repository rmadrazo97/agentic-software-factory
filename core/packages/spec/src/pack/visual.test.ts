// AU-19: the `visual` add-on pack. Its shipped skills load as an add-on pack (text only), are
// portable Agent Skills (frontmatter name and description, no factory-only syntax), state their
// output contract, and their own examples pass the checks the service applies. The pin is checked
// like new-product's (off unless pinned in both factory.yaml and the lock), and an app attaches its
// skills through AU-8's `apps.<app>.skills`, only while the pack is pinned.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ATTACHABLE_VISUAL_SKILLS, appSkillRefsFor, FACTORY_LOCK_FILE, type Visual, visualProblem } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { validateFactory } from '../loader.js';
import { type V01Docs, v01Files } from '../testing/v01.js';
import { AddOnPackError, loadAddOnPack } from './addon.js';

const ROOT = fileURLToPath(new URL('../../../../../packs/visual/', import.meta.url));
const PIN = {
  git: 'https://github.com/asf-packs/visual',
  ref: 'v0.1.0',
  commit: 'e'.repeat(40),
  contentHash: `sha256:${'f'.repeat(64)}`,
};

function packFiles(): Map<string, Buffer | null> {
  const out = new Map<string, Buffer | null>();
  const walk = (dir: string) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else out.set(relative(ROOT, p).split('\\').join('/'), readFileSync(p));
    }
  };
  walk(ROOT);
  return out;
}

describe('the shipped visual pack', () => {
  const pack = loadAddOnPack('visual', { files: packFiles(), lock: { alias: 'visual', ...PIN } });

  it('loads as an add-on pack: its skills, no agent, text only', () => {
    expect(pack.alias).toBe('visual');
    expect(pack.version).toBe('0.1.0');
    expect(Object.keys(pack.agents)).toEqual([]);
    expect(Object.keys(pack.skills).sort()).toEqual([...ATTACHABLE_VISUAL_SKILLS].sort());
    for (const n of ATTACHABLE_VISUAL_SKILLS) expect(pack.skills[n]?.name).toBe(`visual:${n}`);
  });

  it('ships only pack.yaml, the SKILL.md files and the explain viewer (AU-20)', () => {
    expect([...packFiles().keys()].sort()).toEqual([
      // AU-20: the explain skill, its example, the trusted viewer and its standalone renderer.
      'examples/autonomy.explain.html',
      'examples/autonomy.explain.json',
      // plan-ofs WP4: the OFS output `build:ofs` writes (the manifest and the vendored skills).
      'ofs/pack.ofs.yaml',
      'ofs/skills/visual-explain/SKILL.md',
      'ofs/skills/visual-flow/SKILL.md',
      'ofs/skills/visual-mock/SKILL.md',
      'ofs/skills/visual-status/SKILL.md',
      'pack.yaml',
      'skills/explain/SKILL.md',
      'skills/flow/SKILL.md',
      'skills/mock/SKILL.md',
      'skills/status/SKILL.md',
      'viewer/explain.html',
      'viewer/explain.schema.json',
      'viewer/render.mjs',
    ]);
  });

  it.each([
    ['flow', 'mermaid', 'flow.mmd', ['25 nodes', '16 KB']],
    ['mock', 'html', 'mock.html', ['60 KB', '<script', 'on...=', 'javascript:', '//', '<iframe', '@import', 'url(']],
    ['status', 'mermaid', 'status.mmd', ['journey', '16 KB']],
  ] as const)('%s states its output contract (kind, name, file, limits)', (name, kind, file, limits) => {
    const body = pack.skills[name]?.body ?? '';
    expect(body).toContain('## Output contract');
    expect(body).toContain(`"kind": "${kind}", "name": "${name}"`);
    expect(body).toContain(`\`${file}\``);
    for (const l of limits) expect(body).toContain(l);
  });

  it('is portable: no factory-only syntax, tool or step names, and no vendor names', () => {
    for (const n of ATTACHABLE_VISUAL_SKILLS) {
      const body = pack.skills[n]?.body ?? '';
      expect(body, n).not.toMatch(/get_step_input|\braise\b|core:|visual:|\{\{|\$\{|factory|\.factory/i);
      expect(body, n).not.toMatch(/\b(claude|anthropic|openai|github|gitlab)\b/i);
    }
  });

  it('each skill’s own example passes the checks the service applies', () => {
    const example = (name: string, fence: string): string => {
      const body = pack.skills[name]?.body ?? '';
      const m = new RegExp(`\`\`\`${fence}\\n([\\s\\S]*?)\\n\`\`\``).exec(body);
      return m?.[1] ?? '';
    };
    const cases: Visual[] = [
      { kind: 'mermaid', name: 'flow', body: example('flow', 'mermaid') },
      { kind: 'mermaid', name: 'status', body: example('status', 'mermaid') },
      { kind: 'html', name: 'mock', body: example('mock', 'html') },
    ];
    for (const v of cases) {
      expect(v.body.length, v.name).toBeGreaterThan(20);
      expect(visualProblem(v), v.name).toBeNull();
    }
  });

  it('a skill that would switch something on is refused, naming the pack', () => {
    const files = packFiles();
    files.set('skills/flow/SKILL.md', Buffer.from('---\nname: flow\ndescription: x\ntriggers: [push]\n---\nbody\n'));
    expect(() => loadAddOnPack('visual', { files })).toThrow(AddOnPackError);
    expect(() => loadAddOnPack('visual', { files })).toThrow(/^visual pack refused/);
  });
});

// ---- the pin, through validate ----

const target = { commit: 'c'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };
const CORE = {
  git: 'https://github.com/asf-packs/core',
  ref: 'v0.3.0',
  commit: 'a'.repeat(40),
  contentHash: `sha256:${'b'.repeat(64)}`,
};
const lockText = (packs: Record<string, unknown>) => stringify({ lockVersion: 1, packs });
const files = (lock: string, ...edits: ((d: V01Docs) => void)[]) =>
  v01Files(
    (d) => {
      d.factory.spec.packs = { core: { git: CORE.git, ref: CORE.ref } };
      for (const e of edits) e(d);
    },
    { [FACTORY_LOCK_FILE]: lock },
  );
const declared =
  (git = PIN.git, ref = PIN.ref) =>
  (d: V01Docs) => {
    d.factory.spec.packs = { ...d.factory.spec.packs, visual: { git, ref } };
  };
const skills = (refs: string[]) => (d: V01Docs) => {
  const a = d.factory.spec.apps?.['my-app'];
  if (a) a.skills = refs;
};

describe('AU-19: the visual pin', () => {
  it('no pin: off, nothing in the configuration (X-1)', () => {
    const r = validateFactory(files(lockText({ core: CORE })), target);
    expect(r.problems).toEqual([]);
    expect(r.config).not.toHaveProperty('addOnPacks');
  });

  it('pinned in factory.yaml and the lock alike: on (addOnPacks.visual)', () => {
    const r = validateFactory(files(lockText({ core: CORE, visual: PIN }), declared()), target);
    expect(r.problems).toEqual([]);
    expect(r.config?.addOnPacks).toEqual({ visual: { alias: 'visual', ...PIN } });
  });

  it.each([
    ['a lock pin alone', lockText({ core: CORE, visual: PIN }), [] as ((d: V01Docs) => void)[]],
    ['a factory.yaml entry alone', lockText({ core: CORE }), [declared()]],
    ['a ref the lock does not hold', lockText({ core: CORE, visual: PIN }), [declared(PIN.git, 'v9.9.9')]],
  ])('%s is refused (resolve.lock-mismatch)', (_name, lock, edits) => {
    const r = validateFactory(files(lock, ...edits), target);
    expect(r.problems.map((p) => p.rule)).toEqual(['resolve.lock-mismatch']);
    expect(r.config).toBeNull();
  });

  // P-L: pinned from a folder of the factory repo (as setup pins the core pack), the folder must agree.
  it('a folder pin (packs/visual of a repo) is on when both sides name the folder; a differing one is refused', () => {
    const folder = (path?: string) => (d: V01Docs) => {
      d.factory.spec.packs = {
        ...d.factory.spec.packs,
        visual: { git: PIN.git, ref: PIN.ref, ...(path ? { path } : {}) },
      };
    };
    const pinned = { ...PIN, path: 'packs/visual' };
    const ok = validateFactory(files(lockText({ core: CORE, visual: pinned }), folder('packs/visual')), target);
    expect(ok.problems).toEqual([]);
    expect(ok.config?.addOnPacks?.visual).toEqual({ alias: 'visual', ...pinned });
    for (const r of [
      validateFactory(files(lockText({ core: CORE, visual: pinned }), folder()), target),
      validateFactory(files(lockText({ core: CORE, visual: PIN }), folder('packs/visual')), target),
    ]) {
      expect(r.problems.map((p) => p.rule)).toEqual(['resolve.lock-mismatch']);
      expect(r.config).toBeNull();
    }
  });

  it('a source outside packs.allow is refused (resolve.pack-not-allowed)', () => {
    const elsewhere = 'https://github.com/someone/visual';
    const r = validateFactory(
      files(lockText({ core: CORE, visual: { ...PIN, git: elsewhere } }), declared(elsewhere)),
      target,
    );
    expect(r.problems.map((p) => p.rule)).toEqual(['resolve.pack-not-allowed']);
  });
});

describe('AU-19: attached per app through apps.<app>.skills (AU-8)', () => {
  it('visual:<name> attaches while the pack is pinned', () => {
    const r = validateFactory(
      files(lockText({ core: CORE, visual: PIN }), declared(), skills(['visual:flow', 'visual:mock'])),
      target,
    );
    expect(r.problems).toEqual([]);
    expect(r.config?.apps['my-app']?.skills).toEqual([
      { ref: 'visual:flow', source: 'pack', alias: 'visual', name: 'flow' },
      { ref: 'visual:mock', source: 'pack', alias: 'visual', name: 'mock' },
    ]);
  });

  it('visual:<name> without the pin is refused (app-skill.pack)', () => {
    const r = validateFactory(files(lockText({ core: CORE }), skills(['visual:flow'])), target);
    expect(r.problems.map((p) => p.rule)).toEqual(['app-skill.pack']);
  });

  it('a name the pack does not ship is refused (app-skill.pack)', () => {
    const r = validateFactory(
      files(lockText({ core: CORE, visual: PIN }), declared(), skills(['visual:video'])),
      target,
    );
    expect(r.problems.map((p) => p.rule)).toEqual(['app-skill.pack']);
  });

  it('visual refs never reach AU-8’s own steps (they join triage and spec through the visual path)', () => {
    for (const k of ['spec', 'build', 'fix', 'verify', 'review']) {
      expect(appSkillRefsFor(['visual:flow', 'rust-errors'], k)).toEqual(['rust-errors']);
    }
  });
});
