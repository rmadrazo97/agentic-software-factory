// `factory pipeline <app>`: the stages in file order with their worker, gates, next stages and stats,
// "not counted separately" where the service gives none, --json as served, and a plain line when the
// service is too old to serve the action.
import type { PipelineOutput } from '@asf/api';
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
const OUT: PipelineOutput = {
  source: {
    path: 'packs/core/ofs/blueprint.yaml',
    repo: 'acme/factory',
    ref: SHA,
    url: `https://github.com/acme/factory/blob/${SHA}/packs/core/ofs/blueprint.yaml`,
  },
  yaml: 'stages: {}\n',
  truncated: true,
  firstLine: 1,
  stagesTruncated: true,
  worker: 'foreman',
  start: 'triage',
  stages: [
    {
      id: 'triage',
      displayName: 'Triage',
      description: '',
      worker: 'triage',
      prompt: null,
      compose: [],
      gates: [{ id: 'accept', when: 'asf:no-standing-accept-rule', prompt: 'Accept?', outputs: null }],
      to: [
        { stage: 'end', when: 'asf:declined' },
        { stage: 'build', when: 'asf:route-direct-or-brief' },
      ],
      lines: [1, 3],
    },
    {
      id: 'build',
      displayName: 'Build \u001b[31m',
      description: '',
      worker: 'implement',
      prompt: null,
      compose: [],
      gates: [],
      to: [{ stage: 'merge', when: null }],
      lines: null,
    },
    {
      id: 'merge',
      displayName: 'Merge',
      description: '',
      worker: 'foreman',
      prompt: null,
      compose: [],
      gates: [],
      to: [],
      lines: null,
    },
  ],
  workers: {},
  stats: {
    triage: {
      steps30d: 4,
      live: 0,
      medianMs: 42_000,
      recent: ['passed', 'failed', 'passed'],
      wait: false,
      includes: [],
    },
    build: { steps30d: 2, live: 1, medianMs: null, recent: ['running'], wait: false, includes: ['conflict-fix'] },
    merge: { steps30d: 0, live: 3, medianMs: null, recent: [], wait: true, includes: [] },
  },
};

describe('factory pipeline', () => {
  it('prints the stages compactly, with their stats', async () => {
    t.server.onOptional('pipeline', () => OUT);
    expect(await t.run('pipeline', 'shop')).toBe(0);
    const out = t.stdout();
    expect(out).toContain('shop: 3 stages from packs/core/ofs/blueprint.yaml @abcdef1');
    expect(out).toContain('orchestrator foreman; starts at triage');
    expect(out).toContain('triage  Triage · triage · 4 in 30d, median 42s, [+x+]');
    expect(out).toContain('gate accept when asf:no-standing-accept-rule');
    expect(out).toContain('→ end (asf:declined), build (asf:route-direct-or-brief)');
    expect(out).toContain('2 in 30d, 1 live, [>], counts conflict-fix too');
    expect(out).toContain('merge   Merge · foreman · a wait, no step: 3 waiting now');
    expect(out).toContain('Only the first 3 stages are listed.');
    expect(out).not.toContain('\u001b');
    expect(out).toContain('The YAML text is cut at 64 KiB.');
    expect(out).toContain(`Source: ${OUT.source.url}`);
  });

  it('a stage with no stats entry (an id `__proto__` cannot be carried by a record) is not counted', async () => {
    const proto = {
      ...OUT.stages[2],
      id: '__proto__',
      displayName: 'Proto',
    } as PipelineOutput['stages'][number];
    t.server.onOptional('pipeline', () => ({ ...OUT, stages: [proto] }));
    expect(await t.run('pipeline', 'shop')).toBe(0);
    expect(t.stdout()).toContain('__proto__  Proto · foreman · not counted separately');
  });

  it('--json prints the answer as it is', async () => {
    t.server.onOptional('pipeline', () => OUT);
    expect(await t.run('pipeline', 'shop', '--json')).toBe(0);
    expect(JSON.parse(t.stdout())).toEqual(OUT);
  });

  it('an older service: says it does not serve the pipeline yet', async () => {
    expect(await t.run('pipeline', 'shop')).not.toBe(0);
    expect(t.stderr()).toContain('does not serve the pipeline yet');
  });
});
