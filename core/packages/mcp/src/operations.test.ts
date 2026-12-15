// plan-ofs WP7b: the MCP `operations` tool. Listed to an owner on `/mcp` only while the service
// serves it (the applied tree is OFS); never on `/session`, never to a run token; read-only; a call
// while off, or from anything but an owner on `/mcp`, reaches no handler.
import { OPTIONAL_ACTIONS, type OperationsView, type VerifiedUser } from '@asf/api';
import { describe, expect, it } from 'vitest';
import type { Principal } from './authorize.js';
import { callTool } from './calls.js';
import { StubInvoker } from './testing/fakes.js';
import { annotationsOf, findTool, OPERATIONS_DOOR_TOOL, toolInputJsonSchema, toolsFor } from './tools.js';

const OWNER: VerifiedUser = { login: 'owner', id: 4242 };
const owner: Principal = { kind: 'owner', user: OWNER };
const source = { forRunToken: async () => null, forSession: async () => null };
const VIEW: OperationsView = {
  appliedCommit: 'a'.repeat(40),
  operations: {
    paused: true,
    pauseReason: 'code',
    pausedApps: [],
    dailyRunCap: 10,
    liveSteps: 1,
    sessionPollSeconds: 60,
  },
  code: { paused: true },
  scopes: [],
  restartNeeded: ['host.yaml'],
  drift: { checkedAt: null, items: [] },
};

describe('the operations tool', () => {
  it('listed to an owner on /mcp only while on; never on /session or to a run token', () => {
    const invoker = new StubInvoker();
    expect(findTool(toolsFor(owner, 'mcp', invoker), 'operations')).toBeNull();
    expect(findTool(toolsFor(owner, 'mcp', invoker, false, [], false, true), 'operations')).toEqual(
      OPERATIONS_DOOR_TOOL,
    );
    expect(findTool(toolsFor(owner, 'session', invoker, false, [], false, true), 'operations')).toBeNull();
    expect(
      findTool(toolsFor({ kind: 'run', token: 'asfr.x' }, 'mcp', invoker, false, [], false, true), 'operations'),
    ).toBeNull();
    expect(OPERATIONS_DOOR_TOOL.inputSchema).toEqual(toolInputJsonSchema(OPTIONAL_ACTIONS.operations.input));
    expect(annotationsOf(OPERATIONS_DOOR_TOOL)).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  });

  it('a call while on reaches the handler as the owner; while off, or not an owner on /mcp, it does not', async () => {
    const seen: unknown[] = [];
    const on = { value: true };
    const deps = {
      source,
      invoke: new StubInvoker(),
      operations: async (_input: unknown, caller: unknown) => {
        seen.push(caller);
        return VIEW;
      },
      operationsOn: () => on.value,
    };
    const ok = await callTool(owner, OPERATIONS_DOOR_TOOL, {}, deps);
    expect(ok.isError).toBeFalsy();
    expect(ok.structuredContent).toEqual(VIEW);
    expect(seen).toEqual([{ door: 'mcp', user: { login: 'owner', id: 4242 } }]);
    expect((await callTool(owner, OPERATIONS_DOOR_TOOL, { junk: 1 }, deps)).isError).toBe(true);
    expect((await callTool(owner, OPERATIONS_DOOR_TOOL, {}, deps, 'session')).isError).toBe(true);
    expect((await callTool({ kind: 'run', token: 'asfr.x' }, OPERATIONS_DOOR_TOOL, {}, deps)).isError).toBe(true);
    on.value = false;
    expect((await callTool(owner, OPERATIONS_DOOR_TOOL, {}, deps)).isError).toBe(true);
    expect(seen).toHaveLength(1);
  });
});
