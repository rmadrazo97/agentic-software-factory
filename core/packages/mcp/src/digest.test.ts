// v0.4 §3.2 (invariants 28, 31 and 36): the MCP `digest` tool. Its schema is the catalogue's; it
// is read-only and kept off `/session`; `claimPost` is the Slack door's and is refused here before
// anything is called; the answer is the strict view, masked again, with no title or person field.
import { ACTIONS, DigestViewSchema, MCP_SESSION_ACTION_NAMES, MCP_SESSION_EXCLUDED, type VerifiedUser } from '@asf/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Principal } from './authorize.js';
import { callTool } from './calls.js';
import { StubInvoker } from './testing/fakes.js';
import { annotationsOf, type DoorTool, findTool, toolInputJsonSchema, toolsFor } from './tools.js';

const OWNER: VerifiedUser = { login: 'owner', id: 4242 };
const owner: Principal = { kind: 'owner', user: OWNER };
const GH_TOKEN = `ghp_${'A1b2C3d4'.repeat(5)}`;
const source = {
  forRunToken: async () => null,
  forSession: async () => null,
};

const VIEW = DigestViewSchema.parse({
  window: {
    week: '2026-W49',
    start: '2026-11-30T00:00:00.000Z',
    end: '2026-12-07T00:00:00.000Z',
    weeks: 1,
    countsOnly: false,
    early: false,
  },
  heartbeat: [{ n: 1, label: 'changes released', value: 5, count: 5, note: 'merged, not released' }],
  needsYou: [
    { key: 'ASF-12', app: 'my-app', kind: 'brief', ageDays: 0 },
    { key: 'ASF-9', app: 'my-app', kind: 'failed-run', ageDays: 1 },
    { key: 'ASF-7', app: 'my-app', kind: 'question', ageDays: 2 },
  ],
  needsYouMore: 1,
  limitFailures: [{ key: 'ASF-9', app: 'my-app', branch: 'asf/ASF-9' }],
  refusals: [{ check: 'forbidden-path', count: 1 }],
  unverified: 0,
  export: { on: true, backlog: 0, oldestAgeSeconds: null },
});

let invoker: StubInvoker;
beforeEach(() => {
  invoker = new StubInvoker();
  invoker.answers.digest = () => structuredClone(VIEW);
});

function digestTool(endpoint: 'mcp' | 'session' = 'mcp'): DoorTool | null {
  return findTool(toolsFor(owner, endpoint, invoker), 'digest');
}

async function call(args: unknown) {
  const tool = digestTool();
  if (!tool) throw new Error('no digest tool');
  return callTool(owner, tool, args, { source, invoke: invoker });
}

describe('the digest tool', () => {
  it('its input schema equals the catalogue’s; it is read-only', () => {
    const tool = digestTool();
    expect(tool).toMatchObject({ kind: 'action', action: 'digest', description: ACTIONS.digest.summary });
    const { $schema: _s, ...catalogue } = z.toJSONSchema(ACTIONS.digest.input, { io: 'input' }) as Record<
      string,
      unknown
    >;
    expect(tool?.inputSchema).toEqual({ ...catalogue, type: 'object' });
    expect(tool?.inputSchema).toEqual(toolInputJsonSchema(ACTIONS.digest.input));
    expect(tool && annotationsOf(tool)).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
  });

  it('is not on /session, and a run token never sees it', () => {
    expect(MCP_SESSION_EXCLUDED).toContain('digest');
    expect(MCP_SESSION_ACTION_NAMES).not.toContain('digest');
    expect(digestTool('session')).toBeNull();
    expect(findTool(toolsFor({ kind: 'run', token: 'asfr.x' }, 'mcp', invoker), 'digest')).toBeNull();
  });

  it('calls digest once as the mcp door and answers the view', async () => {
    const r = await call({ week: '2026-W49' });
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent).toEqual(VIEW);
    expect(invoker.calls).toEqual([{ name: 'digest', input: { week: '2026-W49' }, door: 'mcp' }]);
  });

  it('claimPost is the Slack door’s: refused (forbidden, door) before anything is called', async () => {
    const r = await call({ claimPost: true });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ error: { code: 'forbidden', rule: 'door' } });
    expect(invoker.calls).toEqual([]);
  });

  it('a malformed week calls nothing', async () => {
    for (const week of ['2026-W54', 'next', '2026-w49']) {
      const r = await call({ week });
      expect(r.isError, week).toBe(true);
      expect(r.structuredContent, week).toMatchObject({ error: { code: 'invalid-input' } });
    }
    expect(invoker.calls).toEqual([]);
  });

  it('a view with a title or person field is not passed on (inv-31, inv-36)', async () => {
    invoker.answers.digest = () =>
      ({
        ...VIEW,
        needsYou: VIEW.needsYou.map((r) => ({ ...r, title: 'SECRET-TITLE' })),
      }) as never;
    const r = await call({});
    expect(r).toEqual({ isError: true, content: [{ type: 'text', text: 'refused: unavailable' }] });
    invoker.answers.digest = () => ({ ...VIEW, requester: 'SECRET-LOGIN' }) as never;
    expect(JSON.stringify(await call({}))).not.toContain('SECRET');
  });

  it('the answer is masked again', async () => {
    invoker.answers.digest = () => ({
      ...VIEW,
      limitFailures: [{ key: 'ASF-9', app: 'my-app', branch: `asf/${GH_TOKEN}` }],
    });
    const r = await call({});
    expect(r.isError).toBeUndefined();
    expect(JSON.stringify(r)).not.toContain(GH_TOKEN);
    expect(JSON.stringify(r.structuredContent)).toContain('asf/[github-token]');
  });
});
