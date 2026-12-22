// v1.x ASK scenarios (plan-v1.x §4 "ASK"; wave 1 wiring). While the locked core pack holds
// `core:answer`, `ask` is served on the doors. One question is one `ask` run (no
// item, brief, branch or pull request) with one `ask` step over the mount (AGENTS.md and context/
// files only), no credential and nothing but the model; its quotes are checked in the files.
// E-ASK-a: an answer with two checked quotes (a made-up third is dropped, ASK-2).
// E-ASK-b: a person without read access to an app gets nothing from it (ASK-1).
// The console asks as the person signed in there. The old host switch is ignored.
import { ASK_LIMITS, createConsoleApiClient } from '@asf/api';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { signIn, tool, tools, value } from './support/mcp.js';
import { CONSOLE_API_TOKEN, USER_TOKEN, World } from './support/world.js';

const GLOSSARY = `# Glossary

A shipment is one parcel handed to a carrier, with its own tracking number.

Refunds are issued to the original payment method within five working days.
`;
const AGENTS = `# AGENTS

Deploys go out through the release workflow on Tuesdays only.
`;
const THEIRS = `# Their app

The pricing service rounds every total up to the next whole cent.
`;
const FOREIGN = { owner: 'octo-owner', name: 'their-app' } as const;

async function askWorld(
  tag: string,
  o: { foreign?: boolean; ask?: unknown; oauth?: boolean; local?: boolean; route?: 'anthropic-api' } = {},
) {
  return World.create(tag, {
    ...(o.oauth ? { oauth: true } : {}),
    ...(o.route ? { route: o.route } : {}),
    ...(o.local ? { local: true, route: 'seat' as const } : {}),
    files: { 'AGENTS.md': AGENTS, 'context/glossary.md': GLOSSARY },
    ...(o.ask === undefined ? {} : { deployExtra: { ask: o.ask } }),
    ...(o.foreign
      ? {
          foreignApp: FOREIGN,
          prepare: async (forge) => {
            await forge.addRepo(FOREIGN, { 'AGENTS.md': THEIRS, 'context/pricing.md': THEIRS });
          },
        }
      : {}),
  });
}

describe.skipIf(!hasDatabase)('(cx) ask: checked quotes from certified context', () => {
  let w: World;
  const cleanups: (() => void)[] = [];
  afterEach(async () => {
    for (const c of cleanups.splice(0)) c();
    await w?.close();
  });
  afterAll(dropTemplates);

  it('E-ASK-a: two checked quotes; a quote not in the file is dropped; one ask run, nothing published', async () => {
    w = await askWorld('cx');
    const commit = (await w.forge.defaultBranch(w.repo)).sha;
    w.script('edit', {
      ask: {
        claims: [
          {
            quote: 'Refunds are issued to the original payment method within five working days.',
            scope: 'control',
            path: 'context/glossary.md',
            commit,
          },
          {
            quote: 'Deploys go out through the release workflow on Tuesdays only.',
            scope: 'control',
            path: 'AGENTS.md',
            commit,
          },
          {
            quote: 'Refunds are instant and always in cash, every single time.',
            scope: 'control',
            path: 'AGENTS.md',
            commit,
          },
        ],
      },
    } as never);
    const r = await w.client.ask({ question: 'How long do refunds take, and when do deploys go out?' });
    expect(r.notFound).toBe(false);
    expect(r.claims.map((c) => [c.scope, c.path, c.quote])).toEqual([
      ['control', 'context/glossary.md', 'Refunds are issued to the original payment method within five working days.'],
      ['control', 'AGENTS.md', 'Deploys go out through the release workflow on Tuesdays only.'],
    ]);
    // One ask run, done; one ask step; no item, branch or pull request.
    const runs = (await w.store.listRuns({ limit: 10 })).filter((x) => x.trigger === 'ask');
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ state: 'done', agent: 'core:answer', prNumber: null });
    expect((await w.store.listSteps({ runId: runs[0]?.id ?? '' })).map((s) => s.kind)).toEqual(['ask']);
    // The step's worktree is the mount: context files only, never code.
    const step = w.sandbox.of('ask')[0];
    expect(step?.worktree.sort()).toEqual(['control/AGENTS.md', 'control/context/glossary.md']);
    expect(step?.input).toMatchObject({ kind: 'ask', scopes: [{ scope: 'control', commit }] });
    // The answer doesn't wait for its log line, so the line may land just after it.
    const answered = async () => (await w.events()).find((e) => e.event === 'ask.answered')?.data;
    await vi.waitFor(async () => expect(await answered()).toEqual({ claims: 2, dropped: 1, repos: 1 }), 5000);
    const events = await w.events();
    // The question is data: it is stored masked in the ask log only, never in the run log.
    expect(JSON.stringify(events)).not.toContain('refunds take');
  }, 120_000);

  it('E-ASK-b: an app the person cannot read on the forge gives nothing, even when the agent cites it', async () => {
    w = await askWorld('cxb', { foreign: true });
    const commit = (await w.forge.defaultBranch(w.repo)).sha;
    const theirs = (await w.forge.defaultBranch(FOREIGN)).sha;
    w.script('edit', {
      ask: {
        claims: [
          {
            quote: 'The pricing service rounds every total up to the next whole cent.',
            scope: 'apps/their-app',
            path: 'context/pricing.md',
            commit: theirs,
          },
        ],
      },
    } as never);
    const r = await w.client.ask({ question: 'How are totals rounded?' });
    expect(r).toEqual({ claims: [], notFound: true });
    const step = w.sandbox.of('ask')[0];
    // ASK-1: the unreadable app's files never entered the sandbox.
    expect(step?.worktree.some((p) => p.startsWith('apps/'))).toBe(false);
    expect(step?.input).toMatchObject({ scopes: [{ scope: 'control', commit }] });

    // Granted read access, the same question gets the checked quote.
    w.forge.allowRead(FOREIGN, { login: 'octo-owner', id: 1001 });
    const again = await w.client.ask({ question: 'How are totals rounded?' });
    expect(again.claims.map((c) => c.scope)).toEqual(['apps/their-app']);
  }, 120_000);

  it('local mode (decision 80): the ask run on the seat route in the Lima VM', async () => {
    w = await askWorld('cxlocal', { local: true });
    const commit = (await w.forge.defaultBranch(w.repo)).sha;
    w.script('edit', {
      ask: {
        claims: [
          {
            quote: 'Deploys go out through the release workflow on Tuesdays only.',
            scope: 'control',
            path: 'AGENTS.md',
            commit,
          },
        ],
      },
    } as never);
    const r = await w.client.ask({ question: 'When do deploys go out?' });
    expect(r.claims).toHaveLength(1);
    const run = (await w.store.listRuns({ limit: 10 })).find((x) => x.trigger === 'ask');
    expect(run).toMatchObject({ state: 'done', route: 'seat', isolationDelivered: 'poc-vm' });
  }, 120_000);

  it('the MCP door lists `ask` to a signed-in owner and answers through the same checks', async () => {
    w = await askWorld('cxm', { oauth: true });
    const commit = (await w.forge.defaultBranch(w.repo)).sha;
    w.script('edit', {
      ask: {
        claims: [
          {
            quote: 'Deploys go out through the release workflow on Tuesdays only.',
            scope: 'control',
            path: 'AGENTS.md',
            commit,
          },
        ],
      },
    } as never);
    const bearer = await signIn(w);
    expect((await tools(w, bearer)).map((t) => t.name)).toContain('ask');
    const r = await value<{ claims: { path: string }[]; notFound: boolean }>(
      tool(w, bearer, 'ask', { question: 'When do deploys go out?' }),
    );
    expect(r.claims.map((c) => c.path)).toEqual(['AGENTS.md']);
  }, 120_000);

  it('on a key route the question’s model calls are let through and recorded', async () => {
    w = await askWorld('cxkey', { route: 'anthropic-api' });
    w.modelLoop({ max: 3, keepTrying: true });
    await w.client.ask({ question: 'When do deploys go out?' }).catch(() => null);
    expect(w.modelApi?.messages()).toHaveLength(3);
    const run = (await w.store.listRuns({ limit: 10 })).find((r) => r.trigger === 'ask');
    expect(run).toMatchObject({
      calls: 3,
      meterMode: 'count',
      startClass: 'background',
      budgetUsd: ASK_LIMITS.budgetUsd,
    });
  }, 120_000);

  it('the console’s search box: the person’s own sign-in, and only what that person can read', async () => {
    w = await askWorld('cxcon');
    const commit = (await w.forge.defaultBranch(w.repo)).sha;
    const quote = 'Deploys go out through the release workflow on Tuesdays only.';
    w.script('edit', { ask: { claims: [{ quote, scope: 'control', path: 'AGENTS.md', commit }] } } as never);
    const baseUrl = w.svc?.apiUrl ?? '';
    const console_ = createConsoleApiClient({ baseUrl, apiToken: CONSOLE_API_TOKEN });
    const r = await console_.ask({ question: 'When do deploys go out?' }, USER_TOKEN);
    expect(r.claims.map((c) => [c.path, c.quote])).toEqual([['AGENTS.md', quote]]);
    // The console's token alone names nobody: no answer, and no run.
    const runs = (await w.store.listRuns({ limit: 10 })).length;
    const res = await fetch(`${baseUrl}/v1/ask`, {
      method: 'POST',
      headers: { authorization: `Bearer ${CONSOLE_API_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'When do deploys go out?' }),
    });
    expect([res.status, ((await res.json()) as { error: { rule: string } }).error.rule]).toEqual([401, 'user-token']);
    // The right to read the repo taken away on GitHub: the same person gets nothing from it.
    w.forge.allowRead(w.repo, { login: 'octo-owner', id: 1001 }, false);
    expect(await console_.ask({ question: 'When do deploys go out?' }, USER_TOKEN)).toEqual({
      claims: [],
      notFound: true,
    });
    // That attempt counts, so it has its run row; no step ran for it.
    const after = await w.store.listRuns({ limit: 10 });
    expect(after).toHaveLength(runs + 1);
    const steps = await Promise.all(after.map((x) => w.store.listSteps({ runId: x.id })));
    expect(steps.flat()).toHaveLength(1);
  }, 120_000);

  it.each([{}, { model: 'big' }])(
    'an older host setting %j changes nothing: the pack decides',
    async (ask) => {
      w = await askWorld('cxold', { ask });
      w.script('edit', { ask: { claims: [] } } as never);
      expect(await w.client.ask({ question: 'anything?' })).toEqual({ claims: [], notFound: true });
    },
    120_000,
  );

  it('the owner says no: `ask: false` is off at every door; anything else stops the start in plain words', async () => {
    w = await askWorld('cxno', { ask: false, oauth: true });
    await expect(w.client.ask({ question: 'anything?' })).rejects.toMatchObject({ rule: 'not-enabled' });
    expect((await tools(w, await signIn(w))).map((t) => t.name)).not.toContain('ask');
    await expect(askWorld('cxbad', { ask: 'off' })).rejects.toThrow(/`deploy.ask` must be `false`/);
  }, 120_000);

  it('off: a pinned pack without `core:answer` answers nothing, and no tool is listed', async () => {
    w = await askWorld('cxoff', { oauth: true });
    expect(w.svc?.ctx.pack.agents.answer).toBeTruthy();
    // The loaded pack of this world only: as an older pack, it holds no such agent.
    const agents = w.svc?.ctx.pack.agents as Record<string, unknown>;
    const answer = agents.answer;
    delete agents.answer;
    cleanups.push(() => Object.assign(agents, { answer }));
    await expect(w.client.ask({ question: 'anything?' })).rejects.toMatchObject({ rule: 'not-enabled' });
    expect((await tools(w, await signIn(w))).map((t) => t.name)).not.toContain('ask');
    // It was on at the start, by the pack alone.
    expect(w.log.lines.some((l) => l.includes('startup.ask') && l.includes('true'))).toBe(true);
  }, 120_000);
});
