// v0.2 takeover check (plan-v0.2 §3.6 step 3, invariant 18): the fixture table V2-0 owes, with
// case, Unicode and gitlink rows. v0.1's `paths.test.ts` stays unchanged next to it.
import { describe, expect, it } from 'vitest';
import {
  forbiddenClass,
  hasHiddenPathCodePoint,
  neverAutoMergeClass,
  sessionKeyOfBranch,
  TAKEOVER_REF_PREFIX,
  type TakeoverClass,
  type TakeoverDiffEntry,
  takeoverClass,
  takeoverFoldedPaths,
  takeoverHits,
  takeoverRef,
} from './paths.js';

describe('takeoverClass: one fixture per class', () => {
  it.each<[string, TakeoverClass]>([
    // never-auto-merge, all six classes
    ['AGENTS.md', 'instruction'],
    ['AGENTS.override.md', 'instruction'],
    ['CLAUDE.md', 'instruction'],
    ['pkg/CLAUDE.local.md', 'instruction'],
    ['context/architecture.md', 'instruction'],
    ['skills/deploy/SKILL.md', 'skill'],
    ['docs/SKILL.md', 'skill'],
    ['.agents/skills/x.md', 'skill'],
    ['.claude/settings.json', 'harness-config'],
    ['pkg/.claude/agents/a.md', 'harness-config'],
    ['.mcp.json', 'harness-config'],
    ['.cursor/rules/a.mdc', 'harness-config'],
    ['opencode.json', 'harness-config'],
    ['Dockerfile', 'sandbox-definition'],
    ['.devcontainer/devcontainer.json', 'sandbox-definition'],
    ['svc/compose.dev.yaml', 'sandbox-definition'],
    ['.npmrc', 'package-manager-config'],
    ['pnpm-workspace.yaml', 'package-manager-config'],
    ['.nvmrc', 'package-manager-config'],
    ['package.json', 'dependency-manifest'],
    ['web/pnpm-lock.yaml', 'dependency-manifest'],
    ['go.sum', 'dependency-manifest'],
    ['requirements-dev.txt', 'dependency-manifest'],
    // always-human
    ['.github/workflows/ci.yml', 'always-human'],
    ['.factory/factory.yaml', 'always-human'],
    ['CODEOWNERS', 'always-human'],
    // forbidden classes not already above
    ['.gitmodules', 'submodules'],
    ['vendor/.gitmodules', 'submodules'],
    ['docs/CODEOWNERS', 'always-human'], // CODEOWNERS has no `/`: any depth
    ['pkg/.github/dependabot.yml', 'forge-config'],
    ['apps/web/.factory/x.yaml', 'factory-config'],
    ['sub/.git/HEAD', 'nested-git'],
  ])('%s → %s', (path, cls) => {
    expect(takeoverClass(path)).toBe(cls);
  });

  it.each([
    'src/index.ts',
    'README.md',
    'docs/guide.md',
    'src/context/user.ts', // `context/**` is root-anchored
    'lib/skills.ts',
    'a\\b.txt', // a backslash is a name byte on the owner's disk, not a separator
    'src/café.ts',
  ])('%s is ordinary', (path) => {
    expect(takeoverClass(path)).toBeNull();
  });
});

describe('takeoverClass: folded match (the owner’s disk may ignore case and normalisation)', () => {
  it.each<[string, TakeoverClass]>([
    ['.Claude/settings.json', 'harness-config'],
    ['.CLAUDE/SETTINGS.JSON', 'harness-config'],
    ['agents.md', 'instruction'],
    ['Claude.MD', 'instruction'],
    ['claude.local.md', 'instruction'],
    ['Context/notes.md', 'instruction'],
    ['Skills/x/skill.md', 'skill'],
    ['.MCP.json', 'harness-config'],
    ['DOCKERFILE', 'sandbox-definition'],
    ['dockerfile.prod', 'sandbox-definition'],
    ['Package.JSON', 'dependency-manifest'],
    ['.GITHUB/workflows/x.yml', 'always-human'],
    ['.Factory/factory.yaml', 'always-human'],
    ['codeowners', 'always-human'],
    ['.GitModules', 'submodules'],
    ['sub/.GIT/config', 'nested-git'],
    // Unicode: U+212A KELVIN SIGN is K after NFC; fullwidth letters fold under NFKC.
    ['pacKage.json', 'dependency-manifest'],
    ['ＡＧＥＮＴＳ.md', 'instruction'],
    ['.ｃlaude/settings.json', 'harness-config'],
  ])('%s → %s', (path, cls) => {
    expect(takeoverClass(path)).toBe(cls);
  });

  it('folds to NFC and NFKC lower case', () => {
    expect(takeoverFoldedPaths('Docs/Café.md')).toEqual(['docs/café.md']);
    expect(takeoverFoldedPaths('Ａ.md')).toEqual(['ａ.md', 'a.md']);
  });
});

describe('takeoverClass: hidden code points and paths git never emits are instruction hits', () => {
  it.each([
    'AGENTS​.md', // zero-width space
    'src/a‮b.ts', // right-to-left override
    'docs/x⁦y.md', // isolate
    'notes­.md', // soft hyphen
    'docs/a͏b.md', // combining grapheme joiner (default ignorable)
    'x᠎y.md', // mongolian vowel separator
    'tag\u{E0041}.md', // tag character
    'line\nbreak.md', // C0 control
    'c1\u0085.md', // C1 control
    '', // git never emits these: fail closed
    '/etc/passwd',
    'a/../b',
    'a//b',
    './a',
    'dir/',
  ])('%j → instruction', (path) => {
    expect(takeoverClass(path)).toBe('instruction');
  });

  it('allows emoji presentation (U+FE0F) and ordinary non-ASCII names', () => {
    expect(hasHiddenPathCodePoint('docs/❤️.md')).toBe(false);
    expect(hasHiddenPathCodePoint('docs/日本語.md')).toBe(false);
    expect(takeoverClass('docs/日本語.md')).toBeNull();
  });
});

describe("v0.1's case-sensitive matchers are unchanged", () => {
  it('neverAutoMergeClass and forbiddenClass still match the exact case only', () => {
    expect(neverAutoMergeClass('.Claude/settings.json')).toBeNull();
    expect(neverAutoMergeClass('agents.md')).toBeNull();
    expect(forbiddenClass('.Claude/settings.json', [])).toBeNull();
    expect(forbiddenClass('.claude/settings.json', [])).toBe('harness-config');
  });
});

describe('takeoverHits', () => {
  const file = (path: string, oldMode = '100644', newMode = '100644'): TakeoverDiffEntry => ({
    path,
    oldMode,
    newMode,
  });

  it('a clean diff has no hit', () => {
    expect(takeoverHits([file('src/a.ts'), file('src/b.ts', '000000'), file('README.md', '100644', '000000')])).toEqual(
      [],
    );
  });

  it('a gitlink on either side hits as submodules, whatever its path', () => {
    expect(
      takeoverHits([
        file('vendor/lib', '000000', '160000'),
        file('third_party/x', '160000', '000000'),
        file('src/mod', '160000', '160000'),
        file('src/ok.ts'),
      ]),
    ).toEqual([
      { path: 'vendor/lib', class: 'submodules' },
      { path: 'third_party/x', class: 'submodules' },
      { path: 'src/mod', class: 'submodules' },
    ]);
  });

  it('two changed paths that fold to one name both hit', () => {
    expect(takeoverHits([file('docs/Readme.md'), file('src/a.ts'), file('docs/README.md')])).toEqual([
      { path: 'docs/Readme.md', class: 'fold-collision' },
      { path: 'docs/README.md', class: 'fold-collision' },
    ]);
    // NFC and NFD spellings of one name
    expect(takeoverHits([file('café.md'), file('café.md')]).map((h) => h.class)).toEqual([
      'fold-collision',
      'fold-collision',
    ]);
  });

  it('a colliding path with a class of its own keeps that class', () => {
    expect(takeoverHits([file('CLAUDE.md'), file('claude.md')])).toEqual([
      { path: 'CLAUDE.md', class: 'instruction' },
      { path: 'claude.md', class: 'instruction' },
    ]);
  });

  it('reports each path once, in input order, with its path class', () => {
    expect(
      takeoverHits([
        file('src/a.ts'),
        file('AGENTS.md', '000000'),
        file('.github/workflows/ci.yml'),
        file('AGENTS.md', '000000'),
        file('.Claude/settings.json'),
      ]),
    ).toEqual([
      { path: 'AGENTS.md', class: 'instruction' },
      { path: '.github/workflows/ci.yml', class: 'always-human' },
      { path: '.Claude/settings.json', class: 'harness-config' },
    ]);
  });
});

describe('session branches and the takeover ref', () => {
  it.each([
    ['session/ASF-7', 'ASF-7'],
    ['session/ASF-1234567890', 'ASF-1234567890'],
    ['session/ASF-7/x', null],
    ['session/asf-7', null],
    ['session/ASF-0', null],
    ['session/', null],
    ['session/ASF-7 ', null],
    ['factory/ASF-7-run', null],
    ['ASF-7', null],
  ])('%s → %s', (branch, key) => {
    expect(sessionKeyOfBranch(branch)).toBe(key);
  });

  it('fetches a run branch into a private ref, never a branch', () => {
    expect(TAKEOVER_REF_PREFIX).toBe('refs/asf/takeover/');
    expect(takeoverRef('ASF-7')).toBe('refs/asf/takeover/ASF-7');
    expect(takeoverRef('ASF-7').startsWith('refs/heads/')).toBe(false);
  });
});

describe('an app root’s context folder', () => {
  it('is of class instruction as the repo root’s is, folded too; any other context folder is ordinary', () => {
    const roots = ['apps/web', 'apps/café/'];
    for (const p of ['apps/web/context/a.md', 'Apps/Web/CONTEXT/recent/a.md', 'apps/cafe\u0301/context/a.md'])
      expect(takeoverClass(p, roots), p).toBe('instruction');
    for (const p of ['apps/web/src/context/a.ts', 'apps/admin/context/a.md'])
      expect(takeoverClass(p, roots), p).toBeNull();
    expect(takeoverClass('apps/web/context/a.md')).toBeNull();
    const entry = { path: 'apps/web/context/a.md', oldMode: '000000', newMode: '100644' };
    expect(takeoverHits([entry], roots)).toMatchObject([{ path: entry.path, class: 'instruction' }]);
    expect(takeoverHits([entry])).toEqual([]);
  });
});
