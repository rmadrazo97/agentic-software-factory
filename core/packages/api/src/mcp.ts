// The MCP door's contract with the service (plan §10). `@asf/mcp` (WP-9) is a transport: it
// checks the bearer token's kind and form, then asks the service for the input. The service
// (WP-12) implements `StepInputSource`; wiring (WP-10) starts the door with it.
import type { ActionInput, ActionName, ActionOutput } from './actions.js';
import type { DoorKind } from './door.js';
import type { DoorAuthOutcome } from './events.js';
import type { RaiseInput, RaiseRefusal } from './raise.js';
import type { SessionInput, StepInput } from './steps.js';

export interface StepInputSource {
  /**
   * The input of the step whose run-token hash is `tokenHash`, only while that step is
   * `running`; null otherwise (wrong token, other step, ended step). Triage has no token.
   * v0.2 (§3.3): also serves a run-less `verify` step (a session review): its `VerifyInput` is
   * built from the item's accepted brief and the step's `commit_sha` (the head), with `baseSha`
   * the merge base of that head with the default branch.
   */
  forRunToken(tokenHash: string): Promise<Exclude<StepInput, SessionInput> | null>;
  /**
   * The item's accepted brief as a session input; null when the item has no accepted brief, or
   * has ended (`merged`, `failed`, `cancelled`: v0.1 review m6). One exception (v0.2 close-out,
   * review M1): with `takeoverRunId` (a verified takeover token), a `failed` or `cancelled` item
   * is served while that run is still its latest run and itself `failed` or `cancelled`; a
   * takeover token is served nothing in any other case.
   */
  forSession(key: string, o?: { takeoverRunId?: string | null }): Promise<SessionInput | null>;
}

/** v0.5 §5: what the raising agent learns: the item key, or the refusal code. Never the evidence result. */
export type RaiseAnswer = { key: string } | { refused: RaiseRefusal };

/**
 * v0.5 §3.1, §5: the `raise` tool's sink (`McpDoorOptions.raises`), implemented by the service's
 * `raise` module (`ServiceContext.raises`). The door serves the tool on `/mcp` to run tokens only:
 * it checks the token's kind and form, parses the input with `RaiseInputSchema` (a failure is the
 * door's `malformed`, nothing reflected) and passes the token's hash. The service does every check
 * of 3.1 step 3 again from the token's step: a running `build` or `fix` step whose run may raise
 * (else `not-allowed`), whatever the door or the harness listed. A token with no running step is
 * the door's `not-running`. Must not throw for a refusal; a thrown error is the door's `unavailable`.
 */
export interface RaiseSink {
  raise(tokenHash: string, input: RaiseInput): Promise<RaiseAnswer>;
}

/**
 * Calls one catalogue action in the service process as a door (v0.3 §5, `ActionInvoker` in the
 * service's `context.ts`). The service implements it with the same handlers as the HTTP API and
 * refuses `accept` from every door but `cli` (`ApiError` `forbidden`, rule `door`), so the MCP
 * `accept` tool can never be wired through to it by mistake (§3.8). Throws `ApiError` to refuse.
 */
export interface ActionInvoker {
  call<N extends ActionName>(n: N, input: ActionInput<N>, caller: InvokeCaller): Promise<ActionOutput<N>>;
}

/** Who calls through the `ActionInvoker`. */
export interface InvokeCaller {
  door: DoorKind;
  /**
   * Set by the MCP door on its read-only `/session` endpoint only: the verified owner's forge ID
   * (`verifyUser`, compared with `ownerId`). `getStepInput { key }` honours a takeover marker
   * (`takeover`, `store.findTakeover`) only for such a caller whose ID recorded it; absent on
   * `/mcp` and on every other door (no marker is honoured there).
   */
  sessionUserId?: number;
}

/** A forge user as `Forge.verifyUserSession` reports it. */
export interface VerifiedUser {
  login: string;
  id: number;
}

/**
 * Spike S3 question 2 (plan-v0.3 §12) has not been run. `direct`: the door's protected-resource
 * metadata names the authorization server (GitHub, with the App's client ID) and the door forwards
 * nothing; if `claude` cannot sign in that way, sign-in fails and nothing is reachable (closed).
 * `proxy`: §3.6's fallback, the SDK's proxy provider forwards authorize and token calls to GitHub;
 * the door still issues nothing. The owner switches to `proxy` only after S3-2 fails.
 */
export const MCP_AUTH_MODES = ['direct', 'proxy'] as const;
export type McpAuthMode = (typeof MCP_AUTH_MODES)[number];
export const S3_DEFAULT_MCP_AUTH_MODE: McpAuthMode = 'direct';

/** The door's OAuth resource-server settings (v0.3 §3.6). The door is never an identity provider. */
export interface McpOAuthOptions {
  /** The authorization server's issuer URL, named in the protected-resource metadata (ring 0: GitHub). */
  issuer: string;
  /** This door's resource identifier (its `/mcp` URL), named in the metadata. */
  resource: string;
  /** The App's OAuth client ID the person's agent signs in with (pre-registered: GitHub has no DCR). */
  clientId?: string;
  /** S3-2's outcome; default `S3_DEFAULT_MCP_AUTH_MODE`. */
  mode?: McpAuthMode;
}

export interface McpDoorOptions {
  /** Always `127.0.0.1`. */
  host: string;
  port: number;
  /**
   * The API token. v0.1/v0.2: the HMAC key of session tokens; v0.3 retires session tokens (the
   * door refuses `asfs.` with `session-token-retired`), so it keys nothing new. Never logged.
   */
  apiToken: string;
  source: StepInputSource;
  now: () => Date;
  /**
   * v0.3 §3.6: checks an OAuth bearer with `Forge.verifyUserSession` (one `GET /user`); throws on
   * any failure. The door caches a result 60 s in memory under the token's SHA-256, compares the
   * ID with `ownerId` on every call, and never stores, logs or passes the token on (it is never an
   * accept `userToken`). Absent: OAuth is off and every non-run bearer is refused (`no-token`).
   */
  verifyUser?: (token: string) => Promise<VerifiedUser>;
  /** v0.3: the owner's forge ID; an OAuth caller with any other ID is refused (`not-owner`). */
  ownerId?: number;
  /** v0.3: the catalogue actions behind the tools (every action but `accept`). Absent: no action tools. */
  invoke?: ActionInvoker;
  /** v0.3: the protected-resource metadata (RFC 9728). Absent with `verifyUser`: refuse every OAuth bearer. */
  oauth?: McpOAuthOptions;
  /**
   * v0.3 §3.6 (request V3-5): told the outcome of each request's bearer check, for the `door.auth`
   * event (invariant 27): `ok` for an owner session, else the refusal (`no-token`; `bad-token` for
   * a malformed, forge-refused or expired token; `not-owner`; `session-token-retired`;
   * `bad-origin`; `unavailable`). Never the token, its hash or a non-owner's identity. A run
   * token the door accepts is not reported (its step is logged already). Must not throw.
   */
  onAuth?: (outcome: DoorAuthOutcome) => void;
  /**
   * v0.5 §5: the `raise` tool's sink. Absent: the tool is not listed (a call is an unknown tool).
   * Never served on `/session` nor to an OAuth owner session: only a run token can raise, and the
   * service answers only for a running `build` or `fix` step.
   */
  raises?: RaiseSink;
}

/** v0.3 §3.6: the endpoint the launcher's `--mcp-config` names. It lists only tools with `readOnlyHint`. */
export const MCP_SESSION_PATH = '/session';
/** RFC 9728 protected-resource metadata, served by the door (never an authorization server of ours). */
export const MCP_PROTECTED_RESOURCE_PATH = '/.well-known/oauth-protected-resource';
/** How long a verified OAuth bearer is trusted before `verifyUser` is asked again (v0.3 §3.6). */
export const MCP_USER_CACHE_MS = 60_000;

/**
 * Refusal codes the MCP door answers with (as an MCP tool error); no other detail is given.
 * v0.3: `not-owner` (a valid forge session of someone else), `session-token-retired` (an `asfs.`
 * token), `bad-origin` (a request with an `Origin` header or a non-loopback `Host`).
 */
export const MCP_REFUSALS = [
  'no-token',
  'malformed',
  'bad-signature',
  'expired',
  'too-long',
  'not-running',
  'no-brief',
  'not-owner',
  'session-token-retired',
  'bad-origin',
] as const;
export type McpRefusal = (typeof MCP_REFUSALS)[number];

/**
 * Fault codes the door answers with (same form, `refused: <code>`) when the source fails or
 * answers badly: not the caller's fault, and no detail is given either.
 */
export const MCP_FAULTS = ['unavailable'] as const;
export type McpFault = (typeof MCP_FAULTS)[number];

export interface McpDoor {
  readonly url: string;
  close(): Promise<void>;
}
