// The Security & access screen (console Settings → Security & access, CLI `factory access`): who can
// do what, read live from GitHub, view only (spec SA/RV §4.1, SA-1). Three read-only optional actions
// (`OPTIONAL_ACTIONS.accessPeople`, `accessChecks`, `accessDecisions`), on the `cli` and `console`
// doors only (no MCP tool, no session door, no Slack), bound always.
// - Nothing here edits anything: people change on GitHub, settings change by pull request.
// - `accessPeople`: the apps the caller holds a role on (and the control repository), the people on
//   them and GitHub's role per app. Never served: e-mail, avatar URL, team names, pending invitations.
// - `accessChecks`: the sign-in App, the review App and the remote MCP door. Codes and public IDs
//   only: no secret, no token, no path to a file.
// - `accessDecisions`: recent decisions and refusals by person, from the run log. Logins are resolved
//   when served, never stored.
// - Every list is capped; a person's `name` is masked and length-capped by the service.
import { z } from 'zod';
import { DECISION_REFUSAL_ACTIONS, DECISION_REFUSAL_CHECKS, REQUEST_REFUSAL_CHECKS } from './events.js';
import { GitHubRoleSchema } from './github-roles.js';
import {
  AppNameSchema,
  ForgeLoginSchema,
  ForgeUserIdSchema,
  RepoSchema,
  TimestampSchema,
  WorkItemKeySchema,
} from './ids.js';

export const ACCESS_LIMITS = {
  /** Apps in `accessPeople` (the configured apps the caller reads, and the control repository). */
  apps: 200,
  /** People in `accessPeople` (the union over the apps shown). */
  people: 500,
  /** Rows in `accessDecisions`; also the largest `limit`. */
  decisions: 100,
  /** A person's public profile name. */
  name: 100,
  /** Callback URLs on one App: GitHub keeps at most 10. */
  callbacks: 10,
  /** A callback or door URL. */
  url: 2048,
  /** Tools the remote MCP door lists. */
  tools: 64,
} as const;

// ---- the fixed loopback callbacks (moved here from the CLI's `signin-app.ts`) ----

/** The console's fixed callback path on every URL people use (decision "sign in with GitHub" §5.7). */
export const CONSOLE_CALLBACK_PATH = '/_console/signin/callback';

/**
 * The callback URLs every sign-in App carries. Spike item 1: only `127.0.0.1` gets GitHub's
 * any-port loopback rule, so the console may run on any port. The two `/callback` URLs are the MCP
 * door's (an MCP client signs in through the same App; setup's `OAUTH_CALLBACKS`). `factory setup
 * signin` and `factory doctor` list them; `accessChecks` serves them with their use.
 */
export const LOOPBACK_CALLBACKS = [
  `http://127.0.0.1${CONSOLE_CALLBACK_PATH}`,
  'http://127.0.0.1/callback',
  'http://localhost/callback',
] as const;

/**
 * What a sign-in App callback is for: the console on this computer (`console-local`), an MCP
 * client on this computer (`mcp-local`), or the console on an https origin people use (`console-served`).
 */
export const ACCESS_CALLBACK_USES = ['console-local', 'mcp-local', 'console-served'] as const;
export type AccessCallbackUse = (typeof ACCESS_CALLBACK_USES)[number];

/** What each fixed loopback callback is for; every other callback is a `console-served` origin. */
export const LOOPBACK_CALLBACK_USES = {
  'http://127.0.0.1/_console/signin/callback': 'console-local',
  'http://127.0.0.1/callback': 'mcp-local',
  'http://localhost/callback': 'mcp-local',
} as const satisfies Record<(typeof LOOPBACK_CALLBACKS)[number], AccessCallbackUse>;

// ---- shared pieces ----

const Count = z.number().int().nonnegative();
/**
 * A callback or door URL: http(s), with no user, password, query or fragment, so nothing that could
 * carry a secret or a token is served.
 */
const Url = z
  .url({ protocol: /^https?$/ })
  .max(ACCESS_LIMITS.url)
  .refine(
    (u) => {
      const p = new URL(u);
      return p.username === '' && p.password === '' && !/[?#]/.test(u);
    },
    { message: 'a URL served here carries no user, password, query or fragment' },
  );

/**
 * An App's client ID, slug and kind as `host.ts` takes them (`IdentityAppSchema`, `ReviewAppSchema`).
 * Listed here so this file does not import `host.ts` (it reaches `actions.ts`, which imports this
 * one); a test keeps them equal. GitHub's roles come from the leaf `github-roles.ts`.
 */
const ClientIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);
const GitHubAppSlugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
export const ACCESS_SIGN_IN_KINDS = ['github-app', 'oauth-app'] as const;

/** A GitHub person as the screen names them: the login to show, the numeric ID that decides. */
export const AccessPersonRefSchema = z.object({ login: ForgeLoginSchema, id: ForgeUserIdSchema }).strict();

// ---- accessPeople ----

export const AccessPeopleInputSchema = z.object({}).strict();
export type AccessPeopleInput = z.infer<typeof AccessPeopleInputSchema>;

/**
 * One repository the screen shows. `app`: the app's name, or null for the control repository
 * (`control: true`), which is no app (so the role gate's per-app cut keeps it). `state: 'unreadable'`:
 * GitHub did not answer for it, so no role is known there. `personal`: the repository's owner is a
 * user account, where every collaborator is `write` (the screen's "always write" note).
 */
export const AccessAppSchema = z
  .object({
    app: AppNameSchema.nullable(),
    repo: RepoSchema,
    control: z.boolean(),
    state: z.enum(['ok', 'unreadable']),
    personal: z.boolean(),
  })
  .strict()
  .refine((a) => a.control === (a.app === null), {
    message: 'the control repository, and only it, has no app name',
  });
export type AccessApp = z.infer<typeof AccessAppSchema>;

/** A person's GitHub role on one repository the screen shows (`app` null: the control repository). */
export const AccessRoleHeldSchema = z.object({ app: AppNameSchema.nullable(), role: GitHubRoleSchema }).strict();
export type AccessRoleHeld = z.infer<typeof AccessRoleHeldSchema>;

export const AccessPersonSchema = z
  .object({
    login: ForgeLoginSchema,
    id: ForgeUserIdSchema,
    /** The public profile name when GitHub gives one; absent, the screen prints the login. */
    name: z.string().min(1).max(ACCESS_LIMITS.name).optional(),
    roles: z.array(AccessRoleHeldSchema).max(ACCESS_LIMITS.apps + 1),
  })
  .strict();
export type AccessPerson = z.infer<typeof AccessPersonSchema>;

/**
 * `fromGitHub`: whether `access.fromGitHub` is on. Off: the owner only, `apps` and `people` empty,
 * and nothing was read from GitHub. `readAt`: when the lists were read (null: not read). `hiddenApps`:
 * apps on whose repository the caller holds no role, counted, never named. `more`: a list was cut
 * (a repository with more collaborators than read, or the caps).
 */
export const AccessPeopleOutputSchema = z
  .object({
    fromGitHub: z.boolean(),
    owner: AccessPersonRefSchema,
    readAt: TimestampSchema.nullable(),
    apps: z.array(AccessAppSchema).max(ACCESS_LIMITS.apps),
    people: z.array(AccessPersonSchema).max(ACCESS_LIMITS.people),
    hiddenApps: Count,
    more: z.boolean(),
  })
  .strict()
  .refine((o) => o.fromGitHub || (o.apps.length === 0 && o.people.length === 0 && o.hiddenApps === 0), {
    message: 'with access.fromGitHub off nothing was read from GitHub',
  })
  .refine(
    (o) => {
      const shown = new Set(o.apps.map((a) => a.app));
      return o.people.every((p) => p.roles.every((r) => shown.has(r.app)));
    },
    { message: 'a role is shown only on a repository the answer lists' },
  );
export type AccessPeopleOutput = z.infer<typeof AccessPeopleOutputSchema>;

// ---- accessChecks ----

export const AccessChecksInputSchema = z.object({}).strict();
export type AccessChecksInput = z.infer<typeof AccessChecksInputSchema>;

/** Device flow on an App, as a device-code request with its public client ID answers. */
export const DEVICE_FLOW_STATES = ['on', 'off', 'not-known'] as const;
export type DeviceFlowState = (typeof DEVICE_FLOW_STATES)[number];

export const AccessCallbackSchema = z.object({ url: Url, use: z.enum(ACCESS_CALLBACK_USES) }).strict();
export type AccessCallback = z.infer<typeof AccessCallbackSchema>;

/** The sign-in App (`identityApp`): public facts and the callbacks it must carry. */
export const AccessSignInSchema = z
  .object({
    clientId: ClientIdSchema,
    kind: z.enum(ACCESS_SIGN_IN_KINDS),
    slug: GitHubAppSlugSchema.optional(),
    deviceFlow: z.enum(DEVICE_FLOW_STATES),
    checkedAt: TimestampSchema.optional(),
    callbacks: z.array(AccessCallbackSchema).max(ACCESS_LIMITS.callbacks),
  })
  .strict();
export type AccessSignIn = z.infer<typeof AccessSignInSchema>;

/** The review App (`reviewApp`): device flow must be `off`; the screen shows `on` as a problem. */
export const AccessReviewAppSchema = z
  .object({
    clientId: ClientIdSchema,
    slug: GitHubAppSlugSchema.optional(),
    deviceFlow: z.enum(DEVICE_FLOW_STATES),
  })
  .strict();
export type AccessReviewApp = z.infer<typeof AccessReviewAppSchema>;

/**
 * The remote MCP door (`mcp.public`). `tools`: tool names as `MCP_PUBLIC_TOOLS` lists them (a pattern
 * here: `remote-mcp.ts` imports `actions.ts`, which imports this file; a test keeps them parsing). `who` is
 * the owner only. `text` and `write`: the local policy's `remoteMcp` switches (P6; both false by default:
 * fields only, no writes).
 */
export const AccessMcpPublicSchema = z
  .object({
    url: Url,
    clientId: ClientIdSchema,
    tools: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)).max(ACCESS_LIMITS.tools),
    who: z.literal('owner'),
    text: z.boolean(),
    write: z.boolean(),
  })
  .strict();
export type AccessMcpPublic = z.infer<typeof AccessMcpPublicSchema>;

/**
 * `signIn` and `reviewApp`: null when not configured. `github`: `not-answering` when the last role
 * or collaborator read failed and none has succeeded since (`since`: the first failure).
 */
export const AccessChecksOutputSchema = z
  .object({
    signIn: AccessSignInSchema.nullable(),
    reviewApp: AccessReviewAppSchema.nullable(),
    mcp: z.object({ public: AccessMcpPublicSchema.nullable() }).strict(),
    github: z.enum(['ok', 'not-answering']),
    since: TimestampSchema.optional(),
  })
  .strict()
  .refine((c) => c.since === undefined || c.github === 'not-answering', {
    message: 'since is the first failure, so only a not-answering GitHub has one',
  });
export type AccessChecksOutput = z.infer<typeof AccessChecksOutputSchema>;

// ---- accessDecisions ----

export const AccessDecisionsInputSchema = z
  .object({
    limit: z.number().int().min(1).max(ACCESS_LIMITS.decisions).optional(),
    /** Only this person's rows. */
    person: ForgeLoginSchema.optional(),
  })
  .strict();
export type AccessDecisionsInput = z.infer<typeof AccessDecisionsInputSchema>;

/** What a row says happened, one verb per log event (or event and basis) it is read from. */
export const ACCESS_DECISION_VERBS = [
  'accepted',
  'adjusted',
  'cancelled',
  'answered',
  'asked',
  'retried',
  'closed',
  'stopped',
  'paused',
  'resumed',
  'approved',
  'changes-requested',
  'merged-on-approval',
  'refused',
] as const;
export type AccessDecisionVerb = (typeof ACCESS_DECISION_VERBS)[number];

/** The door a decision came through: `github` for a review made on github.com. */
export const ACCESS_DECISION_DOORS = ['cli', 'console', 'chat', 'mcp', 'github'] as const;
export type AccessDecisionDoor = (typeof ACCESS_DECISION_DOORS)[number];

/** What a refusal refused: `accept` (`brief.refused`), `request` and the other decisions. */
export const ACCESS_REFUSED_ACTIONS = ['accept', ...DECISION_REFUSAL_ACTIONS] as const;
export type AccessRefusedAction = (typeof ACCESS_REFUSED_ACTIONS)[number];

/** Why: the stored row's `check` (`brief.refused`, `decision.refused`, `request.refused`). */
export const ACCESS_REFUSED_RULES = [...new Set([...DECISION_REFUSAL_CHECKS, ...REQUEST_REFUSAL_CHECKS])] as [
  (typeof DECISION_REFUSAL_CHECKS)[number] | (typeof REQUEST_REFUSAL_CHECKS)[number],
  ...((typeof DECISION_REFUSAL_CHECKS)[number] | (typeof REQUEST_REFUSAL_CHECKS)[number])[],
];
export type AccessRefusedRule = (typeof ACCESS_REFUSED_RULES)[number];

/**
 * One decision or refusal, newest first. `login`: null for someone the collaborator lists no longer
 * name. `role`: the role the row was judged on (`owner` for the configured owner); absent on rows from
 * before the switch and where no repository role was read. `refused`: on `refused` rows only.
 */
export const AccessDecisionRowSchema = z
  .object({
    at: TimestampSchema,
    login: ForgeLoginSchema.nullable(),
    verb: z.enum(ACCESS_DECISION_VERBS),
    key: WorkItemKeySchema.optional(),
    app: AppNameSchema.optional(),
    role: z.union([GitHubRoleSchema, z.literal('owner')]).optional(),
    door: z.enum(ACCESS_DECISION_DOORS),
    refused: z
      .object({ action: z.enum(ACCESS_REFUSED_ACTIONS), rule: z.enum(ACCESS_REFUSED_RULES) })
      .strict()
      .optional(),
  })
  .strict()
  .refine((r) => (r.verb === 'refused') === (r.refused !== undefined), {
    message: 'a refused row, and only one, says what was refused and why',
  });
export type AccessDecisionRow = z.infer<typeof AccessDecisionRowSchema>;

/**
 * `hidden`: rows on apps the caller holds no role on, counted, never shown. `unnamedRefusals`:
 * refusals whose row names no person (a stranger has no opaque ID); never folded into `hidden`.
 */
export const AccessDecisionsOutputSchema = z
  .object({
    rows: z.array(AccessDecisionRowSchema).max(ACCESS_LIMITS.decisions),
    hidden: Count,
    unnamedRefusals: Count,
  })
  .strict();
export type AccessDecisionsOutput = z.infer<typeof AccessDecisionsOutputSchema>;
