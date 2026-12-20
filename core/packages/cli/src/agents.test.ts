// `factory agents <app>`: one line per agent (kind glyph, id, status and why, stages, steps), the tools a
// launch would refuse, then the runner; --json as served; a plain line when the service is too old.
import type { Agent, AgentsOutput } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTestEnv, type TestEnv } from './testing/env.js';

let t: TestEnv;
beforeEach(async () => {
  t = await makeTestEnv();
});
afterEach(async () => {
  await t.cleanup();
});

const SHA = 'abcdef1'.padEnd(40, '0');
const agent = (o: Partial<Agent> & Pick<Agent, 'id' | 'kind'>): Agent => ({
  pack: 'core',
  agentRef: null,
  workerRole: null,
  description: '',
  definedIn: { repo: 'acme/packs', ref: SHA, path: `ofs/workers/${o.id}/worker.md`, url: null },
  status: 'active',
  statusReason: 'Runs',
  stages: [],
  from: [],
  next: [],
  gates: [],
  layers: [],
  charter: null,
  tools: [],
  autonomy: null,
  lanes: [],
  startsWith: null,
  live: [],
  ...o,
});
const stage = (id: string, steps30d: number | null) => ({
  id,
  name: id,
  stepKind: null,
  steps30d,
  medianMs: null,
  countedWith: null,
  builtinTools: [],
  mcpTools: [],
  mcp: false,
  turns: null,
  writeScope: null,
});
const OUT: AgentsOutput = {
  mode: 'legacy',
  packs: [{ name: 'core', pin: SHA }],
  unpinnedPacks: ['security'],
  runner: {
    harness: 'claude-code',
    harnessVersion: '9.9.9',
    modelTier: 'tier/mid',
    modelId: 'model-mid',
    route: 'seat',
    plan: 'seat',
    spendNote: 'seat, uncounted',
    maxTurns: 100,
    timeoutMinutes: 60,
    maxBudgetUsd: null,
    host: 'seat-box',
    sandbox: null,
    next: null,
  },
  agentsTruncated: true,
  agents: [
    agent({
      id: 'maker',
      kind: 'charter',
      statusReason: 'The development lane runs it',
      stages: [stage('build', 4), stage('fix', 2)],
      tools: [{ name: 'raise', allowed: false, reason: 'ceilings.tools does not list it' }],
      live: [{ key: 'SHOP-3', stage: 'build', startedAt: null }],
    }),
    agent({
      id: 'checker',
      kind: 'composed',
      status: 'unknown',
      statusReason: 'Not reported',
      stages: [stage('verify', null)],
    }),
    agent({ id: 'upkeep', kind: 'charter', status: 'off', statusReason: 'shop lists no event trigger' }),
    agent({ id: 'engine', kind: 'engine', statusReason: 'Runs the blueprint', stages: [stage('merge', 0)] }),
  ],
};

describe('factory agents', () => {
  it('prints one line per agent, the tools a launch refuses, then the runner', async () => {
    t.server.onOptional('agents', () => OUT);
    expect(await t.run('agents', 'shop')).toBe(0);
    const out = t.stdout();
    expect(out).toContain('shop: 4 agents, 2 active, 1 off (legacy config; core@abcdef1)');
    expect(out).toContain('1 not reported');
    expect(out).toContain('security pack not pinned');
    expect(out).not.toContain('agents are not listed');
    expect(out).toMatch(
      /◆ maker\s+active: The development lane runs it · build, fix · 6 steps in 30d · working on SHOP-3/,
    );
    expect(out).toMatch(/raise not allowed: ceilings.tools does not list it/);
    expect(out).toMatch(/◇ checker\s+unknown: Not reported · verify · steps not counted/);
    expect(out).toMatch(/◆ upkeep\s+off: shop lists no event trigger · — · steps not counted/);
    expect(out).toMatch(/▫ engine\s+active/);
    expect(out).toContain(
      'runner claude-code 9.9.9, tier/mid = model-mid, 100 turns, 60 min, route seat (seat, uncounted)',
    );
    expect(out).toContain('Only the first 4 agents are listed.');
    expect(out).toContain('Read only');
  });

  it('--json prints the answer as it is', async () => {
    t.server.onOptional('agents', () => OUT);
    expect(await t.run('agents', 'shop', '--json')).toBe(0);
    expect(JSON.parse(t.stdout())).toEqual(OUT);
  });

  it('an older service: says it does not serve agents yet', async () => {
    expect(await t.run('agents', 'shop')).not.toBe(0);
    expect(t.stderr()).toContain('does not serve agents yet');
  });
});
