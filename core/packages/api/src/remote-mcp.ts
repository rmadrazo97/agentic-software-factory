// Remote MCP door (spec sections 4, 5.3, 5.4): the contract of the public listener a normal Claude
// chat reaches through the tunnel. Nothing here runs a listener or checks a token; `@asf/mcp` builds
// the door on these values and `remoteView` is the only function, a pure projection.
//
// A public caller gets "fields" only: every string in an answer is an enum, a literal or matches a
// named pattern (item key, app name, forge login, run ID, SHA, ISO date, a console link under the
// configured origin). Never a title, sentence, question, summary, path, branch, log line or error
// text a run wrote, and no forge URL. `remoteView` copies the allowed fields by name and parses the
// copy with a strict schema; anything that does not parse is `refused: unavailable`.
import { z } from 'zod';
import { ACTIONS, type ActionOutput, type McpActionName, SESSION_ROW_STATES } from './actions.js';
import { CONTEXT_PR_NEEDS_YOU_STATES } from './context-split.js';
import { DecisionDoorSchema, type DecisionDoorsConfig, decisionDoorOn } from './decision-doors.js';
import { RAISE_TOOL, SANDBOX_TOOLS } from './harness.js';
import {
  AppNameSchema,
  ForgeLoginSchema,
  ShaSchema,
  TimestampSchema,
  UuidSchema,
  WORK_ITEM_KEY_SOURCE,
  WorkItemKeySchema,
} from './ids.js';
import { PERSON_LEVELS } from './launch.js';
import { PLAIN_WHO, PROGRESS_STEPS } from './plain.js';
import {
  ITEM_ROUTES,
  ITEM_STATES,
  NO_CHANGE_NEXT,
  RUN_REASONS,
  RUN_STATES,
  STEP_BLOCKER_KINDS,
  STEP_STATES,
  TIER_REASONS,
  TIERS,
  WAIT_KINDS,
} from './states.js';
import { RUN_STEP_KINDS, STEP_LIMITS, VERDICTS } from './steps.js';

// ---- 5.4: limits, on the public listener only ----

/**
 * The public listener's default loopback port. Not 7463: that is `DEFAULT_PORTS.accept`, the accept
 * page's port. `DEFAULT_PORTS.api + 4` stays inside the default instance's port block (7461-7470).
 */
export const MCP_PUBLIC_DEFAULT_PORT = 7465;
/** Open connections the public listener holds; more are refused by the socket. */
export const MCP_PUBLIC_MAX_CONNECTIONS = 64;
/** A request's headers must arrive within this, the whole request within the next; else it is closed. */
export const MCP_PUBLIC_HEADERS_TIMEOUT_MS = 5_000;
export const MCP_PUBLIC_REQUEST_TIMEOUT_MS = 20_000;
/** Requests with no bearer or a refused one, a minute, all callers together; over it: 429 `unavailable`. */
export const MCP_PUBLIC_UNAUTHED_PER_MINUTE = 60;
/** The `Retry-After` a 429 names, in seconds. */
export const MCP_PUBLIC_RETRY_AFTER_S = 60;
/**
 * Forge checks of tokens never seen, a rolling minute (the loopback door keeps its own 20,
 * `MCP_VERIFY_PER_MINUTE` in `@asf/mcp`); over it: 503 `unavailable`, no forge call.
 */
export const MCP_PUBLIC_VERIFY_PER_MINUTE = 6;
/**
 * A token that passed within this window is re-checked outside that budget (once per
 * `MCP_USER_CACHE_MS` per token, at most `MCP_PUBLIC_RECHECK_MAX_TOKENS` tokens), so a flood of
 * made-up bearers cannot sign the owner out.
 */
export const MCP_PUBLIC_RECHECK_WINDOW_MS = 24 * 60 * 60_000;
export const MCP_PUBLIC_RECHECK_MAX_TOKENS = 8;
/** Tool calls a minute per passing token; over it: 429. */
export const MCP_PUBLIC_CALLS_PER_MINUTE = 120;
/**
 * P6: calls a minute per passing token of the tools that change something (the `write` tools and
 * `ask`), inside `MCP_PUBLIC_CALLS_PER_MINUTE`; over it: `refused: unavailable`, nothing is called.
 * Each `request` opens an issue as the factory App and starts triage.
 */
export const MCP_PUBLIC_WRITE_CALLS_PER_MINUTE = 6;

// ---- 4: the public side's fixed values ----

/** The only issuer the host file accepts for the public listener (GitHub's, with path insertion). */
export const MCP_PUBLIC_ISSUER = 'https://github.com/login/oauth';
/** The `resource_name` of the public protected-resource metadata. */
export const MCP_PUBLIC_RESOURCE_NAME = 'asf-factory';

// ---- 5.3: the public tool set and its "fields" answers ----

/** The tools the public listener lists and serves by default (`text` and `write` off), by MCP name. */
export const MCP_PUBLIC_TOOLS = ['whoami', 'needs_you', 'status'] as const;
export type McpPublicTool = (typeof MCP_PUBLIC_TOOLS)[number];

// ---- P6 (spec 3.2, 5.3): the owner's switches, `policy.spec.remoteMcp` in the local policy ----
//
// Both off (the default, and with no applied config): `MCP_PUBLIC_TOOLS`, fields only. `text`: the
// read tools are the `/session` list (plus `whoami`), answering in full, masked by `maskDeep` as
// `/session` does. `write`: the run-control tools too (`answer` only while `mcp` is a decision door);
// with `text` off their answers are fields (`remoteWriteView`). `ask` needs both. Never served on
// the public listener, whatever the policy says: `MCP_REMOTE_NEVER_TOOLS`. The door lists and
// dispatches `remoteMcpTools` only, and the service refuses any action outside `remoteMcpActions`:
// both layers read the same applied policy on every call.

/** The two switches as the applied policy holds them (absent: both false). */
export interface RemoteMcpSwitches {
  readonly text: boolean;
  readonly write: boolean;
}

/** What the public listener serves now: the switches, and whether `mcp` is a decision door. */
export interface RemoteMcpPolicy extends RemoteMcpSwitches {
  /** `mcp` is in the effective `decisionDoors`: `answer` is served (with `write`). */
  readonly mcpDecides: boolean;
}

/** The default: three read tools, fields only, nothing changes. */
export const REMOTE_MCP_OFF: RemoteMcpPolicy = Object.freeze({ text: false, write: false, mcpDecides: false });

/** The part of `EffectiveConfig` `remoteMcpPolicyOf` reads (structural: this file does not import `config.ts`). */
export type RemoteMcpConfig = DecisionDoorsConfig & {
  readonly policy?: { readonly remoteMcp?: { readonly text?: boolean; readonly write?: boolean } };
};

/** The applied config's remote door policy. No config: `REMOTE_MCP_OFF`'s switches. Only `true` turns a switch on. */
export function remoteMcpPolicyOf(config: RemoteMcpConfig | null | undefined): RemoteMcpPolicy {
  const r = config?.policy?.remoteMcp;
  return { text: r?.text === true, write: r?.write === true, mcpDecides: decisionDoorOn(config ?? null, 'mcp') };
}

/** With `text`: the `/session` read tools (`MCP_SESSION_ACTION_NAMES` but `get_step_input`) and `whoami`. */
export const MCP_REMOTE_TEXT_TOOLS = ['whoami', 'needs_you', 'status', 'config'] as const;
/** With `write`: the run-control tools (`answer` only while `mcp` is a decision door). */
export const MCP_REMOTE_WRITE_TOOLS = ['request', 'answer', 'pause', 'resume', 'retry', 'kill', 'close'] as const;
export type McpRemoteWriteTool = (typeof MCP_REMOTE_WRITE_TOOLS)[number];
/** The optional `ask` tool: with `text` and `write` both on (and `ask` served). */
export const MCP_REMOTE_ASK_TOOL = 'ask' as const;
/** Never on the public listener, whatever the policy says (spec 5.3). */
export const MCP_REMOTE_NEVER_TOOLS = [
  'settings_propose',
  'onboard',
  RAISE_TOOL,
  ...SANDBOX_TOOLS,
  'get_step_input',
] as const;

/** A tool the public listener may serve, by MCP name. */
export type McpRemoteTool = McpPublicTool | (typeof MCP_REMOTE_TEXT_TOOLS)[number] | McpRemoteWriteTool | 'ask';
/** The catalogue action behind each remote tool but `ask` (an optional action, `OPTIONAL_ACTIONS.ask`). */
export const REMOTE_TOOL_ACTIONS = {
  whoami: 'whoami',
  needs_you: 'needsYou',
  status: 'status',
  config: 'config',
  request: 'request',
  answer: 'answer',
  pause: 'pause',
  resume: 'resume',
  retry: 'retry',
  kill: 'kill',
  close: 'close',
} as const satisfies Record<Exclude<McpRemoteTool, 'ask'>, McpActionName>;

/** The tools the public listener lists and serves under `p`, in a fixed order. `askOn`: `ask` is served now. */
export function remoteMcpTools(p: RemoteMcpPolicy, askOn = false): McpRemoteTool[] {
  const out: McpRemoteTool[] = p.text ? [...MCP_REMOTE_TEXT_TOOLS] : [...MCP_PUBLIC_TOOLS];
  if (p.write) for (const t of MCP_REMOTE_WRITE_TOOLS) if (t !== 'answer' || p.mcpDecides) out.push(t);
  if (p.text && p.write && askOn) out.push(MCP_REMOTE_ASK_TOOL);
  return out;
}

/**
 * The actions (catalogue and optional) a `remote` caller may reach under `p`: the service's own
 * layer, whatever a door lists. `ask` is the optional action's name.
 */
export function remoteMcpActions(p: RemoteMcpPolicy): ReadonlySet<string> {
  return new Set(remoteMcpTools(p, true).map((t) => (t === 'ask' ? 'ask' : REMOTE_TOOL_ACTIONS[t])));
}

// ---- 5.1: the public host name, one rule for `mcp.public.url`, `mcp.public.origins` and `remoteView` ----

const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/**
 * A host name the public side accepts: a DNS name of two or more lower-case labels, at most 253
 * characters, no empty label (so no trailing dot), not `localhost` or a name under it, and not an IP
 * literal (no brackets, last label not all digits). Takes `URL.hostname`, so numeric forms such as
 * `2130706433` or `0x7f.1` are already `127.0.0.1` here. Null when it passes, else why. Never a
 * pattern: `*` and every other wildcard fail.
 */
export function checkPublicHostname(host: string): string | null {
  if (host.length === 0 || host.length > 253) return 'not a host name';
  const labels = host.split('.');
  if (labels.length < 2) return 'not a public host name (one label)';
  if (!labels.every((l) => DNS_LABEL_RE.test(l)))
    return 'not a lower-case DNS name (no IP literal, wildcard or trailing dot)';
  const last = labels[labels.length - 1] ?? '';
  if (/^[0-9]+$/.test(last)) return 'an IP address, not a host name';
  if (last === 'localhost') return 'a loopback name';
  return null;
}

const APP_SOURCE = '[A-Za-z0-9][A-Za-z0-9._-]{0,62}';
const KEY_SOURCE = WORK_ITEM_KEY_SOURCE;
/**
 * A console link: an https origin (no port, credentials, path or query) and the console's item route
 * `#app/<app>/inbox/<key>`. `remoteView` also checks it starts with the configured origin.
 */
export const REMOTE_CONSOLE_LINK_RE = new RegExp(
  `^https://[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?/#app/${APP_SOURCE}/inbox/${KEY_SOURCE}$`,
);
const ConsoleLinkSchema = z.string().max(400).regex(REMOTE_CONSOLE_LINK_RE);

const count = z.number().int().nonnegative();
const prNumber = z.number().int().positive();

/** `whoami` on the public side: the catalogue answer without the retiring sign-in window. */
export const RemoteWhoamiSchema = z
  .object({
    login: ForgeLoginSchema.nullable(),
    level: z.enum(PERSON_LEVELS).nullable(),
    owner: z.boolean(),
    canDecide: z.boolean(),
    canAct: z.boolean(),
    decisionDoors: z.array(DecisionDoorSchema),
  })
  .strict();
export type RemoteWhoami = z.infer<typeof RemoteWhoamiSchema>;

const HandOverStateSchema = z.object({ state: z.enum(['ready', 'decision']) }).strict();

/**
 * A "Needs you" row on the public side: the key, the kind, that kind's code fields, the dates and
 * the console link (null for a row with no item key). Never a title, branch, path, PR URL, the
 * hand-over sentence or a step's reason.
 */
export const RemoteNeedsYouRowSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('brief'),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      route: z.enum(ITEM_ROUTES),
      acceptable: z.boolean(),
      version: z.number().int().positive(),
      acceptanceCount: count,
      questionCount: count,
      assumptionCount: z.number().int().positive().optional(),
      expiresAt: TimestampSchema,
      consoleUrl: ConsoleLinkSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('run-pr'),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      runId: UuidSchema,
      prNumber,
      tier: z.enum(TIERS),
      tierReasons: z.array(z.enum(TIER_REASONS)),
      state: z.enum(RUN_STATES),
      waitKind: z.enum(WAIT_KINDS).nullable(),
      controlPrNumber: prNumber.optional(),
      needs: z.literal('conflict').optional(),
      handOver: HandOverStateSchema.optional(),
      expiresAt: TimestampSchema.optional(),
      consoleUrl: ConsoleLinkSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('failed-run'),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      runId: UuidSchema,
      reason: z.enum(RUN_REASONS),
      prNumber: prNumber.nullable(),
      prMerged: z.boolean().optional(),
      controlPrNumber: prNumber.optional(),
      noChangeNext: z.enum(NO_CHANGE_NEXT).optional(),
      consoleUrl: ConsoleLinkSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('question'),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      runId: UuidSchema,
      count: z.number().int().min(1).max(STEP_LIMITS.questionsMax),
      expiresAt: TimestampSchema,
      consoleUrl: ConsoleLinkSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('failed-triage'),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      reason: z.enum(RUN_REASONS),
      consoleUrl: ConsoleLinkSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('session-pr'),
      key: WorkItemKeySchema.nullable(),
      app: AppNameSchema,
      prNumber,
      states: z.array(z.enum(SESSION_ROW_STATES)),
      slot: z.object({ ahead: count, max: count }).strict().optional(),
      reviewVerdict: z.enum(VERDICTS).optional(),
      consoleUrl: ConsoleLinkSchema.nullable(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('session-review'),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      prNumber,
      headSha: ShaSchema,
      reviewVerdict: z.enum(VERDICTS),
      consoleUrl: ConsoleLinkSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('session-branch'),
      key: WorkItemKeySchema.nullable(),
      app: AppNameSchema,
      consoleUrl: ConsoleLinkSchema.nullable(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('raised'),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      evidence: z.literal('checked'),
      occurrences: z.number().int().positive(),
      expiresAt: TimestampSchema.optional(),
      consoleUrl: ConsoleLinkSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('blocked'),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      runId: UuidSchema,
      blockerKind: z.enum(STEP_BLOCKER_KINDS),
      expiresAt: TimestampSchema,
      consoleUrl: ConsoleLinkSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('level-wait'),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      runId: UuidSchema,
      levelNeeded: z.enum(PERSON_LEVELS),
      expiresAt: TimestampSchema,
      consoleUrl: ConsoleLinkSchema,
    })
    .strict(),
  /** A split run's notes waiting for a person: the state and the numbers, never the title or a link. */
  z
    .object({
      kind: z.literal('context-pr'),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      runId: UuidSchema,
      state: z.enum(CONTEXT_PR_NEEDS_YOU_STATES),
      prNumber: prNumber.nullable(),
      codePrNumber: prNumber.nullable(),
      since: TimestampSchema,
      consoleUrl: ConsoleLinkSchema,
    })
    .strict(),
]);
export type RemoteNeedsYouRow = z.infer<typeof RemoteNeedsYouRowSchema>;

/** `needs_you` on the public side: the rows and the counts. No `budget` lines, no per-app lane rows. */
export const RemoteNeedsYouSchema = z
  .object({
    rows: z.array(RemoteNeedsYouRowSchema),
    briefsTotal: count,
    openSessionPrs: count,
    forgeUnavailable: z.boolean(),
    raisedTotal: count.optional(),
    raisedUnverified: count.optional(),
    raisedPending: count.optional(),
    raisedPrivate: count.optional(),
  })
  .strict();
export type RemoteNeedsYou = z.infer<typeof RemoteNeedsYouSchema>;

const CheckStatusSchema = z.enum(['ok', 'fail', 'unknown']);
/**
 * The health rule codes the public side passes on: the service's own constant codes. Any other code
 * (`proxy-<code>`, a VM runner's refusal, a repo check's rule) comes out as `unknown`, so text from a
 * VM or a repo never reaches the public answer.
 */
export const REMOTE_CHECK_RULES = [
  'unknown',
  'not-probed',
  'vm-unreachable',
  'vm-unavailable',
  'sandbox-refused',
  'proxy-refused',
  'proxy-unavailable',
  'version-unreadable',
  'harness-version',
  'no-config',
  'config-invalid',
  'not-applied',
  'postgres-unavailable',
  'ci-check',
  'ci-check-unavailable',
  'toolchain-conflict',
] as const;
export type RemoteCheckRule = (typeof REMOTE_CHECK_RULES)[number];
const RemoteCheckSchema = z
  .object({
    status: CheckStatusSchema,
    rule: z.enum(REMOTE_CHECK_RULES).optional(),
  })
  .strict();
const ProgressSchema = z.object({ step: z.enum(PROGRESS_STEPS), percent: z.number().int().min(0).max(100) }).strict();

/** One open item on the public side: key, state and reason code, who acts next, the date, the link. */
export const RemoteOpenItemSchema = z
  .object({
    key: WorkItemKeySchema,
    app: AppNameSchema,
    state: z.enum(ITEM_STATES),
    reason: z.enum(RUN_REASONS).nullable(),
    runState: z.enum(RUN_STATES).nullable(),
    waitKind: z.enum(WAIT_KINDS).nullable(),
    who: z.enum(PLAIN_WHO).optional(),
    progress: ProgressSchema.optional(),
    updatedAt: TimestampSchema,
    consoleUrl: ConsoleLinkSchema,
  })
  .strict();
export type RemoteOpenItem = z.infer<typeof RemoteOpenItemSchema>;

/**
 * `status` on the public side. With no key: health as check states and rule codes, the pause and
 * run counts, the live step, every open item. With a key: the item's state, its run's state, the
 * step kind, who acts next, the dates and the link; no brief, no questions, no log events.
 */
export const RemoteStatusSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('factory'),
      health: z
        .object({
          postgres: RemoteCheckSchema,
          vm: RemoteCheckSchema,
          harnessPin: RemoteCheckSchema,
          config: RemoteCheckSchema,
          ciCheck: z.array(RemoteCheckSchema.extend({ app: AppNameSchema }).strict()),
        })
        .strict(),
      paused: z.boolean(),
      dailyRuns: z.object({ used: count, cap: count }).strict(),
      liveStep: z
        .object({ key: WorkItemKeySchema, kind: z.enum(RUN_STEP_KINDS), startedAt: TimestampSchema })
        .strict()
        .nullable(),
      items: z.array(RemoteOpenItemSchema),
    })
    .strict(),
  z
    .object({
      kind: z.literal('item'),
      item: RemoteOpenItemSchema.extend({
        route: z.enum(ITEM_ROUTES).nullable(),
        createdAt: TimestampSchema,
      }).strict(),
      run: z
        .object({
          state: z.enum(RUN_STATES),
          waitKind: z.enum(WAIT_KINDS).nullable(),
          reason: z.enum(RUN_REASONS).nullable(),
          tier: z.enum(TIERS).nullable(),
          prNumber: prNumber.nullable(),
          createdAt: TimestampSchema,
          elapsedMs: count,
        })
        .strict()
        .nullable(),
      step: z
        .object({
          kind: z.enum(RUN_STEP_KINDS),
          state: z.enum(STEP_STATES),
          startedAt: TimestampSchema,
          endedAt: TimestampSchema.nullable(),
        })
        .strict()
        .nullable(),
    })
    .strict(),
]);
export type RemoteStatus = z.infer<typeof RemoteStatusSchema>;

/** The strict "fields" schema of each public tool's answer. */
export const REMOTE_VIEW_SCHEMAS = {
  whoami: RemoteWhoamiSchema,
  needs_you: RemoteNeedsYouSchema,
  status: RemoteStatusSchema,
} as const satisfies Record<McpPublicTool, z.ZodType>;

/**
 * P6: the "fields" answer of each write tool, served while `write` is on and `text` is off. Every
 * catalogue answer of these is already fields but `request`'s tracker `url` (a forge link), which is
 * dropped. The schema walk checks each.
 */
export const REMOTE_WRITE_VIEW_SCHEMAS = {
  request: z.object({ key: WorkItemKeySchema, state: z.literal('created') }).strict(),
  answer: ACTIONS.answer.output,
  pause: ACTIONS.pause.output,
  resume: ACTIONS.resume.output,
  retry: ACTIONS.retry.output,
  kill: ACTIONS.kill.output,
  close: ACTIONS.close.output,
} as const satisfies Record<McpRemoteWriteTool, z.ZodType>;

/**
 * P6: a write tool's answer with `text` off: the fields of `REMOTE_WRITE_VIEW_SCHEMAS[tool]`, copied by
 * name and parsed strictly; anything else is `refused: unavailable`. Never throws.
 */
export function remoteWriteView(
  tool: McpRemoteWriteTool,
  output: unknown,
): { ok: true; value: unknown } | { ok: false; refused: 'unavailable' } {
  const refused = { ok: false, refused: 'unavailable' } as const;
  try {
    if (!isObj(output) || !Object.hasOwn(REMOTE_WRITE_VIEW_SCHEMAS, tool)) return refused;
    const copy = tool === 'request' ? pick(output, ['key', 'state']) : output;
    const parsed = (REMOTE_WRITE_VIEW_SCHEMAS[tool] as z.ZodType).safeParse(copy);
    return parsed.success ? { ok: true, value: parsed.data } : refused;
  } catch {
    return refused;
  }
}

/** The catalogue output each public tool projects. */
export interface RemoteViewSource {
  whoami: ActionOutput<'whoami'>;
  needs_you: ActionOutput<'needsYou'>;
  status: ActionOutput<'status'>;
}
export type RemoteView<T extends McpPublicTool> = z.infer<(typeof REMOTE_VIEW_SCHEMAS)[T]>;
export type RemoteViewResult<T extends McpPublicTool> =
  | { ok: true; value: RemoteView<T> }
  | { ok: false; refused: 'unavailable' };

export interface RemoteViewOptions {
  /** The configured public origin (`HostConfig.mcp.public.url`): an https origin, no path. */
  origin: string;
}

/** The configured origin as `remoteView` uses it, or null when it is not a bare https origin. */
function consoleOrigin(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.port !== '' || u.username !== '' || u.password !== '') return null;
  if ((u.pathname !== '/' && u.pathname !== '') || u.search !== '' || u.hash !== '') return null;
  if (checkPublicHostname(u.hostname) !== null) return null;
  return u.origin;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const obj = (v: unknown): Obj => (isObj(v) ? v : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Copies the named fields that are present (absent stays absent, so optional fields stay optional). */
function pick(from: Obj, names: readonly string[]): Obj {
  const out: Obj = {};
  for (const n of names) if (Object.hasOwn(from, n)) out[n] = from[n];
  return out;
}

function needsYouRow(r: Obj, link: (app: unknown, key: unknown) => string | null): Obj {
  const base = { kind: r.kind, key: r.key, app: r.app };
  const at = (names: readonly string[]): Obj => ({ ...base, ...pick(r, names), consoleUrl: link(r.app, r.key) });
  switch (r.kind) {
    case 'brief':
      return at(['route', 'acceptable', 'version', 'acceptanceCount', 'questionCount', 'assumptionCount', 'expiresAt']);
    case 'run-pr': {
      const out = at(['runId', 'prNumber', 'tier', 'tierReasons', 'state', 'waitKind', 'needs', 'expiresAt']);
      if (r.controlPr !== undefined) out.controlPrNumber = obj(r.controlPr).number;
      if (r.handOver !== undefined) out.handOver = { state: obj(r.handOver).state };
      return out;
    }
    case 'failed-run': {
      const out = at(['runId', 'reason', 'prNumber', 'prMerged']);
      if (r.controlPr !== undefined) out.controlPrNumber = obj(r.controlPr).number;
      if (r.noChange !== undefined) out.noChangeNext = obj(r.noChange).next;
      return out;
    }
    case 'question':
      return at(['runId', 'count', 'expiresAt']);
    case 'failed-triage':
      return at(['reason']);
    case 'session-pr': {
      const out = at(['prNumber', 'states']);
      if (r.slot !== undefined) out.slot = pick(obj(r.slot), ['ahead', 'max']);
      if (r.reviewBrief !== undefined) out.reviewVerdict = obj(r.reviewBrief).verdict;
      return out;
    }
    case 'session-review':
      return { ...at(['prNumber', 'headSha']), reviewVerdict: obj(r.reviewBrief).verdict };
    case 'session-branch':
      return at([]);
    case 'raised':
      return at(['evidence', 'occurrences', 'expiresAt']);
    case 'blocked':
      return { ...at(['runId', 'expiresAt']), blockerKind: obj(r.blocker).kind };
    case 'level-wait':
      return at(['runId', 'levelNeeded', 'expiresAt']);
    case 'context-pr':
      return at(['runId', 'state', 'prNumber', 'codePrNumber', 'since']);
    default:
      // A kind this projection does not know is never passed on: the strict parse refuses it.
      return { kind: r.kind };
  }
}

function openItem(i: Obj, link: (app: unknown, key: unknown) => string | null): Obj {
  const out = pick(i, ['key', 'app', 'state', 'reason', 'runState', 'waitKind', 'updatedAt']);
  if (i.plain !== undefined) out.who = obj(i.plain).who;
  if (i.progress !== undefined) out.progress = pick(obj(i.progress), ['step', 'percent']);
  out.consoleUrl = link(i.app, i.key);
  return out;
}

const RULES: ReadonlySet<string> = new Set(REMOTE_CHECK_RULES);
/** A check's status and rule code; a code not in `REMOTE_CHECK_RULES` is `unknown`, never passed on. */
const check = (c: unknown): Obj => {
  const out = pick(obj(c), ['status', 'rule']);
  if (Object.hasOwn(out, 'rule')) out.rule = typeof out.rule === 'string' && RULES.has(out.rule) ? out.rule : 'unknown';
  return out;
};

function project(tool: McpPublicTool, o: Obj, link: (app: unknown, key: unknown) => string | null): Obj {
  switch (tool) {
    case 'whoami':
      return pick(o, ['login', 'level', 'owner', 'canDecide', 'canAct', 'decisionDoors']);
    case 'needs_you':
      return {
        ...pick(o, [
          'briefsTotal',
          'openSessionPrs',
          'forgeUnavailable',
          'raisedTotal',
          'raisedUnverified',
          'raisedPending',
          'raisedPrivate',
        ]),
        rows: arr(o.rows).map((r) => needsYouRow(obj(r), link)),
      };
    case 'status': {
      if (o.kind === 'factory') {
        const h = obj(o.health);
        return {
          kind: 'factory',
          health: {
            postgres: check(h.postgres),
            vm: check(h.vm),
            harnessPin: check(h.harnessPin),
            config: check(h.config),
            ciCheck: arr(h.ciCheck).map((c) => ({ app: obj(c).app, ...check(c) })),
          },
          paused: o.paused,
          dailyRuns: pick(obj(o.dailyRuns), ['used', 'cap']),
          liveStep: o.liveStep === null ? null : pick(obj(o.liveStep), ['key', 'kind', 'startedAt']),
          items: arr(o.items).map((i) => openItem(obj(i), link)),
        };
      }
      const item = obj(o.item);
      return {
        kind: o.kind,
        item: { ...openItem(item, link), ...pick(item, ['route', 'createdAt']) },
        run:
          o.run === null
            ? null
            : pick(obj(o.run), ['state', 'waitKind', 'reason', 'tier', 'prNumber', 'createdAt', 'elapsedMs']),
        step: o.step === null ? null : pick(obj(o.step), ['kind', 'state', 'startedAt', 'endedAt']),
      };
    }
  }
}

/**
 * Spec 5.3: a public tool's answer, from the catalogue's. Pure: it copies the allowed fields by name,
 * adds each row's console link (`<origin>/#app/<app>/inbox/<key>`) and parses the result with the
 * tool's strict schema (`REMOTE_VIEW_SCHEMAS`). Anything that does not parse (an unknown row kind, a
 * value that is not a field, an origin that is not a bare https origin of a public host name,
 * `checkPublicHostname`) is `refused: unavailable`, never a partial answer. A health rule code not in
 * `REMOTE_CHECK_RULES` is `unknown`. Never throws.
 */
export function remoteView<T extends McpPublicTool>(
  tool: T,
  output: RemoteViewSource[T],
  opts: RemoteViewOptions,
): RemoteViewResult<T> {
  const refused = { ok: false, refused: 'unavailable' } as const;
  try {
    const origin = consoleOrigin(opts.origin);
    if (origin === null || !isObj(output) || !Object.hasOwn(REMOTE_VIEW_SCHEMAS, tool)) return refused;
    const app = new RegExp(`^${APP_SOURCE}$`);
    const key = new RegExp(`^${KEY_SOURCE}$`);
    const link = (a: unknown, k: unknown): string | null =>
      typeof a === 'string' && typeof k === 'string' && app.test(a) && key.test(k)
        ? `${origin}/#app/${a}/inbox/${k}`
        : null;
    const parsed = (REMOTE_VIEW_SCHEMAS[tool] as z.ZodType).safeParse(project(tool, output, link));
    return parsed.success ? { ok: true, value: parsed.data as RemoteView<T> } : refused;
  } catch {
    return refused;
  }
}
