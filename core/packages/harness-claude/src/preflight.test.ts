import { PREFLIGHT_RULES } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { CLAUDE_CLEAR_LIST } from './constants.js';
import { ClaudeHarness } from './harness.js';

const hs = new ClaudeHarness({ binaryPath: '/opt/asf/harness/2.1.332/claude' });
const A = 'a'.repeat(64);

describe('preflight', () => {
  it('refuses each clear-list variable once, even when empty, and never echoes its value', () => {
    const r = hs.preflight({
      hostEnv: { ANTHROPIC_API_KEY: 'sk-ant-api03-secret', CLAUDE_CODE_USE_BEDROCK: '', PATH: '/bin' },
      protectedFiles: new Map(),
      worktreeFiles: new Map(),
    });
    expect(r.map((x) => x.message)).toEqual([
      'ANTHROPIC_API_KEY is set; unset it before starting runs',
      'CLAUDE_CODE_USE_BEDROCK is set; unset it before starting runs',
    ]);
    expect(JSON.stringify(r)).not.toContain('sk-ant');
  });

  it('ignores an explicitly undefined variable and inherited properties', () => {
    const env = Object.create({ ANTHROPIC_API_KEY: 'inherited' }) as Record<string, string | undefined>;
    env.OPENAI_API_KEY = undefined;
    expect(hs.preflight({ hostEnv: env, protectedFiles: new Map(), worktreeFiles: new Map() })).toEqual([]);
  });

  it('the clear list is exactly the claude-code list', () => {
    expect(hs.clearList).toEqual(CLAUDE_CLEAR_LIST);
  });

  it('treats malformed hashes as a change (fail closed) and compares hex case-insensitively', () => {
    const bad = new Map([['.mcp.json', 'not-a-hash']]);
    expect(hs.preflight({ hostEnv: {}, protectedFiles: bad, worktreeFiles: new Map(bad) })).toEqual([
      expect.objectContaining({ rule: PREFLIGHT_RULES.harnessConfig, path: '.mcp.json' }),
    ]);
    expect(
      hs.preflight({
        hostEnv: {},
        protectedFiles: new Map([['.claude/settings.json', A]]),
        worktreeFiles: new Map([['.claude/settings.json', A.toUpperCase()]]),
      }),
    ).toEqual([]);
  });

  it('reports clear-list refusals first, then harness paths in sorted order', () => {
    const r = hs.preflight({
      hostEnv: { GEMINI_API_KEY: 'x' },
      protectedFiles: new Map([['.mcp.json', A]]),
      worktreeFiles: new Map([['.claude/hooks/x.sh', A]]),
    });
    expect(r.map((x) => [x.rule, x.path])).toEqual([
      [PREFLIGHT_RULES.clearList, undefined],
      [PREFLIGHT_RULES.harnessConfig, '.claude/hooks/x.sh'],
      [PREFLIGHT_RULES.harnessConfig, '.mcp.json'],
    ]);
  });
});

// Spike S3 question 1 (plan-v0.3 §12) has not run: settings a step writes mid-run may load, so a
// step that can write is refused publish when its harness config bytes changed.
describe('post-step byte compare (S3 question 1)', () => {
  const B = 'b'.repeat(64);
  const checkout = new Map([['.claude/settings.json', A]]);

  it.each(['build', 'fix', 'spec', 'onboard'] as const)('%s: refuses a changed, added or removed file', (kind) => {
    const changed = hs.postStepRefusals(kind, checkout, new Map([['.claude/settings.json', B]]));
    expect(changed).toEqual([
      {
        rule: PREFLIGHT_RULES.harnessConfig,
        message: 'the step changed harness config in its worktree',
        path: '.claude/settings.json',
      },
    ]);
    // An ignored or untracked hook counts as much as a tracked one: the caller lists them all.
    const added = hs.postStepRefusals(kind, checkout, new Map([...checkout, ['.claude/hooks/pre.sh', A]]));
    expect(added.map((r) => r.path)).toEqual(['.claude/hooks/pre.sh']);
    expect(hs.postStepRefusals(kind, checkout, new Map()).map((r) => r.path)).toEqual(['.claude/settings.json']);
    expect(hs.postStepRefusals(kind, checkout, new Map(checkout))).toEqual([]);
  });

  it('fails closed on a malformed hash', () => {
    const bad = new Map([['.claude/settings.local.json', 'zz']]);
    expect(hs.postStepRefusals('spec', bad, new Map(bad))).toHaveLength(1);
  });

  it('a step with no writing tool (triage, verify) is not compared', () => {
    for (const kind of ['triage', 'verify'] as const) {
      expect(hs.postStepRefusals(kind, checkout, new Map([['.claude/settings.json', B]]))).toEqual([]);
    }
  });

  it('a recorded "no" (settingsMayLoadMidRun false) turns the compare off', () => {
    const no = new ClaudeHarness({ binaryPath: '/opt/asf/harness/2.1.332/claude', settingsMayLoadMidRun: false });
    expect(no.postStepRefusals('build', checkout, new Map([['.claude/settings.json', B]]))).toEqual([]);
    // Preflight against the protected head is not part of S3: it stays on either way.
    expect(
      no.preflight({ hostEnv: {}, protectedFiles: checkout, worktreeFiles: new Map([['.claude/settings.json', B]]) }),
    ).toHaveLength(1);
  });
});
