import { describe, expect, it } from 'vitest';
import { areaOf, codeownersMatch, parseCodeowners, UNOWNED_AREA } from './codeowners.js';
import { deadCodeFixture } from './testing/fixtures.js';

describe('CODEOWNERS areas', () => {
  it.each([
    ['*', 'a/b/c.ts', true],
    ['*.js', 'src/deep/x.js', true],
    ['*.js', 'src/deep/x.ts', false],
    ['/docs/', 'docs/a/b.md', true],
    ['/docs/', 'pkg/docs/a.md', false],
    ['apps/', 'x/apps/y.ts', true],
    ['docs/*', 'docs/getting-started.md', true],
    ['docs/*', 'docs/build-app/troubleshooting.md', false],
    ['/build/logs/', 'build/logs/x.log', true],
    ['**/logs', 'deep/a/logs/x.log', true],
    ['apps/**/test', 'apps/web/src/test/a.ts', true],
    ['apps/**/test', 'apps/test/a.ts', true],
    ['apps/**/test', 'lib/apps/web/test/a.ts', false],
    ['/scripts/**', 'scripts/a/b.sh', true],
    ['README.md', 'pkg/README.md', true],
    ['/README.md', 'pkg/README.md', false],
  ])('%s matches %s: %s', (pattern, path, want) => {
    expect(codeownersMatch(pattern, path)).toBe(want);
  });

  it('parses the fixture, the last rule wins, and owners are normalised', () => {
    const rules = parseCodeowners(deadCodeFixture().codeowners);
    expect(rules.map((r) => r.pattern)).toEqual(['*', '/apps/web/', '/apps/api/', '/packages/shared/', 'docs/*']);
    expect(areaOf('apps/web/src/a.ts', rules).key).toBe('@acme/web');
    expect(areaOf('apps/api/src/a.ts', rules)).toEqual({
      key: '@acme/api @acme/backend',
      owners: ['@acme/api', '@acme/backend'],
    });
    expect(areaOf('docs/x.md', rules).key).toBe('@acme/docs');
    expect(areaOf('docs/sub/x.md', rules).key).toBe('@acme/founder');
    expect(areaOf('tools/x.ts', rules).key).toBe('@acme/founder');
  });

  it('drops lines GitHub ignores and treats owner-less rules and no match as unowned', () => {
    const rules = parseCodeowners('!negated @a\n[ab].ts @b\n/vendor/\n# comment\n/lib/ @c # trailing comment\n');
    expect(rules.map((r) => [r.pattern, r.owners])).toEqual([
      ['/vendor/', []],
      ['/lib/', ['@c']],
    ]);
    expect(areaOf('vendor/x.ts', rules)).toBe(UNOWNED_AREA);
    expect(areaOf('other/x.ts', rules)).toBe(UNOWNED_AREA);
    expect(areaOf('lib/x.ts', rules).key).toBe('@c');
  });
});
