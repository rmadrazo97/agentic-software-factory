// Decision 93: the MCP `slots` tool. Listed to an owner on `/mcp` only while the service serves
// `slots` (more than one sandbox slot); never on `/session`, never to a run token; read-only; a call
// from anything but an owner on `/mcp`, or with nothing wired, reaches no handler.
import { OPTIONAL_ACTIONS, type SlotsView, type VerifiedUser } from '@asf/api';
import { describe, expect, it } from 'vitest';
import type { Principal } from './authorize.js';
import { callTool } from './calls.js';
import { StubInvoker } from './testing/fakes.js';
import { annotationsOf, findTool, SLOTS_DOOR_TOOL, toolInputJsonSchema, toolsFor } from './tools.js';

const OWNER: VerifiedUser = { login: 'owner', id: 4242 };
const owner: Principal = { kind: 'owner', user: OWNER };
const source = { forRunToken: async () => null, forSession: async () => null };
const VIEW: SlotsView = {
  slots: [
    { slot: 1, vm: 'ok', toolchains: ['node@24'], login: 'ok', liveStep: { key: 'ASF-1', kind: 'build' } },
    { slot: 2, vm: 'unknown', toolchains: null, login: 'ok', liveStep: null },
  ],
};

describe('the slots tool', () => {
  it('listed to an owner on /mcp only while served; never on /session or to a run token', () => {
    const invoker = new StubInvoker();
    expect(findTool(toolsFor(owner, 'mcp', invoker), 'slots')).toBeNull();
    const served = (p: Principal, endpoint: 'mcp' | 'session') =>
      toolsFor(p, endpoint, invoker, false, [], false, false, false, true);
    expect(findTool(served(owner, 'mcp'), 'slots')).toEqual(SLOTS_DOOR_TOOL);
    expect(findTool(served(owner, 'session'), 'slots')).toBeNull();
    expect(findTool(served({ kind: 'run', token: 'asfr.x' }, 'mcp'), 'slots')).toBeNull();
    expect(SLOTS_DOOR_TOOL.inputSchema).toEqual(toolInputJsonSchema(OPTIONAL_ACTIONS.slots.input));
    expect(annotationsOf(SLOTS_DOOR_TOOL)).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  });

  it('a call reaches the handler as the owner; not an owner on /mcp, or nothing wired, it does not', async () => {
    const seen: unknown[] = [];
    const deps = {
      source,
      invoke: new StubInvoker(),
      slots: async (_input: unknown, caller: unknown) => {
        seen.push(caller);
        return VIEW;
      },
    };
    const ok = await callTool(owner, SLOTS_DOOR_TOOL, {}, deps);
    expect(ok.isError).toBeFalsy();
    expect(ok.structuredContent).toEqual(VIEW);
    expect(seen).toEqual([{ door: 'mcp', user: { login: 'owner', id: 4242 } }]);
    expect((await callTool(owner, SLOTS_DOOR_TOOL, { junk: 1 }, deps)).isError).toBe(true);
    expect((await callTool(owner, SLOTS_DOOR_TOOL, {}, deps, 'session')).isError).toBe(true);
    expect((await callTool({ kind: 'run', token: 'asfr.x' }, SLOTS_DOOR_TOOL, {}, deps)).isError).toBe(true);
    expect((await callTool(owner, SLOTS_DOOR_TOOL, {}, { source, invoke: new StubInvoker() })).isError).toBe(true);
    expect(seen).toHaveLength(1);
  });
});
