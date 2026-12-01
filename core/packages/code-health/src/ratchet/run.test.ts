// inv-44 on fixture repos: the ratchet fails closed and cannot be moved from the change.
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type FakeTools, writeFakeTools } from '../testing/fakes.js';
import { type FileSpec, TestRepo } from '../testing/repo.js';
import { adaptersFor, type RunOptions, runRatchet, type ToolAdapter } from './run.js';
import type { RatchetFailure, RatchetResult } from './types.js';

let tools: FakeTools;
let toolDir: string;
let work: string;
let repo: TestRepo;

const RATCHET = JSON.stringify({
  version: 1,
  tools: [{ id: 'biome' }, { id: 'biome-suppressions' }, { id: 'jscpd', reportOnly: true }],
});

const BASE_FILES: Record<string, FileSpec> = {
  '.github/code-health/ratchet.json': RATCHET,
  '.github/code-health/biome.json': '{}',
  '.github/code-health/.jscpd.json': '{}',
  '.gitignore': 'dist/\n',
  'package.json': '{"name":"app"}\n',
  'src/a.ts': 'x WARN(noAny)\ny WARN(noAny)\nz WARN(other)\n',
  'src/b.ts': 'clean\n',
  'README.md': '# app\n',
};

beforeAll(() => {
  toolDir = mkdtempSync(join(tmpdir(), 'ch-tools-'));
  tools = writeFakeTools(toolDir);
});
afterAll(() => rmSync(toolDir, { recursive: true, force: true }));

beforeEach(() => {
  repo = new TestRepo();
  work = mkdtempSync(join(tmpdir(), 'ch-work-'));
  repo.commit(BASE_FILES, 'base');
});
afterEach(() => {
  repo.cleanup();
  rmSync(work, { recursive: true, force: true });
});

/** Branches `pr` off main, commits `files` on it, and runs the ratchet main..pr. */
async function pr(files: Record<string, FileSpec>, o: Partial<RunOptions> = {}): Promise<RatchetResult> {
  repo.branch('pr');
  repo.commit(files, 'pr change');
  return run(o);
}

function run(o: Partial<RunOptions> = {}, adapters?: typeof adaptersFor): Promise<RatchetResult> {
  return runRatchet({ repo: repo.dir, base: 'main', head: 'pr', bins: tools, workDir: work, ...o }, adapters);
}

/** Ring 0's adapters, recording `<tool>@<tree>` for every run. */
function spying(calls: string[]): typeof adaptersFor {
  return (c, b, w) =>
    adaptersFor(c, b, w).map(
      (a): ToolAdapter => ({
        ...a,
        run: (ctx) => {
          calls.push(`${a.id}@${ctx.tree.split('/').pop()}`);
          return a.run(ctx);
        },
      }),
    );
}

function codes(r: RatchetResult): string[] {
  return r.failures.map((f) => f.code);
}

function has(r: RatchetResult, f: Partial<RatchetFailure>): boolean {
  return r.failures.some((x) => Object.entries(f).every(([k, v]) => x[k as keyof RatchetFailure] === v));
}

describe('inv-44 green', () => {
  it('equal counts pass and print base -> head', async () => {
    const r = await pr({ 'src/b.ts': 'still clean\n' });
    expect(r.verdict).toBe('green');
    expect(r.failures).toEqual([]);
    expect(r.rows).toContainEqual({
      tool: 'biome',
      rule: 'lint/fake/noAny',
      base: 2,
      head: 2,
      verdict: 'equal',
      reportOnly: false,
    });
    expect(r.mergeBase).toBe(repo.git('rev-parse', 'main'));
    expect(r.head).toBe(repo.git('rev-parse', 'pr'));
  });

  it('a lower count passes', async () => {
    const r = await pr({ 'src/a.ts': 'x WARN(noAny)\nz WARN(other)\n' });
    expect(r.verdict).toBe('green');
    expect(r.rows.find((x) => x.rule === 'lint/fake/noAny')).toMatchObject({ base: 2, head: 1, verdict: 'down' });
  });

  it('nothing relevant changed (docs only) passes', async () => {
    const r = await pr({ 'README.md': '# app\n\nMore docs.\n' });
    expect(r.verdict).toBe('green');
  });

  it('a manifest change that hides nothing passes, and runs the head as-is as well', async () => {
    const calls: string[] = [];
    const spy = spying(calls);
    repo.branch('pr');
    repo.commit({ 'package.json': '{"name":"app","dependencies":{"left-pad":"1.3.0"}}\n' });
    const r = await run({}, spy);
    expect(r.verdict).toBe('green');
    expect(calls).toContain('biome@head-as-is');
  });

  it('the head as-is is not measured when no protected file changed', async () => {
    const calls: string[] = [];
    const spy = spying(calls);
    repo.branch('pr');
    repo.commit({ 'src/b.ts': 'x\n' });
    await run({}, spy);
    expect(calls.some((c) => c.endsWith('@head-as-is'))).toBe(false);
    expect(calls.filter((c) => c.startsWith('biome@'))).toEqual(['biome@base', 'biome@head']);
  });

  it('a report-only tool shows a rise as a note and does not fail', async () => {
    const r = await pr({ 'src/c.ts': 'CLONE(typescript)\n' });
    expect(r.verdict).toBe('green');
    expect(r.notes).toContainEqual(
      expect.objectContaining({ code: 'rule-new', tool: 'jscpd', rule: 'clones/typescript' }),
    );
    expect(r.rows).toContainEqual(expect.objectContaining({ tool: 'jscpd', verdict: 'new', reportOnly: true }));
  });

  it('removes its worktrees and scratch folders, red or green', async () => {
    await pr({ 'src/a.ts': 'WARN(noAny) WARN(noAny) WARN(noAny) WARN(other)\n', 'package.json': '{}' });
    expect(repo.worktrees()).toHaveLength(1);
    expect(readdirSync(work)).toEqual([]);
  });
});

describe('inv-44 red', () => {
  it("a rule's head count above base", async () => {
    const r = await pr({ 'src/b.ts': 'WARN(noAny)\n' });
    expect(r.verdict).toBe('red');
    expect(has(r, { code: 'rule-up', tool: 'biome', rule: 'lint/fake/noAny', detail: '2 -> 3' })).toBe(true);
  });

  it('a new rule above 0', async () => {
    const r = await pr({ 'src/b.ts': 'WARN(brandNew)\n' });
    expect(codes(r)).toEqual(['rule-new']);
    expect(r.failures[0]).toMatchObject({ tool: 'biome', rule: 'lint/fake/brandNew' });
  });

  it('one rule down and another up: rules never net', async () => {
    const r = await pr({ 'src/a.ts': 'z WARN(other)\nWARN(other)\n' });
    expect(r.verdict).toBe('red');
    expect(r.rows.find((x) => x.rule === 'lint/fake/noAny')).toMatchObject({ verdict: 'down' });
    expect(has(r, { code: 'rule-up', rule: 'lint/fake/other' })).toBe(true);
  });

  it('an added suppression, per rule', async () => {
    const r = await pr({ 'src/b.ts': '// biome-ignore lint/suspicious/noExplicitAny: later\nclean\n' });
    expect(r.verdict).toBe('red');
    expect(
      has(r, { code: 'rule-new', tool: 'biome-suppressions', rule: 'suppression/lint/suspicious/noExplicitAny' }),
    ).toBe(true);
  });

  it('a syntax error that hides a file from the linter counts as a parse finding', async () => {
    const r = await pr({ 'src/b.ts': 'SYNTAX_ERROR\n' });
    expect(has(r, { code: 'rule-new', rule: 'parse' })).toBe(true);
  });

  it('a head that adds a .gitignore entry over a file with warnings', async () => {
    const r = await pr({ '.gitignore': 'dist/\nsrc/a.ts\n' });
    expect(r.verdict).toBe('red');
    expect(has(r, { code: 'head-files-hide', tool: 'biome', rule: 'lint/fake/noAny', side: 'head-as-is' })).toBe(true);
  });

  it('a nested .gitignore the head adds is not honoured: its new warnings count', async () => {
    const r = await pr({ 'src/gen/.gitignore': 'x.ts\n', 'src/gen/x.ts': 'WARN(noAny)\n' });
    expect(has(r, { code: 'rule-up', rule: 'lint/fake/noAny', detail: '2 -> 3' })).toBe(true);
    expect(has(r, { code: 'head-files-hide' })).toBe(true);
  });

  it('a head that deletes the .gitignore: a tracked file under dist/ counts all the same (review F3)', async () => {
    const r = await pr({ '.gitignore': null, 'dist/out.js': 'WARN(noAny)\n' });
    expect(r.rows.find((x) => x.rule === 'lint/fake/noAny')).toMatchObject({ base: 2, head: 3 });
    expect(has(r, { code: 'rule-up', rule: 'lint/fake/noAny', detail: '2 -> 3' })).toBe(true);
  });

  it('review F3: a tracked file added under a path the merge base ignores counts', async () => {
    const r = await pr({ 'dist/c.ts': 'WARN(noAny)\nWARN(noAny)\nWARN(noAny)\n' });
    expect(r.verdict).toBe('red');
    expect(has(r, { code: 'rule-up', tool: 'biome', rule: 'lint/fake/noAny', detail: '2 -> 5' })).toBe(true);
  });

  it('review F3: a file with warnings moved under a path the merge base ignores is no improvement', async () => {
    const r = await pr({ 'src/a.ts': null, 'dist/a.ts': 'x WARN(noAny)\ny WARN(noAny)\nz WARN(other)\n' });
    expect(r.rows.find((x) => x.rule === 'lint/fake/noAny')).toMatchObject({ base: 2, head: 2, verdict: 'equal' });
    expect(r.rows.some((x) => x.verdict === 'down')).toBe(false);
  });

  it('review F3: jscpd counts clones under base-ignored paths too (report-only, as a note)', async () => {
    const r = await pr({ 'dist/copy.ts': 'CLONE(typescript)\n' });
    expect(r.notes.some((n) => n.code === 'rule-new' && n.tool === 'jscpd')).toBe(true);
  });

  it('a tool-ignore entry in package.json over a file with warnings', async () => {
    const r = await pr({ 'package.json': '{"name":"app","fakeIgnore":["src/a.ts"]}\n' });
    expect(r.verdict).toBe('red');
    expect(has(r, { code: 'head-files-hide', rule: 'lint/fake/noAny' })).toBe(true);
  });

  it('a head that edits the config changes no result', async () => {
    const off = JSON.stringify({ fake: { off: ['noAny'] } });
    const r = await pr({ '.github/code-health/biome.json': off, 'src/b.ts': 'WARN(noAny)\n' });
    expect(has(r, { code: 'rule-up', rule: 'lint/fake/noAny', detail: '2 -> 3' })).toBe(true);

    const looser = JSON.stringify({ version: 1, tools: [{ id: 'biome', reportOnly: true }] });
    repo.commit({ '.github/code-health/ratchet.json': looser });
    const r2 = await run();
    expect(r2.verdict).toBe('red');
    expect(has(r2, { code: 'rule-up', tool: 'biome' })).toBe(true);
  });

  it('a nested tool config in the head is stripped (discovery off)', async () => {
    const r = await pr({ 'src/gen/biome.json': '{"linter":{"enabled":false}}', 'src/gen/x.ts': 'WARN(noAny)\n' });
    expect(has(r, { code: 'rule-up', rule: 'lint/fake/noAny', detail: '2 -> 3' })).toBe(true);
  });

  it('a nested tool config at the merge base is stripped too, so both sides count the same files', async () => {
    repo.commit({ 'legacy/biome.json': '{"linter":{"enabled":false}}', 'legacy/old.ts': 'WARN(noAny)\n' });
    const r = await pr({ 'src/b.ts': 'fine\n' });
    expect(r.verdict).toBe('green');
    expect(r.rows.find((x) => x.rule === 'lint/fake/noAny')).toMatchObject({ base: 3, head: 3 });
  });

  it('a tool crash', async () => {
    const r = await pr({ CRASH_ME: '' });
    expect(r.verdict).toBe('red');
    expect(has(r, { code: 'tool-crash', tool: 'biome', side: 'head', detail: 'exit code 3' })).toBe(true);
  });

  it('unparsable output', async () => {
    const r = await pr({ GARBAGE_ME: '' });
    expect(has(r, { code: 'tool-unparsable', tool: 'biome', side: 'head' })).toBe(true);
  });

  it('a tool past its time limit', async () => {
    const r = await pr({ SLEEP_ME: '' }, { timeoutMs: 1500 });
    expect(has(r, { code: 'tool-timeout', tool: 'biome', side: 'head' })).toBe(true);
  }, 20_000);

  it('a tool crash at the merge base is red too', async () => {
    repo.commit({ CRASH_ME: '' });
    const r = await pr({ CRASH_ME: null });
    expect(has(r, { code: 'tool-crash', side: 'base' })).toBe(true);
  });

  it('no binary for a configured tool', async () => {
    const r = await pr({ 'src/b.ts': 'x\n' }, { bins: { jscpd: tools.jscpd } });
    expect(has(r, { code: 'tool-missing', tool: 'biome' })).toBe(true);
    const r2 = await run({ bins: { biome: join(toolDir, 'absent'), jscpd: tools.jscpd } });
    expect(has(r2, { code: 'tool-missing', tool: 'biome', detail: 'binary not found' })).toBe(true);
  });

  it('a binary that is not the pinned version', async () => {
    const pinned = JSON.stringify({ version: 1, tools: [{ id: 'biome', version: '2.6.9' }] });
    repo.commit({ '.github/code-health/ratchet.json': pinned });
    const r = await pr({ 'src/b.ts': 'x\n' });
    expect(has(r, { code: 'tool-version', tool: 'biome' })).toBe(true);

    repo.checkout('main');
    repo.commit({
      '.github/code-health/ratchet.json': JSON.stringify({
        version: 1,
        tools: [{ id: 'biome', version: '0.0.0-fake' }],
      }),
    });
    repo.git('branch', '-f', 'pr', 'main');
    expect((await run()).verdict).toBe('green');
  });

  it('no merge base: unrelated histories', async () => {
    repo.orphan('pr');
    repo.commit({ 'x.ts': 'x\n' });
    const r = await run();
    expect(r.verdict).toBe('red');
    expect(codes(r)).toEqual(['no-base']);
    expect(r.mergeBase).toBeNull();
  });

  it('no merge base: a ref that does not resolve, or looks like an option', async () => {
    repo.branch('pr');
    expect(codes(await run({ base: 'nope' }))).toEqual(['no-base']);
    expect(codes(await run({ base: '--all' }))).toEqual(['no-base']);
  });

  it('no config at the merge base, even when the head adds one', async () => {
    repo.commit({ '.github/code-health/ratchet.json': null });
    const r = await pr({ '.github/code-health/ratchet.json': RATCHET });
    expect(codes(r)).toEqual(['no-config']);
  });

  it('a bad config at the merge base', async () => {
    repo.commit({ '.github/code-health/ratchet.json': '{"version":1,"tools":[{"id":"eslint"}]}' });
    const r = await pr({ 'src/b.ts': 'x\n' });
    expect(r.failures).toEqual([{ code: 'bad-config', detail: 'unknown tool' }]);
  });

  it('a tool config missing at the merge base', async () => {
    repo.commit({ '.github/code-health/biome.json': null });
    const r = await pr({ 'src/b.ts': 'x\n' });
    expect(has(r, { code: 'tool-config-missing', tool: 'biome' })).toBe(true);
  });

  it('a head that turns a folder holding a protected file into a symlink', async () => {
    repo.commit({ 'sub/.gitignore': 'x\n', 'sub/x.ts': 'x\n' });
    const r = await pr({ sub: { symlink: '/tmp' } });
    expect(codes(r)).toEqual(['overlay-unsafe']);
  });
});

describe('the merge base, not the base branch tip', () => {
  it('main fixed warnings after the branch point: the change is compared with what it branched from', async () => {
    repo.branch('pr');
    repo.commit({ 'src/b.ts': 'still clean\n' });
    repo.checkout('main');
    repo.commit({ 'src/a.ts': 'clean now\n' });
    const r = await run();
    expect(r.verdict).toBe('green');
    expect(r.rows.find((x) => x.rule === 'lint/fake/noAny')).toMatchObject({ base: 2, head: 2 });
  });

  it('main added warnings after the branch point: they do not cover a rise in the change', async () => {
    repo.branch('pr');
    repo.commit({ 'src/b.ts': 'WARN(noAny)\n' });
    repo.checkout('main');
    repo.commit({ 'src/z.ts': 'WARN(noAny)\nWARN(noAny)\nWARN(noAny)\n' });
    const r = await run();
    expect(has(r, { code: 'rule-up', rule: 'lint/fake/noAny', detail: '2 -> 3' })).toBe(true);
  });

  it('after main is merged into the branch, the new merge base is used', async () => {
    repo.branch('pr');
    repo.commit({ 'src/b.ts': 'x\n' });
    repo.checkout('main');
    repo.commit({ 'src/z.ts': 'WARN(noAny)\n' });
    repo.checkout('pr');
    repo.git('merge', '-q', '--no-edit', 'main');
    const r = await run();
    expect(r.mergeBase).toBe(repo.git('rev-parse', 'main'));
    expect(r.verdict).toBe('green');
  });
});
