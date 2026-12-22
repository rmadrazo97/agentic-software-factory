// Typed client of the loopback API, used by every HTTP door (CLI, Slack). It sends the door
// kind for the logs, never the Slack pin; the service ignores that header and knows the door by
// the API token (each door has its own: review m2). Inputs are validated before sending and outputs after receiving,
// so a door renders only fields the catalogue declares.
import type { z } from 'zod';
import {
  ACTIONS,
  type ActionInput,
  type ActionOutput,
  HTTP_ACTION_NAMES,
  type HttpActionName,
  OPTIONAL_ACTIONS,
  type OptionalActionInput,
  type OptionalActionOutput,
  UNDO_ACTION,
} from './actions.js';
import { ASK_LIMITS } from './ask.js';
import type { DoorIdentity } from './door.js';
import { AGENT_SHELL_HEADER, DOOR_HEADER, USER_TOKEN_HEADER } from './door.js';
import { ApiError, ApiErrorBodySchema } from './errors.js';
import { WorkItemKeySchema } from './ids.js'; // AU-20
import type { UndoInput, UndoOutput } from './undo.js';

export interface ApiClientOptions {
  /** e.g. `http://127.0.0.1:7461`. Must be a loopback URL (refused otherwise). */
  baseUrl: string;
  /** This door's API bearer token (`LOCAL_FILES.apiToken` for the CLI, `slackApiToken` for Slack). */
  apiToken: string;
  door: Exclude<DoorIdentity, { kind: 'mcp' }>;
  /** Injected for tests; defaults to global `fetch`. */
  fetch?: typeof fetch;
  /** Per-call timeout; default 30 s. */
  timeoutMs?: number;
  /**
   * v0.8 (3.5): the person's forge user token, sent as `USER_TOKEN_HEADER` on every call so the
   * service acts as that person at their level. Absent: the call is the API token's (the owner's).
   */
  userToken?: string;
  /** AU-1: the client runs in an agent session; sends `AGENT_SHELL_HEADER` (an honesty signal). */
  agentShell?: boolean;
}

export type ApiClient = {
  [N in HttpActionName]: (input: ActionInput<N>) => Promise<ActionOutput<N>>;
} & {
  call<N extends HttpActionName>(name: N, input: ActionInput<N>): Promise<ActionOutput<N>>;
  /**
   * v1.x ASK (wave 1): `ask`, an optional action. While the pinned core pack holds no `core:answer`
   * the call answers `forbidden`, rule `not-enabled`. It waits up to `ASK_LIMITS.clientTimeoutSeconds`.
   */
  ask(input: OptionalActionInput<'ask'>): Promise<OptionalActionOutput<'ask'>>;
  /**
   * AU-17: `learnSuggestions`, an optional action. Served only while `policy.spec.learn: true` is
   * applied; otherwise the call answers `not-found` (no such action).
   */
  learnSuggestions(input: OptionalActionInput<'learnSuggestions'>): Promise<OptionalActionOutput<'learnSuggestions'>>;
  /**
   * AU-7: `vmToolchains`, an optional action served only on the PoC VM; elsewhere the call answers
   * `not-found` (no such route). Optional here so a hand-made client need not carry it.
   */
  vmToolchains?(input: OptionalActionInput<'vmToolchains'>): Promise<OptionalActionOutput<'vmToolchains'>>;
  /**
   * Decision 93: `slots`, an optional action served only with more than one sandbox slot; elsewhere
   * the call answers `not-found`. Optional here so a hand-made client need not carry it.
   */
  slots?(input: OptionalActionInput<'slots'>): Promise<OptionalActionOutput<'slots'>>;
  /**
   * plan-ofs WP7c: `settingsPropose`, an optional action served only while the applied tree is OFS;
   * elsewhere the call answers `not-found`. Optional here so a hand-made client need not carry it.
   */
  settingsPropose?(input: OptionalActionInput<'settingsPropose'>): Promise<OptionalActionOutput<'settingsPropose'>>;
  /**
   * plan-ofs WP7b: `operations`, an optional action served only while the applied tree is OFS;
   * elsewhere the call answers `not-found`. Optional here so a hand-made client need not carry it.
   */
  operations?(input: OptionalActionInput<'operations'>): Promise<OptionalActionOutput<'operations'>>;
  /**
   * The context browser: `contextFiles` and `contextFile`, optional actions. An older service answers
   * `not-found`. Optional here so a hand-made client need not carry them.
   */
  contextFiles?(input: OptionalActionInput<'contextFiles'>): Promise<OptionalActionOutput<'contextFiles'>>;
  contextFile?(input: OptionalActionInput<'contextFile'>): Promise<OptionalActionOutput<'contextFile'>>;
  /**
   * The pipeline screen: `pipeline`, an optional action. An older service answers `not-found`.
   * Optional here so a hand-made client need not carry it.
   */
  pipeline?(input: OptionalActionInput<'pipeline'>): Promise<OptionalActionOutput<'pipeline'>>;
  /**
   * The Skills & tools screen: `skills`, an optional action. An older service answers `not-found`.
   * Optional here so a hand-made client need not carry it.
   */
  skills?(input: OptionalActionInput<'skills'>): Promise<OptionalActionOutput<'skills'>>;
  /**
   * The machines screen: `machines`, an optional action. An older service answers `not-found`.
   * Optional here so a hand-made client need not carry it.
   */
  machines?(input: OptionalActionInput<'machines'>): Promise<OptionalActionOutput<'machines'>>;
  /**
   * The Agents screen: `agents`, an optional action. An older service answers `not-found`.
   * Optional here so a hand-made client need not carry it.
   */
  agents?(input: OptionalActionInput<'agents'>): Promise<OptionalActionOutput<'agents'>>;
  /**
   * The Security & access screen: `accessPeople`, `accessChecks` and `accessDecisions`, optional
   * actions. An older service answers `forbidden` (rule `door`) on the console door, else `not-found`.
   * Optional here so a hand-made client need not carry them.
   */
  accessPeople?(input: OptionalActionInput<'accessPeople'>): Promise<OptionalActionOutput<'accessPeople'>>;
  accessChecks?(input: OptionalActionInput<'accessChecks'>): Promise<OptionalActionOutput<'accessChecks'>>;
  accessDecisions?(input: OptionalActionInput<'accessDecisions'>): Promise<OptionalActionOutput<'accessDecisions'>>;
  /**
   * Reviews from the console: `reviewCard`, `approve` and `requestChanges`, optional actions on the
   * `console` door only (any other door is refused `forbidden`). An older service answers `forbidden`
   * (rule `door`) on the console door, whose path list lacks these paths; a service that does not
   * bind them answers `not-found`. Treat both as "not served". Optional here so a hand-made client
   * need not carry them.
   */
  reviewCard?(input: OptionalActionInput<'reviewCard'>): Promise<OptionalActionOutput<'reviewCard'>>;
  approve?(input: OptionalActionInput<'approve'>): Promise<OptionalActionOutput<'approve'>>;
  requestChanges?(input: OptionalActionInput<'requestChanges'>): Promise<OptionalActionOutput<'requestChanges'>>;
  /**
   * V1 plan, item 7: `undo` (`UNDO_ACTION`). A service that does not serve it answers `not-found`.
   * Optional here so a hand-made client need not carry it.
   */
  undo?(input: UndoInput): Promise<UndoOutput>;
  /**
   * AU-20: `GET /v1/items/<key>/explain`, the explainer page (HTML) of an item. Not found unless the
   * service serves it (the visual pack pinned and an explainer stored). Optional here, like the above.
   */
  explainPage?(key: string): Promise<string>;
};

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function createApiClient(o: ApiClientOptions): ApiClient {
  const base = new URL(o.baseUrl);
  if (base.protocol !== 'http:' || !LOOPBACK_HOSTS.has(base.hostname)) {
    throw new ApiError('invalid-input', 'the API URL must be http on loopback');
  }
  const doFetch = o.fetch ?? fetch;
  const timeoutMs = o.timeoutMs ?? 30_000;

  async function call<N extends HttpActionName>(name: N, input: ActionInput<N>): Promise<ActionOutput<N>> {
    return post(ACTIONS[name] as unknown as Def, input) as Promise<ActionOutput<N>>;
  }

  type Def = {
    name: string;
    doors: readonly string[];
    path: string;
    input: { parse(v: unknown): unknown };
    output: { parse(v: unknown): unknown };
    // GH-115 part 3: the console door's own input (its decision proof), when the action has one.
    consoleInput?: { parse(v: unknown): unknown };
  };

  async function post(def: Def, input: unknown, waitMs = timeoutMs): Promise<unknown> {
    const name = def.name;
    if (!(def.doors as readonly string[]).includes(o.door.kind)) {
      throw new ApiError('forbidden', `the ${o.door.kind} door does not hold ${name}`, 'door');
    }
    const body = (o.door.kind === 'console' && def.consoleInput ? def.consoleInput : def.input).parse(input);
    const res = await doFetch(new URL(def.path as string, base), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${o.apiToken}`,
        [DOOR_HEADER]: o.door.kind,
        ...(o.userToken ? { [USER_TOKEN_HEADER]: o.userToken } : {}),
        // AU-1: the agent-session marker, an honesty signal the service records as the origin.
        ...(o.agentShell === true ? { [AGENT_SHELL_HEADER]: '1' } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(waitMs),
    });
    const json: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const parsed = ApiErrorBodySchema.safeParse(json);
      if (parsed.success) {
        const e = parsed.data.error;
        throw new ApiError(e.code, e.message, e.rule, res.status);
      }
      throw new ApiError('internal', `unexpected answer ${res.status}`, undefined, res.status);
    }
    return def.output.parse(json);
  }

  // AU-20: a GET of a fixed path under the item; the answer is HTML, checked for its type.
  async function explainPage(key: string): Promise<string> {
    if (!WorkItemKeySchema.safeParse(key).success) throw new ApiError('invalid-input', 'invalid input: key');
    const res = await doFetch(new URL(`/v1/items/${key}/explain`, base), {
      method: 'GET',
      headers: {
        authorization: `Bearer ${o.apiToken}`,
        [DOOR_HEADER]: o.door.kind,
        ...(o.userToken ? { [USER_TOKEN_HEADER]: o.userToken } : {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const parsed = ApiErrorBodySchema.safeParse(await res.json().catch(() => null));
      if (parsed.success) {
        const e = parsed.data.error;
        throw new ApiError(e.code, e.message, e.rule, res.status);
      }
      throw new ApiError('internal', `unexpected answer ${res.status}`, undefined, res.status);
    }
    if (!(res.headers.get('content-type') ?? '').startsWith('text/html')) {
      throw new ApiError('internal', 'unexpected answer: not a page', undefined, res.status);
    }
    return res.text();
  }

  const client = {
    call,
    explainPage, // AU-20
    ask: (input: OptionalActionInput<'ask'>) =>
      post(
        OPTIONAL_ACTIONS.ask as unknown as Def,
        input,
        o.timeoutMs ?? ASK_LIMITS.clientTimeoutSeconds * 1000,
      ) as Promise<OptionalActionOutput<'ask'>>,
    // AU-17
    learnSuggestions: (input: OptionalActionInput<'learnSuggestions'>) =>
      post(OPTIONAL_ACTIONS.learnSuggestions as unknown as Def, input) as Promise<
        OptionalActionOutput<'learnSuggestions'>
      >,
    // AU-7: the PoC VM's toolchains (served only on that adapter).
    vmToolchains: (input: OptionalActionInput<'vmToolchains'>) =>
      post(OPTIONAL_ACTIONS.vmToolchains as unknown as Def, input) as Promise<OptionalActionOutput<'vmToolchains'>>,
    // Decision 93: each sandbox slot (served only with more than one).
    slots: (input: OptionalActionInput<'slots'>) =>
      post(OPTIONAL_ACTIONS.slots as unknown as Def, input) as Promise<OptionalActionOutput<'slots'>>,
    // plan-ofs WP7c: settings as a control-repo pull request (served only on an OFS tree).
    settingsPropose: (input: OptionalActionInput<'settingsPropose'>) =>
      post(OPTIONAL_ACTIONS.settingsPropose as unknown as Def, input) as Promise<
        OptionalActionOutput<'settingsPropose'>
      >,
    // plan-ofs WP7b: operations as code (served only on an OFS install).
    operations: (input: OptionalActionInput<'operations'>) =>
      post(OPTIONAL_ACTIONS.operations as unknown as Def, input) as Promise<OptionalActionOutput<'operations'>>,
    // The context browser.
    contextFiles: (input: OptionalActionInput<'contextFiles'>) =>
      post(OPTIONAL_ACTIONS.contextFiles as unknown as Def, input) as Promise<OptionalActionOutput<'contextFiles'>>,
    contextFile: (input: OptionalActionInput<'contextFile'>) =>
      post(OPTIONAL_ACTIONS.contextFile as unknown as Def, input) as Promise<OptionalActionOutput<'contextFile'>>,
    // The pipeline screen.
    pipeline: (input: OptionalActionInput<'pipeline'>) =>
      post(OPTIONAL_ACTIONS.pipeline as unknown as Def, input) as Promise<OptionalActionOutput<'pipeline'>>,
    // The Skills & tools screen.
    skills: (input: OptionalActionInput<'skills'>) =>
      post(OPTIONAL_ACTIONS.skills as unknown as Def, input) as Promise<OptionalActionOutput<'skills'>>,
    // The machines screen.
    machines: (input: OptionalActionInput<'machines'>) =>
      post(OPTIONAL_ACTIONS.machines as unknown as Def, input) as Promise<OptionalActionOutput<'machines'>>,
    // The Agents screen.
    agents: (input: OptionalActionInput<'agents'>) =>
      post(OPTIONAL_ACTIONS.agents as unknown as Def, input) as Promise<OptionalActionOutput<'agents'>>,
    // The Security & access screen.
    accessPeople: (input: OptionalActionInput<'accessPeople'>) =>
      post(OPTIONAL_ACTIONS.accessPeople as unknown as Def, input) as Promise<OptionalActionOutput<'accessPeople'>>,
    accessChecks: (input: OptionalActionInput<'accessChecks'>) =>
      post(OPTIONAL_ACTIONS.accessChecks as unknown as Def, input) as Promise<OptionalActionOutput<'accessChecks'>>,
    accessDecisions: (input: OptionalActionInput<'accessDecisions'>) =>
      post(OPTIONAL_ACTIONS.accessDecisions as unknown as Def, input) as Promise<
        OptionalActionOutput<'accessDecisions'>
      >,
    // Reviews from the console (the console door only).
    reviewCard: (input: OptionalActionInput<'reviewCard'>) =>
      post(OPTIONAL_ACTIONS.reviewCard as unknown as Def, input) as Promise<OptionalActionOutput<'reviewCard'>>,
    approve: (input: OptionalActionInput<'approve'>) =>
      post(OPTIONAL_ACTIONS.approve as unknown as Def, input) as Promise<OptionalActionOutput<'approve'>>,
    requestChanges: (input: OptionalActionInput<'requestChanges'>) =>
      post(OPTIONAL_ACTIONS.requestChanges as unknown as Def, input) as Promise<OptionalActionOutput<'requestChanges'>>,
    // V1 plan, item 7.
    undo: (input: UndoInput) => post(UNDO_ACTION as unknown as Def, input) as Promise<UndoOutput>,
  } as Record<string, unknown>;
  for (const n of HTTP_ACTION_NAMES) client[n] = (input: never) => call(n, input);
  return client as ApiClient;
}

// ---- GH-115 part 2: the console door's typed client ----

/** A console `accept`: the CLI's input plus the decision nonce and the GitHub sign-in time, both required. */
export type ConsoleAcceptInput = ActionInput<'accept'> & {
  nonce: NonNullable<ActionInput<'accept'>['nonce']>;
  /**
   * @deprecated GitHub sign-in plan item 14: the sign-in age is retiring. Still required here because
   * the service refuses a console decision without it (`stale-proof`) until plan item 15, which drops
   * the check and this requirement together.
   */
  signedInAt: NonNullable<ActionInput<'accept'>['signedInAt']>;
};

/** The actions the console door holds (`CONSOLE_ACTIONS`), on the same catalogue as every door. */
export interface ConsoleApiClient {
  /**
   * `userToken`: the GitHub token of the person the console shows the item to (GitHub sign-in plan
   * item 14). From plan item 15 the decision nonce in the answer (`decisionNonce`) is bound to that
   * person, and only their decision may present it. Without one the call is the console's token
   * alone, as before. With one, the service verifies the token with GitHub (`GET /user`) on this
   * read, whatever `access.fromGitHub` says: GitHub being down refuses it `unavailable`, and an
   * expired token `unauthorized`. So a console sends it only from plan item 15, and handles both.
   */
  status(input: ActionInput<'status'>, userToken?: string): Promise<ActionOutput<'status'>>;
  needsYou(input: ActionInput<'needsYou'>): Promise<ActionOutput<'needsYou'>>;
  accept(input: ConsoleAcceptInput): Promise<ActionOutput<'accept'>>;
  /** GH-115 part 3: the owner's other decisions, each with the nonce and the GitHub proof. */
  adjust(input: ConsoleAdjustInput): Promise<ActionOutput<'adjust'>>;
  cancel(input: ConsoleProofed<ActionInput<'cancel'>>): Promise<ActionOutput<'cancel'>>;
  answer(input: ConsoleProofed<ActionInput<'answer'>>): Promise<ActionOutput<'answer'>>;
  /**
   * The search box. `userToken` is the GitHub token of the person who asks: the answer holds only what
   * that person can read on GitHub. Without one the service refuses (`unauthorized`, rule `user-token`).
   */
  ask(input: OptionalActionInput<'ask'>, userToken: string): Promise<OptionalActionOutput<'ask'>>;
  /**
   * plan-ofs WP7c (§7.6): a settings proposal, as the signed-in person (`userToken`: their GitHub
   * token; the service checks their level and names them in the pull request). Served only while
   * the applied tree is OFS; without a user token the service refuses (`sign-in-again`).
   */
  settingsPropose(
    input: OptionalActionInput<'settingsPropose'>,
    userToken: string,
  ): Promise<OptionalActionOutput<'settingsPropose'>>;
  // ---- the console door (2026-12-16): reads, run control and onboarding ----
  // A read works with the console's token alone; given the person's `userToken`, it runs at their level.
  /** `config { refresh: true }` re-reads the applied control repo: the console's Sync button. */
  config(input: ActionInput<'config'>, userToken?: string): Promise<ActionOutput<'config'>>;
  digest(input: ActionInput<'digest'>, userToken?: string): Promise<ActionOutput<'digest'>>;
  /** Optional reads: each answers `not-found` where the service does not serve it. */
  learnSuggestions(
    input: OptionalActionInput<'learnSuggestions'>,
    userToken?: string,
  ): Promise<OptionalActionOutput<'learnSuggestions'>>;
  vmToolchains(
    input: OptionalActionInput<'vmToolchains'>,
    userToken?: string,
  ): Promise<OptionalActionOutput<'vmToolchains'>>;
  slots(input: OptionalActionInput<'slots'>, userToken?: string): Promise<OptionalActionOutput<'slots'>>;
  operations(input: OptionalActionInput<'operations'>, userToken?: string): Promise<OptionalActionOutput<'operations'>>;
  /** The context browser: an app's context files, and one file's masked text. */
  contextFiles(
    input: OptionalActionInput<'contextFiles'>,
    userToken?: string,
  ): Promise<OptionalActionOutput<'contextFiles'>>;
  contextFile(
    input: OptionalActionInput<'contextFile'>,
    userToken?: string,
  ): Promise<OptionalActionOutput<'contextFile'>>;
  /** The pipeline screen: the blueprint and an app's 30-day step stats per stage. */
  pipeline(input: OptionalActionInput<'pipeline'>, userToken?: string): Promise<OptionalActionOutput<'pipeline'>>;
  /** The Skills & tools screen: the factory's skills and tools, and who uses each. */
  skills(input: OptionalActionInput<'skills'>, userToken?: string): Promise<OptionalActionOutput<'skills'>>;
  /** The machines screen: the workspace slot VMs and the CI runner VMs, view only. */
  machines(input: OptionalActionInput<'machines'>, userToken?: string): Promise<OptionalActionOutput<'machines'>>;
  /** The Agents screen: the factory's agents, what each is made of, and whether each runs for an app. */
  agents(input: OptionalActionInput<'agents'>, userToken?: string): Promise<OptionalActionOutput<'agents'>>;
  /** The Security & access screen: the people and their GitHub roles on the apps the caller holds a role on. */
  accessPeople(
    input: OptionalActionInput<'accessPeople'>,
    userToken?: string,
  ): Promise<OptionalActionOutput<'accessPeople'>>;
  /** The Security & access screen: the sign-in App, the review App and the remote MCP door. */
  accessChecks(
    input: OptionalActionInput<'accessChecks'>,
    userToken?: string,
  ): Promise<OptionalActionOutput<'accessChecks'>>;
  /** The Security & access screen: recent decisions and refusals by person. */
  accessDecisions(
    input: OptionalActionInput<'accessDecisions'>,
    userToken?: string,
  ): Promise<OptionalActionOutput<'accessDecisions'>>;
  /** A review card: the head, the checks, the reviews and what each button would do, for the signed-in person. */
  reviewCard(input: OptionalActionInput<'reviewCard'>, userToken?: string): Promise<OptionalActionOutput<'reviewCard'>>;
  /**
   * Approve and request changes: the person's proof (nonce, identity token, review token) travels in
   * the body, so the call goes with the console's token alone, as `adjust` and `cancel` do.
   */
  approve(input: OptionalActionInput<'approve'>): Promise<OptionalActionOutput<'approve'>>;
  requestChanges(input: OptionalActionInput<'requestChanges'>): Promise<OptionalActionOutput<'requestChanges'>>;
  /**
   * Inbox reads. `whoami`: who the console's caller is and what would pass now; with `signedInAt`
   * (when the GitHub sign-in finished) it also says when the 8-hour proof ends (both retiring, plan
   * item 14). `history`: finished requests, a page at a time.
   */
  whoami(input: ConsoleWhoamiInput, userToken?: string): Promise<ActionOutput<'whoami'>>;
  history(input: ActionInput<'history'>, userToken?: string): Promise<ActionOutput<'history'>>;
  /** AU-20: the item's explainer page; code excerpts at the person's level (Build or above). */
  explainPage(key: string, userToken?: string): Promise<string>;
  // Run control and onboarding (`CONSOLE_SIGNED_IN_ACTIONS`): as the signed-in person (`userToken`,
  // their GitHub token), at their level. Without one the service refuses (`sign-in-again`).
  request(input: ActionInput<'request'>, userToken: string): Promise<ActionOutput<'request'>>;
  retry(input: ActionInput<'retry'>, userToken: string): Promise<ActionOutput<'retry'>>;
  close(input: ActionInput<'close'>, userToken: string): Promise<ActionOutput<'close'>>;
  pause(input: ActionInput<'pause'>, userToken: string): Promise<ActionOutput<'pause'>>;
  resume(input: ActionInput<'resume'>, userToken: string): Promise<ActionOutput<'resume'>>;
  kill(input: ActionInput<'kill'>, userToken: string): Promise<ActionOutput<'kill'>>;
  onboard(input: ActionInput<'onboard'>, userToken: string): Promise<ActionOutput<'onboard'>>;
}

/** The console's own form of `whoami`: it may say when its GitHub sign-in finished. */
export type ConsoleWhoamiInput = z.infer<(typeof ACTIONS)['whoami']['consoleInput']>;

/** GH-115 part 3: a console decision's input: the nonce, the user token and the sign-in time, required. */
export type ConsoleProofed<I extends { nonce?: unknown; userToken?: unknown; signedInAt?: unknown }> = I & {
  nonce: NonNullable<I['nonce']>;
  userToken: NonNullable<I['userToken']>;
  /**
   * @deprecated GitHub sign-in plan item 14: the sign-in age is retiring. Still required until plan
   * item 15 drops the service's `stale-proof` check, and this requirement with it.
   */
  signedInAt: NonNullable<I['signedInAt']>;
};
/** GH-115 part 3: a console `adjust`, in either mode, with its proof. */
export type ConsoleAdjustInput =
  | ConsoleProofed<Extract<ConsoleAdjust, { mode: 'accept' }>>
  | ConsoleProofed<Extract<ConsoleAdjust, { mode: 'triage' }>>;
/** The console's own form of `adjust`: its answers hold no `remember`. */
type ConsoleAdjust = z.infer<(typeof ACTIONS)['adjust']['consoleInput']>;

/**
 * GH-115 part 2: the console server's client. `apiToken` is the console's own token
 * (`LOCAL_FILES.consoleApiToken`), never the CLI's. `ask`, `settingsPropose`, the run control
 * actions, `onboard` and any read given one send the user-token header: the owner's GitHub proof
 * for a decision travels in its body (`accept`, `adjust`, `cancel`, `answer`).
 */
export function createConsoleApiClient(
  o: Omit<ApiClientOptions, 'door' | 'userToken' | 'agentShell'>,
): ConsoleApiClient {
  const c = createApiClient({ ...o, door: { kind: 'console' } });
  /** The client of one person (`userToken`), or the console's token alone. */
  const as = (userToken?: string): ApiClient =>
    userToken ? createApiClient({ ...o, door: { kind: 'console' }, userToken }) : c;
  /** An optional action of the client; every one is set by `createApiClient`. */
  const optional = <T>(f: T | undefined): T => {
    if (!f) throw new Error('an optional action is not in this client');
    return f;
  };
  return {
    status: (input, userToken) => as(userToken).status(input),
    needsYou: (input) => c.needsYou(input),
    accept: (input) => c.accept(input),
    adjust: (input) => c.adjust(input),
    cancel: (input) => c.cancel(input),
    answer: (input) => c.answer(input),
    ask: (input, userToken) => createApiClient({ ...o, door: { kind: 'console' }, userToken }).ask(input),
    settingsPropose: async (input, userToken) => {
      const client = createApiClient({ ...o, door: { kind: 'console' }, userToken });
      if (!client.settingsPropose) throw new Error('settingsPropose is not in this client');
      return client.settingsPropose(input);
    },
    config: (input, userToken) => as(userToken).config(input),
    digest: (input, userToken) => as(userToken).digest(input),
    learnSuggestions: (input, userToken) => optional(as(userToken).learnSuggestions)(input),
    vmToolchains: (input, userToken) => optional(as(userToken).vmToolchains)(input),
    slots: (input, userToken) => optional(as(userToken).slots)(input),
    operations: (input, userToken) => optional(as(userToken).operations)(input),
    contextFiles: (input, userToken) => optional(as(userToken).contextFiles)(input),
    contextFile: (input, userToken) => optional(as(userToken).contextFile)(input),
    pipeline: (input, userToken) => optional(as(userToken).pipeline)(input),
    skills: (input, userToken) => optional(as(userToken).skills)(input),
    machines: (input, userToken) => optional(as(userToken).machines)(input),
    agents: (input, userToken) => optional(as(userToken).agents)(input),
    accessPeople: (input, userToken) => optional(as(userToken).accessPeople)(input),
    accessChecks: (input, userToken) => optional(as(userToken).accessChecks)(input),
    accessDecisions: (input, userToken) => optional(as(userToken).accessDecisions)(input),
    reviewCard: (input, userToken) => optional(as(userToken).reviewCard)(input),
    approve: (input) => optional(c.approve)(input),
    requestChanges: (input) => optional(c.requestChanges)(input),
    // `ActionInput<'whoami'>` reads `{}` as a record of nothing, so the console's own field is cast in.
    whoami: (input, userToken) => as(userToken).whoami(input as ActionInput<'whoami'>),
    history: (input, userToken) => as(userToken).history(input),
    explainPage: (key, userToken) => optional(as(userToken).explainPage)(key),
    request: (input, userToken) => as(userToken).request(input),
    retry: (input, userToken) => as(userToken).retry(input),
    close: (input, userToken) => as(userToken).close(input),
    pause: (input, userToken) => as(userToken).pause(input),
    resume: (input, userToken) => as(userToken).resume(input),
    kill: (input, userToken) => as(userToken).kill(input),
    onboard: (input, userToken) => as(userToken).onboard(input),
  };
}
