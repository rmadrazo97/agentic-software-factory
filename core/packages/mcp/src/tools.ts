// The door's tools (v0.3 §3.6, invariant 28): one per catalogue action with an MCP tool, its input
// schema the catalogue's own Zod definition, `readOnlyHint` = `!mutates`. `accept` is not a
// catalogue tool: the `accept` tool takes `{ key }`, calls no action and answers the hand-over
// (§3.8). Which tools a caller sees depends on who it is and where it asks:
//   run token on `/mcp`     get_step_input only (its step's input)
//   owner on `/mcp`         every action tool and the `accept` hand-over
//   owner on `/session`     the read-only action tools only (`MCP_SESSION_ACTION_NAMES`)
import {
  ACCEPT_HANDOVER_TOOL,
  ACTIONS,
  AcceptHandoverInputSchema,
  type ActionInvoker,
  MCP_ACTION_NAMES,
  MCP_SESSION_ACTION_NAMES,
  type McpActionName,
} from '@asf/api';
import { z } from 'zod';
import type { Principal } from './authorize.js';
import type { McpEndpoint } from './http-guard.js';

/** A JSON Schema object as an MCP tool lists it (`type: 'object'` at the root). */
export type ToolInputSchema = { type: 'object'; [k: string]: unknown };

export interface ToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

export type DoorTool =
  | { kind: 'action'; name: string; action: McpActionName; description: string; inputSchema: ToolInputSchema }
  | { kind: 'handover'; name: typeof ACCEPT_HANDOVER_TOOL; description: string; inputSchema: ToolInputSchema };

/**
 * The JSON Schema of a Zod input, as listed: the catalogue's schema converted whole. MCP wants an
 * object at the root; a union of objects (`kill`) gains `type: 'object'` beside its `anyOf`,
 * which every branch already satisfies, so the accepted inputs are the same.
 */
export function toolInputJsonSchema(schema: z.ZodType): ToolInputSchema {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema, { io: 'input' }) as Record<string, unknown>;
  return { ...rest, type: 'object' } as ToolInputSchema;
}

const HANDOVER_DESCRIPTION =
  'Accepting a brief is not possible from an agent. Returns the brief summary and the command the owner types in ' +
  'their own terminal (factory accept <key>), where the whole brief is shown. Calls nothing.';

const STEP_INPUT_DESCRIPTION =
  'With a run token: the input of the current factory step. Signed in as the owner: the accepted brief of the item `key`.';

function actionTool(n: McpActionName): DoorTool {
  const def = ACTIONS[n];
  return {
    kind: 'action',
    name: def.mcpTool as string,
    action: n,
    description: n === 'getStepInput' ? STEP_INPUT_DESCRIPTION : def.summary,
    inputSchema: toolInputJsonSchema(def.input),
  };
}

const HANDOVER_TOOL: DoorTool = {
  kind: 'handover',
  name: ACCEPT_HANDOVER_TOOL,
  description: HANDOVER_DESCRIPTION,
  inputSchema: toolInputJsonSchema(AcceptHandoverInputSchema),
};

export function annotationsOf(t: DoorTool): ToolAnnotations {
  const mutates = t.kind === 'action' && ACTIONS[t.action].mutates;
  return {
    readOnlyHint: !mutates,
    destructiveHint: t.kind === 'action' && t.action === 'kill',
    idempotentHint: !mutates,
    openWorldHint: false,
  };
}

/** The tools `principal` may see and call on `endpoint`; with no invoker, no action tool. */
export function toolsFor(principal: Principal, endpoint: McpEndpoint, invoke: ActionInvoker | null): DoorTool[] {
  if (principal.kind === 'run') return endpoint === 'mcp' ? [actionTool('getStepInput')] : [];
  if (!invoke) return [];
  if (endpoint === 'session') return MCP_SESSION_ACTION_NAMES.map(actionTool);
  return [...MCP_ACTION_NAMES.map(actionTool), HANDOVER_TOOL];
}

/** The tool `name` among `tools`, or null (an unknown or unlisted tool is never called). */
export function findTool(tools: readonly DoorTool[], name: string): DoorTool | null {
  return tools.find((t) => t.name === name) ?? null;
}
