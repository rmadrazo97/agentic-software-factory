import { describe, expect, it } from 'vitest';
import { ACTION_NAMES, MCP_SESSION_ACTION_NAMES, OPTIONAL_ACTIONS } from './actions.js';
import { AGENTS_LIMITS, AgentsInputSchema, AgentsOutputSchema } from './agents.js';

const SHA = 'a'.repeat(40);
const stage = {
  id: 'build',
  name: 'Build',
  stepKind: 'build',
  steps30d: 3,
  medianMs: 1200,
  countedWith: null,
  builtinTools: ['Read', 'Edit'],
  mcpTools: ['get_step_input'],
  mcp: true,
  turns: 'runner',
  writeScope: 'repo',
};
const layer = {
  kind: 'skill',
  ref: 'core:verify',
  path: 'packs/core/skills/verify/SKILL.md',
  url: null,
  description: 'How to verify',
  condition: null,
  stages: ['verify'],
  body: null,
  truncated: false,
  problem: null,
  apps: [],
};
const agent = {
  id: 'implement',
  pack: 'core',
  agentRef: 'core:implementer',
  workerRole: 'implement',
  kind: 'charter',
  description: 'Makes one change',
  definedIn: { repo: 'o/pack', ref: SHA, path: 'packs/core/ofs/workers/implement/worker.md', url: null },
  status: 'active',
  statusReason: 'The development lane runs it',
  stages: [stage],
  from: ['triage'],
  next: ['verify'],
  gates: [{ stage: 'merge', id: 'approve-merge', when: 'asf:x' }],
  layers: [layer],
  charter: {
    path: 'agents/implementer.md',
    sourcePath: null,
    url: null,
    body: '# Me\n',
    truncated: false,
    problem: null,
  },
  tools: [{ name: 'raise', allowed: false, reason: 'ceilings.tools does not list it' }],
  autonomy: { fixSteps: 2, conflictSteps: null, reviewFixOn: null, raisedPerDay: 2, openRaised: 3 },
  lanes: [{ name: 'development', triggers: ['request'], role: 'agent', maxOpenPRs: 10 }],
  startsWith: null,
  live: [{ key: 'SHOP-12', stage: 'build', startedAt: '2026-01-02T03:04:05.000Z' }],
};
const ok = {
  mode: 'legacy',
  packs: [{ name: 'core', pin: SHA }],
  unpinnedPacks: ['security'],
  runner: {
    harness: 'claude-code',
    harnessVersion: '9.9.9',
    modelTier: 'tier/coding-mid',
    modelId: 'model-x',
    route: 'seat',
    plan: 'seat',
    spendNote: 'seat, uncounted',
    maxTurns: 100,
    timeoutMinutes: 60,
    maxBudgetUsd: null,
    host: 'sandbox',
    sandbox: { isolation: 'vm', egress: 'none', allowHosts: [], delivered: { isolation: 'poc-vm', egress: 'open' } },
    next: null,
  },
  agentsTruncated: false,
  agents: [agent],
};

describe('the agents action', () => {
  it('is an optional read on the cli and console doors only: no MCP tool, no session, no chat', () => {
    const a = OPTIONAL_ACTIONS.agents;
    expect([...a.doors].sort()).toEqual(['cli', 'cli-https', 'console']);
    expect(a.mcpTool).toBeNull();
    expect(a.mutates).toBe(false);
    expect(a.path).toBe('/v1/agents');
    expect(ACTION_NAMES as readonly string[]).not.toContain('agents');
    expect(MCP_SESSION_ACTION_NAMES as readonly string[]).not.toContain('agents');
  });

  it('input: an app, nothing else', () => {
    expect(AgentsInputSchema.safeParse({ app: 'shop' }).success).toBe(true);
    expect(AgentsInputSchema.safeParse({ app: 'shop', all: true }).success).toBe(false);
    expect(AgentsInputSchema.safeParse({ app: '../x' }).success).toBe(false);
    expect(AgentsInputSchema.safeParse({}).success).toBe(false);
  });

  it('output: the contract shape; nulls where allowed; caps hold', () => {
    expect(AgentsOutputSchema.safeParse(ok).success).toBe(true);
    const top = (o: Record<string, unknown>) => AgentsOutputSchema.safeParse({ ...ok, ...o }).success;
    const one = (o: Record<string, unknown>) => top({ agents: [{ ...agent, ...o }] });
    const st = (o: Record<string, unknown>) => one({ stages: [{ ...stage, ...o }] });
    const ly = (o: Record<string, unknown>) => one({ layers: [{ ...layer, ...o }] });
    const run = (o: Record<string, unknown>) => top({ runner: { ...ok.runner, ...o } });
    expect(top({ mode: 'ofs' })).toBe(true);
    expect(top({ mode: 'v2' })).toBe(false);
    expect(top({ extra: 1 })).toBe(false);
    expect(top({ agentsTruncated: undefined })).toBe(false);
    expect(top({ packs: [{ name: 'core', pin: 'v1.0.0' }] })).toBe(false);
    expect(top({ agents: Array.from({ length: AGENTS_LIMITS.agents + 1 }, () => agent) })).toBe(false);
    // The runner: nulls where nothing is mapped, wired or configured.
    expect(run({ modelId: null, route: null, plan: null, spendNote: null, host: null, sandbox: null })).toBe(true);
    expect(run({ host: 'laptop' })).toBe(false);
    expect(run({ next: { harness: 'claude-code', harnessVersion: '9.9.10', modelTier: 'tier/x' } })).toBe(true);
    expect(run({ sandbox: { ...ok.runner.sandbox, delivered: null } })).toBe(true);
    expect(run({ sandbox: { ...ok.runner.sandbox, isolation: 'poc-vm' } })).toBe(false);
    // An agent: kinds, statuses, nulls.
    expect(one({ kind: 'engine', charter: null, autonomy: null, layers: [], tools: [] })).toBe(true);
    expect(one({ kind: 'robot' })).toBe(false);
    expect(one({ status: 'unknown' })).toBe(true);
    expect(one({ status: 'missing' })).toBe(false);
    expect(one({ pack: null, agentRef: null, workerRole: null })).toBe(true);
    expect(one({ startsWith: 'Starts when someone asks', lanes: [] })).toBe(true);
    expect(one({ live: [] })).toBe(true);
    expect(one({ live: [{ key: 'SHOP-12', stage: null, startedAt: null }] })).toBe(true);
    expect(one({ live: Array.from({ length: AGENTS_LIMITS.live + 1 }, () => agent.live[0]) })).toBe(false);
    expect(one({ live: [{ key: 'not a key', stage: null, startedAt: null }] })).toBe(false);
    expect(one({ tools: [{ name: 'raise', allowed: null, reason: null }] })).toBe(true);
    expect(one({ tools: [{ name: 'raise', allowed: undefined, reason: null }] })).toBe(false);
    expect(one({ lanes: [{ name: 'nightly', triggers: ['schedule'], role: 'scan', maxOpenPRs: null }] })).toBe(true);
    expect(one({ lanes: [{ name: 'x', triggers: [], role: 'chat', maxOpenPRs: null }] })).toBe(false);
    expect(one({ from: [''] })).toBe(false);
    expect(one({ definedIn: { ...agent.definedIn, ref: 'main' } })).toBe(false);
    // Stages: turns and write scope in every form.
    expect(st({ turns: { fixed: 12 } })).toBe(true);
    expect(st({ turns: { min: 2, max: 4 } })).toBe(true);
    expect(st({ turns: null, stepKind: null, builtinTools: [], mcpTools: [], mcp: false })).toBe(true);
    expect(st({ turns: { fixed: 0 } })).toBe(false);
    expect(st({ turns: 'limits' })).toBe(false);
    expect(st({ writeScope: ['specs/**'] })).toBe(true);
    expect(st({ writeScope: null })).toBe(true);
    expect(st({ writeScope: 'anything' })).toBe(false);
    expect(st({ stepKind: 'undo' })).toBe(false);
    expect(st({ steps30d: null, medianMs: null, countedWith: 'fix' })).toBe(true);
    // Layers and charter bodies: the byte cap.
    expect(ly({ kind: 'kit-text', body: 'x'.repeat(AGENTS_LIMITS.bodyBytes) })).toBe(true);
    expect(ly({ kind: 'kit-text', body: 'x'.repeat(AGENTS_LIMITS.bodyBytes + 1) })).toBe(false);
    expect(ly({ kind: 'raise-skill', condition: 'when the raise tool is carried' })).toBe(true);
    expect(ly({ kind: 'card' })).toBe(false);
    expect(ly({ problem: 'hidden text' })).toBe(true);
    expect(one({ charter: { ...agent.charter, body: 'é'.repeat(AGENTS_LIMITS.bodyBytes / 2 + 1) } })).toBe(false);
    expect(one({ autonomy: { ...agent.autonomy, reviewFixOn: ['high'] } })).toBe(true);
    expect(one({ autonomy: { ...agent.autonomy, fixSteps: -1 } })).toBe(false);
  });
});
