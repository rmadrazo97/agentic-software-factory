// V3-14 on the real store (dev-pg, DATABASE_URL): `onboard` leaves an item `triaged` on route
// `onboard` with the canonical URL as its request text and the estimate as draft version 1, which
// the control publisher reads back; a merged Program run's children carry `parent_id`, once.
import {
  type Actor,
  type BriefBody,
  briefSha256,
  type DraftBrief,
  mask,
  type Repo,
  type Run,
  type SpecEntry,
  type WorkItem,
} from '@asf/api';
import { FakeClock, FakeForge, fakeRepo } from '@asf/seams/fakes';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrograms } from '../program/index.js';
import { handleOnboard } from './action.js';
import { onboardRepo } from './control.js';
import { appliedConfig, baseUrl, freshDatabase, OWNER, recordingLog, type TestDb } from './testing/fixtures.js';

const d = baseUrl ? describe : describe.skip;
const OWNER_ACTOR: Actor = `owner:${OWNER.id}@cli`;
const DAY = 24 * 60 * 60 * 1000;

d('onboard and program on the store', () => {
  let db: TestDb;
  let forge: FakeForge;
  let control: Repo;
  let shop: Repo;

  beforeAll(async () => {
    db = await freshDatabase('onboard');
  });
  afterAll(async () => {
    await db.drop();
  });
  beforeEach(async () => {
    forge = new FakeForge({ owner: OWNER });
    control = fakeRepo('owner');
    shop = fakeRepo('owner');
    await forge.addRepo(control, { '.factory/factory.yaml': 'x' });
    await forge.addRepo(shop, { 'a.txt': 'a', 'b.txt': 'b' });
  });
  afterEach(() => forge.cleanup());

  it('onboard stores a triaged onboard item whose repo the control publisher reads back', async () => {
    const name = `shop-${shop.name.slice(-8)}`;
    const out = await handleOnboard(
      {
        config: { owner: OWNER, controlRepo: control },
        store: db.store,
        forge,
        factory: { current: () => appliedConfig(control) },
        control: { paused: async () => false },
        clock: new FakeClock(new Date()),
        log: recordingLog(),
      },
      { repo: `https://github.com/${shop.owner}/${shop.name}`, name },
      { door: 'cli', owner: OWNER, actor: OWNER_ACTOR },
    );
    const item = (await db.store.getWorkItemByKey(out.key)) as WorkItem;
    expect(item.state).toBe('triaged');
    expect(item.route).toBe('onboard');
    expect(item.app).toBe(name);
    expect(await onboardRepo({ store: db.store }, item.requestTextId)).toEqual(shop);
    const brief = await db.store.getLatestBrief(item.id);
    expect(brief?.version).toBe(1);
    expect(brief?.status).toBe('draft');
    expect(brief?.body.route).toBe('onboard');
    expect(brief?.body.intent).toContain('2 files and 1 commits');
  });

  it('a merged Program run spawns triaged brief children with parent_id, once', async () => {
    const { run, item } = await programRun(db, forge, shop);
    const specs: SpecEntry[] = [1, 2, 3].map((n) => ({
      path: `specs/${item.key}/${n}-part.md`,
      title: `Part ${n}`,
      intent: `Do part ${n}.`,
      acceptance: [`part ${n} done`],
    }));
    const programs = createPrograms({
      store: db.store,
      forge,
      factory: { current: () => appliedConfig(control, { shop }) },
      clock: new FakeClock(new Date()),
      mask,
      specs: { specsOf: async () => specs },
    });
    const first = await programs.spawn(run.id);
    expect(first.keys).toHaveLength(3);
    const children = await Promise.all(first.keys.map((k) => db.store.getWorkItemByKey(k)));
    for (const [n, c] of children.entries()) {
      expect(c?.parentId).toBe(item.id);
      expect(c?.state).toBe('triaged');
      expect(c?.route).toBe('brief');
      expect(c?.app).toBe('shop');
      expect(c?.requesterId).toBe(OWNER.id);
      const b = await db.store.getLatestBrief(c?.id as string);
      expect(b?.body.title).toBe(`Part ${n + 1}`);
      expect(b?.status).toBe('draft');
    }
    const second = await programs.spawn(run.id);
    expect(second.keys).toEqual(first.keys);
    const log = await db.store.listLog({ runId: run.id });
    expect(log.filter((r) => r.event === 'program.spawned')).toHaveLength(1);
  });
});

/** A Program item accepted, its run with a merged pull request (the merge as a person would). */
async function programRun(db: TestDb, forge: FakeForge, repo: Repo): Promise<{ run: Run; item: WorkItem }> {
  const body: DraftBrief = {
    route: 'program',
    title: 'A program',
    intent: 'Split this into parts.',
    acceptance: ['the parts are specified'],
    questions: [],
  };
  const created = await db.store.createWorkItem({
    app: 'shop',
    requesterId: OWNER.id,
    requesterLogin: OWNER.login,
    maskedRequestText: 'a program',
    textExpiresAt: new Date(Date.now() + 30 * DAY),
    actor: OWNER_ACTOR,
  });
  const draft = await db.store.insertDraftBrief({
    workItemId: created.id,
    body,
    sha256: briefSha256(body as BriefBody),
    expiresAt: new Date(Date.now() + 14 * DAY),
    actor: 'service',
  });
  const base = await forge.defaultBranch(repo);
  const branch = `factory/${created.key}-r1`;
  const { run } = await db.store.acceptBrief({
    briefId: draft.id,
    version: draft.version,
    sha256: draft.sha256,
    acceptedBy: OWNER.id,
    at: new Date(),
    actor: OWNER_ACTOR,
    run: {
      workItemId: created.id,
      app: 'shop',
      lane: 'development',
      agent: 'core:implementer',
      route: 'seat',
      spendNote: 'seat, uncounted',
      isolationDelivered: 'poc-vm',
      egressDelivered: 'open',
      harnessType: 'claude-code',
      harnessVersion: '2.1.3',
      modelTier: 'tier/coding-mid',
      modelId: 'model-x',
      factoryCommit: base.sha,
      appCommit: base.sha,
      branch,
    },
  });
  const files = Object.fromEntries(
    [1, 2, 3].map((n) => [
      `specs/${created.key}/${n}-part.md`,
      `# Part ${n}\n\n## Goal\n\nDo part ${n}.\n\n## Acceptance criteria\n\n- part ${n} done\n`,
    ]),
  );
  await forge.pushAs(repo, branch, { authorId: forge.appId, files });
  const pr = await forge.openPrAs(repo, { branch, title: 'specs', authorId: forge.appId });
  forge.setBranchRules(repo, 'main', {
    requiresPR: false,
    approvals: 0,
    codeOwnerReview: false,
    appCanBypass: false,
    requiredChecks: [],
  });
  await forge.mergeByOwner(repo, pr.number, pr.headSha, 'merge');
  const withPr = await db.store.updateRun(run.id, { prNumber: pr.number });
  return { run: withPr, item: (await db.store.getWorkItem(created.id)) as WorkItem };
}
