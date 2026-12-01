// `Programs.spawn` (plan-v0.3 §3.2): children only for a merged Program pull request, from the
// step's validated fields (masked), once per run. Stub store; FakeForge for the pull request.
import { DraftBriefSchema, mask, type Run, type SpecEntry, type StoreQueries, type WorkItem } from '@asf/api';
import { FakeClock, FakeForge, fakeRepo } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Programs } from '../context.js';
import { appliedConfig, OWNER, recordingLog, run, workItem } from '../onboard/testing/fixtures.js';
import { childDrafts } from './children.js';
import { createPrograms, ProgramRefused, type ProgramSpecSource, textSpecSource } from './index.js';

type ChildInput = Parameters<StoreQueries['createChildItems']>[0];

function spec(n: number, over: Partial<SpecEntry> = {}): SpecEntry {
  return {
    path: `specs/ASF-7/${n}-part-${n}.md`,
    title: `Part ${n}`,
    intent: `Build part ${n} of the program.`,
    acceptance: [`part ${n} works`],
    ...over,
  };
}

describe('Programs.spawn', () => {
  let forge: FakeForge;
  const app = fakeRepo('owner');
  let parent: WorkItem;
  let current: Run;
  let items: WorkItem[];
  let calls: ChildInput[];
  let specs: unknown;
  let programs: Programs;
  let prNumber: number;

  beforeEach(async () => {
    forge = new FakeForge({ owner: OWNER });
    await forge.addRepo(app, { 'README.md': '# app\n' });
    await forge.pushAs(app, 'factory/ASF-7-r1', {
      authorId: forge.appId,
      files: { 'specs/ASF-7/1-part-1.md': '# one\n' },
    });
    prNumber = (await forge.openPrAs(app, { branch: 'factory/ASF-7-r1', title: 'specs', authorId: forge.appId }))
      .number;
    parent = workItem({ app: 'shop', route: 'program', state: 'in_review' });
    current = run({ state: 'waiting', waitKind: 'review', prNumber });
    items = [];
    calls = [];
    specs = [spec(1), spec(2), spec(3)];
    const source: ProgramSpecSource = { specsOf: async () => specs };
    programs = createPrograms({
      store: {
        getRun: async (id) => (id === current.id ? current : null),
        getWorkItem: async (id) => (id === parent.id ? parent : null),
        listWorkItems: async () => items,
        createChildItems: async (i) => {
          calls.push(i);
          const made = i.children.map((_, n) =>
            workItem({
              id: `00000000-0000-4000-8000-0000000001${n}0`,
              key: `ASF-${10 + n}`,
              state: 'triaged',
              route: 'brief',
              parentId: parent.id,
              requestTextId: null,
              createdAt: new Date(Date.UTC(2026, 11, 1, 9, n)),
            }),
          );
          items = [...made, ...items];
          return made;
        },
      },
      forge,
      factory: { current: () => appliedConfig(fakeRepo('owner'), { shop: app }) },
      clock: new FakeClock('2026-12-01T09:00:00Z'),
      mask,
      specs: source,
      log: recordingLog(),
    });
  });
  afterEach(() => forge.cleanup());

  async function merge(): Promise<void> {
    const pr = await forge.getPR(app, prNumber);
    forge.setBranchRules(app, 'main', { requiresPR: false, approvals: 0, codeOwnerReview: false, appCanBypass: false });
    await forge.merge(app, prNumber, pr.headSha, 'merge');
  }

  async function refused(check: string): Promise<void> {
    const err = await programs.spawn(current.id).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ProgramRefused);
    expect((err as ProgramRefused).check).toBe(check);
    expect(calls).toEqual([]);
  }

  it('creates one triaged brief child per spec, with parent_id, after the merge', async () => {
    await merge();
    const { keys } = await programs.spawn(current.id);
    expect(keys).toEqual(['ASF-10', 'ASF-11', 'ASF-12']);
    expect(calls).toHaveLength(1);
    const c = calls[0] as ChildInput;
    expect(c.parentRunId).toBe(current.id);
    expect(c.actor).toBe('service');
    expect(c.expiresAt.toISOString()).toBe('2026-12-15T09:00:00.000Z');
    expect(c.children.map((x) => x.body)).toEqual(
      [1, 2, 3].map((n) => ({
        route: 'brief',
        title: `Part ${n}`,
        intent: `Build part ${n} of the program.`,
        acceptance: [`part ${n} works`],
        questions: [],
      })),
    );
    for (const x of c.children) expect(DraftBriefSchema.parse(x.body)).toEqual(x.body);
  });

  it('is idempotent per run: a second call returns the same keys and writes nothing', async () => {
    await merge();
    const first = await programs.spawn(current.id);
    specs = null; // even with the stored list gone
    const second = await programs.spawn(current.id);
    expect(second.keys).toEqual(first.keys);
    expect(calls).toHaveLength(1);
  });

  it('refuses before the merge, and when the pull request cannot be read', async () => {
    await refused('not-merged');
    await forge.closePr(app, prNumber);
    await refused('not-merged');
    current = run({ state: 'waiting', prNumber: null });
    await refused('unreadable');
  });

  it('refuses a run whose item is not a Program', async () => {
    parent = workItem({ route: 'spec' });
    await merge();
    await refused('not-program');
  });

  it('refuses a missing, invalid or hidden-text spec list, creating nothing', async () => {
    await merge();
    specs = null;
    await refused('no-specs');
    specs = [1, 2, 3, 4, 5, 6].map((n) => spec(n));
    await refused('invalid-specs');
    specs = [{ ...spec(1), extra: true }];
    await refused('invalid-specs');
    specs = [spec(1, { title: 'Part ‮1' })];
    await refused('hidden-text');
  });

  it('masks every field from the step (a token never reaches a brief)', async () => {
    const token = `ghp_${'b'.repeat(36)}`;
    const r = childDrafts([spec(1, { intent: `use ${token} to deploy` })], mask);
    expect(r.ok && r.children[0]?.body.intent).toBe('use [github-token] to deploy');
  });
});

describe('textSpecSource', () => {
  it('reads the stored JSON, and null for no row, an expired row or bad JSON', async () => {
    const texts: Record<string, string> = { a: JSON.stringify([spec(1)]), b: '{not json' };
    const store = { getText: async (id: string) => texts[id] ?? null };
    const r = run();
    await expect(textSpecSource(store, () => 'a').specsOf(r)).resolves.toEqual([spec(1)]);
    await expect(textSpecSource(store, () => 'b').specsOf(r)).resolves.toBeNull();
    await expect(textSpecSource(store, () => 'gone').specsOf(r)).resolves.toBeNull();
    await expect(textSpecSource(store, () => null).specsOf(r)).resolves.toBeNull();
  });
});
