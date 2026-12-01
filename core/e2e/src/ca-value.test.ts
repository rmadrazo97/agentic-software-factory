// v0.8 scenario (ca), plan-v0.8 3.4 and inv-76: the value pull requests. A factory whose one app
// came through onboarding gets, at onboarding, one pull request with `.factory/value/criteria.md`
// and `baseline.csv` (the heartbeat script's series; no run takes part, the service merges none).
// At week 12 a note pull request reads "cannot tell" on a short baseline. The word table on a known
// change ("better") and a criteria edit voiding the verdict are the heartbeat and value packages'
// own tests (inv-76's table, `heartbeat/src/note.test.ts`, `service/src/value/value.test.ts`).
import type { Repo } from '@asf/api';
import { onboardBehaviour } from '@asf/seams/fakes';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { CLAUDE_SETTINGS, GOOD_WORKFLOW, OWNER } from './support/repo.js';
import { World } from './support/world.js';

const SHOP: Repo = { owner: OWNER.login, name: 'shop' };
const OPEN_RULES = { requiresPR: false, approvals: 0, codeOwnerReview: false, appCanBypass: false, requiredChecks: [] };
const SHOP_FILES = {
  'package.json': '{ "name": "shop", "scripts": { "test": "node --test" } }\n',
  'src/cart.js': 'export const total = (xs) => xs.reduce((a, b) => a + b, 0);\n',
  CODEOWNERS: `* @${OWNER.login}\n`,
  '.github/workflows/ci.yml': GOOD_WORKFLOW,
  '.claude/settings.json': CLAUDE_SETTINGS,
  'README.md': '# shop\n',
};
const WEEK_MS = 7 * 86_400_000;

describe.skipIf(!hasDatabase)('(ca) value', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('the baseline and criteria pull request at onboarding; a week-12 note reads "cannot tell" on a short baseline', async () => {
    w = await World.create('ca', { noApps: true, prepare: (f) => f.addRepo(SHOP, SHOP_FILES).then(() => undefined) });
    w.script(onboardBehaviour(2));
    const r = await w.client.onboard({ repo: `https://github.com/${SHOP.owner}/${SHOP.name}`, name: 'shop' });
    await w.accept(r.key);
    await w.tick();
    const s = await w.item(r.key);
    const control = await w.forge.getPR(w.repo, s.run?.controlPr?.number as number);
    const app = await w.forge.getPR(SHOP, s.run?.prNumber as number);
    w.forge.setBranchRules(SHOP, 'main', OPEN_RULES);
    w.forge.setBranchRules(w.repo, 'main', OPEN_RULES);
    await w.forge.mergeByOwner(SHOP, app.number, app.headSha, 'Add AGENTS.md');
    await w.forge.mergeByOwner(w.repo, control.number, control.headSha, 'Onboard shop');
    await w.client.config({ refresh: true });
    await w.tick();
    expect((await w.item(r.key)).item.state).toBe('merged');

    // The baseline pull request (the value work runs hourly): criteria and the series, on the
    // control repo; nobody merges it but a person.
    w.clock.advance(61 * 60_000);
    await w.tick();
    const baseline = (await w.forge.listOpenPRs(w.repo)).find((p) => p.headRef === 'factory/value/baseline');
    expect(baseline).toBeTruthy();
    expect([...(baseline?.files ?? [])].sort()).toEqual(['.factory/value/baseline.csv', '.factory/value/criteria.md']);
    expect((await w.events()).some((e) => e.event === 'run.created' && JSON.stringify(e).includes('value'))).toBe(
      false,
    );
    const merges = w.forge.merges.length;
    for (let i = 0; i < 3; i += 1) await w.tick();
    expect(w.forge.merges.length).toBe(merges);
    await w.forge.mergeByOwner(w.repo, baseline?.number as number, baseline?.headSha as string, 'Value baseline');

    // Week 0: the app's first run. Twelve whole weeks later the note is due.
    w.script('edit');
    const req = await w.client.request({ app: 'shop', text: 'Add a coupon field' });
    await w.tick();
    await w.accept(req.key);
    await w.tick();
    w.clock.advance(13 * WEEK_MS);
    await w.tick();
    await w.tick();
    const notes = (await w.events()).filter((e) => e.event === 'value.note');
    expect(notes).toHaveLength(1);
    expect(notes[0]?.data).toMatchObject({ app: 'shop', week: 12, governing: 'cannot tell' });
    const notePr = (await w.forge.listOpenPRs(w.repo)).find((p) => [...p.files].some((f) => /week-12\.md$/.test(f)));
    expect(notePr).toBeTruthy();
  }, 300_000);
});
