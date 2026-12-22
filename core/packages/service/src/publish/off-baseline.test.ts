// The off-state baseline of a run's publish (docs/context/context-pr-split.md, WP2 and acceptance
// criterion 1). With `context.autoMerge` off, the context split must change nothing. This test fixes,
// byte for byte, what a build and then a fix publish today for a run with a recent note, a remembered
// decision, a recent note past its 30 days taken out, and an agent's own `AGENTS.md` and `context/` edits:
// the tree, the commit message, the pull request's title and body, and the log rows. The commit SHA is
// not fixed, because its date is the clock's. The IDs the fixture draws at random are replaced by tokens.
// A change here changes what every install publishes. It is decided, never re-recorded in passing.
import { randomUUID } from 'node:crypto';
import { mask, type StoredAnswers } from '@asf/api';
import { git, type TarEntry, tarFromEntries } from '@asf/seams';
import { afterEach, describe, expect, it } from 'vitest';
import { loadMap } from '../mounts.js';
import { createPublisher } from './publisher.js';
import { type Env, file, REPO, setup } from './testing/helpers.js';

await loadMap();

const DAY = '2026-12-13';
const NOW = new Date(`${DAY}T23:45:00Z`);
const ANSWERS: StoredAnswers = [
  { n: 1, question: 'Which currency? [Dollars]', answer: 'Euros.', remember: 'Amounts are in euros.' },
  { n: 2, question: 'Which page?', answer: 'Home.' },
];
const OLD = 'context/recent/2026-11-01-ASF-3.md';
const NEWER = 'context/recent/2026-12-01-ASF-5.md';
const RECENT = `context/recent/${DAY}-ASF-7.md`;
const FILES = {
  'README.md': 'hello\n',
  'src/a.ts': 'a\n',
  'AGENTS.md': '# Agents\n\nRun the tests.\n',
  'context/product.md': '# Product\n\nA shop.\n',
  // Past its 30 days on the run's day: the run's first recent note takes it out.
  [OLD]: '# ASF-3: An older change\n\n- Asked: Which colour?\n  Answer: Blue.\n',
  // Within its 30 days: it stays.
  [NEWER]: '# ASF-5: A newer change\n\n- Asked: Which size?\n  Answer: Small.\n',
};

let env: Env | null = null;
afterEach(async () => {
  await env?.cleanup();
  env = null;
});

/** A private app's run whose accepted plan asked two questions, one to remember, and assumed one thing. */
async function start(): Promise<Env> {
  const e = await setup({ files: FILES, route: 'brief' });
  env = e;
  const id = randomUUID();
  e.store.texts.set(id, JSON.stringify(ANSWERS));
  await e.store.updateRun(e.runId, { answerTextId: id } as never);
  const brief = e.store.briefs.get(e.run().briefId);
  if (!brief) throw new Error('no brief');
  e.store.briefs.set(brief.id, {
    ...brief,
    acceptedAt: new Date(`${DAY}T23:30:00Z`),
    body: { ...brief.body, questions: ANSWERS.map((a) => a.question), assumptions: ['The page stays public.'] },
  });
  e.forge.installation = async () => ({ permissions: {}, ownerId: e.forge.owner.id, private: true });
  return e;
}

/** One step through a publisher on the fixed clock: checkout, `edit`, publish with the step's report. */
async function step(e: Env, kind: 'build' | 'fix', learned: string[], edit: (f: Map<string, TarEntry>) => void) {
  const publisher = createPublisher({
    store: e.store,
    forge: e.forge,
    factory: { current: () => e.config.current },
    mask,
    clock: { now: () => NOW },
  });
  const files = await e.checkout();
  edit(files);
  const report = { summary: 'Done.', testsRun: [], learned };
  return publisher.publishStep(e.runId, e.newStep(kind), tarFromEntries([...files.values()]), { report });
}

/** The branch head as published: its tree and paths, its message, the pull request and every log row. */
async function published(e: Env) {
  const origin = e.forge.originDir(REPO);
  const run = e.run();
  const head = `refs/heads/${run.branch}`;
  const out = async (args: string[]) => (await git(args, { gitDir: origin })).stdout;
  const raw = await out(['cat-file', 'commit', head]);
  const pr = e.forge.prText(REPO, run.prNumber as number);
  const steps = [...e.store.steps.values()].sort((a, b) => a.seq - b.seq).map((s) => s.id);
  const commits = e.store.logs.flatMap((l) => (l.event === 'publish.done' ? [String(l.data.commit)] : []));
  const token = (t: string) =>
    [
      ...steps.map((id, n) => [id, `<step-${n + 1}>`]),
      ...commits.map((c, n) => [c, `<commit-${n + 1}>`]),
      [e.runId, '<run>'],
      [e.item.id, '<item>'],
    ].reduce((s, [id, name]) => s.replaceAll(id as string, name as string), t);
  return {
    tree: (await out(['rev-parse', `${head}^{tree}`])).trim(),
    paths: (await out(['diff-tree', '-r', '--no-renames', '--name-status', 'refs/heads/main', head]))
      .trim()
      .split('\n'),
    message: token(raw.slice(raw.indexOf('\n\n') + 2)),
    title: pr.title,
    body: token(pr.body),
    logs: JSON.parse(token(JSON.stringify(e.store.logs))),
    headIsLast: run.headSha === commits.at(-1),
    branches: token(await out(['for-each-ref', '--format=%(refname)', 'refs/heads/'])),
    prs: (await e.forge.listOpenPRs(REPO)).map((p) => p.number),
  };
}

/** What the branch changes against main: the agent's edits, the service's notes, the expired note gone. */
const PATHS = [
  'M\tAGENTS.md',
  'A\tcontext/decisions/ASF-7-1.md',
  'M\tcontext/product.md',
  `D\t${OLD}`,
  `A\t${RECENT}`,
  'M\tsrc/a.ts',
];

const MESSAGE = (kind: string, changed: number) =>
  `ASF-7: Add a greeting\n\nFactory ${kind} step; ${changed} path(s) changed.\n\nRefs: ASF-7\nRun: <run>\n`;

const NOTE = [
  '# ASF-7: Add a greeting',
  '',
  '- Learned: Prices are kept in cents.',
  '- Asked: Which currency?',
  '  Answer: Euros.',
  '- Asked: Which page?',
  '  Answer: Home.',
  '- Assumed: The page stays public.',
  '',
].join('\n');

const BODY = (kind: string, changed: number) =>
  [
    'Factory run for **ASF-7** (run `<run>`).',
    '',
    '### Brief',
    '',
    '```text',
    'Say hello.',
    '```',
    '',
    '### Acceptance',
    '',
    '```text',
    '1. It greets',
    '```',
    '',
    '### It will remember',
    '',
    'You asked to keep this when the change is merged:',
    '',
    '```text',
    'context/decisions/ASF-7-1.md: Amounts are in euros.',
    '```',
    '',
    'What the agent learned about the app, kept as a hint for 30 days in `context/recent/2026-12-13-ASF-7.md`:',
    '',
    '```text',
    '- Prices are kept in cents.',
    '```',
    '',
    "### Changes the app's notes",
    '',
    'Read these before you merge: later plans take them as facts.',
    '',
    '```text',
    'context/product.md',
    '```',
    '',
    `Last step: \`${kind}\`, ${changed} path(s) changed.`,
    '',
    "### Agent's claim (not verified)",
    '',
    '```text',
    'Done.',
    '```',
    '',
    'The agent reported running no tests for this change.',
    '',
    'Review this change before approving. The factory merges only on the owner’s approval of the head.',
  ].join('\n');

const done = (n: number, changedPaths: number) => ({
  event: 'publish.done',
  data: { commit: `<commit-${n}>`, changedPaths, prNumber: 1, remember: { kept: 1, lost: 0 } },
  workItemId: '<item>',
  runId: '<run>',
  stepId: `<step-${n}>`,
  decision: 'ok',
  reason: null,
  actor: 'service',
});

describe('the off-state baseline: a run with notes and an agent’s AGENTS.md edit', () => {
  it('a build, then a fix: the tree, message, title, body and log rows recorded on main', async () => {
    const e = await start();
    // Off by absence, the live default: no context policy at all.
    expect(e.config.current?.policy.context).toBeUndefined();
    const build = await step(e, 'build', ['Prices are kept in cents.'], (f) => {
      f.set('src/a.ts', file('src/a.ts', 'b\n'));
      f.set('AGENTS.md', file('AGENTS.md', '# Agents\n\nRun the tests, then the linter.\n'));
      f.set('context/product.md', file('context/product.md', '# Product\n\nA shop that sells tea.\n'));
    });
    expect(build.kind).toBe('published');
    const afterBuild = await published(e);
    expect(afterBuild.tree).toBe('953f6fc0e8ea6b59fedb65094e2668a16570fc1c');
    expect(afterBuild.paths).toEqual(PATHS);
    expect(await e.headFile('context/decisions/ASF-7-1.md')).toBe(
      '# Which currency?\n\nDecided: Amounts are in euros.\n',
    );
    expect(await e.headFile(RECENT)).toBe(NOTE);
    expect(afterBuild.message).toBe(MESSAGE('build', 6));
    expect(afterBuild.title).toBe('ASF-7: Add a greeting');
    expect(afterBuild.body).toBe(BODY('build', 6));
    expect(afterBuild.logs).toEqual([done(1, 6)]);
    expect(afterBuild).toMatchObject({ headIsLast: true, prs: [1] });
    expect(afterBuild.branches).toBe('refs/heads/factory/ASF-7-<run>\nrefs/heads/main\n');

    // A fix: the note is not rewritten and its learned lines stay the build's.
    const fix = await step(e, 'fix', ['The linter runs with biome.'], (f) => {
      f.set('src/a.ts', file('src/a.ts', 'c\n'));
    });
    expect(fix.kind).toBe('published');
    const afterFix = await published(e);
    expect(afterFix.tree).toBe('81de72617690a99a399fed1cfeef775b37787127');
    expect(afterFix.paths).toEqual(PATHS);
    expect(await e.headFile(RECENT)).toBe(NOTE);
    expect(await e.headFile(NEWER)).toBe(FILES[NEWER]);
    expect(afterFix.message).toBe(MESSAGE('fix', 1));
    expect(afterFix.title).toBe('ASF-7: Add a greeting');
    expect(afterFix.body).toBe(BODY('fix', 1));
    expect(afterFix.logs).toEqual([done(1, 6), done(2, 1)]);
    expect(afterFix).toMatchObject({ headIsLast: true, prs: [1] });
    expect(afterFix.branches).toBe('refs/heads/factory/ASF-7-<run>\nrefs/heads/main\n');
  }, 20_000);
});
