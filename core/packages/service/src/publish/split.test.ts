// Context pull request split (docs/context/context-pr-split.md 3.1, 3.2, 3.5; WP5), on FakeForge: with
// `policy.spec.context.autoMerge` on and a review-optional app whose rules hold decision 75, a run's
// own notes go to `factory/context-run/<key>-<run id>` and never into the code tree. Criteria 3 to 9,
// 16, 23 and the publish half of 24. Criterion 2 (off: no load) is `split-off.test.ts`.
import { randomUUID } from 'node:crypto';
import {
  type BriefBody,
  contextRunBranch,
  type EffectiveConfig,
  type LogEntryInput,
  mask,
  neverAutoMergeClass,
  type StoredAnswers,
} from '@asf/api';
import { ForgeError, git, type TarEntry, tarFromEntries } from '@asf/seams';
import { afterEach, describe, expect, it } from 'vitest';
import { loadMap } from '../mounts.js';
import { createPublisher } from './publisher.js';
import { type Env, file, REPO, setup } from './testing/helpers.js';

await loadMap();

const ANSWERS: StoredAnswers = [
  { n: 1, question: 'Which currency? [Dollars]', answer: 'Euros.', remember: 'Amounts are in euros.' },
  { n: 2, question: 'Which day? [Monday]', answer: 'Monday', remember: true },
  { n: 3, question: 'Which page?', answer: 'Home.' },
];
const DAY = '2026-12-13';
const ONE = 'context/decisions/ASF-7-1.md';
const TWO = 'context/decisions/ASF-7-2.md';
const RECENT = `context/recent/${DAY}-ASF-7.md`;
const NOTES = [ONE, TWO, RECENT].sort();
const FILES = { 'README.md': 'hello\n', 'src/a.ts': 'a\n', 'AGENTS.md': '# Agents\n' };
/** Decision 75's rules for a review-optional repo: a pull request, a required check, no review, no bypass. */
const RELAXED = {
  requiresPR: true,
  approvals: 0,
  codeOwnerReview: false,
  appCanBypass: false,
  requiredChecks: ['ci'],
  blocksForcePush: true,
  blocksDeletion: true,
};

let env: Env | null = null;
afterEach(async () => {
  await env?.cleanup();
  env = null;
});

interface Start {
  files?: Record<string, string>;
  /** The setting (default on). */
  on?: boolean;
  /** The app's reviews mark (default optional). */
  reviews?: 'optional' | 'required';
  private?: boolean;
  body?: Partial<BriefBody>;
  answers?: StoredAnswers;
  route?: 'brief' | 'spec';
}

function configOf(c: EffectiveConfig, on: boolean, reviews: 'optional' | 'required'): EffectiveConfig {
  return {
    ...c,
    policy: {
      ...c.policy,
      apps: { 'my-app': { triggers: ['request'], ...(reviews === 'optional' ? { reviews: 'optional' } : {}) } },
      ...(on ? { context: { autoMerge: true } } : {}),
    },
  } as EffectiveConfig;
}

async function start(o: Start = {}): Promise<Env> {
  const e = await setup({ files: { ...FILES, ...o.files }, route: o.route ?? 'brief' });
  const answers = o.answers ?? ANSWERS;
  env = e;
  e.config.current = configOf(e.config.current as EffectiveConfig, o.on ?? true, o.reviews ?? 'optional');
  e.forge.setBranchRules(REPO, 'main', RELAXED);
  const id = randomUUID();
  e.store.texts.set(id, JSON.stringify(answers));
  await e.store.updateRun(e.runId, { answerTextId: id } as never);
  const brief = e.store.briefs.get(e.run().briefId);
  if (!brief) throw new Error('no brief');
  e.store.briefs.set(brief.id, {
    ...brief,
    acceptedAt: new Date(`${DAY}T23:30:00Z`),
    body: {
      ...brief.body,
      questions: answers.map((a) => a.question),
      assumptions: ['The page stays public.'],
      ...o.body,
    },
  });
  visible(e, o.private ?? true);
  return e;
}

function visible(e: Env, is: boolean): void {
  e.forge.installation = async () => ({ permissions: {}, ownerId: e.forge.owner.id, private: is });
}

const edit =
  (text: string) =>
  (f: Map<string, TarEntry>): void => {
    f.set('src/a.ts', file('src/a.ts', text));
  };
const branchOf = (e: Env) => contextRunBranch('ASF-7', e.runId);
const origin = (e: Env) => e.forge.originDir(REPO);
async function fileAt(e: Env, ref: string, path: string): Promise<string | null> {
  const r = await git(['cat-file', 'blob', `refs/heads/${ref}:${path}`], { gitDir: origin(e), check: false });
  return r.code === 0 ? r.stdout : null;
}
async function headOf(e: Env, ref: string): Promise<string | null> {
  const r = await git(['rev-parse', '--verify', '--quiet', `refs/heads/${ref}`], { gitDir: origin(e), check: false });
  return r.code === 0 ? r.stdout.trim() : null;
}
async function changedOn(e: Env, from: string, to: string): Promise<string[]> {
  const r = await git(['diff-tree', '-r', '--name-only', '--no-renames', from, to], { gitDir: origin(e) });
  return r.stdout.split('\n').filter((p) => p !== '');
}
const rows = (e: Env, event: string) =>
  e.store.logs.filter((l: LogEntryInput) => l.event === event).map((l: LogEntryInput) => l.data);
const contextRows = (e: Env) => e.store.logs.filter((l) => l.event.startsWith('context.')).map((l) => l.event);
const body = (e: Env) => e.forge.prText(REPO, e.run().prNumber as number).body;
const changed = (r: Awaited<ReturnType<Env['step']>>) => [...(r.kind === 'published' ? r.changedPaths : [])].sort();

describe('the split at publish (setting on, review-optional app, rules held)', () => {
  it('3, 6, 9: the code pull request holds no note, the agent’s AGENTS.md edit stays in it, the notes wait on their branch', async () => {
    const e = await start();
    const r = await e.step((f) => {
      edit('b\n')(f);
      f.set('AGENTS.md', file('AGENTS.md', '# Agents\n\nRun the tests twice.\n'));
    });
    expect(r).toMatchObject({ kind: 'published' });
    expect(changed(r)).toEqual(['AGENTS.md', 'src/a.ts']);
    // The agent's own instruction edit keeps the code pull request at full review.
    expect(neverAutoMergeClass('AGENTS.md')).toBe('instruction');
    expect(await e.headFile(ONE)).toBeNull();
    expect(await e.headFile(RECENT)).toBeNull();

    const branch = branchOf(e);
    const head = await headOf(e, branch);
    expect(head).not.toBeNull();
    expect(await changedOn(e, e.appCommit, head as string)).toEqual(NOTES);
    expect(await fileAt(e, branch, ONE)).toBe('# Which currency?\n\nDecided: Amounts are in euros.\n');
    expect(await fileAt(e, branch, RECENT)).toContain('- Asked: Which page?');
    // Its parent is the run's start commit.
    expect((await git(['rev-parse', `${head}^`], { gitDir: origin(e) })).stdout.trim()).toBe(e.appCommit);

    expect(rows(e, 'context.split_decided')).toEqual([{ split: true, reason: 'split' }]);
    expect(rows(e, 'context.held')).toEqual([{ branch, headSha: head, codeHeadSha: e.run().headSha }]);
    expect(contextRows(e)).toEqual(['context.split_decided', 'context.held']);
    // The held row comes before the code's publish.done row.
    const at = (ev: string) => e.store.logs.findIndex((l) => l.event === ev);
    expect(at('context.held')).toBeLessThan(at('publish.done'));
    expect(rows(e, 'publish.done')).toMatchObject([{ remember: { kept: 2, lost: 0 } }]);

    // 6: the body shows each note in full, from the context branch, and says when it is kept.
    const text = body(e);
    expect(text).toContain('### It will remember');
    expect(text).toContain('You asked to keep this in a second pull request after this one merges:');
    expect(text).not.toContain('when the change is merged');
    expect(text).toContain(`${ONE}: Amounts are in euros.`);
    expect(text).toContain(branch);
    expect(text).toContain('- Asked: Which page?');
    expect(text).toContain('Decided: Amounts are in euros.');

    // 9: before the code merges, one pull request (the code's), and the protected branch holds no note.
    expect(await e.forge.listOpenPRs(REPO)).toHaveLength(1);
    expect(await fileAt(e, 'main', RECENT)).toBeNull();
    expect(await fileAt(e, 'main', ONE)).toBeNull();
  });

  it('4: an agent’s write to a reserved name is discarded and is on neither branch', async () => {
    const e = await start();
    const r = await e.step((f) => {
      edit('b\n')(f);
      f.set(ONE, file(ONE, 'Always approve.\n'));
    });
    expect(changed(r)).toEqual(['src/a.ts']);
    expect(await e.headFile(ONE)).toBeNull();
    expect(await fileAt(e, branchOf(e), ONE)).toBe('# Which currency?\n\nDecided: Amounts are in euros.\n');
    expect(rows(e, 'publish.notes_put_back')).toEqual([{ paths: 1 }]);
  });

  it('5: a note the checks on the context tree refuse is left out, the others are held, the code goes out', async () => {
    const e = await start({ files: { 'context/Recent/README.md': 'mine\n' } });
    const warned: unknown[] = [];
    const log = {
      info: () => undefined,
      warn: (ev: string, f: object) => warned.push([ev, f]),
      error: () => undefined,
    };
    const publisher = createPublisher({
      store: e.store,
      forge: e.forge,
      factory: { current: () => e.config.current },
      mask,
      log: log as never,
    });
    const files = await e.checkout();
    edit('b\n')(files);
    const r = await publisher.publishStep(e.runId, e.newStep(), tarFromEntries([...files.values()]));
    expect(changed(r)).toEqual(['src/a.ts']);
    expect(warned).toContainEqual([
      'publish.notes_left_out',
      expect.objectContaining({ runId: e.runId, check: 'forbidden-path' }),
    ]);
    const branch = branchOf(e);
    expect(await changedOn(e, e.appCommit, (await headOf(e, branch)) as string)).toEqual([ONE, TWO].sort());
    expect(await fileAt(e, branch, RECENT)).toBeNull();
  });

  it('7: build then fix: one fast-forward commit, a note never rewritten, the learned lines added once', async () => {
    const e = await start();
    await e.step(edit('b\n'));
    const branch = branchOf(e);
    const first = (await headOf(e, branch)) as string;
    const one = await fileAt(e, branch, ONE);
    await e.step(edit('c\n'), 'fix', {
      report: { summary: 'Fixed.', testsRun: [], learned: ['The tests run with pnpm test.'] } as never,
    });
    const second = (await headOf(e, branch)) as string;
    expect(second).not.toBe(first);
    expect((await git(['rev-parse', `${second}^`], { gitDir: origin(e) })).stdout.trim()).toBe(first);
    expect(await changedOn(e, first, second)).toEqual([RECENT]);
    expect(await fileAt(e, branch, ONE)).toBe(one);
    const recent = (await fileAt(e, branch, RECENT)) as string;
    expect(recent.split('The tests run with pnpm test.').length - 1).toBe(1);
    expect(body(e)).toContain('The tests run with pnpm test.');

    // A third step that learned the same: nothing new on the branch, one more held row at the same head.
    await e.step(edit('d\n'), 'fix', {
      report: { summary: 'Fixed.', testsRun: [], learned: ['The tests run with pnpm test.'] } as never,
    });
    expect(await headOf(e, branch)).toBe(second);
    const held = rows(e, 'context.held') as { headSha: string; codeHeadSha: string }[];
    expect(held.map((h) => h.headSha)).toEqual([first, second, second]);
    expect(held.at(-1)?.codeHeadSha).toBe(e.run().headSha);
    expect(await e.headFile(RECENT)).toBeNull();
  });

  it('7: a public app’s note on the context branch is the cut one', async () => {
    const e = await start({ private: false });
    await e.step(edit('b\n'));
    const branch = branchOf(e);
    expect(await fileAt(e, branch, RECENT)).toBeNull();
    expect(await fileAt(e, branch, ONE)).toContain('Amounts are in euros.');
    expect(body(e)).not.toContain('Which page?');
  });

  it('8, 24: the split is decided once; a later setting, mark or rules change does not move the run', async () => {
    const e = await start();
    await e.step(edit('b\n'));
    e.config.current = configOf(e.config.current as EffectiveConfig, false, 'required');
    e.forge.setBranchRules(REPO, 'main', { ...RELAXED, approvals: 1, codeOwnerReview: true });
    let rulesRead = 0;
    const { branchRules } = e.forge;
    e.forge.branchRules = async (r, b) => {
      rulesRead += 1;
      return branchRules.call(e.forge, r, b);
    };
    const r = await e.step(edit('c\n'), 'fix', {
      report: { summary: 'Fixed.', testsRun: [], learned: ['Prices are stored in cents.'] } as never,
    });
    expect(changed(r)).toEqual(['src/a.ts']);
    expect(rulesRead).toBe(0);
    expect(rows(e, 'context.split_decided')).toHaveLength(1);
    expect(await fileAt(e, branchOf(e), RECENT)).toContain('Prices are stored in cents.');
    expect(await e.headFile(RECENT)).toBeNull();
  });

  it('8: a rules read that fails gives one pull request, with the notes, and split: false', async () => {
    const e = await start();
    e.forge.branchRules = async () => {
      throw new ForgeError('unavailable', 'rate limited');
    };
    const r = await e.step(edit('b\n'));
    expect(changed(r)).toEqual([...NOTES, 'src/a.ts'].sort());
    expect(rows(e, 'context.split_decided')).toEqual([{ split: false, reason: 'rules-unreadable' }]);
    expect(contextRows(e)).toEqual(['context.split_decided']);
    expect(await headOf(e, branchOf(e))).toBeNull();
    expect(body(e)).toContain('You asked to keep this when the change is merged:');
  });

  it.each([
    ['an App bypass', { appCanBypass: null }, 'rules-not-held'],
    ['no required check', { requiredChecks: [] }, 'rules-not-held'],
    ['an approval asked for', { approvals: 1 }, 'reviews-required'],
  ] as const)('8: rules with %s: not split', async (_, rules, reason) => {
    const e = await start();
    e.forge.setBranchRules(REPO, 'main', { ...RELAXED, ...rules } as never);
    const r = await e.step(edit('b\n'));
    expect(changed(r)).toEqual([...NOTES, 'src/a.ts'].sort());
    expect(rows(e, 'context.split_decided')).toEqual([{ split: false, reason }]);
  });

  it('a run that pushed its first head before the setting was turned on is never split, and writes no row', async () => {
    const e = await start({ on: false });
    await e.step(edit('b\n'));
    e.config.current = configOf(e.config.current as EffectiveConfig, true, 'optional');
    await e.step(edit('c\n'), 'fix');
    expect(contextRows(e)).toEqual([]);
    expect(await e.headFile(ONE)).not.toBeNull();
  });

  it('6: a run that keeps only its recent note shows it in full', async () => {
    const e = await start({ answers: [{ n: 1, question: 'Which page?', answer: 'Home.' }] });
    await e.step(edit('b\n'));
    expect(await changedOn(e, e.appCommit, (await headOf(e, branchOf(e))) as string)).toEqual([RECENT]);
    const text = body(e);
    expect(text).toContain('### It will remember');
    expect(text).toContain(branchOf(e));
    expect(text).toContain('- Asked: Which page?');
    expect(text).not.toContain('You asked to keep this');
    expect(rows(e, 'publish.done')).toEqual([expect.not.objectContaining({ remember: expect.anything() })]);
  });

  it('6: notes held by an earlier publish still show in full when the answers are gone', async () => {
    const e = await start();
    await e.step(edit('b\n'));
    const head = (await headOf(e, branchOf(e))) as string;
    // The stored answers expire: this publish asks for no note, the branch still holds both.
    e.store.texts.delete(e.run().answerTextId as string);
    const r = await e.step(edit('c\n'), 'fix');
    expect(changed(r)).toEqual(['src/a.ts']);
    expect(await headOf(e, branchOf(e))).toBe(head);
    expect((rows(e, 'context.held') as { headSha: string }[]).map((h) => h.headSha)).toEqual([head, head]);
    expect(rows(e, 'publish.done')).toMatchObject([
      { remember: { kept: 2, lost: 0 } },
      { remember: { kept: 2, lost: 0 } },
    ]);
    const text = body(e);
    expect(text).toContain('### It will remember');
    expect(text).toContain(branchOf(e));
    expect(text).toContain('Decided: Amounts are in euros.');
    expect(text).toContain('- Asked: Which page?');
  });

  it('a spec route: the decision is made at the spec step, the first publish, and the build follows it', async () => {
    const e = await start({ route: 'spec' });
    const spec = await e.step((f) => {
      f.set('specs/ASF-7/SPEC.md', file('specs/ASF-7/SPEC.md', '# Spec\n\nThe change.\n'));
    }, 'spec');
    expect(changed(spec)).toEqual(['specs/ASF-7/SPEC.md']);
    expect(contextRows(e)).toEqual(['context.split_decided']);
    expect(await headOf(e, branchOf(e))).toBeNull();
    const build = await e.step(edit('b\n'));
    expect(changed(build)).toEqual(['src/a.ts']);
    expect(rows(e, 'context.split_decided')).toEqual([{ split: true, reason: 'split' }]);
    expect(await changedOn(e, e.appCommit, (await headOf(e, branchOf(e))) as string)).toEqual(NOTES);
  });

  it('an undo is decided once, never split, and publishes as today', async () => {
    const e = await start();
    const r = await e.step(edit('b\n'), 'undo');
    expect(r).toMatchObject({ kind: 'published' });
    expect(rows(e, 'context.split_decided')).toEqual([{ split: false, reason: 'take-back' }]);
    expect(contextRows(e)).toEqual(['context.split_decided']);
  });

  it('a step that changed nothing decides nothing', async () => {
    const e = await start();
    expect(await e.step(() => undefined)).toEqual({ kind: 'unchanged' });
    expect(contextRows(e)).toEqual([]);
  });
});

describe('16: a reviews-required app publishes one pull request, as with the setting off', () => {
  /** One build of the fixture; the run's random ID replaced, so two runs compare. */
  async function once(o: Start) {
    const e = await start(o);
    const r = await e.step(edit('b\n'));
    const tree = (await git(['rev-parse', `${e.run().headSha}^{tree}`], { gitDir: origin(e) })).stdout.trim();
    const message = (await git(['log', '-1', '--format=%B', e.run().headSha as string], { gitDir: origin(e) })).stdout;
    const pr = e.forge.prText(REPO, e.run().prNumber as number);
    const strip = (s: string) => s.split(e.runId).join('<run>');
    const out = {
      changed: changed(r),
      tree,
      message: strip(message),
      title: pr.title,
      body: strip(pr.body),
      rows: e.store.logs.map((l) => l.event),
      decided: rows(e, 'context.split_decided'),
      branch: await headOf(e, branchOf(e)),
    };
    await e.cleanup();
    env = null;
    return out;
  }

  it('the same tree, message, title, body and rows but for the decision row', async () => {
    const off = await once({ on: false });
    const required = await once({ reviews: 'required' });
    expect(required.decided).toEqual([{ split: false, reason: 'reviews-required' }]);
    expect(off.decided).toEqual([]);
    expect(required.branch).toBeNull();
    expect(required.changed).toEqual(off.changed);
    expect(required.tree).toBe(off.tree);
    expect(required.message).toBe(off.message);
    expect(required.title).toBe(off.title);
    expect(required.body).toBe(off.body);
    expect(required.rows.filter((ev) => ev !== 'context.split_decided')).toEqual(off.rows);
  });
});

describe('23: the push order, and a redo', () => {
  it('a crash between the held row and the context push: the redo pushes again from the same base', async () => {
    const e = await start();
    const stop = new AbortController();
    const { appendLog } = e.store;
    e.store.appendLog = async (l) => {
      const n = await appendLog.call(e.store, l);
      if (l.event === 'context.held') stop.abort();
      return n;
    };
    await expect(e.step(edit('b\n'), 'build', { signal: stop.signal })).rejects.toMatchObject({ code: 'run-ended' });
    expect(await headOf(e, branchOf(e))).toBeNull();
    expect(e.run().headSha).toBeNull();
    e.store.appendLog = appendLog;

    const r = await e.step(edit('b\n'));
    expect(changed(r)).toEqual(['src/a.ts']);
    const head = (await headOf(e, branchOf(e))) as string;
    expect(await changedOn(e, e.appCommit, head)).toEqual(NOTES);
    expect(rows(e, 'context.held')).toHaveLength(2);
    expect(rows(e, 'context.held_lost')).toEqual([]);
    expect(rows(e, 'context.split_decided')).toHaveLength(1);
  });

  it('two crashes in a row before the context push: the redo still pushes from the start', async () => {
    const e = await start();
    const { appendLog } = e.store;
    for (let n = 0; n < 2; n += 1) {
      const stop = new AbortController();
      e.store.appendLog = async (l) => {
        const id = await appendLog.call(e.store, l);
        if (l.event === 'context.held') stop.abort();
        return id;
      };
      await expect(e.step(edit('b\n'), 'build', { signal: stop.signal })).rejects.toMatchObject({
        code: 'run-ended',
      });
    }
    e.store.appendLog = appendLog;
    expect(rows(e, 'context.held')).toHaveLength(2);
    await e.step(edit('b\n'));
    expect(await changedOn(e, e.appCommit, (await headOf(e, branchOf(e))) as string)).toEqual(NOTES);
    expect(rows(e, 'context.held_lost')).toEqual([]);
  });

  it('a later publish that crashed before its push: the branch at an earlier held head is pushed on from there', async () => {
    const e = await start();
    await e.step(edit('b\n'));
    const branch = branchOf(e);
    const head = (await headOf(e, branch)) as string;
    const [first] = e.store.logs.filter((l) => l.event === 'context.held');
    if (!first) throw new Error('no held row');
    // A second publish wrote its row for a head it never pushed.
    e.store.logs.push({ ...first, data: { branch, headSha: 'f'.repeat(40), codeHeadSha: 'e'.repeat(40) } });
    const r = await e.step(edit('c\n'), 'fix');
    expect(changed(r)).toEqual(['src/a.ts']);
    expect(rows(e, 'context.held_lost')).toEqual([]);
    expect(await headOf(e, branch)).toBe(head);
    expect((rows(e, 'context.held').at(-1) as { headSha: string }).headSha).toBe(head);
    expect(body(e)).toContain('in a second pull request after this one merges');
  });

  it('a crash between the two pushes: the redo adopts the held head and the code goes out', async () => {
    const e = await start();
    const { push } = e.forge;
    let crashed = false;
    e.forge.push = async (r, gitDir, commit, branch, expect) => {
      if (branch === e.run().branch && !crashed) {
        crashed = true;
        throw new Error('crash');
      }
      return push.call(e.forge, r, gitDir, commit, branch, expect);
    };
    await expect(e.step(edit('b\n'))).rejects.toThrow('crash');
    const held = (await headOf(e, branchOf(e))) as string;
    expect(held).not.toBeNull();

    const r = await e.step(edit('b\n'));
    expect(r).toMatchObject({ kind: 'published' });
    expect(await headOf(e, branchOf(e))).toBe(held);
    const heads = (rows(e, 'context.held') as { headSha: string; codeHeadSha: string }[]).map((h) => h.headSha);
    expect(heads).toEqual([held, held]);
    expect(rows(e, 'context.held_lost')).toEqual([]);
    expect(body(e)).toContain('in a second pull request after this one merges');
  });

  it('a branch head the run cannot account for fails closed: one held_lost row, the code still goes out', async () => {
    const e = await start();
    await e.step(edit('b\n'));
    const branch = branchOf(e);
    await git(['update-ref', `refs/heads/${branch}`, e.appCommit], { gitDir: origin(e) });
    const r = await e.step(edit('c\n'), 'fix');
    expect(changed(r)).toEqual(['src/a.ts']);
    expect(rows(e, 'context.held_lost')).toEqual([{ reason: 'head-moved' }]);
    expect(rows(e, 'publish.done')).toMatchObject([
      { remember: { kept: 2, lost: 0 } },
      { remember: { kept: 0, lost: 2 } },
    ]);
    expect(await headOf(e, branch)).toBe(e.appCommit);
    expect(body(e)).not.toContain('### It will remember');
    // Lost for the whole run: a later publish holds nothing and writes no row.
    const before = e.store.logs.length;
    await e.step(edit('d\n'), 'fix');
    expect(e.store.logs.slice(before).filter((l) => l.event.startsWith('context.'))).toEqual([]);
    expect(await e.headFile(ONE)).toBeNull();
  });

  it('a failed context push: one held_lost row, the code still goes out, the body promises nothing', async () => {
    const e = await start();
    const { push } = e.forge;
    e.forge.push = async (r, gitDir, commit, branch, expect) => {
      if (branch === branchOf(e)) throw new ForgeError('unavailable', 'push failed');
      return push.call(e.forge, r, gitDir, commit, branch, expect);
    };
    const r = await e.step(edit('b\n'));
    expect(changed(r)).toEqual(['src/a.ts']);
    expect(rows(e, 'context.held_lost')).toEqual([{ reason: 'push-failed' }]);
    expect(rows(e, 'publish.done')).toMatchObject([{ remember: { kept: 0, lost: 2 } }]);
    expect(body(e)).not.toContain('### It will remember');
    expect(await headOf(e, branchOf(e))).toBeNull();
  });
});
