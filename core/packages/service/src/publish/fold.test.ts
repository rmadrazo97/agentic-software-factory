// inv-09 / inv-12 hardening: forbidden and hidden-text scopes are matched case-insensitively
// and Unicode-normalised, so a variant that names the same file on a case-insensitive or
// normalising disk (macOS, Windows) is caught.
import { FORBIDDEN_PATHS, forbiddenClass, isReservedNotePath, matchGlob } from '@asf/api';
import { describe, expect, it } from 'vitest';
import {
  foldPath,
  foldSegment,
  forbiddenClassFolded,
  hasGitSegment,
  isDenied,
  isHiddenTextScopeFolded,
  matchFolded,
} from './fold.js';

const DENY = ['.env*', 'secrets/**', 'config/Prod.json'];

describe('the folded matcher agrees with api on plain paths', () => {
  const paths = [
    '.claude/settings.json',
    'a/.claude',
    '.mcp.json',
    'pkg/.mcp.json',
    '.factory/factory.yaml',
    '.github/workflows/ci.yml',
    'CODEOWNERS',
    'docs/CODEOWNERS',
    '.gitmodules',
    'vendor/x/.git/config',
    '.env',
    'app/.env.local',
    'secrets/key',
    'src/secrets/key',
    'src/index.ts',
    'README.md',
  ];
  for (const p of paths) {
    it(p, () => {
      expect(forbiddenClassFolded(p, DENY)).toBe(forbiddenClass(p, DENY));
      for (const pat of [...DENY, ...Object.values(FORBIDDEN_PATHS).flat()]) {
        if (matchGlob(pat, p)) expect(matchFolded(pat, p)).toBe(true);
      }
    });
  }
});

describe('inv-09: case and Unicode variants of forbidden paths are caught', () => {
  const cases: [string, string][] = [
    ['.Claude/settings.json', 'harness-config'],
    ['.CLAUDE/settings.local.json', 'harness-config'],
    ['.claude‍/settings.json', 'harness-config'], // zero-width joiner (HFS+ ignores it)
    ['.claude﻿/settings.json', 'harness-config'], // BOM
    ['．ｃｌａｕｄｅ/settings.json', 'harness-config'], // fullwidth
    ['.claude./settings.json', 'harness-config'], // trailing dot (Windows)
    ['.Mcp.JSON', 'harness-config'],
    ['.FACTORY/factory.yaml', 'factory-config'],
    ['.GitHub/workflows/ci.yml', 'forge-config'],
    ['codeowners', 'codeowners'],
    ['docs/CodeOwners', 'codeowners'],
    ['.GITMODULES', 'submodules'],
    ['sub/.GIT/config', 'nested-git'],
    ['sub/GIT~1/config', 'nested-git'],
    ['sub/.git /config', 'nested-git'],
    ['.ENV', 'denied'],
    ['app/.Env.Local', 'denied'],
    ['SECRETS/key', 'denied'],
    ['Secrets/sub/key', 'denied'],
    ['config/prod.JSON', 'denied'],
  ];
  for (const [p, cls] of cases) {
    it(`${JSON.stringify(p)} → ${cls}`, () => {
      expect(forbiddenClassFolded(p, DENY)).toBe(cls);
    });
  }

  it('NFC and NFD spellings of a denied name are one name', () => {
    const nfc = 'café/secret.txt';
    const nfd = 'café/secret.txt';
    expect(isDenied(nfd, ['café/**'])).toBe(true);
    expect(isDenied(nfc, ['café/**'])).toBe(true);
    expect(foldPath(nfc)).toBe(foldPath(nfd));
  });

  it('ordinary paths stay ordinary', () => {
    for (const p of ['src/claude.ts', 'docs/github.md', 'src/context/x.ts', 'environment.md', 'my-secrets.txt']) {
      expect(forbiddenClassFolded(p, DENY)).toBeNull();
    }
  });

  it('hasGitSegment sees .git variants anywhere', () => {
    expect(hasGitSegment('a/.Git/HEAD')).toBe(true);
    expect(hasGitSegment('a/.git‌/HEAD')).toBe(true);
    expect(hasGitSegment('a/.github/x')).toBe(false);
    expect(hasGitSegment('a/.gitignore')).toBe(false);
  });
});

describe('inv-12: hidden-text scope is folded too', () => {
  it.each([
    'AGENTS.md',
    'agents.md',
    'Claude.MD',
    'docs/CLAUDE.md',
    'context/notes.md',
    'Context/notes.md',
    'skills/x/SKILL.md',
    'Skills/x/run.sh',
    'pkg/skill.md',
  ])('%s is in scope', (p) => {
    expect(isHiddenTextScopeFolded(p)).toBe(true);
  });
  it.each(['README.md', 'src/context/x.ts', 'docs/guide.md'])('%s is not', (p) => {
    expect(isHiddenTextScopeFolded(p)).toBe(false);
  });
});

describe('the reserved note names of api fold as publish does', () => {
  // `api` keeps its own copy of the fold (it cannot import this one): every code point that folds away
  // or into a letter of the name, in each place it could stand, must give the same answer in both.
  it('for every code point beside or in place of a letter', () => {
    const name = 'recent';
    const differ: string[] = [];
    let variants = 0;
    for (let cp = 0; cp <= 0x10ffff; cp++) {
      if ((cp >= 0xd800 && cp <= 0xdfff) || cp === 0x2f) continue;
      const ch = String.fromCodePoint(cp);
      const folded = foldSegment(ch);
      const segments = [`re${ch}cent`, `${name}${ch}`];
      if (name.includes(folded)) for (const l of new Set(name)) segments.push(name.replace(l, ch));
      for (const s of segments) {
        const reserved = foldSegment(s) === name;
        if (reserved) variants++;
        if (isReservedNotePath(`context/${s}/x.md`, []) !== reserved) differ.push(JSON.stringify(s));
      }
    }
    expect(differ).toEqual([]);
    expect(variants).toBeGreaterThan(1000);
    // It walks all 1.1M code points: about 5 s on a GitHub-hosted runner, 7 s on a loaded Mac VM.
  }, 30_000);

  it('for an app root', () => {
    for (const s of [
      'Web',
      'ｗeb',
      'we\u200db',
      'web.',
      'web ',
      'wéb',
      'we\u0301b',
      'webs',
      'straße',
      'STRASSE',
      'GIT~1',
    ]) {
      for (const root of ['web', 'wéb', 'strasse']) {
        expect(isReservedNotePath(`${s}/context/recent/x.md`, [root]), `${s} ${root}`).toBe(
          foldSegment(s) === foldSegment(root),
        );
      }
    }
  });
});

describe('hidden-text scope of an app root', () => {
  it('holds <app root>/context/**, folded, and no other app’s', () => {
    const roots = ['', 'apps/web'];
    for (const p of ['apps/web/context/x.md', 'Apps/web/Context/recent/x.md', 'context/x.md'])
      expect(isHiddenTextScopeFolded(p, roots), p).toBe(true);
    for (const p of ['apps/admin/context/x.md', 'apps/web/src/context/x.ts'])
      expect(isHiddenTextScopeFolded(p, roots), p).toBe(false);
    expect(isHiddenTextScopeFolded('apps/web/context/x.md')).toBe(false);
  });
});
