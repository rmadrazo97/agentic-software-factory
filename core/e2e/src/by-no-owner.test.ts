// v0.8 scenario (by), plan-v0.8 3.4 and inv-75 (with inv-43): no active owner of `.factory/**`, no
// auto-merge. CODEOWNERS names the owner; nobody it names has merged a pull request or accepted a
// brief in 8 weeks (here: ever), so a green `docs/**` change accepted by a Build-level teammate
// reports `no-owner`. The owner's approval merges it (the owner's act); the next change reports
// `would auto-merge: yes`. Report only: no merge call without a person in either.
import { randomBytes } from 'node:crypto';
import { DIFF_COVERAGE_STATUS } from '@asf/api';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { OWNER } from './support/repo.js';
import { World } from './support/world.js';

const BUILDER = { login: 'b-builder', id: 3201 };

describe.skipIf(!hasDatabase)('(by) the no-owner rule', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('a silent owner: no-owner; the owner merges; the next green docs change would auto-merge', async () => {
    const org = OWNER.login;
    w = await World.create('by', {
      tracker: true,
      autoMerge: { paths: ['docs/**'], maxLines: 50, require: ['ci'] },
      levels: { ship: [`@${org}/leads`], build: [`@${org}/devs`], propose: ['*'] },
      prepare: (forge) =>
        forge.setRoster({
          org,
          members: [OWNER.id, BUILDER.id],
          teams: [
            { slug: 'leads', memberIds: [OWNER.id] },
            { slug: 'devs', memberIds: [BUILDER.id] },
          ],
        }),
    });
    const token = `ghu_${randomBytes(18).toString('hex')}`;
    w.forge.addUser(token, BUILDER);

    /** A docs change the teammate accepts, to the review wait with `ci` and `diff-coverage` green. */
    async function docsChange(path: string, text: string): Promise<string> {
      w.script(`edit:${path}`);
      const key = await w.request(text);
      await w.accept(key, token);
      await w.tick();
      const head = await w.ci(key, 'success');
      w.forge.setCheck(w.repo, head, DIFF_COVERAGE_STATUS, 'success');
      await w.tick();
      expect((await w.item(key)).run?.waitKind).toBe('review');
      return key;
    }

    const first = await docsChange('docs/a.md', 'Document the --csv flag');
    expect((await w.item(first)).run).toMatchObject({ wouldAutoMerge: false, autoMergeBlockers: ['no-owner'] });
    expect((await w.client.digest({})).noOwner).toBeTruthy();
    for (let i = 0; i < 5; i += 1) await w.tick();
    expect(w.forge.merges).toEqual([]);

    // The owner's approval: the service merges, and the merge is the owner's act.
    await w.review(first, 'approved');
    await w.tick();
    expect((await w.item(first)).item.state).toBe('merged');
    expect(w.forge.merges).toHaveLength(1);

    const second = await docsChange('docs/b.md', 'Document the --tsv flag');
    expect((await w.item(second)).run).toMatchObject({ wouldAutoMerge: true, autoMergeBlockers: [] });
    for (let i = 0; i < 5; i += 1) await w.tick();
    // inv-43: still no merge call without a person.
    expect(w.forge.merges).toHaveLength(1);
    expect((await w.pr(second)).state).toBe('open');
  }, 240_000);
});
