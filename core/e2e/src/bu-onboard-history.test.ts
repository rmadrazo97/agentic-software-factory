// v0.8 scenario (bu), plan-v0.8 3.5 and inv-77: onboarding a repo with a red baseline and a secret
// in its history. The history scan runs before any model call; its findings go into the estimate,
// and the pull requests wait until a person accepts that estimate (the acknowledgement). A red
// baseline still onboards: level 2 is proposed, so the Policy lists `request` only and a
// `ci-failure` event on the new app starts nothing.
import type { Repo } from '@asf/api';
import { git } from '@asf/seams';
import { onboardBehaviour } from '@asf/seams/fakes';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { CLAUDE_SETTINGS, GOOD_WORKFLOW, OWNER } from './support/repo.js';
import { World } from './support/world.js';

const SHOP: Repo = { owner: OWNER.login, name: 'shop' };
const SHOP_URL = `https://github.com/${SHOP.owner}/${SHOP.name}`;
/** A key shape the scan knows (split so this file holds no literal key). */
const LEAKED = ['AKIA', 'Z7Q2EXAMPLE0FAKE'].join('');

const SHOP_FILES = {
  'package.json': '{ "name": "shop", "scripts": { "test": "node --test" } }\n',
  'src/cart.js': 'export const total = (xs) => xs.reduce((a, b) => a + b, 0);\n',
  CODEOWNERS: `* @${OWNER.login}\n`,
  '.github/workflows/ci.yml': GOOD_WORKFLOW,
  '.claude/settings.json': CLAUDE_SETTINGS,
  'README.md': '# shop\n',
};

/** The onboard step's report: level 2, a build that passes and three failing tests (a red baseline). */
const RED_REPORT = {
  level: 2,
  commands: [{ kind: 'test', command: 'npm test' }],
  baseline: { build: true, failing: 3, flaky: 0 },
  secretFindings: 0,
  gaps: [],
  agentsMd: ['AGENTS.md'],
};

describe.skipIf(!hasDatabase)('(bu) onboarding with history', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('a secret in history waits for the acknowledgement; a red baseline proposes level 2; an event starts nothing', async () => {
    w = await World.create('bu', {
      tracker: true,
      prepare: async (f) => {
        await f.addRepo(SHOP, SHOP_FILES);
        const branch = (await f.defaultBranch(SHOP)).name;
        // A key committed, then removed: the tree is clean, the history is not.
        await f.pushAs(SHOP, branch, { authorId: OWNER.id, files: { 'config/aws.env': `AWS_KEY=${LEAKED}\n` } });
        await f.pushAs(SHOP, branch, { authorId: OWNER.id, deletes: ['config/aws.env'] });
      },
    });
    w.script(onboardBehaviour(2), { onboard: RED_REPORT });

    const r = await w.client.onboard({ repo: SHOP_URL, name: 'shop' });
    const est = await w.item(r.key);
    // The estimate names the findings by count and fingerprint, never the secret; accepting it is the acknowledgement.
    expect(est.brief?.acceptance.some((a) => a.startsWith('History secret scan:'))).toBe(true);
    expect(JSON.stringify(est)).not.toContain(LEAKED);
    for (let i = 0; i < 2; i += 1) await w.tick();
    expect((await w.item(r.key)).run ?? null).toBeNull();

    // Accepted: the step runs and the control pull request opens, acknowledged.
    await w.accept(r.key);
    await w.tick();
    const s = await w.item(r.key);
    expect(s.run?.controlPr).toBeTruthy();
    const control = await w.forge.getPR(w.repo, s.run?.controlPr?.number as number);
    const policy = (
      await git(['show', `refs/heads/${control.headRef}:.factory/policies/local.yaml`], {
        gitDir: w.forge.originDir(w.repo),
      })
    ).stdout;
    // Level 2: requests only; no event kind is proposed for a red baseline's app.
    expect(String(policy)).toMatch(/shop: \{ triggers: \[request\] \}/);
    expect(String(policy)).not.toMatch(/ci-failure/);
    expect(JSON.stringify(await w.events())).not.toContain(LEAKED);

    // A red check on the new app's protected branch: it is not an event app, so nothing opens.
    const head = await w.forge.defaultBranch(SHOP);
    w.forge.setEvents(SHOP, [
      {
        type: 'check',
        repo: SHOP,
        branch: head.name,
        headSha: head.sha,
        checkRunId: 9001,
        name: 'ci',
        conclusion: 'failure',
        completedAt: w.clock.now(),
      },
    ]);
    w.clock.advance(6 * 60_000);
    await w.tick();
    expect((await w.events()).some((e) => e.event === 'event.item_opened')).toBe(false);
  }, 240_000);
});
