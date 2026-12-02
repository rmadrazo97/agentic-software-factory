import { describe, expect, it } from 'vitest';
import {
  appRelative,
  appRoot,
  appRootProblem,
  appsInRepo,
  environmentProblem,
  environmentRepoPath,
  layoutProblems,
  ownership,
  repoKey,
  repoPath,
} from './apps.js';
import { API, exampleConfig, PLATFORM, repo } from './testing/fixtures.js';

describe('app roots', () => {
  it('reads an absent or null path as the repo root and drops a trailing slash', () => {
    expect(appRoot({})).toBe('');
    expect(appRoot({ path: null })).toBe('');
    expect(appRoot({ path: 'apps/web/' })).toBe('apps/web');
  });

  it.each([
    ['apps/web/src/a.ts', 'apps/web', 'src/a.ts'],
    ['apps/web', 'apps/web', null],
    ['apps/webby/a.ts', 'apps/web', null],
    ['README.md', 'apps/web', null],
    ['README.md', '', 'README.md'],
    ['../x', '', null],
    ['/etc/passwd', '', null],
    ['a//b', '', null],
  ])('%s under %j → %j', (path, root, rel) => {
    expect(appRelative(path, root)).toBe(rel);
  });

  it('round-trips app-relative paths', () => {
    expect(repoPath('src/a.ts', 'apps/web')).toBe('apps/web/src/a.ts');
    expect(repoPath('src/a.ts', '')).toBe('src/a.ts');
  });

  it('compares repos case-insensitively', () => {
    expect(repoKey(repo('Acme', 'API'))).toBe(repoKey(API));
  });
});

describe('ownership: the deepest root wins', () => {
  const apps = [
    { name: 'root', root: '' },
    { name: 'web', root: 'apps/web' },
    { name: 'web-admin', root: 'apps/web/admin' },
  ];
  it.each([
    ['package.json', { kind: 'app', name: 'root' }],
    ['apps/web/index.ts', { kind: 'app', name: 'web' }],
    ['apps/web/admin/index.ts', { kind: 'app', name: 'web-admin' }],
    ['apps/webx/index.ts', { kind: 'app', name: 'root' }],
    ['../x', { kind: 'unsafe' }],
  ])('%s', (path, want) => {
    expect(ownership(path, apps)).toEqual(want);
  });

  it('is nobody for a path under no root, and ambiguous for a shared root', () => {
    expect(ownership('pnpm-lock.yaml', [{ name: 'web', root: 'apps/web' }])).toEqual({ kind: 'none' });
    expect(
      ownership('apps/web/a', [
        { name: 'a', root: 'apps/web' },
        { name: 'b', root: 'apps/web' },
      ]),
    ).toEqual({ kind: 'ambiguous' });
  });

  it('lists the apps of a repo with their roots', () => {
    expect(appsInRepo(exampleConfig(), PLATFORM)).toEqual([
      { name: 'admin', root: 'apps/admin' },
      { name: 'web', root: 'apps/web' },
    ]);
  });
});

describe('field shapes', () => {
  it.each([
    ['apps/web', null],
    ['apps/web/', null],
    ['services', null],
    ['.', 'unsafe-path'],
    ['apps/../x', 'unsafe-path'],
    ['apps//web', 'unsafe-path'],
    ['/abs', 'unsafe-path'],
    ['apps\\web', 'unsafe-path'],
    ['.github/x', 'forbidden-root'],
    ['tools/.claude', 'forbidden-root'],
    ['.factory', 'forbidden-root'],
    ['.git', 'forbidden-root'],
  ])('app root %j → %j', (p, want) => {
    expect(appRootProblem(p)).toBe(want);
  });

  it.each([
    ['tools/dev/devcontainer.json', null],
    ['.devcontainer/devcontainer.json', null],
    ['.devcontainer.json', null],
    ['tools/Dockerfile', 'not-devcontainer'],
    ['devcontainer.json/', 'unsafe-path'],
    ['../devcontainer.json', 'unsafe-path'],
  ])('environment %j → %j', (p, want) => {
    expect(environmentProblem(p)).toBe(want);
  });

  it('resolves the environment under the app root', () => {
    expect(environmentRepoPath({ repo: API, environment: 'tools/dev/devcontainer.json' })).toBe(
      'tools/dev/devcontainer.json',
    );
    expect(environmentRepoPath({ repo: PLATFORM, path: 'apps/web', environment: '.devcontainer.json' })).toBe(
      'apps/web/.devcontainer.json',
    );
    expect(environmentRepoPath({ repo: API })).toBeNull();
  });

  it('refuses two apps on one repo and root, trailing slash or not', () => {
    expect(
      layoutProblems({
        apps: {
          a: { repo: PLATFORM, path: 'apps/web' },
          b: { repo: repo('ACME', 'platform'), path: 'apps/web/' },
          c: { repo: PLATFORM },
        },
      }),
    ).toEqual([{ code: 'duplicate-root', apps: ['a', 'b'] }]);
    expect(layoutProblems(exampleConfig())).toEqual([]);
  });
});
