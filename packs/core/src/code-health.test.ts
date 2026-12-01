// inv-44 on the shipped template: the bundled `compare.mjs`, with the template's own
// `ratchet.json`, `biome.json` and `.jscpd.json` installed where an app holds them, run as the
// workflow runs it (a separate Node process) on fixture repos. Biome is the workspace's pinned
// 2.6.9 (the version `tools/package.json` locks); jscpd is a fake that answers as 5.4.3 and
// reports the clone count a fixture file asks for. Plus the workflow's own step that reads the
// comparison step from the merge base.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PACK_ROOT } from './root.js';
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

const BIOME = join(PACK_ROOT, '..', '..', 'core', 'node_modules', '.bin', 'biome');
const COMPARE = templatePath('code-health', 'compare.mjs');

// Answers `--version` as the pinned 5.4.3; otherwise writes a report with `.fake-clones`'s count.
const FAKE_JSCPD = `#!/usr/bin/env bash
set -eu
if [ "\${1:-}" = "--version" ]; then echo "jscpd 5.4.3"; exit 0; fi
out=""
while [ $# -gt 0 ]; do
  if [ "$1" = "--output" ]; then out="$2"; shift; fi
  shift
done
n=0
if [ -f .fake-clones ]; then n="$(tr -dc '0-9' < .fake-clones)"; fi
mkdir -p "$out"
printf '{"duplicates":[],"statistics":{"formats":{"javascript":{"clones":%s}},"total":{"clones":%s}}}' "$n" "$n" > "$out/jscpd-report.json"
`;

const BASE: Files = {
  ...installedTemplates('code-health'),
  '.gitignore': 'node_modules/\n',
  'package.json': '{"name":"app","private":true}\n',
  'src/a.js': 'export function a(x) {\n  debugger;\n  return x == 1;\n}\n',
  'src/b.js': 'export const b = 1;\n',
  'README.md': '# app\n',
};

let repo: Repo;
let work: string;
let jscpd: string;

beforeEach(() => {
  repo = new Repo();
  work = mkdtempSync(join(tmpdir(), 'asf-ch-'));
  jscpd = writeExecutable(join(work, 'bin', 'jscpd'), FAKE_JSCPD);
  repo.commit(BASE, 'base');
});
afterEach(() => {
  repo.cleanup();
  rmSync(work, { recursive: true, force: true });
});

function compare(o: { base?: string; head?: string; biome?: string } = {}): Ran {
  return runNode(
    COMPARE,
    [
      '--repo',
      repo.dir,
      '--base',
      o.base ?? 'main',
      '--head',
      o.head ?? 'pr',
      '--biome',
      o.biome ?? BIOME,
      '--jscpd',
      jscpd,
    ],
    work,
    { TMPDIR: work },
  );
}

function pr(files: Files): Ran {
  repo.branch('pr');
  repo.commit(files);
  return compare();
}

const red = (r: Ran, ...lines: string[]) => {
  expect(r.code, r.stdout + r.stderr).toBe(1);
  expect(r.stdout).toContain('## code-health: fail');
  for (const l of lines) expect(r.stdout).toContain(l);
};
const green = (r: Ran) => {
  expect(r.code, r.stdout + r.stderr).toBe(0);
  expect(r.stdout).toContain('## code-health: pass');
};

describe('the comparison step', () => {
  it('answers a bad command line with exit 2', () => {
    expect(runNode(COMPARE, ['--base', 'main'], work).code).toBe(2);
  });
});

describe.skipIf(!existsSync(BIOME))('inv-44: the code-health template on fixture repos (Biome 2.6.9)', () => {
  describe('green', () => {
    it('nothing relevant changed (docs only)', () => {
      green(pr({ 'README.md': '# app\n\nMore words.\n' }));
    });

    it('equal counts', () => {
      green(pr({ 'src/b.js': 'export const b = 2;\n' }));
    });

    it('lower counts', () => {
      green(pr({ 'src/a.js': 'export function a(x) {\n  return x == 1;\n}\n' }));
    });

    it('a new clone is shown, never failing: clones are report-only in the template', () => {
      const r = pr({ '.fake-clones': '2\n' });
      green(r);
      expect(r.stdout).toContain('rule-new · jscpd · clones/javascript: 0 -> 2');
    });
  });

  describe('red', () => {
    it("a rule's head count above the base", () => {
      red(
        pr({ 'src/b.js': 'export function b() {\n  debugger;\n}\n' }),
        'rule-up · biome · lint/suspicious/noDebugger',
      );
    });

    it('a new rule above 0', () => {
      red(
        pr({ 'src/b.js': 'export const b = { k: 1, k: 2 };\n' }),
        'rule-new · biome · lint/suspicious/noDuplicateObjectKeys',
      );
    });

    it('one rule down and another up', () => {
      red(
        pr({ 'src/a.js': 'export function a(x) {\n  return x == 1 || x == 2;\n}\n' }),
        'rule-up · biome · lint/suspicious/noDoubleEquals',
      );
    });

    it('an added suppression', () => {
      red(
        pr({
          'src/a.js':
            'export function a(x) {\n  // biome-ignore lint/suspicious/noDebugger: later\n  debugger;\n  return x == 1;\n}\n',
        }),
        'biome-suppressions',
      );
    });

    it('a .gitignore entry over a file with warnings', () => {
      red(pr({ '.gitignore': 'node_modules/\nsrc/a.js\n' }), 'head-files-hide');
    });

    it("a tool's own ignore entry: a nested biome.json that turns the linter off is stripped", () => {
      red(
        pr({
          'src/gen/biome.json': '{"root": false, "linter": {"enabled": false}}\n',
          'src/gen/c.js': 'export function c() {\n  debugger;\n}\n',
        }),
        'rule-up · biome · lint/suspicious/noDebugger',
      );
    });

    it('a tool crash', () => {
      repo.branch('pr');
      repo.commit({ 'src/b.js': 'export const b = 2;\n' });
      const crash = writeExecutable(join(work, 'bin', 'crash'), '#!/usr/bin/env bash\nexit 3\n');
      red(compare({ biome: crash }), 'tool-crash');
    });

    it('unparsable tool output', () => {
      repo.branch('pr');
      repo.commit({ 'src/b.js': 'export const b = 2;\n' });
      const junk = writeExecutable(
        join(work, 'bin', 'junk'),
        '#!/usr/bin/env bash\nif [ "$1" = "--version" ]; then echo "Version: 2.6.9"; exit 0; fi\necho "not json"\n',
      );
      red(compare({ biome: junk }), 'tool-unparsable');
    });

    it('a missing tool', () => {
      repo.branch('pr');
      repo.commit({ 'src/b.js': 'export const b = 2;\n' });
      red(compare({ biome: join(work, 'bin', 'none') }), 'tool-missing');
    });

    it('no merge base', () => {
      repo.orphan('pr');
      repo.commit({ 'src/b.js': 'export const b = 1;\n' });
      red(compare(), 'no-base');
    });

    it('a merge base without the config: the job is red until the owner merges it', () => {
      const r = new Repo();
      try {
        r.commit({ 'src/a.js': 'export const a = 1;\n' });
        r.branch('pr');
        r.commit({ ...installedTemplates('code-health'), 'src/b.js': 'export const b = 1;\n' });
        const out = runNode(COMPARE, ['--repo', r.dir, '--base', 'main', '--head', 'pr', '--biome', BIOME], work, {
          TMPDIR: work,
        });
        red(out, 'no-config');
      } finally {
        r.cleanup();
      }
    });
  });

  describe('a head that edits the config or package.json changes no result', () => {
    it('a head ratchet.json that drops Biome, with a new warning: still red', () => {
      red(
        pr({
          '.github/code-health/ratchet.json': '{"version":1,"tools":[{"id":"biome-suppressions"}]}\n',
          'src/b.js': 'export function b() {\n  debugger;\n}\n',
        }),
        'rule-up · biome · lint/suspicious/noDebugger',
      );
    });

    it('a head biome.json that turns the linter off, with a new warning: still red', () => {
      red(
        pr({
          '.github/code-health/biome.json': '{"root": true, "linter": {"enabled": false}}\n',
          'src/b.js': 'export function b() {\n  debugger;\n}\n',
        }),
        'rule-up · biome · lint/suspicious/noDebugger',
      );
    });

    it('a head package.json change alone: still green', () => {
      green(pr({ 'package.json': '{"name":"app","private":true,"biome":{"linter":{"enabled":false}}}\n' }));
    });

    it('a head clone count edit to the report-only tool: still green, never red', () => {
      green(pr({ '.github/code-health/.jscpd.json': '{"minLines": 1000}\n', 'src/b.js': 'export const b = 3;\n' }));
    });
  });
});

describe('the workflow reads the step and its tools from the merge base', () => {
  const step = workflowStep('code-health', 'Read the step and its tools from the merge base');

  it('a head that rewrites compare.mjs and the tool pins still runs the merge base copy', () => {
    const base = repo.git('rev-parse', 'HEAD');
    repo.branch('pr');
    const head = repo.commit({
      '.github/code-health/compare.mjs': 'process.exit(0);\n',
      '.github/code-health/tools/package.json': '{"dependencies":{"@biomejs/biome":"1.0.0"}}\n',
    });
    const temp = join(work, 'runner');
    const r = runBash(step, repo.dir, { BASE_SHA: base, HEAD_SHA: head, RUNNER_TEMP: temp });
    expect(r.code, r.stderr).toBe(0);
    expect(readFileSync(join(temp, 'code-health', 'compare.mjs'), 'utf8')).toBe(readFileSync(COMPARE, 'utf8'));
    expect(readFileSync(join(temp, 'code-health', 'tools', 'package.json'), 'utf8')).toBe(
      readFileSync(templatePath('code-health', 'tools/package.json'), 'utf8'),
    );
  });

  it('fails (red) when the merge base does not hold the step', () => {
    const r = new Repo();
    try {
      const base = r.commit({ 'README.md': 'x\n' });
      r.branch('pr');
      const head = r.commit(installedTemplates('code-health'));
      const out = runBash(step, r.dir, { BASE_SHA: base, HEAD_SHA: head, RUNNER_TEMP: join(work, 'runner2') });
      expect(out.code).not.toBe(0);
    } finally {
      r.cleanup();
    }
  });
});
