// The four sandbox tools of candidate A (plan-v0.6 §3.4, §5; inv-56): `sh`, `read`, `write`,
// `edit`. Served on `/mcp` to run tokens only, and only when the door was started with
// `McpDoorOptions.tools`. The door is a transport here as for `raise`: it checks the token's step
// (running, and a kind that may call the tool: `SANDBOX_TOOLS_BY_KIND`), checks the input against
// the tool's strict schema (`bad-input`, nothing reflected), hashes the token and passes the raw
// arguments to the sink, which checks everything again from its own binding of the token to the
// step's microVM. The caller learns the tool's output or `refused: <code>`, nothing more.
//
// Outputs are checked against their fixed shape and cut to the caps again here (a sink answering
// more is cut, never passed on). They are not masked: they are the run's own files and command
// output from a microVM that holds no login and no token (inv-51), and masking would change file
// text the agent then edits.
import {
  FILE_MAX_BYTES,
  hashRunToken,
  type McpFault,
  type McpRefusal,
  SANDBOX_TOOL_INPUT_SCHEMAS,
  SANDBOX_TOOL_REFUSALS,
  SANDBOX_TOOLS,
  SANDBOX_TOOLS_BY_KIND,
  type SandboxToolName,
  type SandboxToolRefusal,
  type SandboxToolSink,
  SH_STDERR_MAX_BYTES,
  SH_STDOUT_MAX_BYTES,
  type StepInputSource,
  type StepKind,
} from '@asf/api';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { readRunInput } from './authorize.js';

export const SANDBOX_TOOL_DESCRIPTIONS: Readonly<Record<SandboxToolName, string>> = {
  sh:
    "Run one command in this step's sandbox, in the worktree. `argv` is the program and its words (no shell " +
    'string; name a shell in argv to use one). Returns the exit code and output; long output is cut.',
  read: 'Read a text file of the worktree by its relative path, from an optional byte offset. Long files are cut.',
  write: 'Write a whole file of the worktree by its relative path (folders are created).',
  edit: 'Replace `oldText` with `newText` in a file of the worktree; `oldText` must match once unless `replaceAll`.',
};

/**
 * v0.7 (plan-v0.7 3.5, inv-69; request V7-7 #2): a sink that knows which run tokens it serves. The
 * four tools reach a microVM only for a step whose harness runs in the seat box (the sink bound
 * the token to that step's microVM); a step whose harness runs inside its microVM (host `sandbox`,
 * a key route) has built-in tools there and is offered `get_step_input` and `raise` only. A sink
 * without `serves` is v0.6's (seat only): every running step of a kind that may call the tools.
 */
export interface StepBoundSink extends SandboxToolSink {
  serves?(tokenHash: string): boolean | Promise<boolean>;
}

/** Whether `sink` serves the step of `tokenHash`; a `serves` that throws or answers anything but true: no. */
export async function sinkServes(sink: StepBoundSink, tokenHash: string): Promise<boolean> {
  if (typeof sink.serves !== 'function') return true;
  try {
    return (await sink.serves(tokenHash)) === true;
  } catch {
    return false;
  }
}

/** Whether a step kind may call `tool` (api's `SANDBOX_TOOLS_BY_KIND`). */
export function kindMayCall(kind: StepKind, tool: SandboxToolName): boolean {
  return (SANDBOX_TOOLS_BY_KIND[kind] as readonly SandboxToolName[]).includes(tool);
}

export function isSandboxToolName(name: string): name is SandboxToolName {
  return (SANDBOX_TOOLS as readonly string[]).includes(name);
}

/**
 * The sandbox tools listed to a run token: its running step's kind's tools, in `SANDBOX_TOOLS`
 * order. Any failure of the source lists none (closed).
 */
export async function runSandboxTools(
  token: string,
  source: StepInputSource,
  sink?: StepBoundSink,
): Promise<SandboxToolName[]> {
  const r = await readRunInput(token, source);
  if (!r.ok) return [];
  if (sink && !(await sinkServes(sink, hashRunToken(token)))) return [];
  return SANDBOX_TOOLS.filter((t) => kindMayCall(r.input.kind, t));
}

function refusedCall(code: SandboxToolRefusal | McpRefusal | McpFault): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: `refused: ${code}` }] };
}

/** `s` cut to at most `max` UTF-8 bytes, never inside a character. */
export function cutUtf8(s: string, max: number): { text: string; cut: boolean } {
  const b = Buffer.from(s, 'utf8');
  if (b.length <= max) return { text: s, cut: false };
  let end = max;
  // Back off continuation bytes (10xxxxxx) so the cut lands on a character boundary.
  while (end > 0 && ((b[end] as number) & 0xc0) === 0x80) end--;
  return { text: b.subarray(0, end).toString('utf8'), cut: true };
}

const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const OUTPUT_SCHEMAS = {
  sh: z
    .object({
      exitCode: z.number().int().nullable(),
      timedOut: z.boolean(),
      stdout: z.string(),
      stderr: z.string(),
      stdoutCut: z.boolean(),
      stderrCut: z.boolean(),
    })
    .strict(),
  read: z.object({ content: z.string(), bytes: count, cut: z.boolean() }).strict(),
  write: z.object({ bytes: count }).strict(),
  edit: z.object({ replacements: count }).strict(),
} as const;

/** The sink's value, checked and cut to the caps; null when it is not the tool's output. */
function checkedValue(tool: SandboxToolName, value: unknown): Record<string, unknown> | null {
  const parsed = OUTPUT_SCHEMAS[tool].safeParse(value);
  if (!parsed.success) return null;
  const v = parsed.data as Record<string, unknown>;
  if (tool === 'sh') {
    const out = cutUtf8(v.stdout as string, SH_STDOUT_MAX_BYTES);
    const err = cutUtf8(v.stderr as string, SH_STDERR_MAX_BYTES);
    return {
      ...v,
      stdout: out.text,
      stderr: err.text,
      stdoutCut: (v.stdoutCut as boolean) || out.cut,
      stderrCut: (v.stderrCut as boolean) || err.cut,
    };
  }
  if (tool === 'read') {
    const c = cutUtf8(v.content as string, FILE_MAX_BYTES);
    return { content: c.text, bytes: Buffer.byteLength(c.text, 'utf8'), cut: (v.cut as boolean) || c.cut };
  }
  return v;
}

/** The sink's answer as a tool result: a known refusal, a checked value, or `unavailable`. */
function answerOf(tool: SandboxToolName, a: unknown): CallToolResult {
  if (typeof a !== 'object' || a === null) return refusedCall('unavailable');
  const o = a as Record<string, unknown>;
  if (o.ok === false) {
    return (SANDBOX_TOOL_REFUSALS as readonly unknown[]).includes(o.refusal)
      ? refusedCall(o.refusal as SandboxToolRefusal)
      : refusedCall('unavailable');
  }
  if (o.ok !== true) return refusedCall('unavailable');
  const value = checkedValue(tool, o.value);
  if (value === null) return refusedCall('unavailable');
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value };
}

/**
 * One sandbox tool call by a run token. Order: the token's step (`not-running`; `not-allowed` for
 * a kind that may not call the tool), the input (`bad-input`), then the sink with the token's
 * hash and the raw arguments. A sink that throws or answers outside `ToolResult` is `unavailable`.
 */
export async function callSandboxTool(
  token: string,
  tool: SandboxToolName,
  args: unknown,
  deps: { source: StepInputSource; tools: StepBoundSink },
): Promise<CallToolResult> {
  const step = await readRunInput(token, deps.source);
  if (!step.ok) return refusedCall('refusal' in step ? step.refusal : step.fault);
  if (!kindMayCall(step.input.kind, tool)) return refusedCall('not-allowed');
  const hash = hashRunToken(token);
  // v0.7: a step whose harness is in its own microVM is never served these tools (inv-69).
  if (!(await sinkServes(deps.tools, hash))) return refusedCall('not-allowed');
  const raw = args ?? {};
  if (!SANDBOX_TOOL_INPUT_SCHEMAS[tool].safeParse(raw).success) return refusedCall('bad-input');
  let answer: unknown;
  try {
    switch (tool) {
      case 'sh':
        answer = await deps.tools.sh(hash, raw);
        break;
      case 'read':
        answer = await deps.tools.read(hash, raw);
        break;
      case 'write':
        answer = await deps.tools.write(hash, raw);
        break;
      case 'edit':
        answer = await deps.tools.edit(hash, raw);
        break;
    }
  } catch {
    return refusedCall('unavailable');
  }
  return answerOf(tool, answer);
}
