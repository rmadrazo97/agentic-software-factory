// plan-ofs WP7c (§7.6, §10 S8): the `settings_propose` tool. Listed to an owner session on `/mcp`
// only while the service serves `settingsPropose`; never on `/session`, never to a run token. A call
// from either is refused before the handler, and so is a call while it is not served.
import type { OptionalActionInput, VerifiedUser } from '@asf/api';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Principal } from './authorize.js';
import { callTool } from './calls.js';
import { StubInvoker } from './testing/fakes.js';
import { annotationsOf, SETTINGS_DOOR_TOOL, toolsFor } from './tools.js';

const OWNER: VerifiedUser = { login: 'owner', id: 4242 };
const owner: Principal = { kind: 'owner', user: OWNER };
const run: Principal = { kind: 'run', token: 'r'.repeat(43) };
const source = { forRunToken: async () => null, forSession: async () => null };
const ARGS = { edits: [{ kind: 'setOperation', key: 'dailyRunCap', value: 5 }], reason: 'r' };
const OUT = { pr: { number: 3, url: 'https://github.com/o/c/pull/3' }, branch: 'factory/settings/x-1', files: [] };

let invoker: StubInvoker;
let seen: OptionalActionInput<'settingsPropose'>[];
let on: boolean;
const deps = () => ({
  source,
  invoke: invoker,
  settingsPropose: async (i: OptionalActionInput<'settingsPropose'>) => {
    seen.push(i);
    return OUT;
  },
  settingsOn: () => on,
});
beforeEach(() => {
  invoker = new StubInvoker();
  seen = [];
  on = true;
});

const names = (p: Principal, e: 'mcp' | 'session', withSettings: boolean) =>
  toolsFor(p, e, invoker, false, [], false, false, withSettings).map((t) => t.name);

describe('settings_propose (§7.6)', () => {
  it('listed only to an owner on /mcp while served; never on /session or to a run token', () => {
    expect(names(owner, 'mcp', true)).toContain('settings_propose');
    expect(names(owner, 'mcp', false)).not.toContain('settings_propose');
    expect(names(owner, 'session', true)).not.toContain('settings_propose');
    expect(names(run, 'mcp', true)).not.toContain('settings_propose');
    expect(annotationsOf(SETTINGS_DOOR_TOOL)).toMatchObject({ readOnlyHint: false, idempotentHint: false });
  });

  it('an owner on /mcp calls the service with the verified owner', async () => {
    const r = await callTool(owner, SETTINGS_DOOR_TOOL, ARGS, deps(), 'mcp');
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent).toEqual(OUT);
    expect(seen).toEqual([ARGS]);
  });

  it('a run token, /session or a call while not served reaches nothing', async () => {
    for (const [p, e] of [
      [run, 'mcp'],
      [owner, 'session'],
    ] as const) {
      const r = await callTool(p, SETTINGS_DOOR_TOOL, ARGS, deps(), e);
      expect(r.isError).toBe(true);
      expect(r.content).toEqual([{ type: 'text', text: 'refused: malformed' }]);
    }
    on = false;
    expect((await callTool(owner, SETTINGS_DOOR_TOOL, ARGS, deps(), 'mcp')).isError).toBe(true);
    expect(seen).toEqual([]);
  });

  it('arguments outside the served union are refused as invalid input', async () => {
    const r = await callTool(owner, SETTINGS_DOOR_TOOL, { edits: [{ kind: 'addApp' }], reason: 'r' }, deps(), 'mcp');
    expect(r.structuredContent).toMatchObject({ error: { code: 'invalid-input' } });
    expect(seen).toEqual([]);
  });
});
