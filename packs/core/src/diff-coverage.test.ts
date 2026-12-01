// inv-46's job fixtures on the shipped template: `rule.mjs` with the template's `config.json`,
// run as the workflow runs it (a separate Node process) on fixture repos. diff-cover is a fake
// that writes a given JSON report in diff-cover 11.0.5's shape (recorded from the real tool);
// set ASF_DIFF_COVER to a real diff-cover 11.0.5 binary to run the last block against it.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
    red(r, 'untested · `src/new.js`', 'not-in-report · `src/absent.js`');
    expect(r.stdout).not.toContain('`src/a.js`');
  });
});
