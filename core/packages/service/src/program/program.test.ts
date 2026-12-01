// `Programs.spawn` (plan-v0.3 §3.2): children only for a merged Program pull request, from the
// merged spec files (security review m1, fix round), masked, once per run. Stub store; FakeForge
// for the pull request and the merged tree.
import { DraftBriefSchema, mask, type Run, type SpecEntry, type StoreQueries, type WorkItem } from '@asf/api';
import { FakeClock, FakeForge, fakeRepo } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Programs } from '../context.js';
import { appliedConfig, OWNER, recordingLog, run, workItem } from '../onboard/testing/fixtures.js';
import { childDrafts, parseSpecFile } from './children.js';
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

/** A spec file in the `core:spec` layout. */
function specFile(e: Pick<SpecEntry, 'title' | 'intent' | 'acceptance'>): string {
  return [
    `# ${e.title}`,
    '',
    '## Goal',
    '',
    e.intent,
    '',
    '## Today',
    '',
    'The app has no such part (src/a.ts).',
    '',
    '## Acceptance criteria',
    '',
    ...e.acceptance.map((a) => `- ${a}`),
    '',
    '## Tests',
    '',
    '- a unit test per criterion',
    '',
  ].join('\n');
}

function files(entries: SpecEntry[]): Record<string, string> {
  return Object.fromEntries(entries.map((e) => [e.path, specFile(e)]));
}

describe('Programs.spawn', () => {
  let forge: FakeForge;
  const app = fakeRepo('owner');
  let parent: WorkItem;
  let current: Run;
  let items: WorkItem[];
  let calls: ChildInput[];
  /** What the step reported (stored): never what children are made from. */
  let stored: unknown;
  let programs: Programs;
  let prNumber: number;

  async function openProgramPr(branchFiles: Record<string, string>): Promise<void> {
    await forge.pushAs(app, 'factory/ASF-7-r1', { authorId: forge.appId, files: branchFiles });
    prNumber = (await forge.openPrAs(app, { branch: 'factory/ASF-7-r1', title: 'specs', authorId: forge.appId }))
      .number;
    current = run({ state: 'waiting', waitKind: 'review', prNumber });
  }

  beforeEach(async () => {
    forge = new FakeForge({ owner: OWNER });
    await forge.addRepo(app, { 'README.md': '# app\n' });
    parent = workItem({ app: 'shop', route: 'program', state: 'in_review' });
    items = [];
    calls = [];
    stored = [spec(1), spec(2), spec(3)];
    await openProgramPr(files([spec(1), spec(2), spec(3)]));
    const source: ProgramSpecSource = { specsOf: async () => stored };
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

  /** Merges the pull request (the service's way); returns the squash commit. */
  async function merge(): Promise<string> {
    const pr = await forge.getPR(app, prNumber);
    forge.setBranchRules(app, 'main', {
      requiresPR: false,
      approvals: 0,
      codeOwnerReview: false,
      appCanBypass: false,
      requiredChecks: [],
    });
    return (await forge.mergeByOwner(app, prNumber, pr.headSha, 'merge')).sha;
  }

  async function refused(check: string, permanent: boolean, mergeSha?: string): Promise<void> {
    const err = await programs.spawn(current.id, mergeSha).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ProgramRefused);
    expect((err as ProgramRefused).check).toBe(check);
    expect((err as ProgramRefused).permanent).toBe(permanent);
    expect(calls).toEqual([]);
  }

  it('creates one triaged brief child per merged spec file, with parent_id, after the merge', async () => {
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

  it('m1: the children say what was merged, not what the step reported', async () => {
    // The step reported one thing; the files the owner reviewed and merged say another.
    stored = [spec(1, { intent: 'Reported intent.', acceptance: ['reported criterion'] })];
    await forge.pushAs(app, 'factory/ASF-7-r1', {
      authorId: forge.appId,
      files: { 'specs/ASF-7/2-part-2.md': specFile(spec(2, { intent: 'Merged intent of part two.' })) },
    });
    const sha = await merge();
    await programs.spawn(current.id, sha);
    const bodies = (calls[0] as ChildInput).children.map((x) => x.body);
    expect(bodies.map((b) => b.intent)).toEqual([
      'Build part 1 of the program.',
      'Merged intent of part two.',
      'Build part 3 of the program.',
    ]);
    expect(JSON.stringify(bodies)).not.toContain('Reported');
  });

  it('m1: reads at the merge commit, not a later protected head', async () => {
    const sha = await merge();
    // A later commit on the default branch rewrites a spec file: the merge commit still decides.
    await forge.pushAs(app, 'main', {
      authorId: OWNER.id,
      files: { 'specs/ASF-7/1-part-1.md': specFile(spec(1, { title: 'Rewritten later' })) },
    });
    await programs.spawn(current.id, sha);
    expect((calls[0] as ChildInput).children[0]?.body.title).toBe('Part 1');
  });

  it('is idempotent per run: a second call returns the same keys and writes nothing', async () => {
    await merge();
    const first = await programs.spawn(current.id);
    stored = null;
    const second = await programs.spawn(current.id);
    expect(second.keys).toEqual(first.keys);
    expect(calls).toHaveLength(1);
  });

  it('refuses before the merge, and when the pull request cannot be read (not permanent)', async () => {
    await refused('not-merged', false);
    await forge.closePr(app, prNumber);
    await refused('not-merged', false);
    current = run({ state: 'waiting', prNumber: null });
    await refused('unreadable', false);
  });

  it('refuses a run whose item is not a Program', async () => {
    parent = workItem({ route: 'spec' });
    await merge();
    await refused('not-program', false);
  });

  it('M4: missing, misnumbered, unreadable-layout or hidden-text files refuse permanently, creating nothing', async () => {
    const sha = await merge();
    // No such folder at the merge commit.
    parent = workItem({ app: 'shop', route: 'program', state: 'in_review', key: 'ASF-8' });
    await refused('no-specs', true, sha);
    parent = workItem({ app: 'shop', route: 'program', state: 'in_review' });

    const at = async (extra: Record<string, string>): Promise<string> =>
      forge.pushAs(app, 'main', { authorId: OWNER.id, files: extra });
    // A gap in the numbering.
    await refused('invalid-specs', true, await at({ 'specs/ASF-7/5-part-5.md': specFile(spec(5)) }));
  });

  it('M4: a file without its criteria, and a title with hidden text, refuse permanently', async () => {
    await merge();
    await forge.pushAs(app, 'main', {
      authorId: OWNER.id,
      files: { 'specs/ASF-7/2-part-2.md': '# Part 2\n\n## Goal\n\nNo criteria here.\n' },
    });
    await refused('invalid-specs', true);
    await forge.pushAs(app, 'main', {
      authorId: OWNER.id,
      files: { 'specs/ASF-7/2-part-2.md': specFile(spec(2, { title: 'Part \u202e2' })) },
    });
    await refused('hidden-text', true);
  });

  it('masks every field (a token never reaches a brief)', async () => {
    const token = `ghp_${'b'.repeat(36)}`;
    const r = childDrafts([spec(1, { intent: `use ${token} to deploy` })], mask);
    expect(r.ok && r.children[0]?.body.intent).toBe('use [github-token] to deploy');
  });
});

describe('parseSpecFile', () => {
  it('reads headings, bold labels and numbered sections; one criterion per list item', () => {
    expect(
      parseSpecFile(
        [
          '# Export as JSON',
          '',
          '**Goal**: People who script the export',
          'need machine-readable output.',
          '',
          '**Change**',
          'A --json flag.',
          '',
          '## 7. Acceptance criteria',
          '',
          '1. `export --json` prints JSON.',
          '2. [ ] Without the flag, the table is unchanged.',
          '',
          '## Tests',
          '- covered',
        ].join('\r\n'),
      ),
    ).toEqual({
      title: 'Export as JSON',
      intent: 'People who script the export need machine-readable output.',
      acceptance: ['`export --json` prints JSON.', 'Without the flag, the table is unchanged.'],
    });
  });

  it('takes plain lines as criteria when there is no list, and ignores fenced headings', () => {
    const text = [
      '# T',
      '## Goal',
      'Do it.',
      '```',
      '## Acceptance criteria',
      '- fake',
      '```',
      '## Acceptance',
      'It works.',
    ];
    expect(parseSpecFile(text.join('\n'))).toEqual({
      title: 'T',
      intent: 'Do it. ``` ## Acceptance criteria - fake ```',
      acceptance: ['It works.'],
    });
  });

  it('is null without a title, a goal or criteria', () => {
    expect(parseSpecFile('## Goal\nx\n## Acceptance criteria\n- y\n')).toBeNull();
    expect(parseSpecFile('# T\n## Acceptance criteria\n- y\n')).toBeNull();
    expect(parseSpecFile('# T\n## Goal\nx\n')).toBeNull();
    expect(parseSpecFile('# T\n## Goal\n\n## Acceptance criteria\n- y\n')).toBeNull();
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
