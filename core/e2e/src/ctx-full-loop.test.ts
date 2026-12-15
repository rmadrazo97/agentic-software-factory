// The context management system, the whole loop, on four stacks and one public app, on the shipped
// core pack (no pack line is added here). For each app:
// 1. `factory onboard`: the level is what the pack's real `detect`, `baseline`, `secret-scan` and
//    `level` scripts give for the tree (the toolchains they call are stubs that exit 0), and the
//    fake onboarding agent reports exactly that. The app pull request holds AGENTS.md and the seed
//    (context/product.md, context/terms.md); the Policy entry is `untested` exactly at level 1.
// 2. Request 1: its plan is given the seed at the merged commit; the build reports what it
//    `learned`, and the run's pull request holds context/recent/<date>-<key>.md with those lines,
//    under "It will remember". On one app the owner answers a plan's question with `remember`: the
//    same pull request holds context/decisions/<key>-1.md.
// 3. Request 2: its plan is given the seed and the recent note; `factory status` prints the notes
//    line; `factory ask` quotes the seeded product.md with its source.
// 4. A public app: the recent note keeps the learned lines and none of the questions or answers.
// 5. The level-1 (docs-only) app: a standing accept rule naming it accepts nothing, and low-risk
//    auto-merge never merges its change, even where the repo's rules would let the App merge.
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODE_HEALTH_STATUS, DIFF_COVERAGE_STATUS, type Repo } from '@asf/api';
import type { BranchRules } from '@asf/seams';
import { git } from '@asf/seams';
import { onboardBehaviour } from '@asf/seams/fakes';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { ensureCliBuilt, factory } from './support/cli.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import { GOOD_WORKFLOW, OWNER } from './support/repo.js';
import { BRIEF, REPORT, USER_TOKEN, World } from './support/world.js';

const SCRIPTS = fileURLToPath(new URL('../../../packs/core/skills/onboard/scripts/', import.meta.url));
const OPEN_RULES: BranchRules = {
  requiresPR: false,
  approvals: 0,
  codeOwnerReview: false,
  appCanBypass: false,
  requiredChecks: [],
};
/** Rules under which GitHub lets the App merge with no review (scenario cd's): checks and blocks kept. */
const NO_REVIEW: BranchRules = {
  requiresPR: true,
  approvals: 0,
  codeOwnerReview: false,
  appCanBypass: false,
  requiredChecks: ['ci'],
  blocksForcePush: true,
  blocksDeletion: true,
};
const COMMON = { CODEOWNERS: `* @${OWNER.login}\n`, '.github/workflows/ci.yml': GOOD_WORKFLOW };
const QUESTION = 'Which currency should totals show? [EUR]';
const ANSWER = 'Show totals in pounds sterling only';

interface Stack {
  name: string;
  label: string;
  files: Record<string, string>;
  /** What the real scripts must give for the tree. */
  level: 1 | 2;
  /** The first line of the seeded product.md's body: what `ask` quotes. */
  product: string;
  learned: string[];
  public?: true;
  /** The owner answers request 1's question with `remember`. */
  remember?: true;
  /** The untested checks (step 5): the repo's rules let the App merge with no review. */
  untested?: true;
}

const STACKS: Stack[] = [
  {
    name: 'orders',
    label: 'Go app',
    level: 2,
    remember: true,
    files: {
      ...COMMON,
      'go.mod': 'module example.com/orders\n\ngo 1.22\n',
      'main.go': 'package main\n\nfunc main() {}\n',
      'main_test.go': 'package main\n\nimport "testing"\n\nfunc TestMain(t *testing.T) {}\n',
    },
    product: 'A small service that lists open orders for the shop staff.',
    learned: ['Orders are closed, never deleted.', 'Totals are integers in cents.'],
  },
  {
    name: 'pricing',
    label: 'Python app with no manifest',
    level: 2,
    files: {
      ...COMMON,
      'pricing.py': 'def total(xs):\n    return sum(xs)\n',
      'tests/test_pricing.py': 'from pricing import total\n\n\ndef test_total():\n    assert total([1, 2]) == 3\n',
    },
    product: 'A pricing module that adds up basket totals for the till.',
    learned: ['The module has no manifest; its tests run with python3 -m pytest.'],
  },
  {
    name: 'handbook',
    label: 'docs-only repo (level 1, untested)',
    level: 1,
    untested: true,
    files: {
      ...COMMON,
      'README.md': '# Handbook\n\nHow the shop staff work.\n',
      'docs/orders.md': '# Orders\n\nAn order stays open until it ships.\n',
    },
    product: 'The staff handbook: how the shop staff handle orders.',
    learned: ['Every page under docs/ starts with one H1 title.'],
  },
  {
    name: 'ledger',
    label: '.NET app (private app, private issue repo)',
    level: 2,
    files: {
      ...COMMON,
      'Ledger.sln': 'Microsoft Visual Studio Solution File, Format Version 12.00\n',
      'src/Ledger/Ledger.csproj': '<Project Sdk="Microsoft.NET.Sdk" />\n',
      'src/Ledger/Book.cs': 'namespace Ledger;\n\npublic class Book { }\n',
      'tests/Ledger.Tests/Ledger.Tests.csproj': '<Project Sdk="Microsoft.NET.Sdk" />\n',
      'tests/Ledger.Tests/BookTests.cs': 'namespace Ledger.Tests;\n\npublic class BookTests { }\n',
    },
    product: 'A ledger that records every payment the shop takes.',
    learned: ['Amounts are decimal, never double.'],
  },
  {
    name: 'widgets',
    label: 'public Node app',
    level: 2,
    public: true,
    files: {
      ...COMMON,
      'package.json': '{ "name": "widgets", "scripts": { "test": "node --test" } }\n',
      'index.js': 'export const widget = () => 1;\n',
    },
    product: 'An open-source widget kit for shop front pages.',
    learned: ['Widgets are plain functions with no state.'],
  },
];

const seedOf = (s: Stack): Record<string, string> => ({
  'context/product.md': `# Product\n\n${s.product}\n\n## Before you change it\n- Ask the shop staff first.\n`,
  'context/terms.md': '# Terms\n\n- Order: one buyer’s purchase, open until it ships.\n',
});

// ---- the pack's real onboarding scripts on the tree ----

/** A temp git checkout of `files` plus the AGENTS.md the onboarding agent writes before the scan. */
async function checkout(files: Record<string, string>): Promise<{ dir: string; state: string; bin: string }> {
  const root = await mkdtemp(join(tmpdir(), 'asf-ctx-loop-'));
  try {
    return await fillCheckout(root, files);
  } catch (e) {
    await rm(root, { recursive: true, force: true });
    throw e;
  }
}

async function fillCheckout(root: string, files: Record<string, string>) {
  const dir = join(root, 'repo');
  for (const [p, text] of Object.entries({ ...files, 'AGENTS.md': '# Agents\n\nWritten by fake claude.\n' })) {
    await mkdir(dirname(join(dir, p)), { recursive: true });
    await writeFile(join(dir, p), text);
  }
  const g = (...args: string[]) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { cwd: dir });
    if (r.status !== 0) throw new Error(`git ${args[0]}: ${r.stderr}`);
  };
  g('init', '-q');
  g('add', '-A');
  g('commit', '-q', '--no-verify', '-m', 'tree');
  // The toolchains the baseline calls: stubs that pass, so the level is the scripts' own reading.
  const bin = join(root, 'bin');
  await mkdir(bin);
  for (const tool of ['go', 'dotnet', 'python3', 'npm']) {
    await writeFile(join(bin, tool), '#!/bin/sh\nexit 0\n');
    await chmod(join(bin, tool), 0o755);
  }
  return { dir, state: join(root, 'state'), bin };
}

/** detect, baseline, secret-scan and level, as the onboarding skill runs them: the report JSON. */
async function scriptsReport(files: Record<string, string>): Promise<{ report: { level: number }; detect: string }> {
  const { dir, state, bin } = await checkout(files);
  try {
    const run = (name: string, path = process.env.PATH ?? '/usr/bin:/bin') => {
      const r = spawnSync('bash', [join(SCRIPTS, name)], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, PATH: path, ASF_ONBOARD_STATE: state, GIT_CONFIG_GLOBAL: '/dev/null' },
      });
      if (r.status !== 0) throw new Error(`${name} exited ${r.status}: ${r.stderr}`);
      return r.stdout;
    };
    const detect = run('detect');
    run('baseline', `${bin}:${process.env.PATH ?? '/usr/bin:/bin'}`);
    run('secret-scan');
    return { report: JSON.parse(run('level')) as { level: number }, detect };
  } finally {
    await rm(dirname(dir), { recursive: true, force: true });
  }
}

// ---- the app repo's pull requests (World's helpers are the control repo's) ----

async function givenNotes(w: World): Promise<{ given: number; recent: number; commit: string }[]> {
  return (await w.events())
    .filter((e) => e.event === 'notes.given')
    .map((e) => e.data as { given: number; recent: number; commit: string });
}

async function appPr(w: World, repo: Repo, key: string) {
  const n = (await w.item(key)).run?.prNumber;
  if (!n) throw new Error(`${key} has no pull request`);
  return w.forge.getPR(repo, n);
}

async function blob(w: World, repo: Repo, sha: string, path: string): Promise<string> {
  return (await git(['cat-file', 'blob', `${sha}:${path}`], { gitDir: w.forge.originDir(repo) })).stdout;
}

/** CI green on the run's head, then the owner's approval: the service merges. */
async function mergeOnApproval(w: World, repo: Repo, key: string): Promise<void> {
  const pr = await appPr(w, repo, key);
  w.forge.setCheck(repo, pr.headSha, 'ci', 'success');
  await w.tick();
  const head = (await appPr(w, repo, key)).headSha;
  w.forge.addReview(repo, pr.number, { authorId: OWNER.id, state: 'approved', commitSha: head, body: '' });
  await w.tick();
}

async function policyOf(w: World): Promise<{ spec: Record<string, unknown> & { apps: Record<string, unknown> } }> {
  const text = (await w.forge.readProtected(w.repo, ['.factory/policies/local.yaml'])).files
    .get('.factory/policies/local.yaml')
    ?.toString();
  return parse(text ?? '') as { spec: Record<string, unknown> & { apps: Record<string, unknown> } };
}

describe.skipIf(!hasDatabase)('the context management system, the whole loop, on five apps', () => {
  let w: World | undefined;
  const worlds = (made: World) => {
    w = made;
  };
  beforeAll(ensureCliBuilt, 180_000);
  afterEach(async () => {
    await w?.close();
    w = undefined;
  });
  afterAll(dropTemplates);

  for (const stack of STACKS) {
    it(`${stack.label}: onboard, learn, remember, plan with it, ask it`, async () => {
      const repo: Repo = { owner: OWNER.login, name: stack.name };
      const seed = seedOf(stack);

      // ---- 1. onboarding: the level the real scripts give ----
      const { report, detect } = await scriptsReport(stack.files);
      expect(report.level, detect).toBe(stack.level);
      const w = await World.create(`cl${stack.name.slice(0, 3)}`, {
        prepare: (f) => f.addRepo(repo, stack.files, { private: stack.public !== true }).then(() => undefined),
        ...(stack.untested
          ? { autoMerge: { paths: ['docs/**'], maxLines: 50, require: ['ci'], mode: 'low-risk' } }
          : {}),
      });
      worlds(w);
      w.forge.allowRead(repo, OWNER);
      w.script(onboardBehaviour(stack.level), { onboard: report });
      w.sandbox.plantAfterNextEdit(seed);
      const ob = await w.client.onboard({ repo: `https://github.com/${repo.owner}/${repo.name}`, name: stack.name });
      await w.accept(ob.key);
      await w.tick();
      const os = await w.item(ob.key);
      const onboardPr = await w.forge.getPR(repo, os.run?.prNumber as number);
      expect([...onboardPr.files].sort()).toEqual(['AGENTS.md', 'context/product.md', 'context/terms.md']);
      const control = await w.forge.getPR(w.repo, os.run?.controlPr?.number as number);
      // The owner merges both (the app's rules as before; the control repo's opened for the merge).
      const appRules = await w.forge.branchRules(repo, 'main');
      w.forge.setBranchRules(repo, 'main', OPEN_RULES);
      w.forge.setBranchRules(w.repo, 'main', OPEN_RULES);
      await w.forge.mergeByOwner(repo, onboardPr.number, onboardPr.headSha, 'Add AGENTS.md and context');
      await w.forge.mergeByOwner(w.repo, control.number, control.headSha, `Onboard ${stack.name}`);
      w.forge.setBranchRules(repo, 'main', appRules);
      const entry = (await policyOf(w)).spec.apps[stack.name] as Record<string, unknown>;
      expect(entry).toMatchObject({ triggers: ['request'] });
      if (stack.level === 1) expect(entry.untested).toBe(true);
      else expect(entry).not.toHaveProperty('untested');
      await w.client.config({ refresh: true });
      await w.tick();

      // ---- 2. request 1: planned with the seed; the build's learned lines go into its change ----
      const seeded = (await w.forge.defaultBranch(repo)).sha;
      w.script('edit', {
        triage: { ...BRIEF, title: 'Show the total in two currencies', questions: [QUESTION] },
        build: { ...REPORT, learned: stack.learned },
      });
      const r1 = (await w.client.request({ app: stack.name, text: 'Show the total in two currencies' })).key;
      await w.tick();
      const s1 = await w.item(r1);
      expect(s1.item.state).toBe('triaged');
      const n1 = (await givenNotes(w)).at(-1);
      expect(n1?.commit).toBe(seeded);
      // The two seed files, nothing recent yet.
      expect(n1).toMatchObject({ given: 2, recent: 0 });
      // The owner answers: with `remember` on one app; on the public app in their own words.
      if (stack.remember || stack.public) {
        const b = s1.brief;
        if (!b) throw new Error('no brief');
        await w.client.adjust({
          key: r1,
          mode: 'accept',
          confirmKey: r1,
          version: b.version,
          sha256: b.sha256,
          answers: [{ n: 1, text: ANSWER, ...(stack.remember ? { remember: true } : {}) }],
          userToken: USER_TOKEN,
        });
      } else await w.accept(r1);
      await w.tick();
      const pr1 = await appPr(w, repo, r1);
      const recent = pr1.files.filter((f) => f.startsWith('context/recent/'));
      expect(recent).toHaveLength(1);
      expect(recent[0]).toMatch(new RegExp(`^context/recent/\\d{4}-\\d{2}-\\d{2}-${r1}\\.md$`, 'u'));
      const body = w.forge.prText(repo, pr1.number).body;
      expect(body).toContain('### It will remember');
      for (const l of stack.learned) expect(body).toContain(`- ${l}`);
      const note = await blob(w, repo, pr1.headSha, recent[0] as string);
      for (const l of stack.learned) expect(note).toContain(`- Learned: ${l}`);
      if (stack.public) {
        // ---- 4. a public app: learned lines only, never the owner's questions or answers ----
        expect(note).not.toContain('Asked:');
        expect(note).not.toContain('pounds sterling');
        expect(note).not.toContain('currency');
      } else {
        expect(note).toContain('- Asked: Which currency should totals show?');
        // The positive control of the public check: a private app's note keeps the owner's own answer.
        if (stack.remember) expect(note).toContain(ANSWER);
      }
      const decision = `context/decisions/${r1}-1.md`;
      if (stack.remember) {
        expect(pr1.files).toContain(decision);
        expect(await blob(w, repo, pr1.headSha, decision)).toBe(
          `# Which currency should totals show?\n\nDecided: ${ANSWER}\n`,
        );
      } else expect(pr1.files).not.toContain(decision);
      await mergeOnApproval(w, repo, r1);
      expect((await w.item(r1)).item.state).toBe('merged');
      const merged = (await w.forge.defaultBranch(repo)).sha;
      expect(await blob(w, repo, merged, recent[0] as string)).toBe(note);

      // ---- 5. the untested app: the owner relaxes its reviews (decision 75: rules that let the App
      // merge with no review, and the Policy's `reviews: optional`) and writes a standing accept rule
      // naming it. Only `untested` is left to keep it from auto-accept and auto-merge.
      if (stack.untested) {
        w.forge.setBranchRules(repo, 'main', NO_REVIEW);
        const p = await policyOf(w);
        p.spec.apps[stack.name] = { ...(p.spec.apps[stack.name] as object), reviews: 'optional' };
        p.spec.autoAccept = [{ app: stack.name, routes: ['direct'], requesters: ['owner'], expires: '2099-01-01' }];
        await w.forge.pushAs(w.repo, 'main', {
          authorId: OWNER.id,
          files: { '.factory/policies/local.yaml': stringify(p) },
          message: 'Accept handbook briefs',
        });
        await w.client.config({ refresh: true });
      }

      // ---- 3. request 2: planned with the seed and the recent note ----
      w.script(stack.untested ? 'edit:docs/usage.md' : 'edit', { triage: BRIEF, build: REPORT });
      const r2 = (await w.client.request({ app: stack.name, text: 'Add a --json flag to the export command' })).key;
      await w.tick();
      expect((await w.item(r2)).item.state).toBe('triaged');
      const n2 = (await givenNotes(w)).at(-1);
      expect(n2?.commit).toBe(merged);
      // The seed (and the decision on the remember app) and request 1's recent note.
      expect(n2).toMatchObject({ given: stack.remember ? 3 : 2, recent: 1 });
      const status = await factory(w, ['status', r2]);
      expect(status.code, status.stderr).toBe(0);
      expect(status.stdout).toMatch(new RegExp(`^notes: .*at ${merged.slice(0, 12)}`, 'mu'));

      // `factory ask` quotes the seeded product.md, with its source.
      const claim = { quote: stack.product, scope: `apps/${stack.name}`, path: 'context/product.md', commit: merged };
      const askOutputs = { build: REPORT, ask: { claims: [claim] } };
      w.script('edit', askOutputs);
      const ask = await factory(w, ['ask', 'What is this app for?']);
      expect(ask.code, ask.stderr).toBe(0);
      expect(ask.stdout).toContain(`“${stack.product}”`);
      expect(ask.stdout).toContain(`Source: apps/${stack.name}/context/product.md @ ${merged.slice(0, 12)}`);

      if (stack.untested) {
        // ---- 5. the rule names it, and still accepts nothing; nothing auto-merges ----
        await w.tick();
        await w.tick();
        expect((await w.item(r2)).item.state).toBe('triaged');
        const excluded = w.log.lines
          .map((l) => JSON.parse(l) as { event: string; key?: string; why?: string })
          .filter((l) => l.event === 'intake.auto-accept.excluded' && l.key === r2);
        expect(excluded.map((l) => l.why)).toContain('app-level');
        w.script('edit:docs/usage.md', { triage: BRIEF, build: REPORT });
        await w.accept(r2);
        await w.tick();
        const pr2 = await appPr(w, repo, r2);
        expect(pr2.files).toContain('docs/usage.md');
        // Every check green, so the change itself is low-risk: the report would auto-merge it.
        w.forge.setCheck(repo, pr2.headSha, 'ci', 'success');
        w.forge.setCheck(repo, pr2.headSha, DIFF_COVERAGE_STATUS, 'success');
        w.forge.setCheck(repo, pr2.headSha, CODE_HEALTH_STATUS, 'success');
        for (let i = 0; i < 10; i += 1) await w.tick();
        expect((await appPr(w, repo, r2)).state).toBe('open');
        expect((await w.item(r2)).run).toMatchObject({ state: 'waiting', waitKind: 'review', wouldAutoMerge: true });
        const auto = (await w.events())
          .filter((e) => e.event === 'merge.auto')
          .map((e) => e.data as { merged: boolean; refusals: string[]; headSha: string })
          .filter((a) => a.headSha === pr2.headSha);
        expect(auto.length).toBeGreaterThan(0);
        for (const a of auto) expect(a).toMatchObject({ merged: false, refusals: ['reviews-required'] });
      }
    }, 300_000);
  }
});
