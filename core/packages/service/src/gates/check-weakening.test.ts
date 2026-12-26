// AU fixes S-M2: the check-weakening guard's bypasses, closed. Each case is one way a change could
// turn a check off without a flag before: a suppression marker, a check-config path, a pyproject
// check table, and a test edit that removes assertions or shrinks the file. A flag is full review
// (`check-weakening`) in every mode, and refuses `agent-reviewed` auto-merge (AU-5, unchanged).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isBinaryAssetPath, isCheckConfigPath, suppressionIn } from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import { readDiff } from '../review/diff.js';
import { checkWeakeningHits, weakeningTierReasons } from './check-weakening.js';

const diffOf = (path: string, lines: string[], hunk = '@@ -1,3 +1,3 @@') =>
  [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, hunk, ...lines].join('\n');

describe('S-M2: suppression markers on an added line', () => {
  it.each([
    ["test.skipIf(process.env.CI)('works', () => {})", 'test-skip'],
    ["it.skipIf(isWindows)('works', () => {})", 'test-skip'],
    ["describe.runIf(false)('suite', () => {})", 'test-skip'],
    ["it.fails('is broken', () => {})", 'test-fails'],
    ["test.fails('is broken', () => {})", 'test-fails'],
    ["test.concurrent.todo('was a real test')", 'test-skip'],
    ["it.todo('was a real test')", 'test-skip'],
    ['//go:build ignore', 'go-build-ignore'],
    ['// +build ignore', 'go-build-ignore'],
    ['#[cfg(any())]', 'rust-cfg-off'],
    ['#[cfg(not(all()))]', 'rust-cfg-off'],
    ['x = run(cmd)  # nosec', 'nosec'],
    ['out, _ := exec.Command(c).Output() // #nosec G204', 'nosec'],
    ['# shellcheck disable=SC2086', 'shellcheck-disable'],
    ['@SuppressWarnings("unchecked")', 'java-suppress'],
    ['#pragma warning disable CS0168', 'pragma-disable'],
    ['#pragma warning(disable: 4996)', 'pragma-disable'],
    ['#pragma GCC diagnostic ignored "-Wall"', 'pragma-disable'],
    ['import os  #noqa', 'noqa'],
    ['import os  # noqa: F401', 'noqa'],
    ['x = f()  # type: ignore[attr-defined]', 'noqa'],
    ['x = f()  #type:ignore', 'noqa'],
    ['/* istanbul ignore next */', 'istanbul-ignore'],
    ['/* c8 ignore next 3 */', 'istanbul-ignore'],
    ['/* c8 ignore start */', 'istanbul-ignore'],
  ])('%s is %s', (line, name) => {
    expect(suppressionIn(line)).toBe(name);
    const hits = checkWeakeningHits({ files: ['src/a.ts'], diff: diffOf('src/a.ts', [`+${line}`]) });
    expect(hits).toContainEqual({ kind: 'suppression', path: 'src/a.ts', detail: name });
    expect(weakeningTierReasons(hits)).toEqual(['check-weakening']);
  });

  it.each([
    'const skipped = items.filter(isSkipped);',
    'if (cfg.any()) return;',
    'expect(result).toEqual(expected);',
    'const pragma = "warning";',
  ])('an ordinary line is not: %s', (line) => {
    expect(suppressionIn(line)).toBeNull();
  });
});

describe('S-M2: check-config paths', () => {
  it.each([
    'vite.config.ts',
    'vitest.config.mts',
    'jest.config.js',
    'src/__snapshots__/a.test.ts.snap',
    '__snapshots__/x',
    'src/ui/button.snap',
    '.shellcheckrc',
    '.trivyignore',
    '.gitleaks.toml',
    '.gitleaksignore',
    '.semgrep.yml',
    '.semgrepignore',
    '.prettierignore',
    '.eslintignore',
    'turbo.json',
    'nx.json',
    'codecov.yml',
    '.coveragerc',
    'pytest.ini',
    'tox.ini',
    'setup.cfg',
    'scripts/run-tests.sh',
    'scripts/verify.sh',
    'scripts/preverify.mjs',
    'scripts/ci.sh',
    'bin/test',
    '.gitattributes',
    'src/lib/.gitattributes',
  ])('%s is check configuration', (p) => {
    expect(isCheckConfigPath(p)).toBe(true);
  });

  it.each(['src/scripts/ci.ts', 'src/verify.ts', 'bin/serve', 'pyproject.toml', 'docs/testing.md'])(
    '%s is not',
    (p) => {
      expect(isCheckConfigPath(p)).toBe(false);
    },
  );

  it('an anchored script pattern matches at the app root', () => {
    expect(
      checkWeakeningHits({ files: ['apps/a/scripts/verify.sh'], appFiles: ['scripts/verify.sh'], diff: '' }),
    ).toEqual([{ kind: 'check-config', path: 'apps/a/scripts/verify.sh' }]);
  });
});

describe('S-M2: pyproject.toml is check-config only inside its check tables', () => {
  it.each([
    ['[tool.pytest.ini_options]', '-addopts = "--strict-markers"', 'tool.pytest'],
    ['[tool.coverage.report]', '-fail_under = 90', 'tool.coverage'],
    ['[tool.ruff.lint]', '+ignore = ["E501"]', 'tool.ruff'],
    ['[tool.mypy]', '+ignore_errors = true', 'tool.mypy'],
  ])('a change in %s is flagged', (header, change, table) => {
    const diff = diffOf('pyproject.toml', [` ${header}`, change, ' x = 1']);
    const hits = checkWeakeningHits({ files: ['pyproject.toml'], diff });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ kind: 'check-config', path: 'pyproject.toml' });
    expect(hits[0]?.detail).toContain(table);
  });

  it('a change elsewhere (dependencies, metadata) is not', () => {
    const diff = diffOf('pyproject.toml', [' [project]', ' name = "app"', '-version = "1.0"', '+version = "1.1"']);
    expect(checkWeakeningHits({ files: ['pyproject.toml'], diff })).toEqual([]);
    const tool = diffOf('pyproject.toml', [' [tool.poetry]', '-x = 1', '+x = 2']);
    expect(checkWeakeningHits({ files: ['pyproject.toml'], diff: tool })).toEqual([]);
  });

  it('a new check table header is flagged', () => {
    const diff = diffOf('pyproject.toml', [' [project]', ' name = "app"', '+', '+[tool.ruff]', '+select = []']);
    expect(checkWeakeningHits({ files: ['pyproject.toml'], diff })).toEqual([
      { kind: 'check-config', path: 'pyproject.toml', detail: '[tool.ruff]' },
    ]);
  });

  it('a change whose table the diff does not show is flagged (fail closed)', () => {
    const diff = diffOf('pyproject.toml', [' a = 1', '-fail_under = 90', '+fail_under = 10']);
    expect(checkWeakeningHits({ files: ['pyproject.toml'], diff })).toEqual([
      { kind: 'check-config', path: 'pyproject.toml', detail: 'unknown-table' },
    ]);
  });

  it("a hunk header naming the table (a diff driver's context) is read", () => {
    const ok = diffOf('pyproject.toml', [' a = 1', '-b = 2', '+b = 3'], '@@ -4,3 +4,3 @@ [project]');
    expect(checkWeakeningHits({ files: ['pyproject.toml'], diff: ok })).toEqual([]);
    const bad = diffOf('pyproject.toml', [' a = 1', '-b = 2', '+b = 3'], '@@ -4,3 +4,3 @@ [tool.coverage.run]');
    expect(checkWeakeningHits({ files: ['pyproject.toml'], diff: bad })).toHaveLength(1);
  });

  it('a nested pyproject.toml (an app root) is read the same way', () => {
    const diff = diffOf('apps/py/pyproject.toml', [' [tool.mypy]', '+strict = false']);
    expect(checkWeakeningHits({ files: ['apps/py/pyproject.toml'], diff })).toMatchObject([
      { kind: 'check-config', path: 'apps/py/pyproject.toml' },
    ]);
  });
});

describe('S-M2: a test edit that removes assertions or shrinks the file', () => {
  it.each([
    ['src/a.test.ts', ['-  expect(total).toBe(3);', '+  // checked elsewhere']],
    ['tests/test_a.py', ['-    assert total == 3', '+    pass']],
    ['tests/it.rs', ['-#[test]', '-fn adds() { assert_eq!(1 + 1, 2); }', '+fn adds() {}', '+']],
    ['src/b.spec.ts', ["-  it('adds', () => {", '+  const unused = 1;']],
    ['src/AddTest.java', ['-    assertEquals(3, total);', '+    // TODO']],
  ])('%s: a removed assertion is flagged', (path, lines) => {
    expect(checkWeakeningHits({ files: [path], diff: diffOf(path, lines) })).toContainEqual({
      kind: 'weakened-test',
      path,
      detail: 'assertion-removed',
    });
  });

  it('a test file that ends shorter is flagged', () => {
    const diff = diffOf('src/a.test.ts', ['-const a = 1;', '-const b = 2;', '+const ab = 3;']);
    expect(checkWeakeningHits({ files: ['src/a.test.ts'], diff })).toEqual([
      { kind: 'weakened-test', path: 'src/a.test.ts', detail: 'fewer-lines' },
    ]);
  });

  it('a test edit that only adds, or keeps the line count with no assertion removed, is not', () => {
    const add = diffOf('src/a.test.ts', ["+  it('more', () => expect(1).toBe(1));"]);
    expect(checkWeakeningHits({ files: ['src/a.test.ts'], diff: add })).toEqual([]);
    const same = diffOf('src/a.test.ts', ['-const a = 1;', '+const a = 2;']);
    expect(checkWeakeningHits({ files: ['src/a.test.ts'], diff: same })).toEqual([]);
  });

  it('a source file that shrinks or loses an assert is not a test edit', () => {
    const diff = diffOf('src/a.ts', ['-assert(x);', '-const b = 2;']);
    expect(checkWeakeningHits({ files: ['src/a.ts'], diff })).toEqual([]);
  });

  it('a removed `-- x` line inside a hunk is a line, not a file header', () => {
    const diff = diffOf('src/q.test.sql', ['--- expect(1) from a test', '+-- something else']);
    expect(checkWeakeningHits({ files: ['src/q.test.sql'], diff })).toEqual([
      { kind: 'weakened-test', path: 'src/q.test.sql', detail: 'assertion-removed' },
    ]);
  });
});

describe('hidden-content: a file the diff does not show', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  /** The hits of a change, on the diff the service itself reads for the review agent. */
  const hitsOf = async (before: Record<string, string>, after: Record<string, string | null>) => {
    const dir = mkdtempSync(join(tmpdir(), 'asf-hidden-'));
    dirs.push(dir);
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {
        cwd: dir,
        encoding: 'utf8',
      }).trim();
    const commit = (files: Record<string, string | null>) => {
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        if (text === null) rmSync(join(dir, path));
        else writeFileSync(join(dir, path), text);
      }
      git('add', '-A');
      git('commit', '-q', '--no-gpg-sign', '--allow-empty', '-m', 'x');
      return git('rev-parse', 'HEAD');
    };
    git('init', '-q', '-b', 'main');
    const base = commit(before);
    const head = commit(after);
    const { diff } = await readDiff(join(dir, '.git'), base, head);
    return checkWeakeningHits({ files: Object.keys(after), diff });
  };
  const CODE = 'export const a = 1;\n';

  it('a source file with a NUL byte is flagged, new or edited: full review, never an automatic merge', async () => {
    const hits = await hitsOf({ 'src/a.ts': CODE }, { 'src/a.ts': `${CODE}// \0\n`, 'src/new file.ts': '\0' });
    expect(hits).toEqual([
      { kind: 'hidden-content', path: 'src/a.ts' },
      { kind: 'hidden-content', path: 'src/new file.ts' },
    ]);
    expect(weakeningTierReasons(hits)).toEqual(['check-weakening']);
  });

  it('so is a file of a kind nobody listed, and one that can hold code', async () => {
    expect(
      (await hitsOf({}, { Dockerfile: '\0', 'lib/x.jar': '\0', 'data.unknown': '\0' })).map((h) => h.path),
    ).toEqual(['Dockerfile', 'data.unknown', 'lib/x.jar']);
  });

  it('a picture, a font, an empty file and a deleted file are not', async () => {
    const before = { 'src/old.ts': '\0' };
    expect(
      await hitsOf(before, { 'public/a.PNG': '\0', 'f/b.woff2': '\0', 'src/e.ts': '', 'src/old.ts': null }),
    ).toEqual([]);
  });

  it('a line of a text file that reads like git’s own is not', () => {
    const diff = diffOf('src/a.ts', ['+Binary files a/x and b/x differ', ' Binary files a/x and b/x differ']);
    expect(checkWeakeningHits({ files: ['src/a.ts'], diff })).toEqual([]);
  });

  it.each(['src/a.ts', 'a.png.ts', 'png', 'x.svg', 'x.zip', 'x.wasm'])('%s is no binary asset', (p) => {
    expect(isBinaryAssetPath(p)).toBe(false);
  });
});
