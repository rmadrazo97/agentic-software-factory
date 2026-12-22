// Running one tool call. Inputs are parsed with the catalogue's Zod schema before anything is
// called; outputs pass `maskDeep` again (§3.6). Errors are answered in two forms:
//   `refused: <code>`                 the door refused (an `McpRefusal`) or a source failed (`McpFault`)
//   `error: <code>[ (<rule>)]`        the action refused (`ApiError`), with the `ApiErrorBody` as
//                                     structured content
// No other detail (no stack, no forge or database text) ever reaches the caller.
import {
  ACTIONS,
  type AcceptHandover,
  AcceptHandoverInputSchema,
  AcceptHandoverSchema,
  type ActionInput,
  type ActionInvoker,
  ApiError,
  type ApiErrorBody,
  acceptCommand,
  DIGEST_CLAIM_DOOR,
  type InvokeCaller,
  type McpActionName,
  type McpDoorOptions,
  type McpFault,
  type McpRefusal,
  maskDeep,
  maskLine,
  OPTIONAL_ACTIONS,
  type RaiseSink,
  type StepInputSource,
} from '@asf/api';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { type Principal, readRunInput } from './authorize.js';
import type { McpEndpoint } from './http-guard.js';
import { callRaise } from './raise.js';
import { callSandboxTool, type StepBoundSink } from './sandbox.js';
import type { DoorTool } from './tools.js';

/** Longest hand-over title (§3.8). */
const HANDOVER_TITLE_MAX = 80;

/** Text of a refused or failed tool call: the code alone, never why in more detail. */
export function refusalText(code: McpRefusal | McpFault): string {
  return `refused: ${code}`;
}

function refused(code: McpRefusal | McpFault): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: refusalText(code) }] };
}

function apiErrorResult(e: ApiError): CallToolResult {
  const body: ApiErrorBody = maskDeep(e.toBody());
  const rule = body.error.rule ? ` (${body.error.rule})` : '';
  return {
    isError: true,
    content: [{ type: 'text', text: `error: ${body.error.code}${rule}: ${body.error.message}` }],
    structuredContent: body as unknown as Record<string, unknown>,
  };
}

function invalidInput(): CallToolResult {
  return apiErrorResult(new ApiError('invalid-input', 'the arguments do not match the tool input schema'));
}

function ok(value: unknown): CallToolResult {
  const masked = maskDeep(value);
  return {
    content: [{ type: 'text', text: JSON.stringify(masked) }],
    structuredContent: masked as Record<string, unknown>,
  };
}

/** Calls `invoke`, turning anything but an `ApiError` into the `unavailable` fault. */
async function guarded(f: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return ok(await f());
  } catch (e) {
    return e instanceof ApiError ? apiErrorResult(e) : refused('unavailable');
  }
}

export interface CallDeps {
  source: StepInputSource;
  invoke: ActionInvoker | null;
  /** v0.5: `McpDoorOptions.raises`; absent or null: no `raise` tool. */
  raises?: RaiseSink | null;
  /**
   * v0.6: `McpDoorOptions.tools`; absent or null: no sandbox tools. v0.7: served only to the steps
   * the sink `serves` (`StepBoundSink`), so a key-route deployment wires none.
   */
  tools?: StepBoundSink | null;
  /** v1.x ACC: `McpDoorOptions.acceptLink`; absent or null: the hand-over carries no link. */
  acceptLink?: ((key: string) => string | null) | null;
  /** v1.x ASK: `McpDoorOptions.ask`; absent or null: no `ask` tool. */
  ask?: McpDoorOptions['ask'] | null;
  askOn?: McpDoorOptions['askOn'];
  /** plan-ofs WP7c: `McpDoorOptions.settingsPropose`; absent or null: no `settings_propose` tool. */
  settingsPropose?: McpDoorOptions['settingsPropose'] | null;
  settingsOn?: McpDoorOptions['settingsOn'];
  /** plan-ofs WP7b: `McpDoorOptions.operations`; absent or null: no `operations` tool. */
  operations?: McpDoorOptions['operations'] | null;
  operationsOn?: McpDoorOptions['operationsOn'];
  /** Decision 93: `McpDoorOptions.slots`; absent or null: no `slots` tool. */
  slots?: McpDoorOptions['slots'] | null;
}

/**
 * The invoker's caller for an owner on `endpoint`: on `/session` it carries the verified owner's
 * ID (`InvokeCaller.sessionUserId`), so `getStepInput` may honour a takeover marker there and only
 * there (v0.2 review M1 kept under OAuth).
 */
export function invokeCaller(principal: Principal, endpoint: McpEndpoint): InvokeCaller {
  if (principal.kind !== 'owner') return { door: 'mcp' };
  // v0.8 (3.5): the verified user rides every call, so the service acts at that person's level.
  const user = { login: principal.user.login, id: principal.user.id };
  // Remote MCP door (spec 5.3): a public caller is marked, and never reads a takeover marker.
  if (principal.remote === true) return { door: 'mcp', user, remote: true };
  return endpoint === 'session' ? { door: 'mcp', user, sessionUserId: principal.user.id } : { door: 'mcp', user };
}

/**
 * The hand-over of §3.8 for `key`, read from the item's `status` (read-only). The catalogue's
 * `accept` is never called: the door holds no path to it (`ACTIONS.accept.mcpTool` is null and the
 * service refuses `accept` from `mcp`).
 */
export async function handover(
  key: string,
  invoke: ActionInvoker,
  caller: InvokeCaller = { door: 'mcp' },
  acceptLink: ((key: string) => string | null) | null = null,
): Promise<AcceptHandover> {
  const s = await invoke.call('status', { key }, caller);
  if (s.kind !== 'item' || s.item.key !== key) throw new ApiError('internal', 'unexpected status answer');
  const b = s.brief;
  if (b === null) throw new ApiError('not-found', 'the item has no brief yet', 'no-brief');
  if (b.status !== 'draft') throw new ApiError('conflict', 'the item has no draft brief to accept', 'not-draft');
  return AcceptHandoverSchema.parse({
    key,
    title: maskLine(b.title, HANDOVER_TITLE_MAX),
    route: b.route,
    criteria: b.acceptance.length,
    questions: b.questions.length,
    command: acceptCommand(key),
    // v1.x ACC: the accept page's link (origin and key only), while the page is on.
    ...((u) => (u ? { url: u } : {}))(acceptLink?.(key) ?? null),
  });
}

async function callAction(
  principal: Principal,
  endpoint: McpEndpoint,
  action: McpActionName,
  args: unknown,
  deps: CallDeps,
): Promise<CallToolResult> {
  const parsed = ACTIONS[action].input.safeParse(args ?? {});
  if (principal.kind === 'run') {
    // A run token reaches its own step's input and nothing else (v0.1, unchanged).
    if (action !== 'getStepInput' || !parsed.success || (parsed.data as { key?: string }).key !== undefined) {
      return refused('malformed');
    }
    const r = await readRunInput(principal.token, deps.source);
    if (r.ok) return { content: [{ type: 'text', text: JSON.stringify(r.input) }], structuredContent: r.input };
    return refused('refusal' in r ? r.refusal : r.fault);
  }
  if (!parsed.success) return invalidInput();
  const invoke = deps.invoke;
  if (!invoke) return refused('unavailable');
  // The owner reads an item's accepted brief by key; with no key there is no step to read.
  if (action === 'getStepInput' && (parsed.data as { key?: string }).key === undefined) return invalidInput();
  const caller = invokeCaller(principal, endpoint);
  if (action === 'digest') return digest(parsed.data as ActionInput<'digest'>, invoke, caller);
  if (isChecked(action)) return checked(action, parsed.data, invoke, caller);
  return guarded(() => invoke.call(action, parsed.data as ActionInput<typeof action>, caller));
}

/**
 * v0.8 (V8-13): actions whose answer is checked again against the catalogue's strict output before
 * it reaches the caller, like `digest`'s: `replay` (keys and counts only, inv-80) and `kill` (the
 * app level is new). A field the catalogue does not name (a title, a person) fails the call as
 * `unavailable`; nothing of it is passed on.
 */
export const CHECKED_OUTPUT_ACTIONS = ['digest', 'replay', 'kill'] as const satisfies readonly McpActionName[];
type CheckedAction = (typeof CHECKED_OUTPUT_ACTIONS)[number];

function isChecked(action: McpActionName): action is CheckedAction {
  return (CHECKED_OUTPUT_ACTIONS as readonly string[]).includes(action);
}

async function checked(
  action: CheckedAction,
  input: unknown,
  invoke: ActionInvoker,
  caller: InvokeCaller,
): Promise<CallToolResult> {
  try {
    const out = ACTIONS[action].output.safeParse(
      await invoke.call(action, input as ActionInput<typeof action>, caller),
    );
    return out.success ? ok(out.data) : refused('unavailable');
  } catch (e) {
    return e instanceof ApiError ? apiErrorResult(e) : refused('unavailable');
  }
}

/**
 * `digest` (plan-v0.4 §3.2, invariant 36). `claimPost` belongs to the Slack door's Monday post: it
 * is refused here before anything is called, as the service refuses it (`forbidden`, rule `door`).
 * The view is checked again against the catalogue's strict schema, so only its fixed fields (no
 * title, no person) can reach the caller, and masked once more by `ok`.
 */
async function digest(
  input: ActionInput<'digest'>,
  invoke: ActionInvoker,
  caller: InvokeCaller,
): Promise<CallToolResult> {
  if (input.claimPost === true && caller.door !== DIGEST_CLAIM_DOOR) {
    return apiErrorResult(new ApiError('forbidden', `the ${caller.door} door does not claim digest posts`, 'door'));
  }
  return checked('digest', input, invoke, caller);
}

export async function callTool(
  principal: Principal,
  tool: DoorTool,
  args: unknown,
  deps: CallDeps,
  endpoint: McpEndpoint = 'mcp',
): Promise<CallToolResult> {
  // Remote MCP door: a public caller is served by `public.ts` (`callPublicTool`) only, never here.
  if (principal.kind === 'owner' && principal.remote === true) return refused('malformed');
  if (tool.kind === 'action') return callAction(principal, endpoint, tool.action, args, deps);
  if (tool.kind === 'ask') {
    // v1.x ASK: an owner session on `/mcp`, with the service's `ask` wired; the question is data.
    const ask = deps.ask;
    if (principal.kind !== 'owner' || endpoint !== 'mcp' || !ask) return refused('malformed');
    const parsed = OPTIONAL_ACTIONS.ask.input.safeParse(args ?? {});
    if (!parsed.success) return invalidInput();
    const caller = invokeCaller(principal, endpoint);
    return guarded(() => ask(parsed.data, caller));
  }
  if (tool.kind === 'settings') {
    // plan-ofs WP7c: an owner session on `/mcp` only, with the service's handler wired and served.
    const propose = deps.settingsPropose;
    if (principal.kind !== 'owner' || endpoint !== 'mcp' || !propose || deps.settingsOn?.() !== true) {
      return refused('malformed');
    }
    const parsed = OPTIONAL_ACTIONS.settingsPropose.input.safeParse(args ?? {});
    if (!parsed.success) return invalidInput();
    const caller = invokeCaller(principal, endpoint);
    return guarded(() => propose(parsed.data, caller));
  }
  if (tool.kind === 'operations') {
    // plan-ofs WP7b: an owner session on `/mcp`, with the service's `operations` wired and on.
    const operations = deps.operations;
    if (principal.kind !== 'owner' || endpoint !== 'mcp' || !operations || deps.operationsOn?.() !== true) {
      return refused('malformed');
    }
    const parsed = OPTIONAL_ACTIONS.operations.input.safeParse(args ?? {});
    if (!parsed.success) return invalidInput();
    const caller = invokeCaller(principal, endpoint);
    return guarded(() => operations(parsed.data, caller));
  }
  if (tool.kind === 'slots') {
    // Decision 93: an owner session on `/mcp`, with the service's `slots` wired (more than one slot).
    const slots = deps.slots;
    if (principal.kind !== 'owner' || endpoint !== 'mcp' || !slots) return refused('malformed');
    const parsed = OPTIONAL_ACTIONS.slots.input.safeParse(args ?? {});
    if (!parsed.success) return invalidInput();
    const caller = invokeCaller(principal, endpoint);
    return guarded(() => slots(parsed.data, caller));
  }
  if (tool.kind === 'raise') {
    // Only a run token on `/mcp` with a sink wired; anything else never reaches the sink.
    if (principal.kind !== 'run' || endpoint !== 'mcp' || !deps.raises) return refused('malformed');
    return callRaise(principal.token, args, { source: deps.source, raises: deps.raises });
  }
  if (tool.kind === 'sandbox') {
    // Only a run token on `/mcp` with a sink wired; anything else never reaches the sink.
    if (principal.kind !== 'run' || endpoint !== 'mcp' || !deps.tools) return refused('malformed');
    return callSandboxTool(principal.token, tool.name, args, { source: deps.source, tools: deps.tools });
  }
  if (principal.kind !== 'owner' || !deps.invoke) return refused('malformed');
  const parsed = AcceptHandoverInputSchema.safeParse(args ?? {});
  if (!parsed.success) return invalidInput();
  const invoke = deps.invoke;
  const caller = invokeCaller(principal, endpoint);
  return guarded(() => handover(parsed.data.key, invoke, caller, deps.acceptLink ?? null));
}
