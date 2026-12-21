// Ship v1 (F3), on the real store: `status {key}` of a merged item carries the deploy check of its
// merge commit; one forge read within 30 s; the factory status (list rows) makes none; a forge that
// fails still answers, with `unknown`; an item that is not merged has no field.
import { ACTIONS, type Repo } from '@asf/api';
import { FakeForge, fakeRepo } from '@asf/seams/fakes';
import pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { intakeModule } from '../intake/index.js';
import {
  caller,
  effectiveConfig,
  freshDatabase,
  hasDatabase,
  makeCtx,
  RecordingHttp,
  type TestCtx,
  type TestDb,
} from '../intake/testing/harness.js';
import { basicHealth, status } from './status.js';

const SHA = 'b'.repeat(40);

let db: TestDb | undefined;
let forge: FakeForge | undefined;
afterEach(async () => {
  await db?.drop();
  await forge?.cleanup();
  db = undefined;
  forge = undefined;
});

async function world(
  tag: string,
): Promise<{ t: TestCtx; forge: FakeForge; repo: Repo; key: string; merge(): Promise<void> }> {
  db = await freshDatabase(tag);
  forge = new FakeForge();
  const repo = fakeRepo();
  await forge.addRepo(repo, { 'a.ts': 'one\n' });
  const t = makeCtx({ store: db.store, forge, config: effectiveConfig({ 'my-app': repo }), controlRepo: repo });
  const http = new RecordingHttp();
  intakeModule.register(t.ctx, http);
  const { key } = await http.call('request', { app: 'my-app', text: 'A change' }, caller());
  const item = await db.store.getWorkItemByKey(key);
  if (!item) throw new Error('no item');
  const url = db.url;
  const store = db.store;
  return {
    t,
    forge,
    repo,
    key,
    async merge() {
      const c = new pg.Client({ connectionString: url });
      await c.connect();
      try {
        await c.query("UPDATE work_items SET state = 'merged' WHERE id = $1", [item.id]);
      } finally {
        await c.end();
      }
      await store.appendLog({
        event: 'merge.decision',
        data: { tier: 'approve-merge', merged: true, check: 'merged', mergeSha: SHA },
        workItemId: item.id,
        runId: null,
        stepId: null,
        decision: 'ok',
        reason: null,
        actor: 'service',
      });
    },
  };
}

const itemOut = ACTIONS.status.output;

describe.skipIf(!hasDatabase)('Ship v1 (F3): status {key} carries the deploy check', () => {
  it('a merged item: passed with the merge sha, one forge read within 30 s, none from the factory status', async () => {
    const w = await world('deploy_pass');
    w.forge.setCheck(w.repo, SHA, 'deploy', 'success');
    const spy = vi.spyOn(w.forge, 'checks');
    const before = await status(w.t.ctx, { key: w.key }, basicHealth, caller());
    expect('deploy' in before).toBe(false);
    expect(spy).not.toHaveBeenCalled();
    await w.merge();
    const one = await status(w.t.ctx, { key: w.key }, basicHealth, caller());
    expect(one.kind === 'item' && one.deploy).toEqual({ state: 'passed', sha: SHA });
    expect(itemOut.safeParse(one).success).toBe(true);
    await status(w.t.ctx, { key: w.key }, basicHealth, caller());
    expect(spy).toHaveBeenCalledTimes(1);
    await status(w.t.ctx, {}, basicHealth, caller());
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('a forge that fails: unknown, and the call still answers', async () => {
    const w = await world('deploy_unknown');
    vi.spyOn(w.forge, 'checks').mockRejectedValue(new Error('forge down'));
    await w.merge();
    const out = await status(w.t.ctx, { key: w.key }, basicHealth, caller());
    expect(out.kind === 'item' && out.deploy).toEqual({ state: 'unknown', sha: SHA });
  });
});
