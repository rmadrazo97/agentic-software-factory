// v1.x ASK scenarios (plan-v1.x §4 "ASK"; wave 1 wiring). With `DeployConfig.ask` set and the locked
// core pack holding `core:answer`, `ask` is served on the doors. One question is one `ask` run (no
// item, brief, branch or pull request) with one `ask` step over the mount (AGENTS.md and context/
// files only), no credential and nothing but the model; its quotes are checked in the files.
// E-ASK-a: an answer with two checked quotes (a made-up third is dropped, ASK-2).
// E-ASK-b: a person without read access to an app gets nothing from it (ASK-1).
// Off (inv-X-1): no route and no tool; X-4: a malformed `ask` block refuses the start.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { signIn, tool, tools, value } from './support/mcp.js';
import { World } from './support/world.js';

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

async function askWorld(tag: string, o: { foreign?: boolean; ask?: unknown; oauth?: boolean; local?: boolean } = {}) {
  return World.create(tag, {
    ...(o.oauth ? { oauth: true } : {}),
    ...(o.local ? { local: true, route: 'seat' as const } : {}),
    files: { 'AGENTS.md': AGENTS, 'context/glossary.md': GLOSSARY },
    deployExtra: { ask: o.ask ?? {} },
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
  afterEach(async () => w?.close());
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
    const events = await w.events();
    expect(events.find((e) => e.event === 'ask.answered')?.data).toEqual({ claims: 2, dropped: 1, repos: 1 });
    // The question is data: it is stored masked in the ask log only, never in the run log.
    expect(JSON.stringify(events)).not.toContain('refunds take');
  });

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
  });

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
  });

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
  });

  it('off (inv-X-1): without DeployConfig.ask there is no route and no tool; X-4: a malformed block refuses the start', async () => {
    w = await World.create('cxoff', { oauth: true });
    await expect(w.client.ask({ question: 'anything?' })).rejects.toMatchObject({ code: 'not-found' });
    const bearer = await signIn(w);
    expect((await tools(w, bearer)).map((t) => t.name)).not.toContain('ask');
    await w.close();
    await expect(askWorld('cxbad', { ask: { model: 'big' } })).rejects.toThrow(/ask/);
  });
});
