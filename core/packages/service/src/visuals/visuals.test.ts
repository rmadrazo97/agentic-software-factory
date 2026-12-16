// AU-19: what happens to a step's visuals. Pure checks first (each visual on its own, before and
// after masking; a bad list drops all); then, on the real store, a triage step offered the visual
// pack drafts its brief and stores the visuals that pass, an unoffered step's `visuals` field still
// fails the item as before (X-1), stored visuals expire with run text, and the API reads them only
// while the pack is pinned.
import { ApiError, type DraftBrief, type EffectiveConfig, type Repo, type VisualStore } from '@asf/api';
import { FakeForge, fakeRepo } from '@asf/seams/fakes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { intakeModule } from '../intake/index.js';
import {
  caller,
  clockOnDbDay,
  effectiveConfig,
  freshDatabase,
  hasDatabase,
  makeCtx,
  RecordingHttp,
  type TestCtx,
  type TestDb,
} from '../intake/testing/harness.js';
import { triageNext } from '../intake/triage.js';
import { checkVisuals, itemVisuals, recordVisuals } from './index.js';

const FLOW = 'flowchart LR\n  A["Opens the invoice"] --> B["Pays"]';
const MOCK = '<!doctype html><html><head><style>body{color:#111}</style></head><body><p>Mock</p></body></html>';
const SECRET = 'sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const PIN = {
  alias: 'visual' as const,
  git: 'https://github.com/asf-packs/visual',
  ref: 'v0.1.0',
  commit: 'e'.repeat(40),
  contentHash: `sha256:${'f'.repeat(64)}`,
};
const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'Pay now on invoices',
  intent: 'An unpaid invoice shows a Pay now button.',
  acceptance: ['An unpaid invoice shows Pay now'],
  questions: [],
};
const identity = (s: string) => s;

describe('checkVisuals (pure)', () => {
  it('keeps the visuals that pass, drops each one that breaks a rule, by its rule code', () => {
    const r = checkVisuals(
      [
        { kind: 'mermaid', name: 'flow', body: FLOW },
        { kind: 'html', name: 'mock', body: '<p onclick="x()">Pay</p>' },
        { kind: 'mermaid', name: 'flow', body: FLOW },
      ],
      identity,
    );
    expect(r.kept.map((v) => v.name)).toEqual(['flow']);
    expect(r.dropped).toEqual([
      { name: 'mock', rule: 'html-handler' },
      { name: 'flow', rule: 'duplicate-name' },
    ]);
  });

  it('a list of the wrong shape drops everything', () => {
    expect(checkVisuals('flowchart LR', identity)).toEqual({ kept: [], dropped: [{ name: '(list)', rule: 'shape' }] });
    const four = Array.from({ length: 4 }, (_, i) => ({ kind: 'mermaid', name: `f${i}`, body: FLOW }));
    expect(checkVisuals(four, identity).kept).toEqual([]);
    expect(checkVisuals(null, identity)).toEqual({ kept: [], dropped: [] });
  });

  it('masks each body and checks it again after masking', () => {
    const r = checkVisuals([{ kind: 'mermaid', name: 'flow', body: `${FLOW}\n  C["${SECRET}"]` }], (s) =>
      s.replace(SECRET, '[masked]'),
    );
    expect(r.kept[0]?.body).toContain('[masked]');
    expect(r.kept[0]?.body).not.toContain(SECRET);
    // A mask that would turn a body into something refused drops it.
    const bad = checkVisuals([{ kind: 'mermaid', name: 'flow', body: FLOW }], () => 'not a diagram');
    expect(bad).toEqual({ kept: [], dropped: [{ name: 'flow', rule: 'mermaid-type' }] });
  });

  it('with no store, nothing is stored and it says so; it never throws', async () => {
    const lines: string[] = [];
    const log = { info() {}, warn: (e: string) => lines.push(e), error: (e: string) => lines.push(e) };
    const ctx = { mask: identity, clock: { now: () => new Date() }, log } as unknown as Parameters<
      typeof recordVisuals
    >[0];
    const raw = [{ kind: 'mermaid', name: 'flow', body: FLOW }];
    const item = { id: 'x', key: 'ASF-1' };
    expect(await recordVisuals(ctx, { item, stepId: null, stepKind: 'triage', raw })).toBe(0);
    expect(lines).toEqual(['visual.unstored']);
    const failing: VisualStore = {
      put: async () => {
        throw new Error('db down');
      },
      list: async () => [],
    };
    expect(await recordVisuals({ ...ctx, visuals: failing }, { item, stepId: null, stepKind: 'triage', raw })).toBe(0);
    expect(lines).toContain('visual.store_failed');
  });
});

describe('itemVisuals: hidden like the brief', () => {
  const view = (
    over: { pinned: boolean; origin?: 'agent'; requesterId?: number | null; private?: boolean },
    door: 'cli' | 'slack' | 'console' = 'slack',
  ) =>
    itemVisuals(
      {
        factory: { current: () => (over.pinned ? { addOnPacks: { visual: PIN } } : {}) },
        store: {
          getWorkItemByKey: async () => ({
            id: 'i',
            key: 'ASF-7',
            origin: over.origin ?? 'person',
            requesterId: over.requesterId ?? 1,
            raise: over.origin ? { private: over.private ?? false } : null,
          }),
        },
        visuals: {
          put: async () => undefined,
          list: async () => [
            { name: 'flow', kind: 'mermaid', stepKind: 'triage', bytes: 10, createdAt: 'x', body: FLOW },
          ],
        },
      } as unknown as Parameters<typeof itemVisuals>[0],
      'ASF-7',
      door,
    );

  it('not pinned: not found, as on a default install', async () => {
    await expect(view({ pinned: false })).rejects.toThrow(ApiError);
  });

  it('a person’s item: shown on every door', async () => {
    expect((await view({ pinned: true })).visuals).toHaveLength(1);
  });

  it('a private agent item: never on the Slack door', async () => {
    expect((await view({ pinned: true, origin: 'agent', private: true })).visuals).toEqual([]);
  });

  // The console door (2026-12-16): an owner's door, as `status` (`agentBriefs`): the CLI and the console.
  it('a private agent item: shown on the CLI and the console, as the brief is', async () => {
    for (const door of ['cli', 'console'] as const) {
      expect((await view({ pinned: true, origin: 'agent', private: true }, door)).visuals, door).toHaveLength(1);
    }
  });

  // AU-20 review M1: the explain record is served by AU-20's routes alone (code at Build only), so
  // the visuals list, and the raw route that reads it, never hold it.
  it('never the explain record', async () => {
    const v = await itemVisuals(
      {
        factory: { current: () => ({ addOnPacks: { visual: PIN } }) },
        store: {
          getWorkItemByKey: async () => ({ id: 'i', key: 'ASF-7', origin: 'person', requesterId: 1, raise: null }),
        },
        visuals: {
          put: async () => undefined,
          list: async () => [
            { name: 'explain', kind: 'explain', stepKind: 'verify', bytes: 2, createdAt: 'x', body: '{}' },
            { name: 'explain', kind: 'mermaid', stepKind: 'triage', bytes: 10, createdAt: 'x', body: FLOW },
            { name: 'flow', kind: 'mermaid', stepKind: 'triage', bytes: 10, createdAt: 'x', body: FLOW },
          ],
        },
      } as unknown as Parameters<typeof itemVisuals>[0],
      'ASF-7',
      'cli',
    );
    expect(v.visuals.map((x) => x.name)).toEqual(['flow']);
  });
});

// AU-20 review L3: `explain` is the explainer's name; an agent's visual of that name would replace it.
describe('checkVisuals: the reserved name', () => {
  it('a visual named `explain` is dropped (reserved-name), whatever its kind', () => {
    const r = checkVisuals(
      [
        { kind: 'mermaid', name: 'explain', body: FLOW },
        { kind: 'html', name: 'flow', body: MOCK },
      ],
      identity,
    );
    expect(r.kept.map((v) => v.name)).toEqual(['flow']);
    expect(r.dropped).toEqual([{ name: 'explain', rule: 'reserved-name' }]);
  });
});

describe.skipIf(!hasDatabase)('triage with visuals, on the store', () => {
  let db: TestDb;
  let forge: FakeForge;
  let repo: Repo;
  let t: TestCtx;
  let http: RecordingHttp;
  let config: EffectiveConfig;

  beforeAll(async () => {
    db = await freshDatabase('visual');
    forge = new FakeForge();
    repo = fakeRepo();
    await forge.addRepo(repo, { 'README.md': '# app\n' });
    config = effectiveConfig({ 'my-app': repo });
    // On the database's day: the request text triage reads back lives 30 days by Postgres `now()`.
    t = makeCtx({ store: db.store, forge, config, controlRepo: repo, clock: clockOnDbDay() });
    (t.ctx as { visuals?: VisualStore }).visuals = (db.store as unknown as { visuals: VisualStore }).visuals;
    http = new RecordingHttp();
    intakeModule.register(t.ctx, http);
  }, 60_000);
  afterAll(async () => {
    await db?.drop();
    await forge?.cleanup();
  });

  const request = async () =>
    (await http.call('request', { app: 'my-app', text: 'Add Pay now to invoices' }, caller('cli'))) as {
      key: string;
    };

  it('offered: the brief is drafted and the passing visuals are stored, masked', async () => {
    const { key } = await request();
    // The stub executor writes no step row; the visual names a real one (an ended step of another item).
    const other = await db.store.getWorkItemByKey((await request()).key);
    const step = await db.store.startStep({
      runId: null,
      workItemId: other?.id ?? '',
      kind: 'triage',
      mcpTokenHash: null,
      actor: 'service',
    });
    await db.store.moveItem(other?.id ?? '', { from: 'created', to: 'cancelled', reason: 'killed', actor: 'service' });
    t.steps.push({
      stepId: step.id,
      visualsOffered: true,
      result: {
        ok: true,
        turns: 1,
        permissionDenials: 0,
        structured: {
          ...BRIEF,
          visuals: [
            { kind: 'mermaid', name: 'flow', body: `${FLOW}\n  C["${SECRET}"]` },
            { kind: 'html', name: 'mock', body: MOCK },
            { kind: 'html', name: 'bad', body: '<script>alert(1)</script>' },
          ],
        },
      },
    });
    expect(await triageNext(t.ctx)).toBe(key);
    const item = await db.store.getWorkItemByKey(key);
    expect(item?.state).toBe('triaged');
    expect((await db.store.getLatestBrief(item?.id ?? ''))?.body).toEqual(BRIEF);
    t.state.config = { ...config, addOnPacks: { visual: PIN } };
    const view = await itemVisuals(t.ctx, key, 'cli');
    expect(view.visuals.map((v) => [v.name, v.kind, v.stepKind])).toEqual([
      ['flow', 'mermaid', 'triage'],
      ['mock', 'html', 'triage'],
    ]);
    expect(view.visuals[0]?.body).not.toContain(SECRET);
    expect(t.log.lines.join('\n')).toContain('"rule":"html-script"');

    // Expiring with the other run text: past the expiry, the text and the row are gone.
    await db.store.deleteExpiredTexts(new Date(Date.now() + 31 * 24 * 3_600_000));
    expect((await itemVisuals(t.ctx, key, 'cli')).visuals).toEqual([]);
    t.state.config = config;
  });

  it('not offered: a `visuals` field fails the item as any extra field does today (X-1)', async () => {
    const { key } = await request();
    t.steps.push({
      result: {
        ok: true,
        turns: 1,
        permissionDenials: 0,
        structured: { ...BRIEF, visuals: [{ kind: 'mermaid', name: 'flow', body: FLOW }] },
      },
    });
    expect(await triageNext(t.ctx)).toBe(key);
    const item = await db.store.getWorkItemByKey(key);
    expect([item?.state, item?.reason]).toEqual(['failed', 'harness']);
  });

  // AU-20 review L3: the store keeps the name `explain` for the explainer, both ways, and the
  // explainer is outside the per-item cap (it neither counts against it nor is evicted by it).
  it('the name `explain` is the explainer’s alone; the explainer is outside the per-item cap', async () => {
    const { key } = await request();
    const id = (await db.store.getWorkItemByKey(key))?.id ?? '';
    const visuals = (db.store as unknown as { visuals: VisualStore }).visuals;
    const expiresAt = new Date(Date.now() + 24 * 3_600_000);
    const EXPLAIN_BODY = '{"version":1}';
    const put = (name: string, kind: 'mermaid' | 'explain') =>
      visuals.put({
        workItemId: id,
        stepId: null,
        stepKind: 'triage',
        visual: { kind, name, body: kind === 'explain' ? EXPLAIN_BODY : FLOW },
        expiresAt,
      });
    await expect(put('explain', 'mermaid')).rejects.toThrow(/reserved/);
    await expect(put('design', 'explain')).rejects.toThrow(/reserved/);
    await put('explain', 'explain');
    for (const n of ['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7']) await put(n, 'mermaid');
    const names = async () => (await visuals.list(id)).map((v) => `${v.name}:${v.kind}`);
    expect(await names()).toEqual([
      'explain:explain',
      'v2:mermaid',
      'v3:mermaid',
      'v4:mermaid',
      'v5:mermaid',
      'v6:mermaid',
      'v7:mermaid',
    ]);
    // Replacing the explainer evicts no visual; the six visuals stay, the explainer is unchanged by them.
    await put('explain', 'explain');
    expect(await names()).toHaveLength(7);
    expect((await visuals.list(id)).find((v) => v.name === 'explain')?.body).toBe(EXPLAIN_BODY);
    // AU-19's list never holds it (AU-20's routes serve it).
    t.state.config = { ...config, addOnPacks: { visual: PIN } };
    expect((await itemVisuals(t.ctx, key, 'cli')).visuals.map((v) => v.name)).toEqual([
      'v2',
      'v3',
      'v4',
      'v5',
      'v6',
      'v7',
    ]);
    t.state.config = config;
    // Out of the triage queue, so the next case triages its own item.
    await db.store.moveItem(id, { from: 'created', to: 'cancelled', reason: 'killed', actor: 'service' });
  });

  it('offered, a bad visual never fails the brief', async () => {
    const { key } = await request();
    t.steps.push({
      visualsOffered: true,
      result: { ok: true, turns: 1, permissionDenials: 0, structured: { ...BRIEF, visuals: 'not a list' } },
    });
    expect(await triageNext(t.ctx)).toBe(key);
    expect((await db.store.getWorkItemByKey(key))?.state).toBe('triaged');
  });
});
