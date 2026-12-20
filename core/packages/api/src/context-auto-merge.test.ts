// Context auto-merge (owner's request 2026-12-19): the wire half. The `config` view carries an
// optional `context {autoMerge}` (absent from an older service), and a `merge.auto` row of mode
// `context` names the agent, the setting and the pull request; the switch's modes are unchanged.
import { describe, expect, it } from 'vitest';
import { ConfigViewSchema } from './config.js';
import { CONTEXT_AUTO_MERGE_SETTING, CURATOR_AGENT } from './context-review.js';
import { type LOG_EVENTS, MERGE_AUTO_ROW_MODES, parseLogEntry } from './events.js';
import { AUTO_MERGE_MODES } from './states.js';

const SHA = 'a'.repeat(40);
const MERGE = 'b'.repeat(40);

const entry = (data: unknown) =>
  parseLogEntry({
    event: 'merge.auto' satisfies keyof typeof LOG_EVENTS,
    data,
    workItemId: null,
    runId: null,
    stepId: null,
    decision: 'ok',
    reason: null,
    actor: 'service',
  } as never);

const view = {
  controlRepo: { owner: 'octocat', name: 'control' },
  owner: { login: 'octocat', id: 1 },
  appliedCommit: null,
  lastFailedCommit: null,
  problems: [],
  apps: [],
  runner: null,
  lanes: null,
  dailyRunCap: 10,
  paused: false,
  session: { kitText: 'kit', mcpUrl: 'http://127.0.0.1:1/mcp' },
};

describe('config view: context.autoMerge', () => {
  it('optional: absent (an older service), on and off all parse', () => {
    expect(ConfigViewSchema.parse(view)).not.toHaveProperty('context');
    expect(ConfigViewSchema.parse({ ...view, context: { autoMerge: true } }).context).toEqual({ autoMerge: true });
    expect(ConfigViewSchema.parse({ ...view, context: { autoMerge: false } }).context).toEqual({ autoMerge: false });
  });

  it('strict: no other key, a boolean only', () => {
    expect(() => ConfigViewSchema.parse({ ...view, context: { autoMerge: true, paths: [] } })).toThrow();
    expect(() => ConfigViewSchema.parse({ ...view, context: { autoMerge: 'yes' } })).toThrow();
    expect(() => ConfigViewSchema.parse({ ...view, context: {} })).toThrow();
  });
});

describe('merge.auto mode context', () => {
  const row = { merged: true, headSha: SHA, refusals: [], blockers: [], mergeSha: MERGE };
  it('names the agent, the setting and the pull request', () => {
    entry({ ...row, mode: 'context', agent: CURATOR_AGENT, setting: CONTEXT_AUTO_MERGE_SETTING, pr: 7 });
    expect(CONTEXT_AUTO_MERGE_SETTING).toBe('context.autoMerge');
    expect([...MERGE_AUTO_ROW_MODES]).toEqual(['low-risk', 'agent-reviewed', 'context']);
    // Not a mode of the switch: the policy's `mergeTiers.autoMerge.mode` cannot say `context`.
    expect(AUTO_MERGE_MODES as readonly string[]).not.toContain('context');
  });

  it.each([
    ['context without the agent', { ...row, mode: 'context', setting: CONTEXT_AUTO_MERGE_SETTING, pr: 7 }],
    ['context without the setting', { ...row, mode: 'context', agent: CURATOR_AGENT, pr: 7 }],
    [
      'context without the pull request',
      { ...row, mode: 'context', agent: CURATOR_AGENT, setting: 'context.autoMerge' },
    ],
    [
      'low-risk naming the curator',
      { ...row, mode: 'low-risk', agent: CURATOR_AGENT, setting: CONTEXT_AUTO_MERGE_SETTING, pr: 7 },
    ],
    ['another agent', { ...row, mode: 'context', agent: 'core:implementer', setting: 'context.autoMerge', pr: 7 }],
    ['another setting', { ...row, mode: 'context', agent: CURATOR_AGENT, setting: 'autoMerge', pr: 7 }],
  ])('refuses %s', (_label, data) => {
    expect(() => entry(data)).toThrow();
  });
});
