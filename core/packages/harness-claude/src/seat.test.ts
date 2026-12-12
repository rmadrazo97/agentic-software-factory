// v0.6 §3.4 (inv-51): the seat-box launch of candidate A. The harness runs in the seat box; agent
// commands go through the four `factory` MCP tools into the run's microVM. So the launch has an
// empty `--tools` allow-list for every kind and `--allowedTools` of MCP tool IDs only, and the run
// token sits only in the MCP config file, which the harness host writes into the seat box.
import type { LaunchInput } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import {
  CLAUDE_SEAT_STEP_TOOLS,
  CLAUDE_STEP_TOOLS,
  GET_STEP_INPUT_TOOL_ID,
  HARNESS_FILES,
  MCP_SERVER_NAME,
  RAISE_TOOL_ID,
  SANDBOX_TOOL_IDS,
  SANDBOX_TOOLS_BY_KIND,
  STEP_KINDS,
  type StepKind,
  stepMayWrite,
  stepToolsFor,
} from './constants.js';
import { HarnessLaunchError } from './errors.js';
import { ClaudeHarness } from './harness.js';

const BIN = '/opt/asf/harness/2.1.332/claude';
const SCHEMA = { type: 'object' };
const TOKEN = 'asfr_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
const hs = new ClaudeHarness({ binaryPath: BIN });

function seat(kind: StepKind, over: Partial<LaunchInput> = {}): LaunchInput {
  return {
    kind,
    modelId: 'claude-opus-4-1-20250805',
    maxTurns: 40,
    ...(kind === 'triage' ? {} : { mcp: { url: 'http://127.0.0.1:7462/mcp', token: TOKEN } }),
    outputSchema: SCHEMA,
    kitText: 'Fixed kit text.',
    stdinText: kind === 'triage' ? 'Please add a --json flag' : 'Call get_step_input, then do the work.',
    harnessHost: 'seat-box',
    ...over,
  };
}

/** `--tools` and `--allowedTools` of a launch (the rest is the in-sandbox argv, checked by the contract). */
function toolFlags(i: LaunchInput): { tools: string | undefined; allowed: string | undefined } {
  const argv = hs.launch(i).argv;
  const at = (f: string) => {
    const n = argv.indexOf(f);
    return n < 0 ? undefined : argv[n + 1];
  };
  return { tools: at('--tools'), allowed: at('--allowedTools') };
}

describe('seat-box argv snapshots per step kind (inv-51)', () => {
  it.each<[StepKind, string | undefined]>([
    ['triage', undefined],
    [
      'build',
      'mcp__factory__get_step_input,mcp__factory__sh,mcp__factory__read,mcp__factory__write,mcp__factory__edit',
    ],
    ['fix', 'mcp__factory__get_step_input,mcp__factory__sh,mcp__factory__read,mcp__factory__write,mcp__factory__edit'],
    ['verify', 'mcp__factory__get_step_input,mcp__factory__read'],
    ['spec', 'mcp__factory__get_step_input,mcp__factory__read,mcp__factory__write,mcp__factory__edit'],
    [
      'onboard',
      'mcp__factory__get_step_input,mcp__factory__sh,mcp__factory__read,mcp__factory__write,mcp__factory__edit',
    ],
  ])('%s', (kind, allowed) => {
    expect(toolFlags(seat(kind))).toEqual({ tools: '', allowed });
  });

  it('build, whole argv', () => {
    expect(hs.launch(seat('build')).argv).toMatchInlineSnapshot(`
      [
        "/opt/asf/harness/2.1.332/claude",
        "-p",
        "--output-format",
        "json",
        "--permission-mode",
        "dontAsk",
        "--permission-prompts",
        "none",
        "--setting-sources",
        "user",
        "--no-session-persistence",
        "--strict-mcp-config",
        "--mcp-config",
        "../harness/mcp.json",
        "--append-system-prompt-file",
        "../harness/kit.md",
        "--max-turns",
        "40",
        "--model",
        "claude-opus-4-1-20250805",
        "--json-schema",
        "{"type":"object"}",
        "--tools",
        "",
        "--allowedTools",
        "mcp__factory__get_step_input,mcp__factory__sh,mcp__factory__read,mcp__factory__write,mcp__factory__edit",
      ]
    `);
  });

  it('build and fix with raise: raise once, after the sandbox tools', () => {
    for (const kind of ['build', 'fix'] as const) {
      expect(toolFlags(seat(kind, { raise: true })).allowed).toBe(
        'mcp__factory__get_step_input,mcp__factory__sh,mcp__factory__read,mcp__factory__write,mcp__factory__edit,mcp__factory__raise',
      );
    }
  });

  it('raise on a kind that cannot carry it is refused in the seat box too', () => {
    for (const kind of ['verify', 'spec', 'onboard', 'triage'] as const) {
      expect(() => hs.launch(seat(kind, { raise: true })), kind).toThrow(HarnessLaunchError);
    }
  });
});

describe('the seat-box table', () => {
  it.each(STEP_KINDS)('%s: no built-in tool; only factory MCP IDs; turns and MCP as in the sandbox', (kind) => {
    const t = CLAUDE_SEAT_STEP_TOOLS[kind];
    expect(t.tools).toEqual([]);
    expect(t.mcp).toBe(CLAUDE_STEP_TOOLS[kind].mcp);
    expect(t.maxTurns).toEqual(CLAUDE_STEP_TOOLS[kind].maxTurns);
    if (!t.mcp) expect(t.allowedTools).toBeNull();
    else {
      expect(t.allowedTools).toEqual([
        GET_STEP_INPUT_TOOL_ID,
        ...SANDBOX_TOOLS_BY_KIND[kind].map((n) => SANDBOX_TOOL_IDS[n]),
      ]);
      for (const id of t.allowedTools ?? []) expect(id.startsWith(`mcp__${MCP_SERVER_NAME}__`), id).toBe(true);
      expect(t.allowedTools).not.toContain(RAISE_TOOL_ID);
    }
  });

  it('verify reads only; triage has no tool at all', () => {
    expect(SANDBOX_TOOLS_BY_KIND.verify).toEqual(['read']);
    expect(SANDBOX_TOOLS_BY_KIND.triage).toEqual([]);
  });

  it('stepToolsFor picks by host; an absent host is the in-sandbox table', () => {
    expect(stepToolsFor('seat-box')).toBe(CLAUDE_SEAT_STEP_TOOLS);
    expect(stepToolsFor('sandbox')).toBe(CLAUDE_STEP_TOOLS);
    const { harnessHost: _h, ...plain } = seat('build');
    expect(toolFlags(plain).tools).toBe('Read,Grep,Glob,Edit,Write,Bash');
    expect(toolFlags({ ...plain, harnessHost: 'sandbox' }).tools).toBe('Read,Grep,Glob,Edit,Write,Bash');
  });

  it('an unknown harness host is a caller bug: the step does not run', () => {
    for (const h of ['microvm', '', 'SEAT-BOX', null, 1]) {
      expect(() => hs.launch(seat('build', { harnessHost: h as never })), String(h)).toThrow(
        expect.objectContaining({ name: 'HarnessLaunchError', code: 'bad-host' }),
      );
    }
  });

  it('the post-step compare covers every kind that can write, wherever it runs', () => {
    expect(STEP_KINDS.filter(stepMayWrite).sort()).toEqual(['build', 'fix', 'onboard', 'spec']);
    for (const kind of STEP_KINDS) {
      const seatWrites = SANDBOX_TOOLS_BY_KIND[kind].some((t) => t !== 'read');
      if (seatWrites) expect(stepMayWrite(kind), kind).toBe(true);
    }
  });
});

describe('the run token stays in the seat box (inv-51)', () => {
  it.each(STEP_KINDS.filter((k) => k !== 'triage'))('%s: only in the 0600 MCP config file', (kind) => {
    const plan = hs.launch(seat(kind));
    expect(plan.argv.join('\n')).not.toContain(TOKEN);
    expect(JSON.stringify(plan.env)).not.toContain(TOKEN);
    expect(plan.stdin).not.toContain(TOKEN);
    const holding = plan.files.filter((f) => f.content.includes(TOKEN));
    expect(holding.map((f) => [f.pathRel, f.mode])).toEqual([[HARNESS_FILES.mcpConfig, 0o600]]);
  });

  it('the environment is the closed one: no proxy variable, nothing the seat box would refuse', () => {
    const plan = hs.launch(seat('build'));
    expect(Object.keys(plan.env).sort()).toEqual(['DISABLE_AUTOUPDATER', 'HOME', 'LANG', 'PATH']);
  });

  it('the MCP URL must still be loopback: a run token never leaves the machine', () => {
    for (const url of ['http://10.0.0.5:7462/mcp', 'https://127.0.0.1:7462/mcp', 'http://u:p@127.0.0.1:1/mcp']) {
      expect(() => hs.launch(seat('build', { mcp: { url, token: TOKEN } })), url).toThrow(HarnessLaunchError);
    }
  });

  it('the plan files are the same as the in-sandbox launch (layout unchanged)', () => {
    const { harnessHost: _h, ...plain } = seat('fix');
    expect(hs.launch(seat('fix')).files).toEqual(hs.launch(plain).files);
  });
});
