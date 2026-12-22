// Doors (plan §10, decision 57). Every door is a thin client of the same catalogue; the
// service tells doors apart only to refuse an action a door does not hold.
import { z } from 'zod';

/**
 * Door kinds. `cli` and `slack` call the loopback HTTP API, each with its own API token;
 * `mcp` serves `get_step_input` with a step or session token. GH-115 part 2: `console` is the web
 * console's server, which calls the loopback API with its own token (`LOCAL_FILES.consoleApiToken`)
 * and never holds the CLI's. GitHub sign-in §5.7 (plan item 18): `cli-https` (`CLI_HTTPS_DOOR`) is
 * the CLI on another computer, reaching a served factory over HTTPS.
 */
export const DOOR_KINDS = ['cli', 'slack', 'mcp', 'console', 'cli-https'] as const;
export type DoorKind = (typeof DOOR_KINDS)[number];
export const DoorKindSchema = z.enum(DOOR_KINDS);

/**
 * GitHub sign-in §5.7 (plan item 18): the door of the CLI on another computer. The console server
 * forwards a fixed list of `/v1` actions (`CLI_HTTPS_ACTIONS`) for the person's GitHub bearer token
 * (from `factory login <url>`), over HTTPS, with rate limits and no door token on that computer.
 * The service acts as that person at their GitHub role. Not the remote MCP door (`mcp.public`, a
 * chat app's door with its own App): the two share no token, App, action list or listener.
 * The decision names the door `remote`; it is `cli-https` here so it cannot be confused with that one.
 * Contract only in item 18: nothing serves it until the service maps a token to it (item 19).
 */
export const CLI_HTTPS_DOOR = 'cli-https' as const satisfies DoorKind;

/**
 * HTTP header a door sets on every API call. Informational only: the service derives the door
 * from the API token that matched (review m2) and refuses an action that door does not hold.
 */
export const DOOR_HEADER = 'x-asf-door';

/**
 * v0.8 (3.5): the HTTP header a CLI sends with the person's forge user token (the identity-only
 * device-flow token, `LOCAL_FILES.userToken`). The service verifies it (`GET /user`) and acts as that
 * person at the level read from the host teams for this call; without it the door's API token is the
 * configured owner's (door tokens are owner-only credentials). Never logged or stored.
 */
export const USER_TOKEN_HEADER = 'x-asf-user-token';

// ---- AU-1 (plan-autonomy §4.2) ----
/**
 * The HTTP header a CLI sends (value `1`) when it runs inside an agent session (`CLAUDECODE` or
 * `CLAUDE_CODE_ENTRYPOINT` set). Self-reported, an honesty signal, not a gate: the service records
 * the request's origin as `owner-agent`, which a standing accept rule matches only when it names
 * `owner-agent`. Read on `request` only; absent means the person typed it.
 */
export const AGENT_SHELL_HEADER = 'x-asf-agent-shell';
/** The environment variables that mark an agent session (Claude Code's Bash tool sets them). */
export const AGENT_ENV_MARKERS = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT'] as const;
// ---- end AU-1 ----

/** Slack IDs: workspace (team) `T…`, user `U…`/`W…`, DM channel `D…`. */
export const SlackWorkspaceIdSchema = z.string().regex(/^T[A-Z0-9]{2,20}$/);
export const SlackUserIdSchema = z.string().regex(/^[UW][A-Z0-9]{2,20}$/);
export const SlackChannelIdSchema = z.string().regex(/^D[A-Z0-9]{2,20}$/);

// v1.x CHT: the team door's channel shapes.
/** A channel the team door may answer mentions in: public `C…` or private `G…`; never a DM `D…`. */
export const SlackTeamChannelIdSchema = z.string().regex(/^[CG][A-Z0-9]{2,20}$/);
/** A DM channel (`D…`): the only kind the team door posts to (CHT-3). The v0.1 door's shape. */
export const SlackDmChannelIdSchema = SlackChannelIdSchema;

/**
 * v1.x CHT: a chat account's key, `T…:U…` (workspace, user), as the team door names the person it
 * acts for (`chatUser` on `request`, `status`, `needsYou`, `ask`) and as `chat_links.chat_user`
 * holds it. The service honours it only from the `slack` door's token while `DeployConfig.chat`
 * is set; otherwise `forbidden` (rule `door`).
 */
export const ChatUserKeySchema = z.string().regex(/^T[A-Z0-9]{2,20}:[UW][A-Z0-9]{2,20}$/);
export type ChatUserKey = z.infer<typeof ChatUserKeySchema>;

/**
 * The pinned Slack identity, read by the Slack door from its own 0600 `slack.yaml`. The pinned
 * user stands for the owner (decision 47). It is checked by the door before any parse
 * (invariant 17) and is never sent to the service, stored or logged.
 */
export const SlackPinSchema = z.object({ workspaceId: SlackWorkspaceIdSchema, userId: SlackUserIdSchema }).strict();
export type SlackPin = z.infer<typeof SlackPinSchema>;

/**
 * Who is calling, as the door knows it. Only `kind` crosses the wire (the `x-asf-door` header);
 * the Slack pin stays in the door. Slack identity is never a forge identity, so it cannot accept.
 */
export type DoorIdentity =
  | { kind: 'cli' }
  | { kind: 'slack'; pin: SlackPin }
  | { kind: 'mcp' }
  // GH-115 part 2: the console server (its own token; `CONSOLE_ACTIONS` only, and the optional
  // actions whose doors list it).
  | { kind: 'console' }
  // GitHub sign-in §5.7 (plan item 18): the CLI on another computer (`CLI_HTTPS_ACTIONS` only).
  | { kind: typeof CLI_HTTPS_DOOR };

/**
 * The Slack door's local config (`~/.config/asf/slack.yaml`, mode 0600, read only by the door;
 * the door refuses a wider mode). Tokens never enter a log, argv, step input or database row.
 */
export const SlackDoorConfigSchema = z
  .object({
    workspaceId: SlackWorkspaceIdSchema,
    userId: SlackUserIdSchema,
    botToken: z.string().regex(/^xoxb-[A-Za-z0-9-]+$/),
    appToken: z.string().regex(/^xapp-[A-Za-z0-9-]+$/),
    /**
     * v1.x ACC: the accept page's origin (`DeployConfig.accept.url`), set beside it. Present: each
     * hand-over post links the page (`<origin>/accept/<key>`: the key only, ACC-3). Absent: v0.3's
     * hand-over, unchanged.
     */
    acceptUrl: z
      .url()
      .max(2048)
      .refine(
        (s) => URL.canParse(s) && new URL(s).origin === s.replace(/\/$/, ''),
        'an origin: no path, query or fragment',
      )
      .optional(),
  })
  .strict();
export type SlackDoorConfig = z.infer<typeof SlackDoorConfigSchema>;

/** v1.x ACC: the accept page's link for `key` on `origin` (the origin and the key, nothing else). */
export function acceptPageLink(origin: string, key: string): string {
  return `${new URL(origin).origin}/accept/${key}`;
}
