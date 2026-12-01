// The `raise` tool (plan-v0.5 §3.1, §5; invariants 39 to 41). Served on `/mcp` to run tokens only,
// and only when the door was started with `McpDoorOptions.raises`. The door is a transport here
// too: it checks that the token's step is running and is a `build` or `fix` step, parses the input
// with the catalogue's strict `RaiseInputSchema` (a failure is `malformed`, no value reflected) and
// passes the token's hash to the sink. The service checks everything again from the token's step
// (3.1 step 3), so a door or harness that listed the tool by mistake changes nothing.
//
// The agent learns `{key}` or `refused: <code>`, never the evidence result (inv-40). Nothing of the
// input is logged, echoed or put in an error (inv-41).
import {
  hashRunToken,
  type McpFault,
  type McpRefusal,
  RAISE_REFUSALS,
  RAISE_STEP_KINDS,
  type RaiseAnswer,
  RaiseInputSchema,
  type RaiseRefusal,
  type RaiseSink,
  type StepInputSource,
  type StepKind,
  WorkItemKeySchema,
} from '@asf/api';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { readRunInput } from './authorize.js';

export const RAISE_DESCRIPTION =
  'Raise a separate problem you found that is outside this step\'s brief, for the owner to decide on. ' +
  'At most one per run. Returns the new item key or a refusal code; it never changes this step.';

/** Whether a step kind may carry the tool (api's `RAISE_STEP_KINDS`). */
function raiseKind(kind: StepKind): boolean {
  return (RAISE_STEP_KINDS as readonly StepKind[]).includes(kind);
}

/**
 * Whether the run token's step is running and may carry the tool: the condition for listing it.
 * Any failure of the source lists nothing (closed).
 */
export async function runMayRaise(token: string, source: StepInputSource): Promise<boolean> {
  const r = await readRunInput(token, source);
  return r.ok && raiseKind(r.input.kind);
}

/** Text of a refused `raise` call: the code alone. */
export function raiseRefusalText(code: RaiseRefusal | McpRefusal | McpFault): string {
  return `refused: ${code}`;
}

function refusedCall(code: RaiseRefusal | McpRefusal | McpFault): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: raiseRefusalText(code) }] };
}

/** The sink's answer, checked: a work-item key or a known refusal code; anything else is a fault. */
function checkedAnswer(a: unknown): RaiseAnswer | null {
  if (typeof a !== 'object' || a === null) return null;
  const keys = Object.keys(a);
  if (keys.length !== 1) return null;
  const o = a as Record<string, unknown>;
  if (keys[0] === 'key') return WorkItemKeySchema.safeParse(o.key).success ? { key: o.key as string } : null;
  if (keys[0] === 'refused' && (RAISE_REFUSALS as readonly unknown[]).includes(o.refused)) {
    return { refused: o.refused as RaiseRefusal };
  }
  return null;
}

/**
 * One `raise` call by a run token. Order: the token's step (`not-running`, or `not-allowed` for a
 * step kind that cannot raise), the input (`malformed`), then the sink. A sink that throws or
 * answers outside `RaiseAnswer` is `unavailable`.
 */
export async function callRaise(
  token: string,
  args: unknown,
  deps: { source: StepInputSource; raises: RaiseSink },
): Promise<CallToolResult> {
  const step = await readRunInput(token, deps.source);
  if (!step.ok) return refusedCall('refusal' in step ? step.refusal : step.fault);
  if (!raiseKind(step.input.kind)) return refusedCall('not-allowed');
  const parsed = RaiseInputSchema.safeParse(args ?? {});
  if (!parsed.success) return refusedCall('malformed');
  let answer: RaiseAnswer | null;
  try {
    answer = checkedAnswer(await deps.raises.raise(hashRunToken(token), parsed.data));
  } catch {
    answer = null;
  }
  if (answer === null) return refusedCall('unavailable');
  if ('refused' in answer) return refusedCall(answer.refused);
  return { content: [{ type: 'text', text: JSON.stringify(answer) }], structuredContent: { key: answer.key } };
}
