// v1.x NPR scenarios (plan-v1.x §4 "NPR"; wave 3 wiring). The switch is the pin: `packs.new-product`
// in `factory.yaml` and its `factory.lock` entry, both human-merged (inv-X-3). Pinned, apply loads
// the pack by the core pack's checks (allow, commit, tree hash) and a `spec` step's kit carries the
// skill after the core spec kit, with the skill's references, checklists and templates read-only in
// `kit/new-product/` beside the worktree. Text only: the skill adds no right.
// E-NPR-a (on a scaffolded fixture repo, one scaffold commit): a skeleton spec opens a pull request
// whose first commit is the spec; the history step is skipped on such a repo by the onboarding rules
// already in place (`dataBoundaries.history: none`, `onboard/history.test.ts`), so this scenario starts at the spec.
// Off (inv-X-1): no pin, no new-product text and no kit file. X-4: a pin whose tree does not hash
// to the lock refuses the version, naming the pack.
import { specPath } from '@asf/api';
import { FAKE_CLAUDE_CRITERION } from '@asf/seams/fakes';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { newProductPackFiles } from './support/pack.js';
import { OWNER } from './support/repo.js';
import { passingReview, routedBrief, World } from './support/world.js';

const SKELETON = routedBrief('spec', FAKE_CLAUDE_CRITERION);
/** The scaffolder's raw output, one commit (the person's step 3). */
const SCAFFOLD = {
  'package.json': '{ "name": "shop", "private": true, "scripts": { "test": "node --test" } }\n',
  'app/page.tsx': 'export default function Page() { return null; }\n',
};

describe.skipIf(!hasDatabase)('(dn) v1.x NPR: the new-product pack', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('E-NPR-a: pinned, the skeleton spec step carries the skill and its files; its spec opens a pull request', async () => {
    w = await World.create('dn', { newProductPack: true, files: SCAFFOLD });
    expect(w.svc.ctx.factory.current()?.addOnPacks?.['new-product']).toBeDefined();
    w.script('write-spec', { triage: SKELETON, verify: passingReview(SKELETON.acceptance) });
    const { key } = await w.accepted('Build the walking skeleton for the shop');
    await w.tick();

    const spec = w.sandbox.of('spec');
    expect(spec).toHaveLength(1);
    const kit = spec[0]?.harnessFiles['kit.md'] ?? '';
    expect(kit).toContain('# New product');
    expect(kit).toContain('../kit/new-product/');
    const files = Object.keys(spec[0]?.kitFiles ?? {}).sort();
    expect(files).toEqual(
      [
        'new-product/checklists/baseline.md',
        'new-product/checklists/go-live.md',
        'new-product/references/stack-nextjs.md',
        'new-product/templates/HANDOVER.md',
        'new-product/templates/pitch.md',
      ].sort(),
    );
    // Nothing of the pack is in the worktree, the build step's kit or the pull request.
    expect(spec[0]?.worktree.some((p) => p.startsWith('new-product/'))).toBe(false);
    const build = w.sandbox.of('build-or-fix');
    expect(build).toHaveLength(1);
    expect(build[0]?.harnessFiles['kit.md'] ?? '').not.toContain('# New product');
    const pr = await w.pr(key);
    expect(pr.files).toContain(specPath(key));
    expect(pr.files.some((p) => p.includes('new-product'))).toBe(false);
  }, 120_000);

  it('local mode (decision 80): the same spec kit on the seat route in the Lima VM', async () => {
    w = await World.create('dnlocal', { newProductPack: true, files: SCAFFOLD, local: true, route: 'seat' });
    w.script('write-spec', { triage: SKELETON, verify: passingReview(SKELETON.acceptance) });
    const { key } = await w.accepted('Build the walking skeleton for the shop');
    await w.tick();
    expect(w.sandbox.of('spec')[0]?.harnessFiles['kit.md'] ?? '').toContain('# New product');
    expect((await w.pr(key)).files).toContain(specPath(key));
  }, 120_000);

  it('off (inv-X-1): no pin, no new-product text and no kit file in the spec step', async () => {
    w = await World.create('dnoff', { files: SCAFFOLD });
    expect(w.svc.ctx.factory.current()).not.toHaveProperty('addOnPacks');
    w.script('write-spec', { triage: SKELETON, verify: passingReview(SKELETON.acceptance) });
    await w.accepted('Build the walking skeleton for the shop');
    await w.tick();
    const spec = w.sandbox.of('spec')[0];
    expect(spec?.harnessFiles['kit.md'] ?? '').not.toContain('# New product');
    expect(Object.keys(spec?.kitFiles ?? {})).toEqual([]);
  }, 120_000);

  it('X-4: a pinned pack whose tree changed under its lock refuses the version, naming new-product', async () => {
    w = await World.create('dnbad', { newProductPack: true, files: SCAFFOLD });
    const applied = w.svc.ctx.factory.current()?.commit;
    // The lock pins a content hash the published tree no longer has (a moved tag, a tampered pack).
    const lock = (await w.forge.readProtected(w.repo, ['.factory/factory.lock'])).files.get('.factory/factory.lock');
    const tampered = (lock?.toString('utf8') ?? '').replace(
      /(new-product:[\s\S]*?contentHash: sha256:)[0-9a-f]{64}/u,
      `$1${'0'.repeat(64)}`,
    );
    expect(tampered).not.toBe(lock?.toString('utf8'));
    await w.forge.pushAs(w.repo, 'main', { authorId: OWNER.id, files: { '.factory/factory.lock': tampered } });
    const r = await w.svc.ctx.factory.refresh();
    expect(r.applied).toBe(false);
    expect(r.problems.map((p) => p.rule)).toEqual(['pack.new-product-hash']);
    expect(w.svc.ctx.factory.current()?.commit).toBe(applied);
    expect(newProductPackFiles()['skills/new-product/SKILL.md']).toBeDefined();
  }, 120_000);
});
