// GH-115 part 3 (specs/GH-115/3-adjust-cancel-answer.md): the console's decision proof (the nonce,
// the owner's GitHub user token, the sign-in time) is the console door's alone. The MCP `answer`
// tool lists none of it, and an MCP `answer` carrying any of it is refused as invalid input before
// anything is called: a user token never travels through an agent's door.
import { ACTIONS, actionInputSchema, type VerifiedUser } from '@asf/api';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Principal } from './authorize.js';
import { callTool } from './calls.js';
import { StubInvoker } from './testing/fakes.js';
import { findTool, toolsFor } from './tools.js';

const OWNER: VerifiedUser = { login: 'owner', id: 4242 };
const owner: Principal = { kind: 'owner', user: OWNER };
const source = { forRunToken: async () => null, forSession: async () => null };
const CONSOLE_ONLY = ['nonce', 'userToken', 'signedInAt'] as const;
const PROOF = { nonce: 'n'.repeat(43), userToken: 'ghu_x', signedInAt: '2026-12-12T08:00:00.000Z' };
const ANSWER = { key: 'ASF-1', answers: [{ n: 1, text: 'a' }] };

let invoker: StubInvoker;
beforeEach(() => {
  invoker = new StubInvoker();
  invoker.answers.answer = () => ({ key: 'ASF-1', runId: '00000000-0000-4000-8000-000000000001', state: 'queued' });
});

function answerTool() {
  const tool = findTool(toolsFor(owner, 'mcp', invoker), 'answer');
  if (!tool) throw new Error('no answer tool');
  return tool;
}

describe('GH-115 part 3: the MCP answer tool holds no console-only field', () => {
  it('lists no nonce, userToken or signedInAt; the console’s own input has them', () => {
    const props = Object.keys((answerTool().inputSchema as { properties?: object }).properties ?? {});
    expect(props.sort()).toEqual(['answers', 'key']);
    for (const f of CONSOLE_ONLY) expect(props).not.toContain(f);
    // Only the console door's schema takes them (the MCP door parses with the listed one).
    expect(actionInputSchema('answer', 'mcp')).toBe(ACTIONS.answer.input);
    expect(actionInputSchema('answer', 'console').safeParse({ ...ANSWER, ...PROOF }).success).toBe(true);
  });

  it('an answer carrying any of them is refused invalid-input; nothing is called', async () => {
    for (const f of CONSOLE_ONLY) {
      const r = await callTool(owner, answerTool(), { ...ANSWER, [f]: PROOF[f] }, { source, invoke: invoker });
      expect(r.isError, f).toBe(true);
      expect(r.structuredContent, f).toMatchObject({ error: { code: 'invalid-input' } });
    }
    expect(invoker.calls).toEqual([]);
    // Without them the same call goes through.
    const ok = await callTool(owner, answerTool(), ANSWER, { source, invoke: invoker });
    expect(ok.isError).toBeUndefined();
    expect(invoker.names()).toEqual(['answer']);
  });
});
