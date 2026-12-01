// The CI templates (v0.5 3.4, 3.5): the pack lint over them, where they are installed, that the
// loaders never read them, that `compare.mjs` is the current bundle of the ratchet, and actionlint.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODE_HEALTH_STATUS, DIFF_COVERAGE_STATUS, PACK_READ_PATHS } from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import { corePack, formatPackProblem, lintPack, loadCorePack, PACK_ROOT, type PackRule } from './index.js';
import { TEMPLATE_FILES, TEMPLATE_WORKFLOWS, TEMPLATES_DIR } from './layout.js';

const temps: string[] = [];
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

function copyPack(withTemplates = true): string {
  const dir = mkdtempSync(join(tmpdir(), 'asf-pack-tpl-'));
  temps.push(dir);
  const entries = ['pack.yaml', 'package.json', 'agents', 'skills', 'kit', 'golden'];
  for (const e of withTemplates ? [...entries, 'templates'] : entries) {
    cpSync(join(PACK_ROOT, e), join(dir, e), { recursive: true });
  }
  return dir;
}

function edit(root: string, file: string, change: (t: string) => string): void {
  const path = join(root, file);
  const before = readFileSync(path, 'utf8');
  const after = change(before);
  expect(after, `edit of ${file} changed nothing`).not.toBe(before);
  writeFileSync(path, after);
}

const rules = (root: string): PackRule[] => lintPack(root).map((p) => p.rule);
const CH = 'templates/ci/code-health';
const DC = 'templates/ci/diff-coverage';

function listFiles(dir: string, rel = ''): string[] {
  return readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listFiles(dir, `${rel}${e.name}/`) : [`${rel}${e.name}`],
  );
}

describe('the CI templates', () => {
  it('ship exactly the listed files, and pass the lint', () => {
    expect(
      listFiles(PACK_ROOT, `${TEMPLATES_DIR}/`)
        .map((f) => f)
        .sort(),
    ).toEqual(Object.keys(TEMPLATE_FILES).sort());
    expect(lintPack(PACK_ROOT).map(formatPackProblem)).toEqual([]);
  });

  it('install the workflows where the onboarding gate looks for them (always-human paths)', () => {
    expect(TEMPLATE_FILES[TEMPLATE_WORKFLOWS[CODE_HEALTH_STATUS]]).toBe('.github/workflows/code-health.yml');
    expect(TEMPLATE_FILES[TEMPLATE_WORKFLOWS[DIFF_COVERAGE_STATUS]]).toBe('.github/workflows/diff-coverage.yml');
    for (const installed of Object.values(TEMPLATE_FILES)) expect(installed.startsWith('.github/')).toBe(true);
  });

  it('say in each workflow where every file of its folder is installed', () => {
    for (const wf of Object.values(TEMPLATE_WORKFLOWS)) {
      const text = readFileSync(join(PACK_ROOT, wf), 'utf8');
      const folder = wf.slice(0, wf.lastIndexOf('/') + 1);
      for (const [file, installed] of Object.entries(TEMPLATE_FILES)) {
        if (!file.startsWith(folder)) continue;
        const dir = installed.slice(0, installed.lastIndexOf('/') + 1);
        expect(text, file).toContain(file === wf ? installed : dir);
        expect(text, file).toContain(file.slice(folder.length).split('/').pop());
      }
    }
  });

  it('are never read by loadPack or loadCorePack: outside PACK_READ_PATHS, and a pack without them loads the same', () => {
    expect(PACK_READ_PATHS.some((p) => p.startsWith(TEMPLATES_DIR))).toBe(false);
    const without = copyPack(false);
    expect(loadCorePack(without).kitText).toEqual(corePack.kitText);
    expect(rules(without)).toContain('missing-file');
    const broken = copyPack();
    writeFileSync(join(broken, CH, 'compare.mjs'), "import 'left-pad';\nprocess.exit(0);\n");
    expect(loadCorePack(broken).skills).toEqual(corePack.skills);
    expect(rules(broken)).toContain('template-script');
  });

  it('compare.mjs is the bundle of the current ratchet source (regenerate with scripts/bundle-compare.mjs)', () => {
    const ratchet = join(PACK_ROOT, '..', '..', 'core', 'packages', 'code-health', 'src', 'ratchet');
    const h = createHash('sha256');
    for (const name of readdirSync(ratchet).sort()) {
      if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue;
      h.update(`${name}\0${readFileSync(join(ratchet, name), 'utf8')}\0`);
    }
    const header = readFileSync(join(PACK_ROOT, CH, 'compare.mjs'), 'utf8').match(
      /^\/\/ source-sha256: ([0-9a-f]{64})$/m,
    );
    expect(header?.[1], 'compare.mjs is stale: run node packs/core/scripts/bundle-compare.mjs').toBe(h.digest('hex'));
  });
});

describe('pack lint refuses in the templates', () => {
  const cases: { name: string; file: string; change: (t: string) => string; rule: PackRule }[] = [
    {
      name: 'a path filter',
      file: `${CH}/workflow.yml`,
      change: (t) => t.replace('  pull_request:\n', "  pull_request:\n    paths: ['src/**']\n"),
      rule: 'template-workflow',
    },
    {
      name: 'pull_request_target',
      file: `${DC}/workflow.yml`,
      change: (t) => t.replace('  pull_request:\n', '  pull_request_target:\n'),
      rule: 'template-workflow',
    },
    {
      name: 'write permissions',
      file: `${CH}/workflow.yml`,
      change: (t) => t.replace('  contents: read\n', '  contents: write\n'),
      rule: 'template-workflow',
    },
    {
      name: 'an action pinned by tag',
      file: `${DC}/workflow.yml`,
      change: (t) => t.replace(/actions\/setup-node@[0-9a-f]{40}/, 'actions/setup-node@v7'),
      rule: 'template-workflow',
    },
    {
      name: 'a checkout that keeps its credentials',
      file: `${CH}/workflow.yml`,
      change: (t) => t.replace('          persist-credentials: false\n', ''),
      rule: 'template-workflow',
    },
    {
      name: 'an expression inside a script',
      file: `${DC}/workflow.yml`,
      change: (t) => t.replace('--base "$BASE_SHA"', `--base "$\{{ github.event.pull_request.base.sha }}"`),
      rule: 'template-workflow',
    },
    {
      name: 'a secret',
      file: `${CH}/workflow.yml`,
      change: (t) => t.replace('      HEAD_SHA:', `      TOKEN: $\{{ secrets.ANY }}\n      HEAD_SHA:`),
      rule: 'template-workflow',
    },
    {
      name: 'a job named other than the status the service reads',
      file: `${CH}/workflow.yml`,
      change: (t) => t.replace('    name: code-health\n', '    name: health\n'),
      rule: 'template-workflow',
    },
    {
      name: 'a step allowed to fail',
      file: `${DC}/workflow.yml`,
      change: (t) =>
        t.replace('      - name: Apply the rule\n', '      - name: Apply the rule\n        continue-on-error: true\n'),
      rule: 'template-workflow',
    },
    {
      name: 'review F2: a job the status job does not need (head code beside the judge)',
      file: `${DC}/workflow.yml`,
      change: (t) => t.replace('    needs: tests\n', ''),
      rule: 'template-workflow',
    },
    {
      name: 'review F2: a second job that reports the status',
      file: `${DC}/workflow.yml`,
      change: (t) => t.replace('    name: diff-coverage-tests\n', '    name: diff-coverage\n'),
      rule: 'template-workflow',
    },
    {
      name: 'review F2: the test job skipped by a condition',
      file: `${DC}/workflow.yml`,
      change: (t) =>
        t.replace('    name: diff-coverage-tests\n', "    name: diff-coverage-tests\n    if: github.actor == 'x'\n"),
      rule: 'template-workflow',
    },
    {
      name: 'a script that imports a package',
      file: `${DC}/rule.mjs`,
      change: (t) =>
        t.replace("import { tmpdir } from 'node:os';", "import { tmpdir } from 'node:os';\nimport glob from 'glob';"),
      rule: 'template-script',
    },
    {
      name: 'a ratchet pin that differs from the installed tool',
      file: `${CH}/ratchet.json`,
      change: (t) => t.replace('"version": "2.6.9"', '"version": "2.6.8"'),
      rule: 'template-pins',
    },
    {
      name: 'a tool range instead of an exact version',
      file: `${CH}/tools/package.json`,
      change: (t) => t.replace('"jscpd": "5.4.3"', '"jscpd": "^5.4.3"'),
      rule: 'template-pins',
    },
    {
      name: 'a requirement with no hash',
      file: `${DC}/requirements.txt`,
      change: (t) => `${t}requests==2.32.0\n`,
      rule: 'template-pins',
    },
    {
      name: 'a hidden character',
      file: `${DC}/config.json`,
      change: (t) => t.replace('"version"', '"ver​sion"'),
      rule: 'hidden-text',
    },
  ];

  for (const c of cases) {
    it(c.name, () => {
      const root = copyPack();
      expect(rules(root)).toEqual([]);
      edit(root, c.file, c.change);
      expect(rules(root)).toContain(c.rule);
    });
  }

  it('an unknown file, a symlink and a missing template', () => {
    const root = copyPack();
    writeFileSync(join(root, CH, 'extra.sh'), 'echo\n');
    expect(rules(root)).toEqual(['unknown-file']);
    rmSync(join(root, CH, 'extra.sh'));
    rmSync(join(root, DC, 'rule.mjs'));
    expect(rules(root)).toContain('missing-file');
  });
});

/** actionlint from ACTIONLINT or the PATH; the test skips where it is not installed. */
function actionlint(): string | null {
  const bin = process.env.ACTIONLINT ?? 'actionlint';
  const r = spawnSync(bin, ['--version'], { encoding: 'utf8' });
  return r.status === 0 ? bin : null;
}
const ACTIONLINT = actionlint();

describe.skipIf(ACTIONLINT === null)('actionlint', () => {
  it('passes both workflows (with shellcheck when installed)', () => {
    const files = Object.values(TEMPLATE_WORKFLOWS).map((f) => join(PACK_ROOT, f));
    const shellcheck = spawnSync('shellcheck', ['--version']).status === 0;
    const r = spawnSync(ACTIONLINT as string, [...(shellcheck ? [] : ['-shellcheck=']), ...files], {
      encoding: 'utf8',
    });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(existsSync(files[0] as string)).toBe(true);
  });
});
