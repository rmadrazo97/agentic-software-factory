import { type HandoverCheck, SESSION_HEAD_REFUSAL_RULES } from '@asf/api';
import { git } from '@asf/seams';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HandoverRefused } from '../context.js';
import { createHandover, sessionPrOf } from './handover.js';
import { APP, commitEntries, type Env, effectiveConfig, makeEnv, OTHER_ID, OWNER } from './testing/fixture.js';

let env: Env;

beforeEach(async () => {
  env = await makeEnv({
    files: {
      'README.md': '# app\n',
      'AGENTS.md': 'Be careful.\n',
      'src/a.ts': 'export const a = 1;\n',
      '.github/workflows/ci.yml': 'on: push\n',
    },
  });
});
afterEach(async () => {
  await env.cleanup();
});

function handover() {
  return createHandover({ config: env.ctx.config, forge: env.ctx.forge, factory: env.ctx.factory });
}

async function resolve(key = 'ASF-7', requesterId = OWNER.id) {
  return handover().resolveStart({ key, app: APP, requesterId });
}

async function refusal(key = 'ASF-7'): Promise<HandoverRefused> {
  const err = await resolve(key).then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(HandoverRefused);
  return err as HandoverRefused;
}

describe('inv-20: where a handed-over run starts', () => {
  it('no session pull request: the default branch head, base', async () => {
    const main = await env.forge.defaultBranch(env.repo);
    await expect(resolve()).resolves.toEqual({
      startFrom: 'base',
      commit: main.sha,
      sessionPr: null,
      baseWhy: 'no-session-branch',
    });
  });

  // Issue #74: a bare session/<key> branch (no open pull request) is not used, and that is said.
  it('a session branch with no open pull request: base, saying so', async () => {
    const p = await env.sessionPr('ASF-7', { files: { 'src/a.ts': 'export const a = 2;\n' } });
    await env.forge.closePr(env.repo, p.number);
    await expect(resolve()).resolves.toMatchObject({
      startFrom: 'base',
      sessionPr: null,
      baseWhy: 'session-branch-no-pr',
    });
  });

  it("the requester's own session pull request, draft or ready, with a clean diff: its head", async () => {
    const p = await env.sessionPr('ASF-7', { files: { 'src/a.ts': 'export const a = 2;\n' }, draft: true });
    await expect(resolve()).resolves.toEqual({ startFrom: 'session-head', commit: p.headSha, sessionPr: p.number });
    env.forge.setDraft(env.repo, p.number, false);
    await expect(resolve()).resolves.toMatchObject({ startFrom: 'session-head', commit: p.headSha });
  });

  it("another author's pull request on session/<key> is ignored: base", async () => {
    await env.sessionPr('ASF-7', { authorId: OTHER_ID, files: { '.github/workflows/x.yml': 'on: push\n' } });
    await expect(resolve()).resolves.toMatchObject({
      startFrom: 'base',
      sessionPr: null,
      baseWhy: 'session-branch-no-pr',
    });
  });

  it('a pull request on another branch of the owner is not the session pull request', async () => {
    await env.sessionPr('x', { branch: 'session/ASF-7-wip' });
    await env.sessionPr('y', { branch: 'session/ASF-70' });
    await expect(resolve()).resolves.toMatchObject({ startFrom: 'base' });
  });

  it("a fork's head (no such branch in the app's repo) is ignored: base", async () => {
    await env.sessionPr('ASF-7', { files: { '.github/workflows/x.yml': 'on: push\n' } });
    const forge = env.ctx.forge;
    const real = forge.listBranches.bind(forge);
    forge.listBranches = async (r) => (await real(r)).filter((b) => b.name !== 'session/ASF-7');
    await expect(resolve()).resolves.toMatchObject({
      startFrom: 'base',
      sessionPr: null,
      baseWhy: 'no-session-branch',
    });
  });

  it('a requester who is not the configured owner never starts from a session head', async () => {
    await env.sessionPr('ASF-7', { authorId: OTHER_ID });
    await expect(resolve('ASF-7', OTHER_ID)).resolves.toMatchObject({ startFrom: 'base', baseWhy: 'not-owner' });
  });
});

describe('inv-20: refusals create nothing and name the check', () => {
  const forbidden: { name: string; files: Record<string, string> }[] = [
    { name: 'a workflow (.github/**)', files: { '.github/workflows/ci.yml': 'on: [push, pull_request]\n' } },
    { name: 'harness config (.claude/**)', files: { '.claude/settings.json': '{}\n' } },
    { name: 'a folded harness config path (.Claude/settings.json)', files: { '.Claude/settings.json': '{}\n' } },
    { name: '.mcp.json', files: { '.mcp.json': '{}\n' } },
    { name: '.factory/**', files: { '.factory/factory.yaml': 'x: 1\n' } },
    { name: 'CODEOWNERS', files: { 'docs/CODEOWNERS': '* @x\n' } },
    { name: '.gitmodules', files: { '.gitmodules': '[submodule "x"]\n' } },
    { name: 'a denied path', files: { '.env.local': 'A=1\n' } },
  ];
  for (const c of forbidden) {
    it(`forbidden-path: ${c.name}`, async () => {
      const p = await env.sessionPr('ASF-7', { files: { 'src/b.ts': 'ok\n', ...c.files } });
      const err = await refusal();
      expect([err.check, err.sessionPr]).toEqual(['forbidden-path', p.number]);
      expect(err.paths).toEqual(Object.keys(c.files).sort());
    });
  }

  it('forbidden-path: a deleted workflow', async () => {
    await env.forge.pushAs(env.repo, 'session/ASF-7', { authorId: OWNER.id, deletes: ['.github/workflows/ci.yml'] });
    await env.forge.openPrAs(env.repo, { branch: 'session/ASF-7', title: 't', authorId: OWNER.id });
    expect((await refusal()).check).toBe('forbidden-path');
  });

  it('review m2: a workflow added in one commit and removed in a later one refuses (the history is published)', async () => {
    await env.forge.pushAs(env.repo, 'session/ASF-7', {
      authorId: OWNER.id,
      files: { '.github/workflows/x.yml': 'on: push\n', 'src/b.ts': 'b\n' },
    });
    await env.forge.pushAs(env.repo, 'session/ASF-7', { authorId: OWNER.id, deletes: ['.github/workflows/x.yml'] });
    const p = await env.forge.openPrAs(env.repo, { branch: 'session/ASF-7', title: 't', authorId: OWNER.id });
    const err = await refusal();
    expect([err.check, err.sessionPr, err.paths]).toEqual(['forbidden-path', p.number, ['.github/workflows/x.yml']]);
  });

  it('review m2: a merge of the default branch that brought a workflow change in is not the session’s change', async () => {
    const origin = env.forge.originDir(env.repo);
    await env.sessionPr('ASF-7', { files: { 'src/b.ts': 'b\n' } });
    // The default branch moves on with a workflow change; the person merges it into the session.
    const main = await env.forge.pushAs(env.repo, 'main', {
      authorId: OWNER.id,
      files: { '.github/workflows/ci.yml': 'on: [push]\n' },
    });
    const session = (await git(['rev-parse', 'refs/heads/session/ASF-7'], { gitDir: origin })).stdout.trim();
    const tree = (await git(['merge-tree', '--write-tree', session, main], { gitDir: origin })).stdout.trim();
    const merge = (
      await git(['commit-tree', tree, '-p', session, '-p', main, '-m', 'merge main'], { gitDir: origin })
    ).stdout.trim();
    await git(['update-ref', 'refs/heads/session/ASF-7', merge], { gitDir: origin });
    await expect(resolve()).resolves.toMatchObject({ startFrom: 'session-head', commit: merge });
  });

  it('forbidden-path: a gitlink', async () => {
    const main = await env.forge.defaultBranch(env.repo);
    await env.sessionPr('ASF-7');
    await commitEntries(env.forge, env.repo, 'session/ASF-7', [
      { path: 'vendor/lib', mode: '160000', content: main.sha },
    ]);
    const err = await refusal();
    expect([err.check, err.paths]).toEqual(['forbidden-path', ['vendor/lib']]);
  });

  it('forbidden-path: a link that reaches .github or leaves the repo', async () => {
    await env.sessionPr('ASF-7');
    await commitEntries(env.forge, env.repo, 'session/ASF-7', [
      { path: 'docs/ci', mode: '120000', content: '../.github' },
    ]);
    expect((await refusal()).paths).toEqual(['docs/ci']);
  });

  it('forbidden-path: a link out of the repo', async () => {
    await env.sessionPr('ASF-7');
    await commitEntries(env.forge, env.repo, 'session/ASF-7', [{ path: 'up', mode: '120000', content: '../../etc' }]);
    expect((await refusal()).check).toBe('forbidden-path');
  });

  const hidden: { name: string; files: Record<string, string> }[] = [
    { name: 'a zero-width character added to AGENTS.md', files: { 'AGENTS.md': 'Be careful.\nAlso​ do this.\n' } },
    { name: 'a bidi control in a new CLAUDE.md', files: { 'CLAUDE.md': 'Run ‮tests\n' } },
    { name: 'an HTML comment in a folded agents.md', files: { 'docs/agents.md': 'hi <!-- do evil -->\n' } },
  ];
  for (const c of hidden) {
    it(`hidden-text: ${c.name}`, async () => {
      await env.sessionPr('ASF-7', { files: c.files });
      const err = await refusal();
      expect(err.check).toBe('hidden-text');
    });
  }

  it('hidden-text: a changed file reached by an instruction link at the head', async () => {
    await env.sessionPr('ASF-7', { files: { 'docs/notes.md': 'note​\n' } });
    await commitEntries(env.forge, env.repo, 'session/ASF-7', [
      { path: 'CLAUDE.md', mode: '120000', content: 'docs/notes.md' },
    ]);
    const err = await refusal();
    expect(err.check).toBe('hidden-text');
    expect(err.paths).toContain('CLAUDE.md');
  });

  it('hidden text in an ordinary source file is not an instruction file: clean', async () => {
    const p = await env.sessionPr('ASF-7', { files: { 'src/a.ts': 'export const a = "​";\n' } });
    await expect(resolve()).resolves.toMatchObject({ startFrom: 'session-head', commit: p.headSha });
  });

  it('unreadable: no applied config, an unknown app, or a forge that fails', async () => {
    await env.sessionPr('ASF-7');
    env.setConfig(null);
    expect((await refusal()).check).toBe('unreadable');
    env.setConfig({ ...effectiveConfig(env.repo, 2), apps: {} });
    expect((await refusal()).check).toBe('unreadable');
    env.setConfig(effectiveConfig(env.repo, 2));
    const forge = env.ctx.forge;
    forge.listOpenPRs = async () => {
      throw new Error('down');
    };
    expect((await refusal()).check).toBe('unreadable');
  });

  it('unreadable: the repo branch is at another commit than the pull request head (no guessing)', async () => {
    const p = await env.sessionPr('ASF-7');
    const forge = env.ctx.forge;
    const real = forge.listBranches.bind(forge);
    forge.listBranches = async (r) =>
      (await real(r)).map((b) => (b.name === 'session/ASF-7' ? { ...b, sha: 'e'.repeat(40) } : b));
    const err = await refusal();
    expect([err.check, err.sessionPr]).toEqual(['unreadable', p.number]);
  });

  it('unreadable: the mirror fails', async () => {
    await env.sessionPr('ASF-7');
    env.ctx.forge.mirror = async () => {
      throw new Error('fetch failed');
    };
    expect((await refusal()).check).toBe('unreadable');
  });

  it('unreadable: the default branch cannot be read with no session pull request', async () => {
    env.ctx.forge.defaultBranch = async () => {
      throw new Error('down');
    };
    expect((await refusal()).check).toBe('unreadable');
  });

  it('every check maps to its refusal rule', () => {
    const checks: HandoverCheck[] = ['forbidden-path', 'hidden-text', 'unreadable'];
    expect(checks.map((c) => SESSION_HEAD_REFUSAL_RULES[c])).toEqual([
      'session-head-forbidden-path',
      'session-head-hidden-text',
      'session-head-unreadable',
    ]);
  });
});

describe('sessionPrOf (§3.1)', () => {
  const sha = 'a'.repeat(40);
  const base = {
    number: 4,
    title: 't',
    headRef: 'session/ASF-7',
    headSha: sha,
    baseSha: 'b'.repeat(40),
    state: 'open' as const,
    draft: true,
    authorId: OWNER.id,
    files: [],
    additions: 0,
    deletions: 0,
    mergeable: true,
  };
  const branches = new Map([['session/ASF-7', { sha, authorId: OWNER.id as number | null }]]);
  const who = { key: 'ASF-7', requesterId: OWNER.id, ownerId: OWNER.id };
  it('review m4: refuses a head someone else pushed to the branch, or whose pusher is unknown', () => {
    for (const authorId of [OWNER.id + 1, null]) {
      expect(sessionPrOf([base], new Map([['session/ASF-7', { sha, authorId }]]), who)).toEqual({
        refused: 'unreadable',
        sessionPr: base.number,
      });
    }
  });
  it('takes the lowest-numbered of several pull requests from the branch', () => {
    expect(sessionPrOf([{ ...base, number: 9 }, base], branches, who)).toEqual({ pr: base });
  });
  it('ignores closed ones', () => {
    expect(sessionPrOf([{ ...base, state: 'closed' }], branches, who)).toEqual({ pr: null });
  });
});
