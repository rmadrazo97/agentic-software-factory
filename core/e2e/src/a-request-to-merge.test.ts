// Scenario (a), plan §15: request → triage → accept → run → PR → verify → owner approval → merge.
// The owner uses the real CLI bin for accept and status; everything else is the real service.
import { briefSha256, isFactoryBranch, VERIFY_STATUS_CONTEXT } from '@asf/api';
import { git } from '@asf/seams';
import { FAKE_CLAUDE_EDIT_FILE } from '@asf/seams/fakes';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cacheUserToken, ensureCliBuilt, factory, factoryAtTerminal } from './support/cli.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import { OWNER } from './support/repo.js';
import { verifyTools, verifyToolsOf } from './support/session.js';
import { API_TOKEN, BRIEF, USER_TOKEN, World } from './support/world.js';

describe.skipIf(!hasDatabase)('(a) request to merge', () => {
  let w: World;
  beforeAll(ensureCliBuilt, 180_000);
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('request, triage, accept on the CLI, build, PR, verify, approval on the head, merge', async () => {
    w = await World.create('a');
    const text = 'Add a --json flag to the export command';

    // Request; the next tick triages it (no tool, no checkout, the masked text on stdin only).
    const { key } = await w.client.request({ app: w.app, text });
    expect(key).toBe('ASF-1');
    expect((await w.item(key)).item.state).toBe('created');
    await w.tick();
    const triage = w.sandbox.of('triage');
    expect(triage).toHaveLength(1);
    expect(triage[0]?.stdin).toContain(text);
    expect(triage[0]?.worktree).toEqual([]);
    expect(triage[0]?.argv[triage[0].argv.indexOf('--tools') + 1]).toBe('');
    const triaged = await w.item(key);
    expect(triaged.item.state).toBe('triaged');
    expect(triaged.brief).toMatchObject({ ...BRIEF, version: 1, status: 'draft', acceptable: true });
    expect(triaged.run).toBeNull();
    const needs = await w.client.needsYou({});
    expect(needs.rows.map((r) => r.id)).toEqual([`brief:${key}:1`]);

    // Accept on the CLI: it prints the whole brief and sends only after the key is typed.
    await cacheUserToken(w);
    // Piped input is never read as the typed key (review M2): a script cannot accept.
    const piped = await factory(w, ['accept', key], `${key}\n`);
    expect(piped.code).toBe(1);
    expect(piped.stderr).toContain('needs a person at a terminal');
    const wrong = await factoryAtTerminal(w, ['accept', key], 'ASF-2\n');
    expect(wrong.code).toBe(1);
    expect((await w.item(key)).item.state).toBe('triaged');
    expect(w.forge.verifyCalls).toBe(0);
    const acc = await factoryAtTerminal(w, ['accept', key], `${key}\n`);
    expect(acc.code).toBe(0);
    expect(acc.stdout).toContain(BRIEF.intent);
    expect(acc.stdout).toContain(BRIEF.acceptance[1]);
    expect(acc.stdout).toMatch(/Accepted ASF-1: run [0-9a-f-]{36} is queued/);
    expect(w.forge.verifyCalls).toBe(1);
    const queued = await w.item(key);
    expect(queued.item.state).toBe('queued');
    expect(queued.brief?.status).toBe('accepted');
    expect(queued.brief?.sha256).toBe(briefSha256(BRIEF));
    const runId = queued.run?.id as string;
    expect(queued.run).toMatchObject({ state: 'queued', fixSteps: 0, branch: `factory/${key}-${runId}` });

    // The run: one build step; the agent reads its input through the MCP door, never argv or env.
    await w.tick();
    const build = w.sandbox.of('build-or-fix');
    expect(build).toHaveLength(1);
    expect(build[0]?.input).toMatchObject({ kind: 'build', key, brief: { title: BRIEF.title, intent: BRIEF.intent } });
    for (const e of w.sandbox.execs) {
      // FAKE_CLAUDE_SCRIPT is the fake's own script (its scripted outputs), not service input.
      const { FAKE_CLAUDE_SCRIPT: _script, ...env } = e.env;
      const exposed = JSON.stringify([e.argv, env, e.stdin, e.harnessFiles]);
      expect(exposed).not.toContain(BRIEF.intent);
      expect(exposed).not.toContain(API_TOKEN);
      expect(exposed).not.toContain(USER_TOKEN);
    }
    const waitingCi = await w.item(key);
    expect(waitingCi.item.state).toBe('running');
    expect(waitingCi.run).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    const pr = await w.pr(key);
    expect(isFactoryBranch(pr.headRef)).toBe(true);
    expect(pr.headRef).toBe(`factory/${key}-${runId}`);
    expect(pr.authorId).toBe(w.forge.appId);
    expect(pr.files).toEqual([FAKE_CLAUDE_EDIT_FILE]);
    const body = w.forge.prText(w.repo, pr.number);
    expect(body.title).toBe(`${key}: ${BRIEF.title}`);
    expect(body.body).toMatch(/claim \(not verified\)/);
    const commit = (await git(['log', '-1', '--format=%B', pr.headSha], { gitDir: w.forge.originDir(w.repo) })).stdout;
    expect(commit).toContain(`Refs: ${key}`);
    expect(commit).toContain(`Run: ${runId}`);

    // CI goes green; verify runs on the head and writes the review brief; tier approve-merge.
    await w.ci(key, 'success');
    await w.tick();
    const verify = w.sandbox.of('verify');
    expect(verify).toHaveLength(1);
    expect(verify[0]?.input).toMatchObject({ kind: 'verify', key, headSha: pr.headSha, diffTruncated: false });
    // v0.6 §3.4: on the seat box, no built-in tool; reading only through the `factory` MCP tools.
    // v0.7 3.5: in the microVM, the read-only built-in tools and `get_step_input`.
    expect(verifyTools(verify[0]?.argv ?? [])).toEqual(verifyToolsOf(w));
    const inReview = await w.item(key);
    expect(inReview.item.state).toBe('in_review');
    expect(inReview.run).toMatchObject({ state: 'waiting', waitKind: 'review', tier: 'approve-merge' });
    const checks = await w.forge.checks(w.repo, pr.headSha);
    expect(checks).toContainEqual({ name: VERIFY_STATUS_CONTEXT, status: 'success' });
    const comments = w.forge.comments(w.repo, pr.number);
    expect(comments.some((c) => c.includes(key) && c.includes(runId) && c.includes('approve-merge'))).toBe(true);
    expect((await w.client.needsYou({})).rows).toMatchObject([{ kind: 'run-pr', key, tier: 'approve-merge' }]);

    // Nothing merges without the owner: a stranger's approval does not count.
    await w.review(key, 'approved', '', 4242);
    await w.tick();
    expect((await w.item(key)).item.state).toBe('in_review');

    // The owner approves the head; the service merges (squash, key in the title).
    await w.review(key, 'approved');
    await w.tick();
    const merged = await w.item(key);
    expect(merged.item.state).toBe('merged');
    expect(merged.run).toMatchObject({ state: 'done', tier: 'approve-merge' });
    expect((await w.forge.getPR(w.repo, pr.number)).state).toBe('merged');
    const main = await w.forge.defaultBranch(w.repo);
    const subject = (await git(['log', '-1', '--format=%s', main.sha], { gitDir: w.forge.originDir(w.repo) })).stdout;
    expect(subject.trim()).toBe(`${BRIEF.title} (${key})`);
    const tree = await git(['ls-tree', '--name-only', main.sha], { gitDir: w.forge.originDir(w.repo) });
    expect(tree.stdout.split('\n')).toContain(FAKE_CLAUDE_EDIT_FILE);

    // The CLI shows the end state; needs-you is empty.
    const st = await factory(w, ['status', key, '--json']);
    expect(st.code).toBe(0);
    expect(JSON.parse(st.stdout)).toMatchObject({ kind: 'item', item: { key, state: 'merged' } });
    expect((await w.client.needsYou({})).rows).toEqual([]);

    // The run log: every state change has its row; the owner's actions are the owner's.
    const events = await w.events();
    const names = events.map((e) => e.event);
    for (const e of ['brief.accepted', 'run.created', 'run.claimed', 'publish.done', 'checks.finished', 'tier.chosen'])
      expect(names).toContain(e);
    expect(events.find((e) => e.event === 'brief.accepted')?.actor).toBe(`owner:${OWNER.id}@cli`);
    const logged = JSON.stringify(events) + w.log.lines.join('\n');
    expect(logged).not.toContain(USER_TOKEN);
    expect(logged).not.toContain(API_TOKEN);
    expect(logged).not.toContain(BRIEF.intent);
    expect(await w.fakeSandbox.list()).toEqual([]);
  }, 120_000);
});
