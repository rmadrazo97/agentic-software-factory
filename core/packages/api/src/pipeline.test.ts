import { describe, expect, it } from 'vitest';
import { ACTION_NAMES, MCP_SESSION_ACTION_NAMES, OPTIONAL_ACTIONS } from './actions.js';
import { PIPELINE_LIMITS, PipelineInputSchema, PipelineOutputSchema } from './pipeline.js';

const SHA = 'a'.repeat(40);
const ok = {
  source: { path: '.factory/factory.yaml', repo: 'o/control', ref: SHA, url: null },
  yaml: 'blueprint: {}\n',
  truncated: false,
  firstLine: 4,
  worker: 'foreman',
  start: 'triage',
  stages: [
    {
      id: 'triage',
      displayName: 'Triage',
      description: '',
      worker: 'triage',
      prompt: 'stages/triage.md',
      compose: ['prompt'],
      gates: [{ id: 'accept', when: 'asf:x', prompt: 'P', outputs: null }],
      to: [{ stage: 'end', when: null }],
      lines: [2, 9],
    },
  ],
  stagesTruncated: false,
  workers: { triage: { description: null, role: 'triage', agentRef: null } },
  stats: {
    triage: { steps30d: 1, live: 0, medianMs: 12, recent: ['passed', 'running'], wait: false, includes: [] },
  },
};

describe('the pipeline action', () => {
  it('is an optional read on the cli and console doors only: no MCP tool, no session, no chat', () => {
    const a = OPTIONAL_ACTIONS.pipeline;
    expect([...a.doors].sort()).toEqual(['cli', 'cli-https', 'console']);
    expect(a.mcpTool).toBeNull();
    expect(a.mutates).toBe(false);
    expect(a.path).toBe('/v1/pipeline');
    expect(ACTION_NAMES as readonly string[]).not.toContain('pipeline');
    expect(MCP_SESSION_ACTION_NAMES as readonly string[]).not.toContain('pipeline');
  });

  it('input: an app, nothing else', () => {
    expect(PipelineInputSchema.safeParse({ app: 'shop' }).success).toBe(true);
    expect(PipelineInputSchema.safeParse({ app: 'shop', all: true }).success).toBe(false);
    expect(PipelineInputSchema.safeParse({}).success).toBe(false);
  });

  it('output: the contract shape; null stats, a null source repo and url; caps hold', () => {
    expect(PipelineOutputSchema.safeParse(ok).success).toBe(true);
    const bad = (o: Record<string, unknown>) => PipelineOutputSchema.safeParse({ ...ok, ...o }).success;
    expect(bad({ stats: { triage: null } })).toBe(true);
    expect(bad({ source: { ...ok.source, repo: null, url: `https://github.com/o/c/blob/${SHA}/x` } })).toBe(true);
    expect(bad({ source: { ...ok.source, ref: 'main' } })).toBe(false);
    expect(bad({ yaml: 'x'.repeat(PIPELINE_LIMITS.yamlBytes + 1) })).toBe(false);
    expect(bad({ yaml: 'é'.repeat(PIPELINE_LIMITS.yamlBytes / 2 + 1) })).toBe(false);
    expect(bad({ stats: { triage: { ...ok.stats.triage, recent: ['skipped'] } } })).toBe(false);
    expect(bad({ stages: [{ ...ok.stages[0], lines: [0, 1] }] })).toBe(false);
    expect(bad({ extra: 1 })).toBe(false);
    expect(bad({ firstLine: 0 })).toBe(false);
    expect(bad({ stagesTruncated: undefined })).toBe(false);
    const merge = { steps30d: 0, live: 3, medianMs: null, recent: [], wait: true, includes: [] };
    expect(bad({ stats: { merge } })).toBe(true);
    expect(bad({ stats: { fix: { ...merge, wait: false, includes: ['conflict-fix'] } } })).toBe(true);
    expect(bad({ stats: { fix: { ...merge, wait: undefined } } })).toBe(false);
    expect(bad({ stats: { fix: { ...merge, includes: [''] } } })).toBe(false);
  });
});
