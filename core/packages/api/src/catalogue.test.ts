import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  ACCEPT_HANDOVER_TOOL,
  ACTION_NAMES,
  ACTIONS,
  CLI_ONLY_ACTIONS,
  CONSOLE_ACTIONS,
  CONSOLE_SIGNED_IN_ACTIONS,
  doorHolds,
  HTTP_ACTION_NAMES,
  MCP_ACTION_NAMES,
  MCP_SESSION_ACTION_NAMES,
  OPTIONAL_ACTION_NAMES,
  OPTIONAL_ACTIONS,
  OWNER_DECISION_ACTIONS,
  UNDO_ACTION,
} from './actions.js';
import { briefSha256, canonicalJson } from './canonical.js';
import { createApiClient } from './client.js';
import { ApiError } from './errors.js';
import { LOG_EVENTS, parseLogEntry, RUN_FAIL_CHECKS } from './events.js';
import { MCP_PUBLIC_TOOLS } from './remote-mcp.js';
import { STEP_KINDS, STEP_OUTPUT_SCHEMAS, stepOutputJsonSchema } from './steps.js';

describe('catalogue', () => {
  it('holds exactly the v0.8 actions (v0.1, answer, onboard, takeover, digest, close and replay) and GH-115 part 3 adjust and cancel', () => {
    expect([...ACTION_NAMES].sort()).toEqual(
      [
        'accept',
        'adjust',
        'cancel',
        'answer',
        'close',
        'config',
        'digest',
        'getStepInput',
        'kill',
        'needsYou',
        'onboard',
        'pause',
        'replay',
        'request',
        'resume',
        'retry',
        'status',
        'takeover',
        // Inbox reads.
        'whoami',
        'history',
      ].sort(),
    );
  });
  it('v0.3 §3.8, GH-115 part 2: accept has doors cli and console only, and no MCP tool', () => {
    expect(ACTIONS.accept.doors).toEqual(['cli', 'console']);
    expect(ACTIONS.accept.mcpTool).toBeNull();
    expect(doorHolds('slack', 'accept')).toBe(false);
    expect(doorHolds('mcp', 'accept')).toBe(false);
    expect(MCP_ACTION_NAMES).not.toContain('accept');
  });
  it('takeover (v0.2 review M1 under OAuth) is CLI only, mutating, with no MCP tool', () => {
    expect(ACTIONS.takeover.doors).toEqual(['cli']);
    expect(ACTIONS.takeover.mcpTool).toBeNull();
    expect(ACTIONS.takeover.mutates).toBe(true);
    expect(ACTIONS.takeover.path).toBe('/v1/takeover');
    expect(MCP_ACTION_NAMES).not.toContain('takeover');
    expect(MCP_SESSION_ACTION_NAMES).not.toContain('takeover');
  });
  it('invariant 28: every action but the CLI-only ones is on all three doors, with an MCP tool and an HTTP path', () => {
    for (const n of ACTION_NAMES.filter((x) => !(CLI_ONLY_ACTIONS as readonly string[]).includes(x))) {
      // GH-115 part 2: the console door holds `CONSOLE_ACTIONS` and nothing else (never replay or getStepInput).
      const want = (CONSOLE_ACTIONS as readonly string[]).includes(n)
        ? ['cli', 'console', 'mcp', 'slack']
        : ['cli', 'mcp', 'slack'];
      expect([...ACTIONS[n].doors].sort(), n).toEqual(want);
      expect(ACTIONS[n].mcpTool, n).not.toBeNull();
      expect(HTTP_ACTION_NAMES, n).toContain(n);
    }
    expect(doorHolds('mcp', 'getStepInput')).toBe(true);
    expect(ACTIONS.getStepInput.path).toBe('/v1/step-input');
  });
  it('the console door (2026-12-16): reads, run control and onboard; never takeover, replay, getStepInput or undo', () => {
    for (const n of ['takeover', 'replay', 'getStepInput'] as const) expect(doorHolds('console', n), n).toBe(false);
    expect(UNDO_ACTION.doors).toEqual(['cli']);
    // Every console action that changes state either names its signed-in person or carries its proof.
    const proofed: readonly string[] = ['accept', ...OWNER_DECISION_ACTIONS];
    for (const n of CONSOLE_ACTIONS) {
      const signedIn = (CONSOLE_SIGNED_IN_ACTIONS as readonly string[]).includes(n);
      expect(ACTIONS[n].mutates && !proofed.includes(n), n).toBe(signedIn);
    }
    for (const n of [
      'learnSuggestions',
      'vmToolchains',
      'slots',
      'operations',
      'contextFiles',
      'contextFile',
      'pipeline',
      'skills',
      'machines',
      'agents',
      'accessPeople',
      'accessChecks',
      'accessDecisions',
    ] as const) {
      expect(OPTIONAL_ACTIONS[n].doors, n).toContain('console');
      expect(OPTIONAL_ACTIONS[n].mutates, n).toBe(false);
    }
    // Every optional action on the console that changes state names its signed-in person in the
    // user-token header (`ask`, `settingsPropose`), or carries its proof in a strict body: the nonce,
    // the person's identity token and, for a review, the review token (`approve`, `requestChanges`).
    const headerPerson: readonly string[] = ['ask', 'settingsPropose'];
    const bodyProof = ['approve', 'requestChanges'] as const;
    for (const n of OPTIONAL_ACTION_NAMES) {
      const def = OPTIONAL_ACTIONS[n];
      if (!(def.doors as readonly string[]).includes('console') || !def.mutates) continue;
      expect(headerPerson.includes(n) || (bodyProof as readonly string[]).includes(n), n).toBe(true);
    }
    for (const n of bodyProof) {
      const shape = (OPTIONAL_ACTIONS[n].input as unknown as z.ZodObject).shape;
      for (const f of ['nonce', 'userToken', 'reviewToken', 'headSha'])
        expect(shape[f]?.safeParse(undefined).success, `${n}.${f}`).toBe(false);
    }
    // The MCP `slots` tool, a read; no MCP accept, adjust or cancel.
    expect(OPTIONAL_ACTIONS.slots).toMatchObject({ mcpTool: 'slots', mutates: false });
    expect(OPTIONAL_ACTIONS.slots.doors).toContain('mcp');
    for (const n of ['accept', 'adjust', 'cancel'] as const) expect(ACTIONS[n].mcpTool, n).toBeNull();
  });
  it('reviews from the console (spec SA/RV §4.1): the console door only, no MCP tool, never a remote MCP tool', () => {
    expect(OPTIONAL_ACTIONS.reviewCard).toMatchObject({ path: '/v1/review/card', mcpTool: null, mutates: false });
    expect(OPTIONAL_ACTIONS.approve).toMatchObject({ path: '/v1/review/approve', mcpTool: null, mutates: true });
    expect(OPTIONAL_ACTIONS.requestChanges).toMatchObject({
      path: '/v1/review/request-changes',
      mcpTool: null,
      mutates: true,
    });
    for (const n of ['reviewCard', 'approve', 'requestChanges'] as const) {
      // An agent or an MCP caller can never approve: no other door, no tool, not on any MCP list.
      expect(OPTIONAL_ACTIONS[n].doors, n).toEqual(['console']);
      expect(ACTION_NAMES, n).not.toContain(n);
      expect(MCP_ACTION_NAMES, n).not.toContain(n);
      expect(MCP_SESSION_ACTION_NAMES, n).not.toContain(n);
      expect(MCP_PUBLIC_TOOLS as readonly string[], n).not.toContain(n);
    }
    const tools: readonly string[] = MCP_PUBLIC_TOOLS;
    for (const t of tools) expect(t).not.toMatch(/approv|review|change/);
    // No other optional action is an MCP tool for reviewing either.
    for (const n of OPTIONAL_ACTION_NAMES) {
      const tool = OPTIONAL_ACTIONS[n].mcpTool;
      if (tool !== null) expect(tool, n).not.toMatch(/approv|review|change/);
    }
  });
  it('has unique MCP tool names, and none is the hand-over tool', () => {
    const tools = MCP_ACTION_NAMES.map((n) => ACTIONS[n].mcpTool);
    expect(new Set(tools).size).toBe(tools.length);
    expect(tools).not.toContain(ACCEPT_HANDOVER_TOOL);
  });
  it('the /session tool list holds no mutating action (invariant 27)', () => {
    expect(MCP_SESSION_ACTION_NAMES.sort()).toEqual(['config', 'getStepInput', 'needsYou', 'status'].sort());
    for (const n of MCP_SESSION_ACTION_NAMES) expect(ACTIONS[n].mutates, n).toBe(false);
  });
  it('has unique paths', () => {
    const paths = HTTP_ACTION_NAMES.map((n) => ACTIONS[n].path);
    expect(new Set(paths).size).toBe(paths.length);
  });
  it('kill takes a key or all, never both', () => {
    expect(ACTIONS.kill.input.safeParse({ key: 'ASF-1' }).success).toBe(true);
    expect(ACTIONS.kill.input.safeParse({ all: true }).success).toBe(true);
    expect(ACTIONS.kill.input.safeParse({ key: 'ASF-1', all: true }).success).toBe(false);
    expect(ACTIONS.kill.input.safeParse({}).success).toBe(false);
  });
});

describe('step output schemas', () => {
  it.each(STEP_KINDS)('%s has a JSON Schema for --json-schema', (kind) => {
    const s = stepOutputJsonSchema(kind);
    expect(s.type).toBe('object');
    expect(s.additionalProperties).toBe(false);
    expect(s).not.toHaveProperty('$schema');
  });
  it('draft brief caps hold', () => {
    const ok = { route: 'direct', title: 't', intent: 'i', acceptance: ['a'], questions: [] };
    expect(STEP_OUTPUT_SCHEMAS.triage.safeParse(ok).success).toBe(true);
    expect(STEP_OUTPUT_SCHEMAS.triage.safeParse({ ...ok, title: 'x'.repeat(81) }).success).toBe(false);
    expect(STEP_OUTPUT_SCHEMAS.triage.safeParse({ ...ok, acceptance: [] }).success).toBe(false);
    expect(STEP_OUTPUT_SCHEMAS.triage.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});

describe('events', () => {
  it('refuse free text in data', () => {
    const base = {
      workItemId: null,
      runId: null,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: 'service',
    } as const;
    expect(() => parseLogEntry({ ...base, event: 'factory.resumed', data: {} })).not.toThrow();
    expect(() =>
      parseLogEntry({
        ...base,
        event: 'factory.resumed',
        data: { note: 'free text' } as unknown as Record<string, never>,
      }),
    ).toThrow();
    expect(() =>
      parseLogEntry({ ...base, actor: 'mallory' as 'service', event: 'factory.resumed', data: {} }),
    ).toThrow();
    expect(Object.keys(LOG_EVENTS).length).toBeGreaterThan(10);
  });

  it('issue #12: run.transition names a fixed failure check on a move to failed only', () => {
    const t = LOG_EVENTS['run.transition'];
    const fail = { from: 'running', to: 'failed', waitKind: null } as const;
    expect(t.safeParse(fail).success).toBe(true);
    for (const check of RUN_FAIL_CHECKS) expect(t.safeParse({ ...fail, check }).success).toBe(true);
    expect(t.safeParse({ ...fail, check: 'the agent said no' }).success).toBe(false);
    expect(t.safeParse({ from: 'running', to: 'cancelled', waitKind: null, check: 'no-change' }).success).toBe(false);
    expect(t.safeParse({ from: 'queued', to: 'running', waitKind: null, check: 'no-report' }).success).toBe(false);
  });
});

describe('canonical brief hash', () => {
  it('ignores key order', () => {
    expect(canonicalJson({ b: 1, a: [{ d: 1, c: 2 }] })).toBe('{"a":[{"c":2,"d":1}],"b":1}');
    expect(briefSha256({ route: 'direct', title: 't', intent: 'i', acceptance: [], questions: [] })).toBe(
      briefSha256({ questions: [], acceptance: [], intent: 'i', title: 't', route: 'direct' }),
    );
  });
});

describe('client', () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fakeFetch = (async (url: URL, init: RequestInit) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith('/v1/retry')) {
      return new Response(JSON.stringify({ error: { code: 'conflict', message: 'run active', rule: 'run-active' } }), {
        status: 409,
      });
    }
    return new Response(JSON.stringify({ paused: true }), { status: 200 });
  }) as unknown as typeof fetch;

  it('sends the door kind and token, never the Slack pin', async () => {
    const c = createApiClient({
      baseUrl: 'http://127.0.0.1:7461',
      apiToken: 't0k',
      door: { kind: 'slack', pin: { workspaceId: 'T0123', userId: 'U0123' } },
      fetch: fakeFetch,
    });
    await expect(c.pause({})).resolves.toEqual({ paused: true });
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers['x-asf-door']).toBe('slack');
    expect(headers.authorization).toBe('Bearer t0k');
    expect(JSON.stringify(calls[0])).not.toContain('U0123');
  });
  it('refuses an action the door lacks before sending', async () => {
    const c = createApiClient({
      baseUrl: 'http://127.0.0.1:1',
      apiToken: 't',
      door: { kind: 'slack', pin: { workspaceId: 'T0123', userId: 'U0123' } },
      fetch: fakeFetch,
    });
    const n = calls.length;
    await expect(
      c.accept({ key: 'ASF-1', confirmKey: 'ASF-1', version: 1, sha256: 'a'.repeat(64), userToken: 't' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(calls.length).toBe(n);
  });
  it('maps error bodies', async () => {
    const c = createApiClient({
      baseUrl: 'http://127.0.0.1:1',
      apiToken: 't',
      door: { kind: 'cli' },
      fetch: fakeFetch,
    });
    const e = await c.retry({ key: 'ASF-1' }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ code: 'conflict', rule: 'run-active', status: 409 });
  });
  it('refuses a non-loopback URL', () => {
    expect(() => createApiClient({ baseUrl: 'http://example.com', apiToken: 't', door: { kind: 'cli' } })).toThrow();
  });
});
