// Scenario (ct): onboarding seeds the context management system, on any stack. The `onboard` step
// adds `context/product.md` (and `context/terms.md`) beside `AGENTS.md` in the same app pull
// request; once both pull requests are merged, the app's first request is planned with those notes
// (`notes.given` given >= 1): a private app with a private issue repository. A Go app and a
// docs-only app take the same path. An app onboarded before the seed gets one through a plain
// request whose change adds `context/product.md`; its next request is planned with it.
import type { Repo } from '@asf/api';
import { onboardBehaviour } from '@asf/seams/fakes';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { GOOD_WORKFLOW, OWNER } from './support/repo.js';
import { World } from './support/world.js';

const OPEN_RULES = { requiresPR: false, approvals: 0, codeOwnerReview: false, appCanBypass: false, requiredChecks: [] };

/** What the onboarding agent drafted from reading the repo: facts only, short. */
const SEED = {
  'context/product.md':
    '# Product\n\nA small service that lists open orders for the shop staff.\n\n## Before you change it\n- Orders are never deleted, only closed.\n',
  'context/terms.md': '# Terms\n\n- Order: one buyer’s purchase, open until it ships.\n',
};

/**
 * `label` names the case; `level` is what the fake agent reports. A docs-only repo has no test
 * command, so it lands at level 1: it takes requests, marked `untested` (#217).
 */
const STACKS: { name: string; label: string; level: 1 | 2; files: Record<string, string> }[] = [
  {
    name: 'orders',
    label: 'Go app',
    level: 2,
    files: {
      'go.mod': 'module example.com/orders\n\ngo 1.22\n',
      'main.go': 'package main\n\nfunc main() {}\n',
      'main_test.go': 'package main\n\nimport "testing"\n\nfunc TestMain(t *testing.T) {}\n',
      CODEOWNERS: `* @${OWNER.login}\n`,
      '.github/workflows/ci.yml': GOOD_WORKFLOW,
      'README.md': '# orders\n',
    },
  },
  {
    name: 'handbook',
    label: 'docs-only app at level 1 (untested)',
    level: 1,
    files: {
      'README.md': '# Handbook\n\nHow the shop staff work.\n',
      'docs/orders.md': '# Orders\n\nAn order stays open until it ships.\n',
      CODEOWNERS: `* @${OWNER.login}\n`,
      '.github/workflows/ci.yml': GOOD_WORKFLOW,
    },
  },
];

async function givenNotes(w: World): Promise<{ given: number; commit: string }[]> {
  return (await w.events())
    .filter((e) => e.event === 'notes.given')
    .map((e) => e.data as { given: number; commit: string });
}

describe.skipIf(!hasDatabase)('(ct) onboarding seeds the context management system', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  for (const stack of STACKS) {
    it(`${stack.label}: the app pull request holds AGENTS.md and the seed; the first request is planned with it`, async () => {
      const repo: Repo = { owner: OWNER.login, name: stack.name };
      // Both private (the fake forge's default): the app's repo and the tracker's issue repo.
      w = await World.create(`ct${stack.name.slice(0, 2)}`, {
        prepare: (f) => f.addRepo(repo, stack.files, { private: true }).then(() => undefined),
      });
      w.script(onboardBehaviour(stack.level));
      w.sandbox.plantAfterNextEdit(SEED);
      const r = await w.client.onboard({ repo: `https://github.com/${repo.owner}/${repo.name}`, name: stack.name });
      const acc = await w.accept(r.key);
      expect(acc.runId).toBeTruthy();
      await w.tick();

      const s = await w.item(r.key);
      const app = await w.forge.getPR(repo, s.run?.prNumber as number);
      expect([...app.files].sort()).toEqual(['AGENTS.md', 'context/product.md', 'context/terms.md']);
      const control = await w.forge.getPR(w.repo, s.run?.controlPr?.number as number);

      // The owner merges both; the app is live with the seed at its protected head.
      w.forge.setBranchRules(repo, 'main', OPEN_RULES);
      w.forge.setBranchRules(w.repo, 'main', OPEN_RULES);
      await w.forge.mergeByOwner(repo, app.number, app.headSha, 'Add AGENTS.md and context');
      await w.forge.mergeByOwner(w.repo, control.number, control.headSha, `Onboard ${stack.name}`);
      await w.client.config({ refresh: true });
      // Level 1 still takes requests; its Policy entry is marked `untested` (no auto-accept, no auto-merge).
      const policy = (await w.forge.readProtected(w.repo, ['.factory/policies/local.yaml'])).files
        .get('.factory/policies/local.yaml')
        ?.toString();
      expect(policy).toContain(
        stack.level === 1
          ? `${stack.name}: { triggers: [request], untested: true }`
          : `${stack.name}: { triggers: [request] }`,
      );
      await w.tick();
      const head = (await w.forge.readProtected(repo, ['context/product.md'])).files.get('context/product.md');
      expect(head?.toString()).toBe(SEED['context/product.md']);

      // The first request on the app: its triage is given the seed.
      expect(await givenNotes(w)).toEqual([]);
      w.script('edit');
      const req = await w.client.request({ app: stack.name, text: 'Show closed orders too' });
      await w.tick();
      expect((await w.item(req.key)).item.state).toBe('triaged');
      const notes = await givenNotes(w);
      expect(notes).toHaveLength(1);
      expect(notes[0]?.given).toBeGreaterThanOrEqual(1);
    }, 240_000);
  }

  it('an app onboarded before the seed gets one through a plain request; the next request is planned with it', async () => {
    w = await World.create('ctold');
    // `my-app` has AGENTS.md and no context/: nothing to give yet.
    w.script('edit:context/product.md');
    const first = await w.request('Seed the context management system: add context/product.md');
    expect((await givenNotes(w)).filter((n) => n.given > 0)).toEqual([]);
    await w.accept(first);
    await w.tick();
    const run = (await w.item(first)).run;
    const pr = await w.forge.getPR(w.repo, run?.prNumber as number);
    expect(pr.files).toContain('context/product.md');
    await w.mergeOnApproval(first);
    expect((await w.item(first)).item.state).toBe('merged');

    w.script('edit');
    await w.request('Add a --json flag to the export command');
    const notes = await givenNotes(w);
    expect(notes.at(-1)?.given).toBeGreaterThanOrEqual(1);
  }, 240_000);
});
