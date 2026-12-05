// Scenarios (af) and (ag), plan-v0.3 §3.4 and §9, invariant 26: a second repo goes live only
// through two human-merged pull requests.
// (af) Onboarding at level 2: the estimate, the CLI accept, one `onboard` step with the pack's
//      scripts beside the worktree, the control-repo pull request first, then `AGENTS.md`; the
//      service merges neither; `request` on the app is refused until the control one is merged,
//      and no run of the app starts before `AGENTS.md` is at its protected head.
// (ag) The `onboard` step edits `.github/workflows/ci.yml`: `forbidden-path`, no pull request. A
//      secret finding: none either.
import { controlBranch, onboardingReportPath, type Repo } from '@asf/api';
import { FAKE_CLAUDE_AGENTS_MD, onboardBehaviour } from '@asf/seams/fakes';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { CLAUDE_SETTINGS, GOOD_WORKFLOW, OWNER } from './support/repo.js';
import { World } from './support/world.js';

const SHOP: Repo = { owner: OWNER.login, name: 'shop' };
const SHOP_URL = `https://github.com/${SHOP.owner}/${SHOP.name}`;
const OPEN_RULES = { requiresPR: false, approvals: 0, codeOwnerReview: false, appCanBypass: false, requiredChecks: [] };

/** A second repo of the owner's: CI that passes the credential check, no `AGENTS.md` yet. */
const SHOP_FILES = {
  'package.json': '{ "name": "shop", "scripts": { "test": "node --test" } }\n',
  'src/cart.js': 'export const total = (xs) => xs.reduce((a, b) => a + b, 0);\n',
  CODEOWNERS: `* @${OWNER.login}\n`,
  '.github/workflows/ci.yml': GOOD_WORKFLOW,
  '.claude/settings.json': CLAUDE_SETTINGS,
  'README.md': '# shop\n',
};

/** `onboard` → estimate → CLI accept: a queued onboarding run. */
async function acceptedOnboarding(w: World): Promise<{ key: string; runId: string }> {
  const r = await w.client.onboard({ repo: SHOP_URL, name: 'shop' });
  expect(r.state).toBe('triaged');
  const est = await w.item(r.key);
  expect(est.brief).toMatchObject({ route: 'onboard', status: 'draft' });
  const acc = await w.accept(r.key);
  return { key: r.key, runId: acc.runId };
}

describe.skipIf(!hasDatabase)('(af), (ag) onboarding a second repo', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('(af) level 2: two pull requests, neither merged by the service; the app is live only after both', async () => {
    w = await World.create('af', { prepare: (f) => f.addRepo(SHOP, SHOP_FILES).then(() => undefined) });
    w.script(onboardBehaviour(2));
    // Not an app yet: a request on it is refused.
    await expect(w.client.request({ app: 'shop', text: 'Add a coupon field' })).rejects.toMatchObject({
      code: 'refused',
    });

    const { key, runId } = await acceptedOnboarding(w);
    await w.tick();

    // One onboard step in a checkout of the new repo, with the pack's scripts beside it.
    const steps = w.sandbox.of('onboard');
    expect(steps).toHaveLength(1);
    expect(steps[0]?.worktree).toContain('src/cart.js');
    expect(steps[0]?.worktree).not.toContain('AGENTS.md');
    expect(
      // v0.6: in the microVM's own `kit/` folder, never a harness folder there (inv-51).
      Object.keys(steps[0]?.kitFiles ?? {})
        .filter((p) => p.startsWith('onboard-scripts/'))
        .sort(),
    ).toEqual([
      'onboard-scripts/baseline',
      'onboard-scripts/detect',
      'onboard-scripts/level',
      'onboard-scripts/secret-scan',
      // AU-9 (plan-autonomy §1): the service-written app commit for `AGENTS.md`'s source line.
      'onboard-scripts/source-commit',
    ]);
    expect(steps[0]?.input).toMatchObject({ kind: 'onboard', app: 'shop', repo: SHOP });

    // The control pull request (opened first) and the app pull request.
    const s = await w.item(key);
    expect(s.run?.controlPr).toBeTruthy();
    const control = await w.forge.getPR(w.repo, s.run?.controlPr?.number as number);
    expect(control.headRef).toBe(controlBranch(key, runId));
    // v0.8 (3.5, step 5): the control pull request holds the context drafts and HANDOVER.md too.
    expect([...control.files].sort()).toEqual(
      [
        '.factory/factory.yaml',
        '.factory/policies/local.yaml',
        onboardingReportPath('shop'),
        'HANDOVER.md',
        '.factory/skills/conventions/SKILL.md',
        '.factory/skills/verify-shop/SKILL.md',
      ].sort(),
    );
    const app = await w.forge.getPR(SHOP, s.run?.prNumber as number);
    expect(app.files).toEqual(['AGENTS.md']);
    const createdOrder = (await w.events())
      .filter((e) => e.event === 'publish.done' || e.event === 'onboard.published')
      .map((e) => e.event);
    expect(createdOrder.at(-1)).toBe('onboard.published');
    const published = (await w.events()).filter((e) => e.event === 'onboard.published').map((e) => e.data);
    expect(published).toEqual([{ controlPr: control.number, appPr: app.number, level: 2 }]);

    // Full review; the service never merges either, however long it ticks.
    w.forge.setCheck(SHOP, app.headSha, 'ci', 'success');
    w.forge.setCheck(w.repo, control.headSha, 'ci', 'success');
    await w.tick();
    // Even approved by the owner on their heads.
    w.forge.addReview(w.repo, control.number, {
      authorId: OWNER.id,
      state: 'approved',
      commitSha: control.headSha,
      body: '',
    });
    w.forge.addReview(SHOP, app.number, { authorId: OWNER.id, state: 'approved', commitSha: app.headSha, body: '' });
    await w.tick();
    await w.tick();
    expect((await w.forge.getPR(w.repo, control.number)).state).toBe('open');
    expect((await w.forge.getPR(SHOP, app.number)).state).toBe('open');
    expect((await w.item(key)).run).toMatchObject({ state: 'waiting', waitKind: 'review', tier: 'full-review' });
    expect(w.sandbox.of('verify')).toHaveLength(0);

    // The owner merges the app pull request first: still not an app (the control repo lists nothing).
    w.forge.setBranchRules(SHOP, 'main', OPEN_RULES);
    w.forge.setBranchRules(w.repo, 'main', OPEN_RULES);
    await w.forge.mergeByOwner(SHOP, app.number, app.headSha, 'Add AGENTS.md');
    await w.client.config({ refresh: true });
    await expect(w.client.request({ app: 'shop', text: 'Add a coupon field' })).rejects.toMatchObject({
      code: 'refused',
    });
    // Then the control pull request: the app is listed with `request` (level 2), and live.
    await w.forge.mergeByOwner(w.repo, control.number, control.headSha, 'Onboard shop');
    const view = await w.client.config({ refresh: true });
    expect(view.apps.find((a) => a.name === 'shop')).toMatchObject({ repo: SHOP, triggers: ['request'] });
    await w.tick();
    const done = await w.item(key);
    expect(done.item.state).toBe('merged');
    expect(done.run).toMatchObject({ state: 'done' });

    // A request on the new app now runs in its repo, whose protected head has AGENTS.md.
    w.script('edit');
    const r = await w.client.request({ app: 'shop', text: 'Add a coupon field' });
    await w.tick();
    await w.accept(r.key);
    await w.tick();
    expect((await w.item(r.key)).run).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    expect(w.sandbox.of('build-or-fix').at(-1)?.worktree).toContain('AGENTS.md');
    expect((await w.forge.readProtected(SHOP, ['AGENTS.md'])).files.get('AGENTS.md')?.toString()).toBe(
      FAKE_CLAUDE_AGENTS_MD,
    );
  }, 120_000);

  it('(ag) an edit outside AGENTS.md is forbidden-path with no pull request; a secret finding opens none', async () => {
    w = await World.create('ag', { prepare: (f) => f.addRepo(SHOP, SHOP_FILES).then(() => undefined) });
    w.script(onboardBehaviour(1));
    w.sandbox.plantAfterNextEdit({ '.github/workflows/ci.yml': `${GOOD_WORKFLOW}# edited by the agent\n` });
    const first = await acceptedOnboarding(w);
    await w.tick();
    const a = await w.item(first.key);
    expect(a.run).toMatchObject({ state: 'failed', reason: 'forbidden-path' });
    expect(a.run?.controlPr ?? null).toBeNull();
    expect(await w.forge.listOpenPRs(SHOP)).toEqual([]);
    expect(await w.forge.listOpenPRs(w.repo)).toEqual([]);

    // A secret finding: the run fails before any pull request.
    w.script(onboardBehaviour(1), {
      onboard: {
        level: 1,
        commands: [],
        baseline: { build: true, failing: 0, flaky: 0 },
        secretFindings: 1,
        gaps: [],
        agentsMd: ['AGENTS.md'],
      },
    });
    const second = await acceptedOnboarding(w);
    await w.tick();
    const b = await w.item(second.key);
    expect(b.run).toMatchObject({ state: 'failed', reason: 'checks' });
    expect(await w.forge.listOpenPRs(SHOP)).toEqual([]);
    expect(await w.forge.listOpenPRs(w.repo)).toEqual([]);
    expect((await w.branches()).filter((n) => n.endsWith('-control'))).toEqual([]);
  }, 120_000);
});
