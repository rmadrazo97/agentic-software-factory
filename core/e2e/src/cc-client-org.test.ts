// v0.8 regression (correctness review 1, request R8-after-removal §1): an install on a client
// organisation. The app repo (also the control repo) and the tracker repo are the organisation's,
// whose App installation is the organisation's (not the owner's account), and `deploy.organisation`
// names it. `request` creates the item, the owner's `accept` queues the run and the run reaches its
// pull request. Without `deploy.organisation` the same repos are refused (`repo-not-owned`).
import type { Repo } from '@asf/api';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { OWNER } from './support/repo.js';
import { World } from './support/world.js';

const ORG = { login: 'acme', id: 7700 };
const APP_REPO: Repo = { owner: ORG.login, name: 'my-app' };
const TRACKER: Repo = { owner: ORG.login, name: 'tracker' };

/** The App is installed on the organisation: each repo's installation owner is the org's ID. */
function prepare(forge: World['forge']): void {
  forge.setInstallation(APP_REPO, { ownerId: ORG.id });
  forge.setInstallation(TRACKER, { ownerId: ORG.id });
  forge.setRoster({ org: ORG.login, members: [OWNER.id], teams: [{ slug: 'leads', memberIds: [OWNER.id] }] });
}

describe.skipIf(!hasDatabase)('(cc) an install on a client organisation', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);


  it('request creates the item, the owner accepts, and the run reaches its pull request', async () => {
    w = await World.create('cc', {
      repoOwner: ORG.login,
      deployExtra: { organisation: ORG.login },
      levels: { build: [`@${ORG.login}/devs`], ship: [`@${ORG.login}/leads`] },
      prepare,
    });
    expect(w.repo).toEqual(APP_REPO);
    expect(w.trackerRepo).toEqual(TRACKER);

    const key = await w.request('Add a --json flag to the export command');
    expect((await w.item(key)).item.state).toBe('triaged');
    const r = await w.accept(key);
    expect(r.state).toBe('queued');
    await w.tick();
    const s = await w.item(key);
    expect(s.run?.prNumber).toBeTruthy();
    const pr = await w.pr(key);
    expect(pr.number).toBe(s.run?.prNumber);
    expect((await w.events()).some((e) => e.event === 'request.refused')).toBe(false);
  }, 240_000);

  it('without deploy.organisation the same repos are not the account: request refuses repo-not-owned', async () => {
    w = await World.create('cc-no-org', { repoOwner: ORG.login, prepare });
    await expect(w.client.request({ app: w.app, text: 'Add a --json flag' })).rejects.toMatchObject({
      code: 'refused',
      rule: 'repo-not-owned',
    });
  }, 240_000);
});
