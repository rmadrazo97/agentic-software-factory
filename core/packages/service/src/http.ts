// The loopback API (plan §10, decision 57): one `POST` route per HTTP action in the catalogue,
// generated from `ACTIONS`, nothing else. Every request must:
//   - arrive on 127.0.0.1 with a loopback `Host` header and no `Origin` (no browser, no rebinding);
//   - carry a door's API bearer token (constant-time compare); the door is the one whose token
//     matched, never a header (review m2), and it must hold the action (`doorHolds`);
//   - have a body that parses with the action's input schema.
// Handlers come from the module named in `ACTION_OWNERS`; the output is validated with the
// action's output schema before it is sent. Errors carry fixed text and codes only.
// v0.3 (§5 `ActionInvoker`): the same handlers, called in-process by the MCP door, through
// `invoker`: the door check first (`assertDoorHolds`: `accept` and `takeover` only from `cli`),
// then the same input and output schemas.
import { createHash, timingSafeEqual } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import {
  ACTIONS,
  type ActionInput,
  type ActionInvoker,
  type ActionName,
  type ActionOutput,
  type Actor,
  // AU-1
  AGENT_SHELL_HEADER,
  API_ERROR_STATUS,
  ApiError,
  type ApiErrorBody,
  type ApiErrorCode,
  actionInputSchema,
  assertDoorHolds,
  CONSOLE_ACTIONS,
  CONSOLE_SIGNED_IN_ACTIONS,
  type DoorKind,
  doorHolds,
  type ExplainView, // AU-20
  ExplainViewSchema, // AU-20
  HTTP_ACTION_NAMES,
  type HttpActionName,
  type InvokeCaller,
  type ItemVisualsView,
  ItemVisualsViewSchema,
  LOOPBACK_HOST,
  type McpPublicTool,
  mask,
  OPTIONAL_ACTION_NAMES,
  OPTIONAL_ACTIONS,
  type OptionalActionInput,
  type OptionalActionName,
  type OptionalActionOutput,
  OWNER_DECISION_ACTIONS,
  ownerActor,
  personActor,
  REMOTE_MCP_OFF,
  type RemoteMcpPolicy,
  type RoleAction,
  remoteMcpActions,
  StoreConflictError,
  TEAM_CHAT_ACTION_NAMES,
  TEAM_CHAT_ACTIONS,
  TEAM_CHAT_DECISION_ACTIONS,
  TEAM_CHAT_DECISION_NAMES,
  type TeamChatActionName,
  type TeamChatDecisionInput,
  type TeamChatDecisionName,
  type TeamChatDecisionOutput,
  type TeamChatInput,
  type TeamChatOutput,
  UNDO_ACTION,
  type UndoInput,
  type UndoOutput,
  USER_TOKEN_HEADER,
  type VerifiedUser,
  VISUAL_NAME_RE,
  VISUAL_RAW_HEADERS,
  WorkItemKeySchema,
} from '@asf/api';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import {
  ACTION_OWNERS,
  type ActionHandler,
  type Caller,
  type Http,
  type ModuleName,
  type ServiceLogger,
} from './context.js';
import { HEALTHZ_PATH } from './health.js';
import type { ActingPerson } from './launch-context.js';
import {
  type AppVisibility,
  isRunReadRoleAction,
  type RoleGate,
  type RoleGateResult,
  readsOnly,
} from './people/role-gate.js';
import type { RoleGateRefused } from './people/role-refusal.js';
import { createTokenChecks, READ_TOKEN_WAIT_MS, withinWait } from './people/token-checks.js';
import { isSchemaBehind, SCHEMA_BEHIND_MESSAGE, SCHEMA_BEHIND_RULE } from './schema-behind.js';
import { explainPageHeaders, mayReadExplainCode, renderExplainPage, withoutCode } from './visuals/explain.js'; // AU-20

/**
 * Remote MCP door P6: a `remote` caller's input as the handler gets it. `config`'s `refresh` is
 * dropped, so a call from the internet never makes the service read and apply the control repo.
 */
export function remoteInput(name: string, who: Pick<InvokeCaller, 'remote'>, input: unknown): unknown {
  if (who.remote !== true || name !== 'config' || input === null || typeof input !== 'object') return input;
  const { refresh: _refresh, ...rest } = input as { refresh?: unknown };
  return rest;
}

/**
 * Remote MCP door (spec 5.3): the catalogue actions behind `MCP_PUBLIC_TOOLS`, one per tool (the
 * type keeps the two lists equal): what a `remote` caller (the public listener's) reaches with the
 * owner's `remoteMcp` switches off. P6: the switches widen it (`remoteMcpActions`); nothing else,
 * optional actions included, whatever a door lists: the service's own layer.
 */
export const REMOTE_ACTIONS = {
  whoami: 'whoami',
  needs_you: 'needsYou',
  status: 'status',
} as const satisfies Record<McpPublicTool, ActionName>;

/**
 * Why a `remote` call is refused, or null: only the MCP door's verified person, only the actions
 * the applied policy serves there now (`remoteMcpActions`; with no policy, `REMOTE_ACTIONS`).
 */
export function remoteRefusal(
  name: string,
  who: InvokeCaller,
  policy: RemoteMcpPolicy = REMOTE_MCP_OFF,
): ApiError | null {
  if (who.remote !== true) return null;
  if (who.door !== 'mcp' || who.user === undefined || !remoteMcpActions(policy).has(name)) {
    return new ApiError('forbidden', 'not served on the public door', 'remote-door');
  }
  return null;
}

/** Largest request body: the biggest input is a request text (≤ 8000 chars) in JSON. */
export const MAX_BODY_BYTES = 64 * 1024;
const RULE_RE = /^[a-z0-9-]{1,64}$/;
/**
 * The console door (2026-12-16): the `GET` routes the console's token reaches, the item's explain
 * page and view (AU-20) and its visuals (AU-19). `/healthz` and every other `GET` stay refused.
 */
const CONSOLE_GET_PATH = /^\/v1\/items\/[^/]+\/(?:explain|explain\.json|visuals|visuals\/[^/]+)$/;
type HttpDoor = Extract<Caller['door'], 'cli' | 'slack' | 'console'>;
/** The doors that read the item routes (visuals, explain); the console door (2026-12-16) too. */
type ReadDoor = HttpDoor;

/**
 * v1.x (wave 1): the handler of an optional action (`OPTIONAL_ACTIONS`), given the call's `Caller`
 * and the person's verified forge identity (null: the door token's own call, the owner).
 */
export type OptionalActionHandler<N extends OptionalActionName> = (
  input: OptionalActionInput<N>,
  caller: Caller,
  user: VerifiedUser | null,
) => Promise<OptionalActionOutput<N>>;

/** The optional actions a start serves, each only while its module's switch is on (inv-X-1). */
export interface OptionalActionHandlers {
  /** v1.x ASK. Authorized at Propose (asking is a read). */
  ask?: OptionalActionHandler<'ask'>;
  // v1.x CHT (wave 2): the `slack` door's link actions, only while `DeployConfig.chat` is set.
  chatWhoami?: OptionalActionHandler<'chatWhoami'>;
  chatLinkCode?: OptionalActionHandler<'chatLinkCode'>;
  chatUnlink?: OptionalActionHandler<'chatUnlink'>;
  // AU-17: the rule suggestions; bound with the store's lessons port, served only while `learnOn()`.
  learnSuggestions?: OptionalActionHandler<'learnSuggestions'>;
  /** AU-7: the PoC VM's toolchains, only on the `poc-vm` sandbox adapter. A read, as `status`. */
  vmToolchains?: OptionalActionHandler<'vmToolchains'>;
  /** Decision 93: each sandbox slot (bound only with more than one). */
  slots?: OptionalActionHandler<'slots'>;
  /**
   * plan-ofs WP7c (§7.6): typed settings edits as a control-repo pull request. Ship level; served
   * only while `HttpApiOptions.settingsOn()` (the applied tree is OFS). Refused to agent sessions.
   */
  settingsPropose?: OptionalActionHandler<'settingsPropose'>;
  /** plan-ofs WP7b: operations as code; bound always, served only while `operationsOn()`. */
  operations?: OptionalActionHandler<'operations'>;
  /** The context browser: an app's context files and one file, bound always (`cli`, `console`). */
  contextFiles?: OptionalActionHandler<'contextFiles'>;
  contextFile?: OptionalActionHandler<'contextFile'>;
  /** The pipeline screen: the blueprint and an app's step stats, bound always (`cli`, `console`). */
  pipeline?: OptionalActionHandler<'pipeline'>;
  /** The Skills & tools screen: the factory's skills and tools, bound always (`cli`, `console`). */
  skills?: OptionalActionHandler<'skills'>;
  /** The machines screen: the slot VMs and CI runner VMs, bound always (`cli`, `console`). */
  machines?: OptionalActionHandler<'machines'>;
  /** The Agents screen: the factory's agents and an app's view of them, bound always (`cli`, `console`). */
  agents?: OptionalActionHandler<'agents'>;
  /**
   * The Security & access screen: the people and their GitHub roles, the sign-in App, review App and
   * remote MCP door, and recent decisions by person; bound always (`cli`, `console`).
   */
  accessPeople?: OptionalActionHandler<'accessPeople'>;
  accessChecks?: OptionalActionHandler<'accessChecks'>;
  accessDecisions?: OptionalActionHandler<'accessDecisions'>;
  /**
   * Reviews from the console (`console` only): the review card, bound always; `approve` and
   * `requestChanges`, bound only while `reviewApp` is set. Their handler verifies the person, the
   * nonce, the live role and the review token from the body.
   */
  reviewCard?: OptionalActionHandler<'reviewCard'>;
  approve?: OptionalActionHandler<'approve'>;
  requestChanges?: OptionalActionHandler<'requestChanges'>;
  /** V1 plan, item 7: `UNDO_ACTION`, the CLI door's only. */
  undo?: (input: UndoInput, caller: Caller) => Promise<UndoOutput>;
}

/** What `optional` may serve: the optional actions, and `undo`, which has its own definition. */
const SERVABLE = { ...OPTIONAL_ACTIONS, undo: UNDO_ACTION } as const;
type ServableName = keyof typeof SERVABLE;

/**
 * v1.x CHT (wave 2): the team chat door's person-scoped routes (`TEAM_CHAT_ACTIONS`), bound only
 * while `DeployConfig.chat` is set, on the `slack` door's token only. `resolve` maps the call's
 * `chatUser` to the linked person (null: refused `forbidden`, rule `unlinked`, before any handler);
 * the call is then authorized at that person's level now and runs as them.
 */
export interface TeamChatRouteOptions {
  resolve(chatUser: string): Promise<{ person: string; forgeId: number } | null>;
  /** The person's verified identity for `ask` (null: the login is not known to this process). */
  userOf(p: { person: string; forgeId: number }): VerifiedUser | null;
  /** The one configured app, for a `request` with no `app` (null: none, or several). */
  soleApp(): string | null;
  status(p: { person: string; forgeId: number }, i: { key?: string | undefined }): Promise<TeamChatOutput<'status'>>;
  needsYou(p: { person: string; forgeId: number }): Promise<TeamChatOutput<'needsYou'>>;
  /**
   * GH-115 part 5: the owner's chat decisions (`TEAM_CHAT_DECISION_ACTIONS`), bound with the team
   * routes on the team door's token only. Each is called only after `resolve` found the linked
   * person (unlinked: refused before it, no run-log row); it checks the door, the owner and the item
   * and writes the run-log row. Absent: none is bound.
   */
  decisions?: TeamChatDecisionHandlers;
}

/** GH-115 part 5: one handler per chat decision route, for the person the chat account resolved to. */
export type TeamChatDecisionHandlers = {
  [N in TeamChatDecisionName]: (
    p: { person: string; forgeId: number },
    input: TeamChatDecisionInput<N>,
  ) => Promise<TeamChatDecisionOutput<N>>;
};

export interface HttpApiOptions {
  /**
   * v1.x (wave 1): the optional actions this start serves. Absent or empty (the default): no
   * optional route is bound and the invoker refuses every optional action (X-1: v0.8's routes).
   */
  optional?: OptionalActionHandlers;
  /** v1.x CHT (wave 2): the team routes. Absent (the default): none is bound (X-1). */
  team?: TeamChatRouteOptions;
  /**
   * AU-17: whether `learnSuggestions` is served now (the applied policy says `learn: true`). False or
   * absent: its route answers exactly as an unbound one (`not-found`, "no such action"), before any
   * other check, so the served surface is the default install's (X-1).
   */
  learnOn?: () => boolean;
  /**
   * plan-ofs WP7c (§7.5): whether `settingsPropose` is served now (the applied tree is OFS). False or
   * absent: its route answers exactly as an unbound one (`not-found`, "no such action"), and the
   * console's token does not reach it (`forbidden`, rule `door`, as before), so a legacy install
   * serves what it served (X-1).
   */
  settingsOn?: () => boolean;
  /**
   * plan-ofs WP7b: whether `operations` is served now (the applied tree is OFS). False or absent: its
   * route answers exactly as an unbound one (`not-found`, "no such action"), before any other check,
   * and the in-process call (the MCP door) is refused the same way (X-1).
   */
  operationsOn?: () => boolean;
  /**
   * Remote MCP door P6: the applied policy's `remoteMcp` switches and whether `mcp` is a decision
   * door (`remoteMcpPolicyOf`), read on every `remote` call. Absent, or a throw: `REMOTE_MCP_OFF`
   * (the three read actions only).
   */
  remotePolicy?: () => RemoteMcpPolicy;
  /** The CLI door's token (`LOCAL_FILES.apiToken`). */
  apiToken: string;
  /** The Slack door's own token (`LOCAL_FILES.slackApiToken`); null or absent: the Slack door cannot call. */
  slackApiToken?: string | null;
  /**
   * v1.x fix-cht-shd (security review w23 finding 3): the team chat door's own token
   * (`LOCAL_FILES.slackTeamApiToken`), honoured only while `team` is set. It reaches the team routes
   * and the three link actions and nothing else (no catalogue action, no health), and those routes
   * take no other token: the process that parses every workspace member's input never holds a token
   * that acts as the owner, and the service tells it apart from the owner's pinned DM door. Its calls
   * still run as the `slack` door kind (`DOOR_KINDS` stays three, ADR-0003).
   */
  slackTeamApiToken?: string | null;
  /**
   * GH-115 part 2: the web console server's own token (`LOCAL_FILES.consoleApiToken`). Only it
   * gives door `console`, which reaches `CONSOLE_ACTIONS` and the optional actions whose doors list
   * `console` only (status, needsYou, accept; GH-115 part 3: adjust, cancel, answer; the console
   * door of 2026-12-16: the reads, run control and onboard, and the explain and visuals GET routes).
   * Null or absent: nothing passes as `console`. Equal to any other door's token: refused at start.
   */
  consoleApiToken?: string | null;
  owner: { login: string; id: number };
  log: ServiceLogger;
  /** Told when a door calls an action it does not hold (e.g. Slack calling `accept`), after the refusal. */
  onDoorRefused?: (name: HttpActionName, door: Caller['door']) => Promise<void>;
  /**
   * v0.8 (3.1): `GET /healthz`, the fixed health fields (codes, ages, numbers; no person, path or
   * key). Same rules as every route: loopback, the `Host` check, a door's token. Absent: not found.
   */
  healthz?: () => Promise<unknown>;
  /**
   * AU-19: `GET /v1/items/<key>/visuals` (JSON) and `GET /v1/items/<key>/visuals/<name>` (the raw
   * body, with `VISUAL_RAW_HEADERS` for a sandboxed iframe). Same rules as every route (loopback,
   * `Host`, no `Origin`, a door's token), at the level of `status`. Absent: not found. The reader
   * throws `ApiError` `not-found` while the visual pack is not pinned.
   */
  visuals?: (key: string, door: ReadDoor) => Promise<ItemVisualsView>;
  /**
   * AU-20: `GET /v1/items/<key>/explain.json` (the explainer view) and `GET /v1/items/<key>/explain`
   * (the one trusted viewer page with the view embedded, under a hash-pinned CSP). Same rules as
   * the visuals routes. Absent: not found. The reader throws `ApiError` `not-found` while the
   * visual pack is not pinned or the item has no explainer. AU-20 review M1: a person below Build
   * gets the view without code (`withoutCode`).
   */
  explain?: (key: string, door: ReadDoor) => Promise<ExplainView>;
  /**
   * v0.8 (3.5, call 4: opaque IDs everywhere): the stored actor of a call through `door`. `main`
   * passes the owner's opaque form (`person:<uuid>@door`); absent: v0.7's `owner:<id>@door`.
   */
  actorOf?: (door: DoorKind) => Actor;
  /**
   * v0.8 (3.5, inv-78; v0.8 security review 1): verifies a person's forge user token
   * (`USER_TOKEN_HEADER`; `Forge.verifyUserSession`). A rejection whose `code` is `bad-token` is the
   * token's fault; any other is the forge's. Absent: a call carrying the header is refused.
   */
  verifyUser?: (token: string) => Promise<VerifiedUser>;
  /**
   * v0.8 (3.5, inv-78; v0.8 security review 1, correctness review 2): may the acting person invoke
   * `action` now? Called for every door action but `accept` (which binds its own person from its
   * `userToken`) and, for the owner's door token, the stop actions (`STOP_ACTIONS`: stopping never
   * waits on the forge). `forgeId` is the verified person's, or the configured owner's when the call
   * carries no user token (a door token is the owner's credential). A person comes back as the call's
   * actor; null: the configured owner acts as before (no applied configuration yet). Absent: every
   * call is the owner's (v0.7; tests).
   */
  authorizeCall?: (who: { forgeId: number; ownerToken: boolean }, action: HttpActionName) => Promise<DoorAuthorization>;
  /**
   * Sign-in plan item 7: `access.fromGitHub` of the applied configuration. While true, a CLI
   * decision that names its verified person (`ROLE_GATED_DECISIONS`) skips the door's level check:
   * its handler reads the person's GitHub role on the item's repository (`intake/decision-role.ts`).
   * Absent or false: today's level check.
   */
  rolesOn?: () => boolean;
  /**
   * Whether a call with the console's token must name its signed-in person: `access.fromGitHub` of
   * the applied configuration or, while none is applied (a restart that cannot read the control
   * repository), of the last one applied. While true, that token alone reaches `CONSOLE_KEY_ALONE`
   * only, `config` (not its `refresh`) answers any signed-in person, and the console's reads take a
   * person's token as checked for up to 60 s (`people/token-checks.ts`). False: as before the switch. Absent: `rolesOn`.
   */
  consoleNeedsPerson?: () => boolean;
  /**
   * Sign-in plan item 8: while `rolesOn()` is true, a run-control or read action, or (switch-on
   * sweep) `request`, `retry`, `close` or `onboard` (`RUN_READ_ROLE_ACTIONS`), that names a verified
   * person is judged by that person's GitHub role
   * (`people/role-gate.ts`) instead of `authorizeCall`'s level, and the rows of apps they may not
   * read are dropped from its answer. A call with no person (a door token) keeps today's path.
   * Absent: today's level check.
   */
  roleGate?: RoleGate;
  /**
   * Spec SA/RV SA-7 (owner decision D3): the role gate refused a verified person. The service writes
   * `decision.refused` for the actions in `ROLE_REFUSAL_LOGGED` (`people/role-refusal.ts`), naming
   * the person only when they already have an opaque ID. A failure is logged; the call still gets the
   * same refusal. Absent: the service log line only, as before.
   */
  onRoleRefused?: (r: RoleGateRefused) => Promise<void>;
  /** How long a stop waits on the forge (user check, then the owner's role read) before it falls back (ms; default 5000). */
  ownerStopRoleWaitMs?: number;
  /** How long a read, on any door, waits on the forge's check of its person's token (ms; default 5000). */
  readTokenWaitMs?: number;
}

/**
 * What the console's token alone still reaches while the console must name its person: `config` (not
 * its `refresh`, a change) and `whoami`, which it needs before anyone signs in, and the decisions, whose body carries the
 * person's token for their handler to verify. Every other action, a new one included, is refused.
 */
export const CONSOLE_KEY_ALONE: ReadonlySet<RoleAction> = new Set<RoleAction>([
  'config',
  'whoami',
  'accept',
  ...OWNER_DECISION_ACTIONS,
  'approve',
  'requestChanges',
]);

/** Sign-in plan item 7: the decisions whose handlers read the role table while `access.fromGitHub` is on. */
export const ROLE_GATED_DECISIONS: readonly HttpActionName[] = OWNER_DECISION_ACTIONS;

/** What `authorizeCall` answers: the acting person (null: the configured owner), or a person rule. */
export type DoorAuthorization =
  | { ok: true; person: ActingPerson | null }
  | { ok: false; rule: 'not-a-member' | 'level-too-low' | 'level-unreadable' };

/** Sign-in plan item 8: how long the owner's own signed-in stop waits on GitHub's role read. */
const OWNER_STOP_ROLE_WAIT_MS = 5_000;

/**
 * Stop actions the owner's door token may always take, whatever the forge says (v0.1 §12: stopping
 * must never wait). A person's own token is still checked at their level for them.
 */
export const STOP_ACTIONS: readonly HttpActionName[] = ['kill', 'pause'];

/**
 * signin 0.2 (decision "sign in with GitHub" §5.5, gap 4): the decisions only a person takes. The CLI
 * door's token names the door, never a person: on the `cli` door each of these needs the signed-in
 * person's GitHub user token (`USER_TOKEN_HEADER`), verified with the forge, or the service refuses it
 * (`refused`, rule `sign-in-again`) before any handler runs. `accept` and accept-mode `adjust` bind
 * their own person from the `userToken` in their body. The stop actions (`STOP_ACTIONS`) stay the token's local break-glass.
 */
export const CLI_PERSON_DECISIONS: readonly HttpActionName[] = ['adjust', 'cancel', 'answer', 'takeover'];

/** The fixed text of a CLI decision sent with the door token alone; it names the fix. */
export function cliSignInLine(action: string): string {
  return `${action} needs a signed-in person, and the CLI's API token names none: run \`factory login\` in your terminal, then ${action} again`;
}

/** The fixed text of a person rule at a door (no name, no level list). */
export const DOOR_PEOPLE_LINES: Readonly<Record<Extract<DoorAuthorization, { ok: false }>['rule'], string>> = {
  'not-a-member': 'you hold no level in this factory',
  'level-too-low': 'your level does not allow this action',
  'level-unreadable': 'levels could not be read; nothing was done',
};

export interface HttpApi {
  /** The route table as one module sees it: it may register only the actions it owns. */
  forModule(module: ModuleName): Http;
  /** HTTP actions with no handler (the service refuses to start unless empty). */
  missing(): HttpActionName[];
  /** Binds 127.0.0.1:`port` (0: any free port). Refuses to listen with a handler missing. */
  listen(port: number): Promise<string>;
  close(): Promise<void>;
  /** For tests: the Fastify instance (`inject`). */
  readonly server: FastifyInstance;
  /**
   * v0.3: the catalogue's handlers called in-process as a door (the MCP door's tools). Refuses an
   * action the door does not hold before anything else (`forbidden`, rule `door`): `accept` from
   * `mcp` or `slack` reaches no handler (§3.8). Throws `ApiError` to refuse.
   */
  readonly invoker: ActionInvoker;
  /** v1.x (wave 1): the optional actions this start serves (`HttpApiOptions.optional`). */
  optionalActions(): OptionalActionName[];
  /** v1.x (wave 1): an optional action in-process (the MCP door's tool), behind the same guards. */
  invokeOptional<N extends OptionalActionName>(
    name: N,
    input: OptionalActionInput<N>,
    who: InvokeCaller,
  ): Promise<OptionalActionOutput<N>>;
}

/** v1.x fix-cht-shd: the link actions the team door's token reaches (and only it, over HTTP). */
const TEAM_LINK_ACTIONS = ['chatWhoami', 'chatLinkCode', 'chatUnlink'] as const satisfies readonly OptionalActionName[];

export class HttpSetupError extends Error {
  override readonly name = 'HttpSetupError';
}

function sha256(s: string): Buffer {
  return createHash('sha256').update(s, 'utf8').digest();
}

function errorBody(code: ApiErrorCode, message: string, rule?: string): ApiErrorBody {
  const safeRule = rule !== undefined && RULE_RE.test(rule) ? rule : undefined;
  return { error: { code, message: mask(message).slice(0, 500), ...(safeRule ? { rule: safeRule } : {}) } };
}

function send(reply: FastifyReply, code: ApiErrorCode, message: string, rule?: string): FastifyReply {
  return reply
    .code(API_ERROR_STATUS[code])
    .type('application/json')
    .send(errorBody(code, message, rule));
}

/**
 * #33: the answer to an error no handler expected: always `internal` (500). A missing table or
 * column (a database behind the code) carries rule `schema-behind` and one fixed line that says so;
 * anything else stays `internal error`.
 */
function unexpected(e: unknown): ApiError {
  return isSchemaBehind(e)
    ? new ApiError('internal', SCHEMA_BEHIND_MESSAGE, SCHEMA_BEHIND_RULE)
    : new ApiError('internal', 'internal error');
}

/** The log field naming that cause (none for a plain internal error). */
function ruleOf(u: ApiError): { rule?: string } {
  return u.rule ? { rule: u.rule } : {};
}

/** `127.0.0.1:<port>` or `localhost:<port>` (DNS-rebinding guard). */
function loopbackHost(host: string | undefined, port: number): boolean {
  if (host === undefined) return false;
  return host === `${LOOPBACK_HOST}:${port}` || host === `localhost:${port}`;
}

export function createHttpApi(o: HttpApiOptions): HttpApi {
  if (o.slackApiToken && o.slackApiToken === o.apiToken) {
    throw new HttpSetupError('the Slack door needs its own API token');
  }
  // v1.x fix-cht-shd: the team door's token, only while the team routes are bound.
  const teamToken = o.team && o.slackTeamApiToken ? o.slackTeamApiToken : null;
  if (teamToken !== null && (teamToken === o.apiToken || teamToken === o.slackApiToken)) {
    throw new HttpSetupError('the team chat door needs its own API token');
  }
  // GH-115 part 2: the console server's token is its own; it never equals the CLI's, Slack's or the team's.
  const consoleToken = o.consoleApiToken ? o.consoleApiToken : null;
  if (
    consoleToken !== null &&
    (consoleToken === o.apiToken || consoleToken === o.slackApiToken || consoleToken === o.slackTeamApiToken)
  ) {
    throw new HttpSetupError('the console door needs its own API token');
  }
  const doorTokens: { door: HttpDoor; team: boolean; digest: Buffer }[] = [
    { door: 'cli', team: false, digest: sha256(o.apiToken) },
  ];
  if (o.slackApiToken) doorTokens.push({ door: 'slack', team: false, digest: sha256(o.slackApiToken) });
  if (teamToken !== null) doorTokens.push({ door: 'slack', team: true, digest: sha256(teamToken) });
  if (consoleToken !== null) doorTokens.push({ door: 'console', team: false, digest: sha256(consoleToken) });
  /** The door whose token this is; every digest is compared, so timing names no door. */
  const doorOf = (token: string): { door: HttpDoor; team: boolean } | null => {
    const given = sha256(token);
    let found: { door: HttpDoor; team: boolean } | null = null;
    for (const t of doorTokens) if (timingSafeEqual(given, t.digest)) found = { door: t.door, team: t.team };
    return found;
  };
  /** The only paths the team door's token reaches: the team routes and the three link actions. */
  const teamPaths = new Set<string>([
    ...TEAM_CHAT_ACTION_NAMES.map((n) => TEAM_CHAT_ACTIONS[n].path as string),
    ...TEAM_LINK_ACTIONS.map((n) => OPTIONAL_ACTIONS[n].path as string),
    // GH-115 part 5: the chat decision routes, only when they are bound.
    ...(o.team?.decisions ? TEAM_CHAT_DECISION_NAMES.map((n) => TEAM_CHAT_DECISION_ACTIONS[n].path as string) : []),
  ]);
  /**
   * GH-115 part 2: the only `POST` paths the console's token reaches: `CONSOLE_ACTIONS` and the
   * optional actions whose doors list `console` (`ask`; the console door of 2026-12-16: the optional
   * reads). `settingsPropose` only while it is served (`consoleReaches`).
   */
  const consolePaths = new Set<string>([
    ...CONSOLE_ACTIONS.map((n) => ACTIONS[n].path as string),
    ...OPTIONAL_ACTION_NAMES.filter(
      (n) => n !== 'settingsPropose' && (OPTIONAL_ACTIONS[n].doors as readonly string[]).includes('console'),
    ).map((n) => OPTIONAL_ACTIONS[n].path as string),
  ]);
  /** plan-ofs WP7c: `settingsPropose` is served now (its handler bound and the applied tree OFS). */
  const settingsServed = (): boolean => o.optional?.settingsPropose !== undefined && o.settingsOn?.() === true;
  /** WP7c: the console's token reaches `settingsPropose` only while it is served. */
  const consoleReaches = (path: string): boolean =>
    consolePaths.has(path) || (path === OPTIONAL_ACTIONS.settingsPropose.path && settingsServed());
  /** The console door (2026-12-16): the only `GET` paths the console's token reaches (AU-19, AU-20). */
  const consoleReads = (path: string): boolean => CONSOLE_GET_PATH.test(path);
  const teamCalls = new WeakSet<FastifyRequest>();
  /** Sign-in plan item 8: the apps whose rows a role-gated call's answer keeps (absent: all). */
  const rowsSeen = new WeakMap<Caller, AppVisibility>();
  /** The answer as the call's person may see it: rows of other apps dropped (plan item 8). */
  async function seenBy(caller: Caller, action: RoleAction, out: unknown): Promise<unknown> {
    const visible = rowsSeen.get(caller);
    if (visible === undefined) return out;
    // A partial view with no gate to cut it is never sent whole (fail closed).
    if (!o.roleGate)
      throw new ApiError('refused', 'you hold a role on some apps only: name the app or the item', 'role-some-apps');
    return o.roleGate.filter(action, out, visible);
  }
  const consoleNeedsPerson = (): boolean => (o.consoleNeedsPerson ?? o.rolesOn)?.() === true;
  const tokenChecks = createTokenChecks(async (token) => {
    if (!o.verifyUser) throw new ApiError('unavailable', 'person sign-in is not wired on this door', 'user-token');
    return o.verifyUser(token);
  });
  const actorOf = o.actorOf ?? ((door: DoorKind): Actor => ownerActor(o.owner.id, door));

  /**
   * The person a call's user token names: the verified user, null (no token: the owner's door
   * token), or a refusal. On a stop action, a forge outage or a token the forge refuses (revoked,
   * expired) falls back to the owner's door token, which may stop everything by itself: stopping
   * never waits on the forge or on a sign-in. Any other action, and every action on the console door
   * (its token is no person's credential), refuses: `unavailable`, or `unauthorized` for the token.
   * `asked` is the action itself and its input (`name` may be the one it levels as): a read waits
   * on the forge at most `READ_TOKEN_WAIT_MS`, and on the console may use a recent check
   * (`consoleNeedsPerson`); everything else asks the forge now.
   */
  async function userOf(
    token: string | undefined,
    name: HttpActionName,
    door: HttpDoor,
    asked: { action: RoleAction; input: unknown },
  ): Promise<VerifiedUser | null> {
    if (token === undefined) return null;
    if (!o.verifyUser) throw new ApiError('unavailable', 'person sign-in is not wired on this door', 'user-token');
    try {
      // A stop waits on the forge at most a short while (a GitHub that hangs): then as an outage.
      const stop = STOP_ACTIONS.includes(name) && door !== 'console';
      const readWaitMs = o.readTokenWaitMs ?? READ_TOKEN_WAIT_MS;
      let u: VerifiedUser | 'timeout';
      if (stop) u = await withinWait(o.verifyUser(token), o.ownerStopRoleWaitMs ?? OWNER_STOP_ROLE_WAIT_MS);
      else if (!readsOnly(asked.action, asked.input)) u = await o.verifyUser(token);
      else if (door === 'console' && consoleNeedsPerson()) u = await tokenChecks.read(token, readWaitMs);
      else u = await withinWait(o.verifyUser(token), readWaitMs);
      if (u === 'timeout') throw new Error('the forge did not answer in time');
      if (!Number.isSafeInteger(u.id) || u.id <= 0)
        throw new ApiError('unauthorized', 'the user token was refused', 'user-token');
      return { login: String(u.login), id: u.id };
    } catch (e) {
      if (e instanceof ApiError) throw e;
      const code = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
      if (code === 'bad-token') tokenChecks.forget(token);
      // The console door (2026-12-16): the console's token is no person's credential: no fallback.
      if (STOP_ACTIONS.includes(name) && door !== 'console') {
        o.log.warn(code === 'bad-token' ? 'http.user_refused_stop' : 'http.user_unverified_stop', { action: name });
        return null;
      }
      if (code === 'bad-token')
        throw new ApiError('unauthorized', 'the user token was refused; sign in again', 'user-token');
      throw new ApiError('unavailable', 'the forge could not verify the user token; nothing was done');
    }
  }

  /** SA-7: hands a role-gate refusal to `onRoleRefused`; never throws. */
  async function roleRefused(
    forgeId: number,
    action: RoleAction,
    input: unknown,
    door: Caller['door'],
    g: Extract<RoleGateResult, { ok: false }>,
  ): Promise<void> {
    if (!o.onRoleRefused) return;
    await o
      .onRoleRefused({ forgeId, action, input, door, refusal: g.refusal, judged: g.judged })
      .catch(() => o.log.error('http.role_refusal_log_failed', { action }));
  }

  /** The call's `Caller`: the door, the owner, and the acting person at their level now (inv-78). */
  async function callerFor(
    door: DoorKind,
    name: HttpActionName,
    user: VerifiedUser | null,
    extra: Pick<Caller, 'sessionUserId'> = {},
    bodyPerson = false,
    role?: { action: RoleAction; input: unknown },
  ): Promise<Caller> {
    // The console door (2026-12-16): a console call that changes state names its signed-in person.
    if (door === 'console' && user === null && (CONSOLE_SIGNED_IN_ACTIONS as readonly string[]).includes(name)) {
      o.log.info('http.person_refused', { action: name, door, rule: 'sign-in-again' });
      throw new ApiError('refused', `sign in on the console to ${name}`, 'sign-in-again');
    }
    // The console's token is no person's credential: with the switch on (or last known on), a read that
    // names nobody is refused here, so no console fault can show the owner's view to someone signed out.
    const asked = role?.action ?? name;
    const configRead = asked === 'config' && readsOnly('config', role?.input);
    if (door === 'console' && user === null && consoleNeedsPerson()) {
      if (!CONSOLE_KEY_ALONE.has(asked) || (asked === 'config' && !configRead)) {
        o.log.info('http.person_refused', { action: asked, door, rule: 'sign-in-again' });
        const line = asked === 'config' ? 'sign in on the console to sync' : 'sign in on the console to see this';
        throw new ApiError('refused', line, 'sign-in-again');
      }
    }
    // signin 0.2: the CLI's token alone is no person; a decision names its signed-in person (in the
    // header, or, for accept-mode `adjust`, in its body's `userToken`, which its handler verifies).
    if (door === 'cli' && user === null && !bodyPerson && CLI_PERSON_DECISIONS.includes(name)) {
      o.log.info('http.person_refused', { action: name, door, rule: 'sign-in-again' });
      throw new ApiError('refused', cliSignInLine(name), 'sign-in-again');
    }
    const base: Caller = {
      door,
      owner: { ...o.owner },
      actor: actorOf(door),
      ...extra,
      // Inbox `whoami`: the verified person, when the call named one.
      ...(user !== null ? { user: { login: user.login, id: user.id } } : {}),
    };
    // `accept` binds its own person from its `userToken` (intake/accept.ts), whatever door token sent it.
    if (!o.authorizeCall || name === 'accept') return base;
    // GH-115 part 3: a console decision verifies the owner's own `userToken` in its handler
    // (`intake/decision.ts`); the console's token is no person's credential.
    if (door === 'console' && (OWNER_DECISION_ACTIONS as readonly string[]).includes(name)) return base;
    if (user === null && STOP_ACTIONS.includes(name)) return base;
    // Sign-in plan item 7: with `access.fromGitHub` on, a CLI decision by a verified person is gated
    // by that person's GitHub role in its handler, not by a level on the control repository.
    if (door === 'cli' && user !== null && ROLE_GATED_DECISIONS.includes(name) && o.rolesOn?.() === true) return base;
    // GitHub sign-in F1: with `access.fromGitHub` on, `whoami` is any verified person's (the role
    // table's `person`): someone with a role on an app's repository only must learn what they may do.
    // No level is read and no opaque ID is made; the owner keeps the level path.
    if (name === 'whoami' && user !== null && user.id !== o.owner.id && o.rolesOn?.() === true) return base;
    // On the console, `config` too: its token alone reads it before sign-in, so signing in never takes it
    // away from someone with a role on an app only. The same answer; `refresh` stays the role gate's.
    if (configRead && door === 'console' && user !== null && consoleNeedsPerson()) return base;
    // Sign-in plan item 8: with `access.fromGitHub` on, run control and reads by a verified person
    // are judged by that person's GitHub role (the table), not by a level on the control repository.
    if (
      user !== null &&
      role !== undefined &&
      o.roleGate &&
      o.rolesOn?.() === true &&
      isRunReadRoleAction(role.action)
    ) {
      // The owner's own stop never depends on GitHub (§5.5): roles unreadable, not read within a
      // short wait (a GitHub that hangs), or read and too low (or none), it goes as the door token's,
      // which may stop everything by itself. Anyone else's stop, and the console's, needs the role.
      const ownerStop = user.id === o.owner.id && STOP_ACTIONS.includes(name) && door !== 'console';
      const checked = o.roleGate.check(user.id, role.action, role.input);
      const g = ownerStop ? await withinWait(checked, o.ownerStopRoleWaitMs ?? OWNER_STOP_ROLE_WAIT_MS) : await checked;
      if (ownerStop && (g === 'timeout' || (!g.ok && g.refusal.rule === 'role-unreadable'))) {
        o.log.warn('http.role_unreadable_stop', { action: name });
        return base;
      }
      if (ownerStop && g !== 'timeout' && !g.ok) {
        o.log.warn('http.role_refused_stop', { action: name, rule: g.refusal.rule });
        return base;
      }
      if (g === 'timeout') throw new ApiError('unavailable', 'GitHub roles could not be read; nothing was done');
      if (!g.ok) {
        o.log.info('http.person_refused', { action: role.action, door, rule: g.refusal.rule });
        await roleRefused(user.id, role.action, role.input, door, g);
        throw new ApiError('refused', g.refusal.message, g.refusal.rule);
      }
      const caller: Caller = { ...base, actor: personActor(g.person.opaqueId, door), person: g.person };
      if (g.visible.kind === 'some') rowsSeen.set(caller, g.visible);
      return caller;
    }
    const a = await o.authorizeCall({ forgeId: user?.id ?? o.owner.id, ownerToken: user === null }, name);
    if (!a.ok) {
      o.log.info('http.person_refused', { action: name, door, rule: a.rule });
      throw new ApiError('refused', DOOR_PEOPLE_LINES[a.rule], a.rule);
    }
    if (a.person === null) return base;
    return { ...base, actor: personActor(a.person.opaqueId, door), person: a.person };
  }
  const doorByRequest = new WeakMap<FastifyRequest, HttpDoor>();
  const handlers = new Map<HttpActionName, ActionHandler<HttpActionName>>();
  let boundPort = -1;

  const app = Fastify({
    logger: false,
    bodyLimit: MAX_BODY_BYTES,
    forceCloseConnections: true,
    return503OnClosing: true,
    // Bodies are parsed only by the action's Zod schema; no prototype keys survive JSON.parse.
    onProtoPoisoning: 'error',
    onConstructorPoisoning: 'error',
  });

  // Before any body is read: loopback, no browser, bearer token, door header.
  app.addHook('onRequest', async (req, reply) => {
    if (req.socket.remoteAddress !== LOOPBACK_HOST && req.socket.remoteAddress !== '::ffff:127.0.0.1') {
      return send(reply, 'forbidden', 'loopback only', 'not-loopback');
    }
    if (!loopbackHost(req.headers.host, boundPort)) return send(reply, 'forbidden', 'bad host header', 'host');
    if (req.headers.origin !== undefined) return send(reply, 'forbidden', 'browser requests are refused', 'origin');
    const auth = req.headers.authorization;
    const m = typeof auth === 'string' ? /^Bearer ([^\s]+)$/.exec(auth) : null;
    const found = m?.[1] ? doorOf(m[1]) : null;
    if (found === null) return send(reply, 'unauthorized', 'missing or bad API token');
    if (found.team) {
      // v1.x fix-cht-shd: the team door's token reaches its own routes only, before any body is read.
      if (req.method !== 'POST' || !teamPaths.has((req.url ?? '').split('?')[0] ?? '')) {
        o.log.warn('http.door_refused', { action: 'team-only', door: found.door });
        return send(reply, 'forbidden', 'the team chat door holds no such action', 'door');
      }
      teamCalls.add(req);
    }
    // GH-115 part 2: the console's token reaches its own actions only, before any body is read. The
    // console door (2026-12-16): and the item's explain and visuals pages, read with `GET`.
    const path = (req.url ?? '').split('?')[0] ?? '';
    if (
      found.door === 'console' &&
      !(req.method === 'POST' ? consoleReaches(path) : req.method === 'GET' && consoleReads(path))
    ) {
      o.log.warn('http.door_refused', { action: 'console-only', door: found.door });
      return send(reply, 'forbidden', 'the console door holds no such action', 'door');
    }
    doorByRequest.set(req, found.door);
    return undefined;
  });

  app.setNotFoundHandler((_req, reply) => send(reply, 'not-found', 'no such action'));

  app.setErrorHandler((err: unknown, _req, reply) => {
    const e = err as { statusCode?: number; code?: string; name?: string };
    if (typeof e.statusCode === 'number' && e.statusCode >= 400 && e.statusCode < 500) {
      if (e.statusCode === 413) return send(reply, 'invalid-input', 'request body too large', 'too-large');
      return send(reply, 'invalid-input', 'request body is not valid JSON', 'bad-body');
    }
    const u = unexpected(err);
    o.log.error('http.error', { error: typeof e.name === 'string' ? e.name : 'unknown', ...ruleOf(u) });
    return send(reply, u.code, u.message, u.rule);
  });

  if (o.healthz) {
    const read = o.healthz;
    app.get(HEALTHZ_PATH, async (_req: FastifyRequest, reply: FastifyReply) => {
      try {
        return reply
          .code(200)
          .type('application/json')
          .send(await read());
      } catch (e) {
        o.log.error('http.healthz_failed', { error: e instanceof Error ? e.name : 'unknown' });
        return send(reply, 'unavailable', 'health could not be read');
      }
    });
  }

  // ---- AU-19: the item visuals, read like `status` (the acting person at that level now) ----
  if (o.visuals) {
    const readVisuals = o.visuals;
    const visualsOf = async (req: FastifyRequest, reply: FastifyReply): Promise<ItemVisualsView | FastifyReply> => {
      const door = doorByRequest.get(req);
      if (door === undefined || teamCalls.has(req)) return send(reply, 'forbidden', 'unknown door', 'door');
      const key = (req.params as { key?: unknown }).key;
      if (!WorkItemKeySchema.safeParse(key).success)
        return send(reply, 'invalid-input', 'invalid input: key', 'schema');
      const userToken = req.headers[USER_TOKEN_HEADER];
      try {
        if (Array.isArray(userToken)) throw new ApiError('invalid-input', 'one user token only', 'user-token');
        const asked = { action: 'status' as const, input: { key } };
        await callerFor(door, 'status', await userOf(userToken, 'status', door, asked), {}, false, asked);
        const view = ItemVisualsViewSchema.safeParse(await readVisuals(key as string, door));
        if (!view.success) {
          o.log.error('http.bad_output', { action: 'visuals' });
          return send(reply, 'internal', 'internal error', 'bad-output');
        }
        return view.data;
      } catch (e) {
        if (e instanceof ApiError) return send(reply, e.code, e.message, e.rule);
        const u = unexpected(e);
        o.log.error('http.handler_failed', {
          action: 'visuals',
          door,
          error: e instanceof Error ? e.name : 'unknown',
          ...ruleOf(u),
        });
        return send(reply, u.code, u.message, u.rule);
      }
    };
    app.get('/v1/items/:key/visuals', async (req: FastifyRequest, reply: FastifyReply) => {
      const view = await visualsOf(req, reply);
      if (!('visuals' in view)) return view;
      return reply
        .code(200)
        .headers({ 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' })
        .type('application/json')
        .send(view);
    });
    app.get('/v1/items/:key/visuals/:name', async (req: FastifyRequest, reply: FastifyReply) => {
      const name = (req.params as { name?: unknown }).name;
      if (typeof name !== 'string' || !VISUAL_NAME_RE.test(name)) {
        return send(reply, 'invalid-input', 'invalid input: name', 'schema');
      }
      const view = await visualsOf(req, reply);
      if (!('visuals' in view)) return view;
      const v = view.visuals.find((x) => x.name === name);
      if (!v) return send(reply, 'not-found', 'no such visual', 'unknown-visual');
      return reply
        .code(200)
        .headers({ ...VISUAL_RAW_HEADERS })
        .type(v.kind === 'html' ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8')
        .send(v.body);
    });
  }
  // ---- end AU-19 ----

  // ---- AU-20: the item's explainer, read like `status`; its code excerpts at Build or above only
  // (review M1: `EXPLAIN_CODE_LEVEL`; below it the tree and text are served, every excerpt's text
  // null). AU-19's visuals routes never serve the `explain` record (`itemVisuals`). ----
  if (o.explain) {
    const readExplain = o.explain;
    const explainOf = async (req: FastifyRequest, reply: FastifyReply): Promise<ExplainView | FastifyReply> => {
      const door = doorByRequest.get(req);
      if (door === undefined || teamCalls.has(req)) return send(reply, 'forbidden', 'unknown door', 'door');
      const key = (req.params as { key?: unknown }).key;
      if (!WorkItemKeySchema.safeParse(key).success)
        return send(reply, 'invalid-input', 'invalid input: key', 'schema');
      const userToken = req.headers[USER_TOKEN_HEADER];
      try {
        if (Array.isArray(userToken)) throw new ApiError('invalid-input', 'one user token only', 'user-token');
        const asked = { action: 'status' as const, input: { key } };
        const user = await userOf(userToken, 'status', door, asked);
        const caller = await callerFor(door, 'status', user, {}, false, asked);
        const view = ExplainViewSchema.safeParse(await readExplain(key as string, door));
        if (!view.success) {
          o.log.error('http.bad_output', { action: 'explain' });
          return send(reply, 'internal', 'internal error', 'bad-output');
        }
        return mayReadExplainCode(caller.person) ? view.data : withoutCode(view.data);
      } catch (e) {
        if (e instanceof ApiError) return send(reply, e.code, e.message, e.rule);
        const u = unexpected(e);
        o.log.error('http.handler_failed', {
          action: 'explain',
          door,
          error: e instanceof Error ? e.name : 'unknown',
          ...ruleOf(u),
        });
        return send(reply, u.code, u.message, u.rule);
      }
    };
    app.get('/v1/items/:key/explain.json', async (req: FastifyRequest, reply: FastifyReply) => {
      const view = await explainOf(req, reply);
      if (!('doc' in view)) return view;
      return reply
        .code(200)
        .headers({ 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' })
        .type('application/json')
        .send(view);
    });
    app.get('/v1/items/:key/explain', async (req: FastifyRequest, reply: FastifyReply) => {
      const view = await explainOf(req, reply);
      if (!('doc' in view)) return view;
      return reply
        .code(200)
        .headers(explainPageHeaders())
        .type('text/html; charset=utf-8')
        .send(renderExplainPage(view));
    });
  }
  // ---- end AU-20 ----

  for (const name of HTTP_ACTION_NAMES) {
    const def = ACTIONS[name];
    app.post(def.path as string, async (req: FastifyRequest, reply: FastifyReply) => {
      const started = Date.now();
      // The `x-asf-door` header a client sends is ignored: a door is bound to its token.
      const door = doorByRequest.get(req);
      if (door === undefined) return send(reply, 'forbidden', 'unknown door', 'door');
      // fix-cht-shd: defence in depth behind the onRequest hook: the team door holds no catalogue action.
      if (teamCalls.has(req)) return send(reply, 'forbidden', 'the team chat door holds no such action', 'door');
      if (!doorHolds(door as DoorKind, name as ActionName)) {
        o.log.warn('http.door_refused', { action: name, door });
        await o.onDoorRefused?.(name, door).catch(() => o.log.error('http.door_refused_log_failed'));
        return send(reply, 'forbidden', `the ${door} door does not hold ${name}`, 'door');
      }
      const handler = handlers.get(name);
      if (!handler) return send(reply, 'unavailable', 'action not available', 'no-handler');

      // GH-115 part 3: the console's own input carries its proof; any other door's never does.
      const input = actionInputSchema(name, door as DoorKind).safeParse(req.body ?? {});
      if (!input.success) {
        const fields = [...new Set(input.error.issues.map((i) => i.path.join('.') || '(body)'))].slice(0, 10);
        return send(reply, 'invalid-input', `invalid input: ${fields.join(', ')}`, 'schema');
      }
      const userToken = req.headers[USER_TOKEN_HEADER];
      try {
        if (Array.isArray(userToken)) throw new ApiError('invalid-input', 'one user token only', 'user-token');
        // signin 0.2: an accept-mode `adjust` names its person in its body (verified by its handler).
        const bodyPerson = name === 'adjust' && (input.data as { mode?: unknown }).mode === 'accept';
        const asked = { action: name, input: input.data };
        const user = await userOf(userToken, name, door, asked);
        const called = await callerFor(door, name, user, {}, bodyPerson, asked);
        // AU-1: the CLI's agent-session marker, an honesty signal read on `request` only.
        const caller =
          name === 'request' && req.headers[AGENT_SHELL_HEADER] === '1' ? { ...called, agentShell: true } : called;
        const out = await seenBy(called, name, await handler(input.data as never, caller));
        const checked = def.output.safeParse(out);
        if (!checked.success) {
          o.log.error('http.bad_output', { action: name });
          return send(reply, 'internal', 'internal error', 'bad-output');
        }
        o.log.info('http.ok', { action: name, door, ms: Date.now() - started });
        return reply.code(200).type('application/json').send(checked.data);
      } catch (e) {
        if (e instanceof ApiError) {
          o.log.info('http.refused', { action: name, door, code: e.code, rule: e.rule ?? null });
          return send(reply, e.code, e.message, e.rule);
        }
        if (e instanceof StoreConflictError) {
          o.log.info('http.conflict', { action: name, door, code: e.code });
          return e.code === 'not-found'
            ? send(reply, 'not-found', 'not found')
            : send(reply, 'conflict', 'state changed; try again', e.code);
        }
        const u = unexpected(e);
        o.log.error('http.handler_failed', {
          action: name,
          door,
          error: e instanceof Error ? e.name : 'unknown',
          ...ruleOf(u),
        });
        return send(reply, u.code, u.message, u.rule);
      }
    });
  }

  // v1.x (wave 1): each optional action the start serves, behind the same guards as the catalogue's.
  const optional = o.optional ?? {};
  const optionalNames = (Object.keys(optional) as ServableName[]).filter(
    (n) => Object.hasOwn(SERVABLE, n) && optional[n as keyof OptionalActionHandlers] !== undefined,
  );
  /** The level an optional action needs, as the catalogue action it reads like (asking is a read). */
  const optionalLevelAs: Readonly<Record<ServableName, HttpActionName>> = {
    ask: 'status',
    chatWhoami: 'status',
    chatLinkCode: 'status',
    chatUnlink: 'status',
    externalStatus: 'status',
    // AU-17: read at the level `needsYou` needs.
    learnSuggestions: 'needsYou',
    // AU-7: a read of the VM's toolchains.
    vmToolchains: 'status',
    // Decision 93: a read of the slots.
    slots: 'status',
    // plan-ofs WP7c (§7.6): proposing settings is Ship, as `replay`.
    settingsPropose: 'replay',
    // plan-ofs WP7b: a read of the operations.
    operations: 'status',
    // The context browser: reads, as `status`.
    contextFiles: 'status',
    contextFile: 'status',
    // The pipeline screen: a read, as `status`.
    pipeline: 'status',
    // The Skills & tools screen: a read, at the level `pipeline` reads.
    skills: 'status',
    // The machines screen: a read, as `status`.
    machines: 'status',
    // The Agents screen: a read, at the level `pipeline` reads.
    agents: 'status',
    // The Security & access screen: reads, as `status`.
    accessPeople: 'status',
    accessChecks: 'status',
    accessDecisions: 'status',
    // Reviews from the console: the card is a read, as `status`. The two reviews level as the
    // console decisions do: no door level (`adjust` on the console returns its caller as is); their
    // handler verifies the person from the body and reads the role live.
    reviewCard: 'status',
    approve: 'adjust',
    requestChanges: 'adjust',
    undo: UNDO_ACTION.levelAs,
  };
  // ---- v1.x CHT (wave 2): the team chat door's routes (`slack` only; bound only while on) ----
  /**
   * The team call's `Caller`: the linked person at their level now, or (sign-in plan item 8) while
   * `access.fromGitHub` is on, at their GitHub role for `status`, `needsYou` and `ask`, and (the
   * switch-on sweep) for `request`, on the repository of the app it asks of (`app`). The team views
   * are not cut per app, so a partial view is refused (`whole`).
   */
  async function teamCaller(
    name: TeamChatActionName,
    door: HttpDoor,
    p: { person: string; forgeId: number },
    input: TeamChatInput<TeamChatActionName>,
    app?: string,
  ): Promise<Caller> {
    if (o.roleGate && o.rolesOn?.() === true) {
      const key = (input as { key?: string }).key;
      const gateInput = name === 'request' ? (app !== undefined ? { app } : {}) : key !== undefined ? { key } : {};
      const g =
        name === 'request'
          ? await o.roleGate.check(p.forgeId, 'request', gateInput)
          : await o.roleGate.check(p.forgeId, name, gateInput, { whole: true });
      if (!g.ok) {
        o.log.info('http.person_refused', { action: TEAM_CHAT_ACTIONS[name].name, door, rule: g.refusal.rule });
        await roleRefused(p.forgeId, name, gateInput, door, g);
        throw new ApiError('refused', g.refusal.message, g.refusal.rule);
      }
      return { door, owner: { ...o.owner }, actor: personActor(g.person.opaqueId, door), person: g.person };
    }
    if (!o.authorizeCall) throw new ApiError('unavailable', 'person checks are not wired', 'unwired');
    const a = await o.authorizeCall({ forgeId: p.forgeId, ownerToken: false }, TEAM_CHAT_ACTIONS[name].levelAs);
    if (!a.ok) {
      o.log.info('http.person_refused', { action: TEAM_CHAT_ACTIONS[name].name, door, rule: a.rule });
      throw new ApiError('refused', DOOR_PEOPLE_LINES[a.rule], a.rule);
    }
    // With no applied configuration only the owner passes (`a.person` null): they act as the owner.
    return a.person === null
      ? { door, owner: { ...o.owner }, actor: actorOf(door) }
      : { door, owner: { ...o.owner }, actor: personActor(a.person.opaqueId, door), person: a.person };
  }
  /** One team call: `slack` door, linked person, that person's level now, then the action as them. */
  async function runTeam(
    name: TeamChatActionName,
    door: HttpDoor,
    teamCall: boolean,
    raw: unknown,
    userToken: unknown,
  ): Promise<unknown> {
    const team = o.team;
    const def = TEAM_CHAT_ACTIONS[name];
    // fix-cht-shd: the team door's own token only (never the owner's pinned DM door's or the CLI's).
    if (!team || door !== 'slack' || !teamCall)
      throw new ApiError('forbidden', `the ${door} door does not hold ${def.name}`, 'door');
    // A team call is the door token's, for the chat account it names: never a user token as well.
    if (userToken !== undefined) throw new ApiError('invalid-input', 'a team call carries no user token', 'user-token');
    // Without the person check the call would be the owner's: fail closed (never act as the owner).
    if (!o.authorizeCall) throw new ApiError('unavailable', 'person checks are not wired', 'unwired');
    const parsed = def.input.safeParse(raw ?? {});
    if (!parsed.success) {
      const fields = [...new Set(parsed.error.issues.map((i) => i.path.join('.') || '(body)'))].slice(0, 10);
      throw new ApiError('invalid-input', `invalid input: ${fields.join(', ')}`, 'schema');
    }
    const input = parsed.data as TeamChatInput<TeamChatActionName>;
    // CHT-1 at the service as well as the door: an unlinked chat account reaches no handler.
    const p = await team.resolve(input.chatUser);
    if (!p) throw new ApiError('forbidden', 'this chat account is not linked; type `/factory link`', 'unlinked');
    // `request`'s app: with the switch on, the role is read on that app's repository.
    const requestApp = name === 'request' ? ((input as TeamChatInput<'request'>).app ?? team.soleApp()) : null;
    // With the switch on, several apps and none named: the line that names the fix, before any role
    // is read (with it off, the level check runs first, as before).
    if (name === 'request' && requestApp === null && o.roleGate && o.rolesOn?.() === true) {
      throw new ApiError('invalid-input', 'name the app: `request --app <app> …`', 'app-needed');
    }
    const caller = await teamCaller(name, door, p, input, requestApp ?? undefined);
    if (caller.person !== undefined && caller.person.opaqueId !== p.person) {
      throw new ApiError('forbidden', 'the link does not name this person', 'unlinked');
    }
    let out: unknown;
    if (name === 'request') {
      const i = input as TeamChatInput<'request'>;
      const app = requestApp;
      if (app === null) throw new ApiError('invalid-input', 'name the app: `request --app <app> …`', 'app-needed');
      const handler = handlers.get('request');
      if (!handler) throw new ApiError('unavailable', 'action not available', 'no-handler');
      const r = (await handler({ app, text: i.text } as never, caller)) as { key: string };
      out = { key: r.key };
    } else if (name === 'status') {
      out = await team.status(p, { key: (input as TeamChatInput<'status'>).key });
    } else if (name === 'needsYou') {
      out = await team.needsYou(p);
    } else {
      const ask = optional.ask;
      if (!ask) throw new ApiError('forbidden', 'ask is not enabled', 'not-enabled');
      const user = team.userOf(p);
      if (!user) {
        throw new ApiError(
          'refused',
          'open the link page once (sign in) so the factory knows your login',
          'sign-in-again',
        );
      }
      out = await ask({ question: (input as TeamChatInput<'ask'>).question }, caller, user);
    }
    const checked = def.output.safeParse(out);
    if (!checked.success) {
      o.log.error('http.bad_output', { action: def.name });
      throw new ApiError('internal', 'internal error', 'bad-output');
    }
    return checked.data;
  }
  if (o.team) {
    for (const name of TEAM_CHAT_ACTION_NAMES) {
      const def = TEAM_CHAT_ACTIONS[name];
      app.post(def.path, async (req: FastifyRequest, reply: FastifyReply) => {
        const door = doorByRequest.get(req);
        if (door === undefined) return send(reply, 'forbidden', 'unknown door', 'door');
        try {
          const out = await runTeam(name, door, teamCalls.has(req), req.body, req.headers[USER_TOKEN_HEADER]);
          o.log.info('http.ok', { action: def.name, door });
          return reply.code(200).type('application/json').send(out);
        } catch (e) {
          if (e instanceof ApiError) {
            o.log.info('http.refused', { action: def.name, door, code: e.code, rule: e.rule ?? null });
            return send(reply, e.code, e.message, e.rule);
          }
          if (e instanceof StoreConflictError) {
            return e.code === 'not-found'
              ? send(reply, 'not-found', 'not found')
              : send(reply, 'conflict', 'state changed; try again', e.code);
          }
          const u = unexpected(e);
          o.log.error('http.handler_failed', {
            action: def.name,
            door,
            error: e instanceof Error ? e.name : 'unknown',
            ...ruleOf(u),
          });
          return send(reply, u.code, u.message, u.rule);
        }
      });
    }
  }
  // ---- end v1.x CHT ----

  // ---- GH-115 part 5: the owner's chat decisions (team door token only; bound only while on) ----
  /**
   * One chat decision call: the team door's own token (never the pinned v0.1 Slack door's or the
   * CLI's: `door`), no user token, the input, then the chat account resolved through the link book
   * (`unlinked`: refused here, before any handler, and no run-log row; the operator line never holds
   * the chat user ID). The handler checks the door setting, the owner and the item, and logs.
   */
  async function runTeamDecision(
    name: TeamChatDecisionName,
    door: HttpDoor,
    teamCall: boolean,
    raw: unknown,
    userToken: unknown,
  ): Promise<unknown> {
    const team = o.team;
    const decisions = team?.decisions;
    const def = TEAM_CHAT_DECISION_ACTIONS[name];
    if (!team || !decisions || door !== 'slack' || !teamCall)
      throw new ApiError('forbidden', `the ${door} door does not hold ${def.name}`, 'door');
    if (userToken !== undefined) throw new ApiError('invalid-input', 'a team call carries no user token', 'user-token');
    const parsed = def.input.safeParse(raw ?? {});
    if (!parsed.success) {
      const fields = [...new Set(parsed.error.issues.map((i) => i.path.join('.') || '(body)'))].slice(0, 10);
      throw new ApiError('invalid-input', `invalid input: ${fields.join(', ')}`, 'schema');
    }
    const input = parsed.data as TeamChatDecisionInput<TeamChatDecisionName>;
    const p = await team.resolve(input.chatUser);
    if (!p) throw new ApiError('forbidden', 'this chat account is not linked; type `/factory link`', 'unlinked');
    const handler = decisions[name] as (
      p: { person: string; forgeId: number },
      i: TeamChatDecisionInput<TeamChatDecisionName>,
    ) => Promise<unknown>;
    const checked = def.output.safeParse(await handler(p, input));
    if (!checked.success) {
      o.log.error('http.bad_output', { action: def.name });
      throw new ApiError('internal', 'internal error', 'bad-output');
    }
    return checked.data;
  }
  if (o.team?.decisions) {
    for (const name of TEAM_CHAT_DECISION_NAMES) {
      const def = TEAM_CHAT_DECISION_ACTIONS[name];
      app.post(def.path, async (req: FastifyRequest, reply: FastifyReply) => {
        const door = doorByRequest.get(req);
        if (door === undefined) return send(reply, 'forbidden', 'unknown door', 'door');
        try {
          const out = await runTeamDecision(name, door, teamCalls.has(req), req.body, req.headers[USER_TOKEN_HEADER]);
          o.log.info('http.ok', { action: def.name, door });
          return reply.code(200).type('application/json').send(out);
        } catch (e) {
          if (e instanceof ApiError) {
            o.log.info('http.refused', { action: def.name, door, code: e.code, rule: e.rule ?? null });
            return send(reply, e.code, e.message, e.rule);
          }
          if (e instanceof StoreConflictError) {
            return e.code === 'not-found'
              ? send(reply, 'not-found', 'not found')
              : send(reply, 'conflict', 'state changed; try again', e.code);
          }
          const u = unexpected(e);
          o.log.error('http.handler_failed', {
            action: def.name,
            door,
            error: e instanceof Error ? e.name : 'unknown',
            ...ruleOf(u),
          });
          return send(reply, u.code, u.message, u.rule);
        }
      });
    }
  }
  // ---- end GH-115 part 5 ----

  async function runOptional(
    name: ServableName,
    door: DoorKind,
    raw: unknown,
    user: VerifiedUser | null,
    extra: Pick<Caller, 'sessionUserId'> = {},
    teamCall = false,
    agentShell = false,
  ): Promise<unknown> {
    const def = SERVABLE[name];
    const handler = optional[name as keyof OptionalActionHandlers];
    // plan-ofs WP7b: off (a legacy tree), as an unbound action, also in-process.
    if (name === 'operations' && o.operationsOn?.() !== true) throw new ApiError('not-found', 'no such action');
    if (!handler || !(def.doors as readonly string[]).includes(door)) {
      throw new ApiError('forbidden', `the ${door} door does not hold ${name}`, 'door');
    }
    if (name === 'settingsPropose') {
      // §7.5: off (a legacy tree), it is no action at all.
      if (!settingsServed()) throw new ApiError('not-found', 'no such action');
      // §7.6: never an agent: not the MCP door's read-only `/session`, not a CLI in an agent session.
      if (extra.sessionUserId !== undefined || agentShell) {
        throw new ApiError('forbidden', 'an agent session may not propose settings', 'agent-session');
      }
      // The console's token is no person's credential: its call names its person, or is refused.
      if (door === 'console' && user === null) {
        throw new ApiError('refused', 'sign in on the console to propose settings', 'sign-in-again');
      }
    }
    const input = def.input.safeParse(raw ?? {});
    if (!input.success) {
      const fields = [...new Set(input.error.issues.map((i) => i.path.join('.') || '(body)'))].slice(0, 10);
      throw new ApiError('invalid-input', `invalid input: ${fields.join(', ')}`, 'schema');
    }
    // fix-cht-shd: a team door link action is that door's own bookkeeping for the chat account it
    // names (the link book's rules apply); it is never authorized as the owner.
    const caller = teamCall
      ? { door, owner: { ...o.owner }, actor: actorOf(door) }
      : await callerFor(door, optionalLevelAs[name], user, extra, false, { action: name, input: input.data });
    const out = await seenBy(caller, name, await handler(input.data as never, caller, user));
    const checked = def.output.safeParse(out);
    if (!checked.success) {
      o.log.error('http.bad_output', { action: name });
      throw new ApiError('internal', 'internal error', 'bad-output');
    }
    return checked.data;
  }
  for (const name of optionalNames) {
    const def = SERVABLE[name];
    app.post(def.path as string, async (req: FastifyRequest, reply: FastifyReply) => {
      // AU-17: off, the route answers as the not-found handler does (as if unbound: X-1).
      if (name === 'learnSuggestions' && o.learnOn?.() !== true) return send(reply, 'not-found', 'no such action');
      // plan-ofs WP7c: the same while the applied tree is not OFS.
      if (name === 'settingsPropose' && !settingsServed()) return send(reply, 'not-found', 'no such action');
      // plan-ofs WP7b: off, likewise (a legacy tree).
      if (name === 'operations' && o.operationsOn?.() !== true) return send(reply, 'not-found', 'no such action');
      const door = doorByRequest.get(req);
      if (door === undefined) return send(reply, 'forbidden', 'unknown door', 'door');
      const userToken = req.headers[USER_TOKEN_HEADER];
      try {
        if (Array.isArray(userToken)) throw new ApiError('invalid-input', 'one user token only', 'user-token');
        // fix-cht-shd: the link actions take the team door's token only (the onRequest hook keeps
        // that token off every other route).
        const teamCall = (TEAM_LINK_ACTIONS as readonly string[]).includes(name);
        if (teamCall !== teamCalls.has(req)) {
          throw new ApiError('forbidden', `the ${door} door does not hold ${name}`, 'door');
        }
        if (teamCall && userToken !== undefined) {
          throw new ApiError('invalid-input', 'a team call carries no user token', 'user-token');
        }
        // plan-ofs WP7c: the CLI's agent-session marker (any value) refuses `settingsPropose`.
        const agentShell = req.headers[AGENT_SHELL_HEADER] !== undefined;
        const user = teamCall ? null : await userOf(userToken, 'status', door, { action: name, input: req.body });
        const out = teamCall
          ? await runOptional(name, door, req.body, null, {}, true)
          : await runOptional(name, door, req.body, user, {}, false, agentShell);
        o.log.info('http.ok', { action: name, door });
        return reply.code(200).type('application/json').send(out);
      } catch (e) {
        if (e instanceof ApiError) {
          o.log.info('http.refused', { action: name, door, code: e.code, rule: e.rule ?? null });
          return send(reply, e.code, e.message, e.rule);
        }
        const u = unexpected(e);
        o.log.error('http.handler_failed', {
          action: name,
          door,
          error: e instanceof Error ? e.name : 'unknown',
          ...ruleOf(u),
        });
        return send(reply, u.code, u.message, u.rule);
      }
    });
  }

  /** P6: the remote door's policy now; absent or throwing: `REMOTE_MCP_OFF`. */
  function remotePolicyNow(): RemoteMcpPolicy {
    try {
      return o.remotePolicy?.() ?? REMOTE_MCP_OFF;
    } catch {
      return REMOTE_MCP_OFF;
    }
  }

  async function invoke<N extends ActionName>(
    name: N,
    raw: ActionInput<N>,
    who: InvokeCaller,
  ): Promise<ActionOutput<N>> {
    // Remote MCP door: a public caller reaches the three read actions only, before anything is read.
    const remote = remoteRefusal(name, who, remotePolicyNow());
    if (remote) {
      o.log.warn('invoke.remote_refused', { action: name, door: who.door });
      throw remote;
    }
    // The door check first, so a refused `accept` reads nothing (invariant 13 extended).
    try {
      assertDoorHolds(who.door, name);
    } catch (e) {
      o.log.warn('invoke.door_refused', { action: name, door: who.door });
      if (HTTP_ACTION_NAMES.includes(name as HttpActionName)) {
        await o
          .onDoorRefused?.(name as HttpActionName, who.door)
          .catch(() => o.log.error('http.door_refused_log_failed'));
      }
      throw e;
    }
    if (!HTTP_ACTION_NAMES.includes(name as HttpActionName)) {
      throw new ApiError('not-found', 'no such action', 'local-only');
    }
    const handler = handlers.get(name as HttpActionName);
    if (!handler) throw new ApiError('unavailable', 'action not available', 'no-handler');
    const input = actionInputSchema(name, who.door).safeParse(raw ?? {});
    if (!input.success) {
      const fields = [...new Set(input.error.issues.map((i) => i.path.join('.') || '(body)'))].slice(0, 10);
      throw new ApiError('invalid-input', `invalid input: ${fields.join(', ')}`, 'schema');
    }
    // P6: a remote `config` never makes the service read and apply the control repo (`refresh`).
    const data: unknown = remoteInput(name, who, input.data);
    let out: unknown;
    try {
      const caller = await callerFor(
        who.door,
        name as HttpActionName,
        who.user ? { login: String(who.user.login), id: Number(who.user.id) } : null,
        who.sessionUserId !== undefined ? { sessionUserId: who.sessionUserId } : {},
        false,
        { action: name, input: data },
      );
      // v1.x ACC: the page's in-process accept (never reachable over HTTP: `via` is not a header).
      const withVia =
        name === 'accept' && who.door === 'cli' && who.via === 'page'
          ? { ...caller, via: who.via }
          : // P6: a remote `request` is marked, so no standing rule accepts it (`requestOriginFor`).
            name === 'request' && who.remote === true
            ? { ...caller, remote: true as const }
            : caller;
      out = await seenBy(caller, name, await handler(data as never, withVia));
    } catch (e) {
      if (e instanceof ApiError) {
        o.log.info('invoke.refused', { action: name, door: who.door, code: e.code, rule: e.rule ?? null });
        throw e;
      }
      if (e instanceof StoreConflictError) {
        o.log.info('invoke.conflict', { action: name, door: who.door, code: e.code });
        throw e.code === 'not-found'
          ? new ApiError('not-found', 'not found')
          : new ApiError('conflict', 'state changed; try again', e.code);
      }
      const u = unexpected(e);
      o.log.error('invoke.handler_failed', {
        action: name,
        door: who.door,
        error: e instanceof Error ? e.name : 'unknown',
        ...ruleOf(u),
      });
      throw u;
    }
    const checked = ACTIONS[name].output.safeParse(out);
    if (!checked.success) {
      o.log.error('invoke.bad_output', { action: name });
      throw new ApiError('internal', 'internal error', 'bad-output');
    }
    o.log.info('invoke.ok', { action: name, door: who.door });
    return checked.data as ActionOutput<N>;
  }

  return {
    server: app,
    invoker: { call: invoke },
    optionalActions: () =>
      optionalNames.filter(
        (n): n is OptionalActionName =>
          n !== 'undo' &&
          (n !== 'settingsPropose' || settingsServed()) &&
          (n !== 'operations' || o.operationsOn?.() === true),
      ),
    async invokeOptional(name, input, who) {
      // Remote MCP door: no optional action is served to a public caller.
      const remote = remoteRefusal(name, who, remotePolicyNow());
      if (remote) {
        o.log.warn('invoke.remote_refused', { action: name, door: who.door });
        throw remote;
      }
      try {
        const user = who.user ? { login: String(who.user.login), id: Number(who.user.id) } : null;
        return (await runOptional(
          name,
          who.door,
          input,
          user,
          who.sessionUserId !== undefined ? { sessionUserId: who.sessionUserId } : {},
        )) as never;
      } catch (e) {
        if (e instanceof ApiError) {
          o.log.info('invoke.refused', { action: name, door: who.door, code: e.code, rule: e.rule ?? null });
          throw e;
        }
        const u = unexpected(e);
        o.log.error('invoke.handler_failed', {
          action: name,
          door: who.door,
          error: e instanceof Error ? e.name : 'unknown',
          ...ruleOf(u),
        });
        throw u;
      }
    },
    forModule(module: ModuleName): Http {
      return {
        handle<N extends HttpActionName>(name: N, handler: ActionHandler<N>): void {
          if (!HTTP_ACTION_NAMES.includes(name)) throw new HttpSetupError(`${String(name)} is not an HTTP action`);
          if (ACTION_OWNERS[name] !== module) {
            throw new HttpSetupError(`${name} belongs to ${ACTION_OWNERS[name]}, not ${module}`);
          }
          if (handlers.has(name)) throw new HttpSetupError(`${name} has a handler already`);
          handlers.set(name, handler as unknown as ActionHandler<HttpActionName>);
        },
      };
    },
    missing: () => HTTP_ACTION_NAMES.filter((n) => !handlers.has(n)),
    async listen(port: number): Promise<string> {
      const missing = HTTP_ACTION_NAMES.filter((n) => !handlers.has(n));
      if (missing.length > 0) throw new HttpSetupError(`no handler for ${missing.join(', ')}`);
      await app.listen({ host: LOOPBACK_HOST, port, exclusive: true });
      const addr = app.server.address() as AddressInfo;
      if (addr.address !== LOOPBACK_HOST) {
        await app.close();
        throw new HttpSetupError('the API is not bound to loopback');
      }
      boundPort = addr.port;
      return `http://${LOOPBACK_HOST}:${addr.port}`;
    },
    close: () => app.close(),
  };
}
