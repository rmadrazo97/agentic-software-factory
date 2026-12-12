import { describe, expect, it } from 'vitest';
import {
  CLAUDE_CLEAR_LIST,
  CLAUDE_NEVER_FLAGS,
  CLAUDE_PERMISSION_MODES,
  CLAUDE_STEP_TOOLS,
  DEFAULT_AUTOUPDATE_ENV,
  DEFAULT_PERMISSION_MODE,
  DEFAULT_SETTINGS_MAY_LOAD_MID_RUN,
  GET_STEP_INPUT_TOOL_ID,
  isRaiseStepKind,
  NEVER_PERMISSION_MODES,
  NEVER_TOOLS,
  parseClaudeVersion,
  RAISE_STEP_KINDS,
  RAISE_TOOL_ID,
  STEP_KINDS,
  stepMayWrite,
} from './constants.js';

describe('tool constants of §6', () => {
  it('triage has no tool, no allowed tool and no MCP', () => {
    expect(CLAUDE_STEP_TOOLS.triage).toEqual({ tools: [], allowedTools: null, mcp: false, maxTurns: 2 });
  });

  it.each(['build', 'fix', 'verify', 'spec', 'onboard'] as const)(
    '%s allows exactly its tools plus get_step_input',
    (kind) => {
      const t = CLAUDE_STEP_TOOLS[kind];
      expect(t.mcp).toBe(true);
      expect(t.allowedTools).toEqual([...t.tools, GET_STEP_INPUT_TOOL_ID]);
    },
  );

  it('build and fix may edit and run commands; verify only reads', () => {
    expect(CLAUDE_STEP_TOOLS.build.tools).toEqual(['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash']);
    expect(CLAUDE_STEP_TOOLS.fix.tools).toEqual(CLAUDE_STEP_TOOLS.build.tools);
    expect(CLAUDE_STEP_TOOLS.verify.tools).toEqual(['Read', 'Grep', 'Glob']);
    expect(CLAUDE_STEP_TOOLS.build.maxTurns).toBe('limits');
    expect(CLAUDE_STEP_TOOLS.verify.maxTurns).toEqual({ min: 30, max: 60 });
  });

  // v0.3 §3.1 and §3.4 step 3.
  it("spec writes but runs no command, 40 turns; onboard has build's tools and the item limit", () => {
    expect(CLAUDE_STEP_TOOLS.spec.tools).toEqual(['Read', 'Grep', 'Glob', 'Edit', 'Write']);
    expect(CLAUDE_STEP_TOOLS.spec.tools).not.toContain('Bash');
    expect(CLAUDE_STEP_TOOLS.spec.maxTurns).toBe(40);
    expect(CLAUDE_STEP_TOOLS.onboard.tools).toEqual(CLAUDE_STEP_TOOLS.build.tools);
    expect(CLAUDE_STEP_TOOLS.onboard.maxTurns).toBe('limits');
  });

  it('every step kind has a row, and only triage and verify cannot write', () => {
    expect([...STEP_KINDS].sort()).toEqual([
      'ask',
      'build',
      'context-review',
      'fix',
      'onboard',
      'scan',
      'spec',
      'triage',
      'verify',
    ]);
    // v1.x: ask, scan and context-review read only (CUR's proposal is the step's output).
    expect(STEP_KINDS.filter((k) => !stepMayWrite(k))).toEqual(['triage', 'verify', 'ask', 'scan', 'context-review']);
  });

  it('S3 question 1 is unanswered: settings may load mid-run (the safer default)', () => {
    expect(DEFAULT_SETTINGS_MAY_LOAD_MID_RUN).toBe(true);
  });

  it('no step lists a network, subagent or skill tool, or an MCP tool other than get_step_input', () => {
    for (const kind of STEP_KINDS) {
      const t = CLAUDE_STEP_TOOLS[kind];
      for (const tool of [...t.tools, ...(t.allowedTools ?? [])]) {
        expect(NEVER_TOOLS as readonly string[]).not.toContain(tool);
        if (tool.startsWith('mcp__')) expect(tool).toBe(GET_STEP_INPUT_TOOL_ID);
        expect(tool).not.toMatch(/[,\s()]/);
      }
    }
  });

  it('the permission modes never include bypassPermissions, and the default is dontAsk', () => {
    expect(DEFAULT_PERMISSION_MODE).toBe('dontAsk');
    expect(CLAUDE_PERMISSION_MODES).not.toContain('bypassPermissions');
    for (const m of NEVER_PERMISSION_MODES) expect(CLAUDE_PERMISSION_MODES as readonly string[]).not.toContain(m);
    expect(CLAUDE_NEVER_FLAGS).toContain('--dangerously-skip-permissions');
  });

  // The values come from api through seams; these pin them to §6 so a change there fails here too.
  it('pins the shared contract values the adapter relies on', () => {
    expect([...NEVER_PERMISSION_MODES].sort()).toEqual(['auto', 'bypassPermissions', 'default', 'manual', 'plan']);
    expect(DEFAULT_AUTOUPDATE_ENV).toEqual({ DISABLE_AUTOUPDATER: '1' });
    expect(GET_STEP_INPUT_TOOL_ID).toBe('mcp__factory__get_step_input');
    // v0.5 §3.1 step 1: added per launch, never in the step table.
    expect(RAISE_TOOL_ID).toBe('mcp__factory__raise');
    expect(RAISE_STEP_KINDS).toEqual(['build', 'fix', 'ask', 'scan']); // v1.x (D3)
    expect(STEP_KINDS.filter(isRaiseStepKind)).toEqual(['build', 'fix', 'ask', 'scan']);
    for (const kind of STEP_KINDS) expect(CLAUDE_STEP_TOOLS[kind].allowedTools ?? []).not.toContain(RAISE_TOOL_ID);
    expect(CLAUDE_CLEAR_LIST).toEqual(
      expect.arrayContaining(['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN']),
    );
    expect(CLAUDE_NEVER_FLAGS).toEqual(
      expect.arrayContaining(['--dangerously-skip-permissions', '--allow-dangerously-skip-permissions', '--bare']),
    );
  });

  it('parses the version line', () => {
    expect(parseClaudeVersion('2.1.332 (Claude Code)\n')).toBe('2.1.332');
    expect(parseClaudeVersion('  10.0.1\n')).toBe('10.0.1');
    expect(parseClaudeVersion('2.1.332-beta (Claude Code)')).toBeNull();
    expect(parseClaudeVersion('claude 2.1.332')).toBeNull();
    expect(parseClaudeVersion('')).toBeNull();
  });
});
