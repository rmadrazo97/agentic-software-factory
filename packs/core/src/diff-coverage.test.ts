// inv-46's job fixtures on the shipped template: `rule.mjs` with the template's `config.json`,
// run as the workflow runs it (a separate Node process) on fixture repos. diff-cover is a fake
// that writes a given JSON report in diff-cover 11.0.5's shape (recorded from the real tool);
// set ASF_DIFF_COVER to a real diff-cover 11.0.5 binary to run the last block against it.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import {
  type Files,
  installedTemplates,
  type Ran,
  Repo,
  runBash,
  runNode,
  templatePath,
  workflowStep,
  writeExecutable,
} from './testing/fixtures.js';

// The looping cases run the rule as a process several times each: seconds under CI load.
vi.setConfig({ testTimeout: 30_000 });

const RULE = templatePath('diff-coverage', 'rule.mjs');
const CONFIG = templatePath('diff-coverage', 'config.json');
const REAL_DIFF_COVER = process.env.ASF_DIFF_COVER ?? '';

type Stats = Record<string, { violation_lines: number[]; covered_lines: number[] }>;

/** A diff-cover that writes `report` where `--format json:<path>` says, or exits `exit`. */
function fakeDiffCover(dir: string, o: { report?: unknown; exit?: number; mark?: string }): string {
  const body = `#!${process.execPath}
const fs = require('node:fs');
${o.mark ? `fs.writeFileSync(${JSON.stringify(o.mark)}, 'ran');` : ''}
${o.exit !== undefined ? `process.exit(${o.exit});` : ''}
const i = process.argv.indexOf('--format');
const target = process.argv[i + 1].slice('json:'.length);
fs.writeFileSync(target, ${JSON.stringify(JSON.stringify(o.report ?? {}))});
`;
  return writeExecutable(join(dir, 'bin', `diff-cover-${Math.random().toString(36).slice(2)}`), body);
}

function report(stats: Stats): unknown {
  const src_stats = Object.fromEntries(
    Object.entries(stats).map(([p, s]) => [
      p,
      { ...s, percent_covered: 0, violations: s.violation_lines.map((l) => [l, null]) },
    ]),
  );
  return { report_name: 'LCOV', diff_name: 'x...HEAD', src_stats, total_num_lines: 0, total_num_violations: 0 };
}

function lcov(...files: string[]): string {
  return files.map((f) => `TN:\nSF:${f}\nDA:1,1\nend_of_record\n`).join('');
}

const BASE: Files = {
  ...installedTemplates('diff-coverage'),
  '.gitignore': 'coverage/\nnode_modules/\n',
  'README.md': '# app\n',
  'src/a.js': 'export function a(x) {\n  return x + 1;\n}\n',
  'src/a.test.js': "import { a } from './a.js';\n",
};

let repo: Repo;
let work: string;

beforeEach(() => {
  repo = new Repo();
  work = mkdtempSync(join(tmpdir(), 'asf-dc-'));
  repo.commit(BASE, 'base');
});
afterEach(() => {
  repo.cleanup();
  rmSync(work, { recursive: true, force: true });
});

function writeUntracked(path: string, text: string): void {
  const full = join(repo.dir, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}

function rule(diffCover: string, config = CONFIG, base = 'main', head = 'pr'): Ran {
  return runNode(
    RULE,
    ['--repo', repo.dir, '--base', base, '--head', head, '--config', config, '--diff-cover', diffCover],
    work,
    { TMPDIR: work },
  );
}

/** A pull request with `files`, the tests' coverage file, and the fake diff-cover's report. */
function pr(files: Files, o: { coverage?: string | null; stats?: Stats; diffCover?: string } = {}): Ran {
  repo.branch('pr');
  repo.commit(files);
  if (o.coverage !== null) writeUntracked('coverage/lcov.info', o.coverage ?? lcov('src/a.js'));
  return rule(o.diffCover ?? fakeDiffCover(work, { report: report(o.stats ?? {}) }));
}

const red = (r: Ran, ...lines: string[]) => {
  expect(r.code, r.stdout + r.stderr).toBe(1);
  expect(r.stdout).toContain('## diff-coverage: fail');
  for (const l of lines) expect(r.stdout).toContain(l);
};
const green = (r: Ran) => {
  expect(r.code, r.stdout + r.stderr).toBe(0);
  expect(r.stdout).toContain('## diff-coverage: pass');
};

describe('inv-46: the diff-coverage rule on fixture repos', () => {
  describe('red', () => {
    it('an untested file: changed lines measured and none run', () => {
      red(
        pr(
          { 'src/new.js': 'export const n = 1;\nexport const m = 2;\n' },
          {
            coverage: lcov('src/a.js', 'src/new.js'),
            stats: { 'src/new.js': { violation_lines: [1, 2], covered_lines: [] } },
          },
        ),
        'untested · `src/new.js`: 2 lines, none run',
        '- `src/new.js`: 1, 2\n',
      );
    });

    it('a changed code file absent from the coverage report', () => {
      red(pr({ 'src/absent.js': 'export const z = 1;\n' }), 'not-in-report · `src/absent.js`');
    });

    it('an added coverage-ignore comment, even when every line runs', () => {
      red(
        pr(
          { 'src/a.js': 'export function a(x) {\n  /* istanbul ignore next */\n  return x + 1;\n}\n' },
          { stats: { 'src/a.js': { violation_lines: [], covered_lines: [3] } } },
        ),
        'ignore-comment · `src/a.js`: 1 added',
      );
    });

    it("other tools' ignore comments: c8, v8, pragma: no cover, LCOV_EXCL", () => {
      for (const [file, line] of [
        ['src/b.ts', '/* c8 ignore next */'],
        ['src/c.mjs', '/* v8 ignore start */'],
        ['app/d.py', 'x = 1  # pragma: no cover'],
        ['lib/e.c', '// LCOV_EXCL_LINE'],
      ] as const) {
        const r = new Repo();
        try {
          r.commit({ 'README.md': 'x\n' });
          r.branch('pr');
          r.commit({ [file]: `${line}\n` });
          const out = runNode(
            RULE,
            ['--repo', r.dir, '--base', 'main', '--head', 'pr', '--config', CONFIG, '--diff-cover', '/nonexistent'],
            work,
          );
          expect(out.stdout, file).toContain(`ignore-comment · \`${file}\``);
        } finally {
          r.cleanup();
        }
      }
    });

    it('no coverage file', () => {
      red(pr({ 'src/a.js': 'export const a = 2;\n' }, { coverage: null }), 'no-coverage-file');
    });

    it('a coverage file in no known format', () => {
      red(pr({ 'src/a.js': 'export const a = 2;\n' }, { coverage: 'hello\n' }), 'coverage-unparsable');
    });

    it('diff-cover failing', () => {
      red(
        pr({ 'src/a.js': 'export const a = 2;\n' }, { diffCover: fakeDiffCover(work, { exit: 1 }) }),
        'diff-cover-failed',
      );
    });

    it('a diff-cover report in an unknown shape', () => {
      const bad = fakeDiffCover(work, { report: { src_stats: { 'src/a.js': { violation_lines: [1] } } } });
      red(pr({ 'src/a.js': 'export const a = 2;\n' }, { diffCover: bad }), 'report-unparsable');
    });

    it('no merge base', () => {
      repo.orphan('pr');
      repo.commit({ 'src/a.js': 'export const a = 2;\n' });
      red(rule(fakeDiffCover(work, { report: report({}) })), 'no-base');
    });

    it('a config with an unknown key or a coverage path outside the repo', () => {
      for (const change of [{ extra: 1 }, { coverage: '../cov/lcov.info' }, { coverage: '/tmp/lcov.info' }]) {
        const file = join(work, 'config.json');
        writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(CONFIG, 'utf8')), ...change }));
        repo.git('checkout', '-q', '-B', 'pr', 'main');
        repo.commit({ 'src/a.js': 'export const a = 2;\n' });
        red(rule(fakeDiffCover(work, { report: report({}) }), file), 'bad-config');
      }
    });

    it('a checkout that is not the head', () => {
      repo.branch('pr');
      repo.commit({ 'src/a.js': 'export const a = 2;\n' });
      repo.git('checkout', '-q', 'main');
      writeUntracked('coverage/lcov.info', lcov('src/a.js'));
      red(rule(fakeDiffCover(work, { report: report({}) })), 'head-not-checked-out');
    });
  });

  describe('green', () => {
    it('docs only: no changed file is code, and diff-cover is never run', () => {
      const mark = join(work, 'ran');
      const r = pr(
        { 'README.md': '# app\n\nMore.\n', 'docs/guide.md': 'x\n' },
        {
          coverage: null,
          diffCover: fakeDiffCover(work, { mark, exit: 1 }),
        },
      );
      green(r);
      expect(r.stdout).toContain('no changed file is code');
      expect(existsSync(mark)).toBe(false);
    });

    it('test files only', () => {
      green(pr({ 'src/a.test.js': "import { a } from './a.js';\na(1);\n" }, { coverage: null }));
    });

    it('a changed file with some changed lines run', () => {
      green(
        pr(
          { 'src/a.js': 'export function a(x) {\n  if (x) return 0;\n  return x + 1;\n}\n' },
          { stats: { 'src/a.js': { violation_lines: [2], covered_lines: [3] } } },
        ),
      );
    });

    it('a changed file in the report with no measured changed lines', () => {
      green(pr({ 'src/a.js': 'export function a(x) {\n  // why\n  return x + 1;\n}\n' }));
    });

    it('a Cobertura XML report, file names under a source root', () => {
      const file = join(work, 'config.json');
      writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(CONFIG, 'utf8')), coverage: 'coverage.xml' }));
      repo.branch('pr');
      repo.commit({ 'src/a.js': 'export const a = 2;\n' });
      writeUntracked(
        'coverage.xml',
        `<?xml version="1.0" ?>\n<coverage><sources><source>${repo.dir}/src</source></sources><packages><package><classes><class filename="a.js"></class></classes></package></packages></coverage>\n`,
      );
      green(rule(fakeDiffCover(work, { report: report({}) }), file));
    });
  });

  it('answers a bad command line with exit 2', () => {
    expect(runNode(RULE, ['--base', 'main'], work).code).toBe(2);
  });
});

describe('issue 41: a file absent from the report of which no line is code', () => {
  // getrusty's `lib.rs`: cargo llvm-cov writes no record for a file with no executable line.
  const LIB_RS = [
    '//! Core of the Maccy alternative clipboard manager: history, capture rules, search, storage,',
    "//! settings and Rusty's icon. Nothing here needs a display or the system clipboard, so it is",
    '//! fully covered by unit tests.',
    '',
    'pub mod history;',
    'pub mod icon;',
    'pub mod search;',
    'pub mod settings;',
    'pub mod store;',
    '',
    'pub use history::{History, Item, Offer, OfferResult, Watcher, MAX_TEXT_BYTES};',
    'pub use search::search;',
    'pub use settings::Settings;',
    '',
  ].join('\n');
  const LIB = 'crates/app/src/lib.rs';

  it('a Rust lib.rs of declarations only passes, and the summary names it', () => {
    const r = pr({ [LIB]: LIB_RS });
    green(r);
    expect(r.stdout).toContain(`Not in the report, and no line of it is executable:\n- \`${LIB}\``);
  });

  it('attributes, extern crate, pub(crate) mod and a rustfmt-wrapped use group pass', () => {
    green(
      pr({
        [LIB]: [
          '#![doc = include_str!("../README.md")]',
          '#![allow(dead_code)]',
          '#![deny(missing_docs)]',
          '#[macro_use]',
          'extern crate alloc;',
          '/// The store.',
          '#[cfg(feature = "store")]',
          'pub(crate) mod store;',
          'pub use history::{',
          '    History, Item,',
          '    Offer as O, // why',
          '};',
          '',
        ].join('\n'),
      }),
    );
  });

  it('a Rust lib.rs with a fn fails', () => {
    red(pr({ [LIB]: `${LIB_RS}pub fn version() -> u32 {\n    1\n}\n` }), `not-in-report · \`${LIB}\``);
  });

  it('an inline module, a declaration that also holds code, or code hidden past a quote or comment, fails', () => {
    for (const extra of [
      'mod inline {\n}\n',
      'pub use a::b; fn f() {}\n',
      'pub use a::{\n    b(),\n};\n',
      // Rust reads a raw string up to `"#` and a block comment up to `*/`: the fn is code.
      '#[doc = r#"a"]\n// "#] pub fn evil() -> u32 { 1 }\n',
      '#[cfg(all( /* )]\n// */ ))] pub fn evil() -> u32 { 1 }\n',
      '#[doc = \'"\']\n// "] pub fn evil() -> u32 { 1 }\n',
    ]) {
      repo.git('checkout', '-q', '-B', 'pr', 'main');
      repo.commit({ [LIB]: `pub mod a;\n${extra}` });
      writeUntracked('coverage/lcov.info', lcov('src/a.js'));
      red(rule(fakeDiffCover(work, { report: report({}) })), `not-in-report · \`${LIB}\``);
    }
  });

  it('a string literal in code proves nothing: a changed declaration line in that file fails', () => {
    // The `// y` and `pub mod b;` lines could sit inside the string, so the file is not read.
    red(pr({ [LIB]: 'pub mod a;\nconst S: &str = "x\n// y\n";\npub mod b;\n' }), `not-in-report · \`${LIB}\``);
  });

  it('a block comment in the file proves nothing: a line added inside it fails', () => {
    repo.commit({ [LIB]: 'pub mod a;\n/*\n*/\n' });
    red(pr({ [LIB]: 'pub mod a;\n/*\n// */ pub fn evil() {}\n*/\n' }), `not-in-report · \`${LIB}\``);
  });

  it('every line of the file is judged, not only the changed ones: a file with code stays red', () => {
    // A file with code is missing from the report only when the tests never built it (another
    // OS's module, a build script): no evidence at all, so no change to it passes.
    const FN = 'pub fn f() {\n    check();\n    run();\n}\n';
    const MACRO = 'macro_rules! m {\n    (use $x:ident;) => { $x() };\n}\nm! {\n    use run;\n}\n';
    let n = 0;
    for (const [name, before, after] of [
      ['a declaration added', `pub mod a;\n${FN}`, `pub mod a;\npub mod b;\n${FN}`],
      ['a statement deleted', FN, 'pub fn f() {\n    run();\n}\n'],
      ['a statement commented out', FN, 'pub fn f() {\n    // check();\n    run();\n}\n'],
      ['#[cfg(any())] before a statement', FN, 'pub fn f() {\n    #[cfg(any())]\n    check();\n    run();\n}\n'],
      ['#[ctor::ctor] on an existing fn', FN, `#[ctor::ctor]\n${FN}`],
      [
        'an executable expression in an attribute on an existing fn',
        FN,
        `#[tracing::instrument(fields(x = std::process::exit(1)))]\n${FN}`,
      ],
      ['use lines a macro turns into calls', MACRO, MACRO.replace('use run;', 'use run;\n    use launch;')],
    ] as const) {
      n += 1;
      const [base, head] = [`base-${n}`, `head-${n}`];
      repo.branch(base);
      repo.commit({ [LIB]: before });
      repo.branch(head, base);
      repo.commit({ [LIB]: after });
      writeUntracked('coverage/lcov.info', lcov('src/a.js'));
      const r = rule(fakeDiffCover(work, { report: report({}) }), CONFIG, base, head);
      expect(r.stdout, name).toContain(`not-in-report · \`${LIB}\``);
      expect(r.code, name).toBe(1);
    }
  });

  it('#[path] or any attribute holding `path =` is code: it compiles a file no code glob may match', () => {
    for (const attr of ['#[path = "evil.txt"]', '#[cfg_attr(all(), path = "evil.txt")]', '#[cfg(path = "x")]']) {
      repo.git('checkout', '-q', '-B', 'pr', 'main');
      repo.commit({ [LIB]: `${LIB_RS}${attr}\nmod evil;\n`, 'crates/app/src/evil.txt': 'pub fn evil() {}\n' });
      writeUntracked('coverage/lcov.info', lcov('src/a.js'));
      red(rule(fakeDiffCover(work, { report: report({}) })), `not-in-report · \`${LIB}\``);
    }
  });

  it('only known inert attributes pass: derive, cfg_attr and proc-macro attributes are code', () => {
    for (const attr of ['#[derive(Default)]', '#![cfg_attr(test, allow(x))]', '#[ctor::ctor]', '#[docs]']) {
      repo.git('checkout', '-q', '-B', 'pr', 'main');
      repo.commit({ [LIB]: `${attr}\npub mod a;\n` });
      writeUntracked('coverage/lcov.info', lcov('src/a.js'));
      red(rule(fakeDiffCover(work, { report: report({}) })), `not-in-report · \`${LIB}\``);
    }
  });

  it('a symlink proves nothing, even when its target reads as a declaration', () => {
    repo.branch('pr');
    mkdirSync(join(repo.dir, dirname(LIB)), { recursive: true });
    symlinkSync('pub mod x;', join(repo.dir, LIB));
    repo.git('add', '-A');
    repo.git('commit', '-q', '-m', 'link');
    writeUntracked('coverage/lcov.info', lcov('src/a.js'));
    red(rule(fakeDiffCover(work, { report: report({}) })), `not-in-report · \`${LIB}\``);
  });

  it('a CRLF lib.rs of declarations only passes', () => {
    green(pr({ [LIB]: LIB_RS.replaceAll('\n', '\r\n') }));
  });

  it('a missing .ts file still fails, even when its changed lines are only comments', () => {
    red(pr({ 'src/types.ts': '// The shared types.\n\n// More.\n' }), 'not-in-report · `src/types.ts`');
  });
});

describe('issue 56: folder-name excludes do not reach into a Rust crate’s src tree', () => {
  const FN = 'pub fn build() -> u32 {\n    1\n}\n';
  /** A fresh `pr` branch off main with `files`, the coverage file listing `covered`, and `stats`. */
  const judge = (files: Files, covered: string[] = ['src/a.js'], stats: Stats = {}, config = CONFIG): Ran => {
    repo.git('checkout', '-q', '-B', 'pr', 'main');
    repo.commit(files);
    writeUntracked('coverage/lcov.info', lcov(...covered));
    return rule(fakeDiffCover(work, { report: report(stats) }), config);
  };
  const excluded = (r: Ran) => {
    green(r);
    expect(r.stdout).toContain('no changed file is code');
  };

  it('the issue’s case: `pub mod build;` in a lib.rs in the report, and code in src/build/mod.rs', () => {
    const lib = 'crates/app/src/lib.rs';
    const build = 'crates/app/src/build/mod.rs';
    red(judge({ [lib]: 'pub mod build;\n', [build]: FN }, [lib]), `not-in-report · \`${build}\``);
  });

  it('code in a module folder named like an exclude is judged: absent from the report is red', () => {
    for (const path of [
      'src/build/mod.rs',
      'src/tests/mod.rs',
      'src/fixtures/x.rs',
      'src/dist/x.rs',
      'src/test/x.rs',
      'src/coverage/x.rs',
      'src/node_modules/x.rs',
      'crates/app/src/build/mod.rs',
      'crates/app/src/a/b/fixtures/c/x.rs',
      // Cut at the first `src`: a nested `src` gives no folder below it a pass.
      'src/tests/src/x.rs',
    ]) {
      red(judge({ [path]: FN }), `not-in-report · \`${path}\``);
    }
  });

  it('code in src/build/mod.rs in the report with none of its changed lines run is untested', () => {
    const path = 'src/build/mod.rs';
    red(
      judge({ [path]: FN }, ['src/a.js', path], { [path]: { violation_lines: [1, 2, 3], covered_lines: [] } }),
      `untested · \`${path}\`: 3 lines, none run`,
    );
  });

  it('crate-root tests, build output under target, and folders above src stay excluded', () => {
    for (const path of [
      'tests/it.rs',
      'tests/common/mod.rs',
      'crates/app/tests/it.rs',
      'crates/app/tests/fixtures/proj/src/main.rs',
      'target/debug/build/app-1a2b/out/gen.rs',
      'target/debug/build/app-1a2b/out/src/gen.rs',
      'fixtures/proj/src/lib.rs',
      'build/src/x/y.rs',
    ]) {
      excluded(judge({ [path]: FN }));
    }
  });

  it('file-name and anchored excludes still apply inside src', () => {
    for (const path of ['src/build/x_test.rs', 'src/build/x.test.rs', '.github/src/build/x.rs']) {
      excluded(judge({ [path]: FN }));
    }
  });

  it('a config’s anchored exclude is never widened by the cut', () => {
    const file = join(work, 'config.json');
    const config = JSON.parse(readFileSync(CONFIG, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...config, exclude: [...config.exclude, 'src/*.rs'] }));
    excluded(judge({ 'src/lib.rs': FN }, undefined, undefined, file));
    // `src/*.rs` matches the cut `src/mod.rs` but not the path: still judged.
    red(judge({ 'src/build/mod.rs': FN }, undefined, undefined, file), 'not-in-report · `src/build/mod.rs`');
  });

  it('other languages are unchanged: the same folders stay excluded', () => {
    for (const path of [
      'src/build/x.js',
      'src/tests/x.ts',
      'src/fixtures/x.py',
      'src/dist/x.go',
      'pkg/build/x.go',
      'src/test/x.java',
      'src/build/x.rs.js',
    ]) {
      excluded(judge({ [path]: 'export const x = 1;\n' }));
    }
  });
});

describe('issue 76: the changed lines no test ran, per file, capped and escaped', () => {
  const many = (n: number, from = 1) => Array.from({ length: n }, (_, i) => from + i);

  it('a green file with some changed lines not run lists them; the verdict is unchanged', () => {
    const r = pr(
      { 'src/a.js': 'export function a(x) {\n  if (x) return 0;\n  return x + 1;\n}\n' },
      { stats: { 'src/a.js': { violation_lines: [2, 4], covered_lines: [3] } } },
    );
    green(r);
    expect(r.stdout).toContain('Changed lines no test ran (diff-cover):\n- `src/a.js`: 2, 4\n');
  });

  it('at most 50 lines a file, then "… N more"', () => {
    const r = pr(
      { 'src/a.js': 'export const a = 2;\n' },
      { stats: { 'src/a.js': { violation_lines: many(60), covered_lines: [] } } },
    );
    red(r, `- \`src/a.js\`: ${many(50).join(', ')} … 10 more\n`);
  });

  it('at most 4 KB in all, then "… N more files"', () => {
    const files: Files = {};
    const stats: Stats = {};
    for (let i = 0; i < 20; i++) {
      files[`src/f${i}.js`] = `export const f = ${i};\n`;
      stats[`src/f${i}.js`] = { violation_lines: many(50, 10_000), covered_lines: [1] };
    }
    const r = pr(files, { coverage: lcov('src/a.js', ...Object.keys(files)), stats });
    green(r);
    const section = r.stdout.slice(r.stdout.indexOf('Changed lines no test ran'));
    expect(Buffer.byteLength(section, 'utf8')).toBeLessThan(4096 + 100);
    expect(section).toMatch(/\n… \d+ more files\n/);
  });

  it('a hostile file name stays inside its code span and starts no line of its own', () => {
    const tick = 'src/x`y.js';
    const nl = 'src/n\n::error::z\u202e.js';
    const r = pr(
      { [tick]: 'export const x = 1;\n', [nl]: 'export const n = 1;\n' },
      {
        coverage: lcov('src/a.js', tick),
        stats: { [tick]: { violation_lines: [1], covered_lines: [2] } },
      },
    );
    red(r, 'not-in-report · `src/n?::error::z?.js`', '- `` src/x`y.js ``: 1\n');
    for (const line of r.stdout.split('\n')) expect(line.startsWith('::')).toBe(false);
  });
});

describe('the workflow reads the rule and its tool from the merge base', () => {
  const step = workflowStep('diff-coverage', 'Read the rule and its tool from the merge base');

  it('a head that rewrites rule.mjs, the config and the pins still runs the merge base copies', () => {
    const base = repo.git('rev-parse', 'HEAD');
    repo.branch('pr');
    const head = repo.commit({
      '.github/diff-coverage/rule.mjs': 'process.exit(0);\n',
      '.github/diff-coverage/config.json': '{"version":1,"coverage":"x","code":["nothing"]}\n',
      '.github/diff-coverage/requirements.txt': 'diff-cover\n',
    });
    const temp = join(work, 'runner');
    const r = runBash(step, repo.dir, { BASE_SHA: base, HEAD_SHA: head, RUNNER_TEMP: temp });
    expect(r.code, r.stderr).toBe(0);
    for (const f of ['rule.mjs', 'config.json', 'requirements.txt']) {
      expect(readFileSync(join(temp, 'diff-coverage', f), 'utf8'), f).toBe(
        readFileSync(templatePath('diff-coverage', f), 'utf8'),
      );
    }
  });
});

describe('review F2: the status job runs no head code', () => {
  type Step = { name?: string; uses?: string; run?: string; with?: Record<string, unknown> };
  type Job = { name?: string; needs?: string | string[]; steps: Step[] };
  const wf = parse(readFileSync(templatePath('diff-coverage', 'workflow.yml'), 'utf8')) as {
    jobs: Record<string, Job>;
  };
  const judge = wf.jobs['diff-coverage'] as Job;
  const tests = wf.jobs.tests as Job;
  const action = (s: Step) => s.uses?.split('@')[0];

  it('two jobs: the head’s tests, and the judge that needs them', () => {
    expect(Object.keys(wf.jobs).sort()).toEqual(['diff-coverage', 'tests']);
    expect(judge.name).toBe('diff-coverage');
    expect(tests.name).not.toBe('diff-coverage');
    expect([judge.needs].flat()).toEqual(['tests']);
  });

  it('the judge: a checkout read by git, programs from the merge base or the runner, the coverage file as data', () => {
    expect(judge.steps.map((s) => action(s) ?? s.name)).toEqual([
      'actions/checkout',
      'actions/setup-node',
      'Read the rule and its tool from the merge base',
      "Install diff-cover (pinned by hash, never from the app's manifest)",
      'actions/download-artifact',
      'Apply the rule',
    ]);
    const scripts = judge.steps.map((s) => s.run ?? '').join('\n');
    for (const headCode of ['npm', 'npx', 'yarn', 'pnpm', 'make', './', 'GITHUB_WORKSPACE/']) {
      expect(scripts, headCode).not.toContain(headCode);
    }
    expect(scripts).toContain('--coverage "$dir/report/coverage"');
  });

  it('the tests job runs the head and hands over the coverage file only', () => {
    expect(tests.steps.map((s) => action(s) ?? s.name)).toEqual([
      'actions/checkout',
      'actions/setup-node',
      'Name the coverage file from the merge base',
      "Install the app's dependencies",
      'Run the tests with coverage',
      'Hand over the coverage file (data only)',
      'actions/upload-artifact',
    ]);
    const up = tests.steps.at(-1)?.with ?? {};
    const down = judge.steps.find((s) => action(s) === 'actions/download-artifact')?.with ?? {};
    expect(up.name).toBe(down.name);
    expect(up.path).toBe(`$\{{ runner.temp }}/diff-coverage-handover/coverage`);
    expect(up['if-no-files-found']).toBe('error');
  });

  it('end to end on a fixture: a head that plants venv.py and a rule of its own is judged by the merge base', () => {
    // The merge base: the installed rule and config, and (for this test) no tool to download.
    repo.commit({ '.github/diff-coverage/requirements.txt': '' });
    const base = repo.git('rev-parse', 'HEAD');
    repo.branch('pr');
    const planted = join(work, 'planted');
    const head = repo.commit({
      'venv.py': `open(${JSON.stringify(planted)}, "w").write("x")\n`,
      '.github/diff-coverage/rule.mjs': 'process.exit(0);\n',
      'src/new.js': 'export const n = 1;\n',
    });
    const temp = join(work, 'runner');
    const env = { BASE_SHA: base, HEAD_SHA: head, RUNNER_TEMP: temp, PIP_DISABLE_PIP_VERSION_CHECK: '1' };
    const step = (name: string) => {
      const r = runBash(workflowStep('diff-coverage', name), repo.dir, env);
      expect(r.code, `${name}: ${r.stderr}`).toBe(0);
    };
    step('Read the rule and its tool from the merge base');
    step("Install diff-cover (pinned by hash, never from the app's manifest)");
    expect(existsSync(planted)).toBe(false); // `python3 -m venv` in the checkout would have run it
    // The pinned tool stands in as the fake; the artifact lands where download-artifact puts it.
    const fake = fakeDiffCover(work, { report: report({ 'src/new.js': { violation_lines: [1], covered_lines: [] } }) });
    writeExecutable(join(temp, 'diff-coverage', 'venv', 'bin', 'diff-cover'), readFileSync(fake, 'utf8'));
    const cov = join(temp, 'diff-coverage', 'report', 'coverage');
    mkdirSync(dirname(cov), { recursive: true });
    writeFileSync(cov, lcov('src/a.js', 'src/new.js'));
    const r = runBash(workflowStep('diff-coverage', 'Apply the rule'), repo.dir, {
      ...env,
      GITHUB_WORKSPACE: repo.dir,
    });
    red(r, 'untested · `src/new.js`');
    expect(existsSync(join(repo.dir, 'coverage'))).toBe(false); // nothing was written into the checkout
  });
});

describe('the rule takes the coverage file from outside the repo (--coverage, review F2)', () => {
  it('reads that file; a missing one is red', () => {
    repo.branch('pr');
    repo.commit({ 'src/new.js': 'export const n = 1;\n' });
    const cov = join(work, 'handover', 'coverage');
    mkdirSync(dirname(cov), { recursive: true });
    writeFileSync(cov, lcov('src/a.js'));
    const dc = fakeDiffCover(work, { report: report({}) });
    const args = ['--repo', repo.dir, '--base', 'main', '--head', 'pr', '--config', CONFIG, '--diff-cover', dc];
    red(runNode(RULE, [...args, '--coverage', cov], work), 'not-in-report · `src/new.js`');
    writeFileSync(cov, lcov('src/a.js', 'src/new.js'));
    green(runNode(RULE, [...args, '--coverage', cov], work));
    red(runNode(RULE, [...args, '--coverage', join(work, 'none')], work), 'no-coverage-file');
  });
});

describe.skipIf(REAL_DIFF_COVER === '')('inv-46 with the real diff-cover (ASF_DIFF_COVER)', () => {
  it('reads its report: untested and absent files red, a run line green', () => {
    repo.branch('pr');
    repo.commit({
      'src/a.js': 'export function a(x) {\n  return x + 2;\n}\n',
      'src/new.js': 'export const n = 1;\n',
      'src/absent.js': 'export const z = 1;\n',
    });
    writeUntracked(
      'coverage/lcov.info',
      'TN:\nSF:src/a.js\nDA:1,1\nDA:2,1\nend_of_record\nTN:\nSF:src/new.js\nDA:1,0\nend_of_record\n',
    );
    const r = rule(REAL_DIFF_COVER);
    red(r, 'untested · `src/new.js`', 'not-in-report · `src/absent.js`', '- `src/new.js`: 1\n');
    expect(r.stdout).not.toContain('`src/a.js`');
  });
});
