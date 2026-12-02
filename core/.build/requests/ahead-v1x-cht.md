# Requests from ahead `v1x-cht` (plan-v1.x CHT, chat door for a team)

Built ahead as `packages/chat-team` (`@asf/chat-team`, deps `@asf/api`, `zod`; dev `yaml`). Everything it needs and the tree lacks is in `src/proposed-contract.ts`; nothing outside the package imports it. Apply at v1.x wave 2 (contracts agent §1–§4, wiring agent §5–§7). It assumes ACC (`ahead-v1x-accept.md`) has landed: the link page and the install callback run in ACC's forge session on ACC's page server.

> **Round 11 update (owner decisions 64 and 65, 2026-12-01; branch `v1x-chat`, notes `core/.build/notes/v1x-chat-decisions.md`).** The contracts landed at wave 2; this update changed them in place, and §1, §2, §4 to §6 and §9 below read as amended.
> - **64:** a failed item reads `failed` plus one fixed reason category for outsiders, no longer `declined` (§2).
> - **65:** channel history is the factory's code, `factory.yaml` `spec.chat.history` (default false), not `DeployConfig` (§1a). Off: `/factory` in DMs only, minimal scopes. On: the install asks for the history scopes, and the door reads the channels its bot is in. The Socket Mode token stays a manual step for the Slack admin (`packages/chat-team/README.md`).

## 1. api: `DeployConfig.chat` and its names (contracts agent)
- Move from `proposed-contract.ts` into `api/src/config.ts` (or a new `api/src/chat.ts` exported from the index): `ChatDeployConfigSchema`, `CHAT_CREDENTIAL_KINDS`, `TEAM_BOT_SCOPES`, `TEAM_SLASH_COMMAND`, `CHAT_PATHS`, and into `api/src/door.ts`: `SlackTeamChannelIdSchema` (`^[CG]…`), `SlackDmChannelIdSchema` (today's `SlackChannelIdSchema` is the same `D…` regex; alias it).
```diff
 export interface DeployConfig {
   sandbox: DeploySandboxConfig | null;
   proxy: DeployProxyConfig | null;
   seatBox?: DeploySeatBoxConfig;
+  /** v1.x CHT: the team chat door. Absent: the v0.1 pinned DM door only; nothing of CHT loads. */
+  chat?: ChatDeployConfig; // { kind: 'slack', workspace, install: { oauthClient, botToken, appToken }, channels? }
 }
```
- `CredentialNameSchema`: ACC proposes the same regex. Take this package's version, which also refuses a string that looks like a Slack token (`xoxb-…`, `xapp-…`): a pasted token fits the name regex otherwise (test `config.test.ts`, "a token value instead of a name").
- v0.8 credential registry: three new entry kinds, `slack-oauth-client` (client ID + 0600 secret file), `slack-bot-token` (written by the install flow), `slack-app-token` (Socket Mode; the admin creates it, scope `connections:write`: Slack mints app-level tokens only in the app's settings page).
- `TEAM_BOT_SCOPES` is the minimal set, history off: `chat:write, commands, im:write, users:read` (no `app_mentions:read` any more). `TEAM_HISTORY_SCOPES` = `app_mentions:read, channels:history, groups:history`, added only with history on; `teamBotScopes(history)` is the sorted set the install asks for and checks exactly. Never `im:history` or `mpim:history`.
- `resolveChat(raw, { accept, credentialKind, history })` (`config.ts`) is the start-time check; `history` is `chatHistoryOn(effectiveConfig)` (absent: false), and `ResolvedChat` carries `history` and `scopes`: absent → null; present and wrong → `ChatConfigError` (`chat door: … (<rule>)`, field names only). Rules: `invalid`, `needs-accept` (no `DeployConfig.accept`), `accept-url`, `missing-credential`, `wrong-credential-kind`, `same-credential`.

## 1a. Factory as code: `chat.history` (decision 65; landed with this update)
- `spec`: `factory.schema.json` `spec.chat: { history?: boolean }` (strict; generated type `Chat`), subset rows `factory:spec.chat` and `factory:spec.chat.history` enforced; `buildEffectiveConfig` sets `EffectiveConfig.chat = { history }` only when the factory writes `chat` (absent stays absent: the X-1 `validate` snapshot is unchanged), and an unset `history` reads false.
- `api`: `EffectiveConfig.chat?: EffectiveChat` and `chatHistoryOn(config)`.
- Not in `DeployConfig.chat`: `ChatDeployConfigSchema` stays strict, so `history` there is refused `invalid`. A pack cannot set it (`factory.yaml` is local, always-human).
- At the gate (`channels.ts`): off, only the slash command in a `D…` channel; a mention anywhere, or the command in a channel, drops `history-off` before any call. On, also mentions and the command in a channel; `DeployConfig.chat.channels`, when it lists any, narrows to those (*ours*: the deployment can narrow what the factory allows, never widen it); empty reads every channel the bot is in.

## 2. api: the team catalogue (contracts agent)
The door acts for a person; the service resolves the person from `chat_links` and re-checks their level at each call, as at any door.
- `chatUser?: ChatUserKey` (`^T…:[UW]…$`) on the inputs of `request`, `status`, `needsYou` and ASK's `ask`. The service honours it only from the `slack` door's API token and only while `DeployConfig.chat` is set; otherwise `forbidden`/`door`. An unlinked `chatUser` is refused `forbidden` with rule `unlinked` before any handler runs (CHT-1 at the service as well as the door).
- `request` with `chatUser` and no `app`: the one configured app, as the v0.1 door does today (`app: string | null` in `TeamApi`).
- Three HTTP actions, `slack` door only, refused unless `DeployConfig.chat` is set:
  - `chatWhoami { chatUser } → { linked: boolean }` (reads `chat_links` only),
  - `chatLinkCode { chatUser, shown: { user, workspace } } → { code, expiresAt }` (`ChatLinks.issueCode`; the door posts it to the person's own DM),
  - `chatUnlink { chatUser } → { unlinked: boolean }`.
- A team member's views (`TeamItemViewSchema`, `TeamStatus`, `TeamNeedsYou`): narrower than the owner's `status` item view; the service decides which items the person may read (the stub refuses another person's item with `not-found`).
- Run-log actor for a linked person: the row's `opaque_id`, `forge:<id>`, which `ActorSchema` already accepts. `chat.linked` / `chat.unlinked` events (codes only, no IDs) if the log should show links.
- `status` gains `view: 'external'` → `ExternalStatusViewSchema` (`{ view, items: [{ key, word } | { key, word: 'failed', reason }] }`, strict: decision 52's five words plus decision 64's `failed`), served on the MCP door only, to a registered external agent whose `statusView` switch is on (`externalStatus()` in `external-status.ts`). None registered: refused, so the view is off.
- Decision 64: `reason` is one of `FAILED_REASONS` (`checks did not pass`, `over limit`, `needs a person`, `could not start`, `could not finish`), from the item's `RunReason` by the closed table `FAILED_REASON_OF` (`Record<RunReason, FailedReason>`: a new reason code fails the build until it has a row); no reason, or a value not in the table, reads `needs a person`. The service passes `{ key, state, accepted, reason }` per item (`WorkItem.reason`) and nothing else; `cancelled` stays `declined` with no reason.

## 3. store: the migration and `LinkStore` (contracts agent)
`<merge-date>_cht.sql`, forward only; empty until a link is made:
```sql
CREATE TABLE chat_links (
  chat_user text PRIMARY KEY CHECK (chat_user ~ '^T[A-Z0-9]{2,20}:[UW][A-Z0-9]{2,20}$'),
  opaque_id text NOT NULL UNIQUE CHECK (opaque_id ~ '^forge:[1-9][0-9]{0,18}$'),
  linked_at timestamptz NOT NULL DEFAULT now()
);
```
- Both columns unique *(ours)*: one chat account per forge login, one forge login per chat account. A unique violation maps to `LinkConflict('chat_user' | 'opaque_id')`.
- `LinkStore` (`get`, `byOpaque`, `insert`, `delete`) on Postgres; `MemoryLinkStore` is the reference. Codes, nonces and install states stay in memory (a restart spends them, which is safe).

## 4. The Slack package diff (wiring agent; I may not edit `packages/slack`)
The pinned v0.1 DM door (`bolt.ts`, `door.ts`, `message.im`, `im:history`) is unchanged and stays the default. Team mode is a second entry in the same package, started only when `DeployConfig.chat` is set. Decision 65: the port registers `app_mention` only with history on; with it off the app has no event subscription and no mention scope, so only `/factory` reaches the door.
```diff
--- /dev/null
+++ b/core/packages/slack/src/team-port.ts
+// Socket Mode for the team door (plan-v1.x CHT). Like bolt.ts, it opens no port (inv 1).
+import { App, LogLevel, SocketModeReceiver } from '@slack/bolt';
+import { toTeamInbound, type TeamInbound } from '@asf/chat-team';
+
+export interface TeamSocket { botUserId: string; workspaceName: string }
+export interface TeamSocketPort {
+  start(onInbound: (m: TeamInbound) => Promise<void>): Promise<TeamSocket>;
+  stop(): Promise<void>;
+}
+
+export function createBoltTeamPort(o: {
+  workspaceId: string; botToken: string; appToken: string; logger: DoorLogger;
+  /** Decision 65: `factory.yaml` `chat.history`; off, no `app_mention` listener. */
+  history: boolean;
+  receiver?: SocketModeReceiver; webApiAdapter?: webApi.WebClientOptions['adapter'];
+}): TeamSocketPort {
+  let app: App | null = null;
+  return {
+    async start(onInbound) {
+      const receiver = o.receiver ?? new SocketModeReceiver({ appToken: o.appToken, logger, logLevel: LogLevel.WARN });
+      const a = new App({ token: o.botToken, receiver, logger, logLevel: LogLevel.WARN, ignoreSelf: true, deferInitialization: true });
+      await a.init();
+      const auth = await a.client.auth.test();
+      if (!auth.ok || auth.team_id !== o.workspaceId || !auth.user_id) throw new SlackStartError('wrong-workspace', '…');
+      // Mentions (history on only) and the slash command (CHT-5, decision 65). No `app.message`:
+      // neither manifest subscribes to a message event.
+      if (o.history) a.event('app_mention', async ({ body }) => onInbound(toTeamInbound({ type: 'events_api', payload: body })));
+      a.command('/factory', async ({ ack, body }) => {
+        await ack(); // empty ack: Slack shows nothing in the channel (CHT-3)
+        await onInbound(toTeamInbound({ type: 'slash_commands', payload: body }));
+      });
+      a.error(async (e) => o.logger.error(`listener error (${errorName(e)})`));
+      await a.start();
+      app = a;
+      return { botUserId: auth.user_id, workspaceName: typeof auth.team === 'string' ? auth.team : '' };
+    },
+    async stop() { const a = app; app = null; if (a) await a.stop(); },
+  };
+}
--- /dev/null
+++ b/core/packages/slack/src/team-run.ts
+// `node dist/team-main.js`: started by `factory up` instead of main.js when the deploy renders
+// `slack-team.yaml` (0600: workspaceId, history, channels, origin, botTokenFile, appTokenFile; no token
+// values). `history` is `chatHistoryOn` of the applied factory config; an apply that changes it
+// re-renders the file and restarts this process (the gate and the listener both read it at start).
+export async function runSlackTeamDoor(d: RunDeps): Promise<{ stop(): Promise<void> }> {
+  const cfg = await loadSlackTeamConfig(paths.slackTeamConfig);            // readPrivateFile + strict parse
+  const botToken = await readPrivateFile(cfg.botTokenFile);                // written by the install flow
+  const appToken = await readPrivateFile(cfg.appTokenFile);
+  const web = createSlackWeb();                                            // @asf/chat-team; https://slack.com/api
+  const port = createBoltTeamPort({ workspaceId: cfg.workspaceId, history: cfg.history, botToken, appToken, logger: d.logger });
+  const api = createTeamApiClient({ baseUrl, apiToken });                  // §2's actions with `chatUser`
+  const poster = createSlackPoster({ web, botToken, log: d.logger.warn });
+  let door: TeamDoor | null = null;
+  const socket = await port.start(async (m) => { await door?.handle(m); });
+  door = startTeamDoor({ chat: { workspace: cfg.workspaceId, history: cfg.history, channels: new Set(cfg.channels), origin: cfg.origin, linkUrl: `${cfg.origin}/chat/link` },
+    botUserId: socket.botUserId, workspaceName: socket.workspaceName,
+    lookupUser: (id) => web.usersInfo(botToken, id), api, poster, log: d.logger.info });
+  return { stop: () => port.stop() };
+}
--- a/core/packages/slack/package.json
+++ b/core/packages/slack/package.json
   "dependencies": {
     "@asf/api": "workspace:*",
+    "@asf/chat-team": "workspace:*",
     "@slack/bolt": "catalog:"
```
- `api/src/local.ts`: `LOCAL_FILES.slackTeam = 'slack-team.yaml'`.
- dependency-cruiser: `launcher-mcp-slack-import-only-api` gains `^packages/chat-team/` for `slack`; `slack-npm-only-slack` is unaffected once `proposed-contract.ts` moves to api (it is the package's only `zod` import).
- Alternative: move the door half (`channels.ts`, `inbound.ts`, `commands.ts`, `templates.ts`, `door.ts`, `slack-web.ts`) into `packages/slack/src/team/` and the service half (`install.ts`, `link.ts`, `link-page.ts`, `external-status.ts`) into `service/src/people/` and `service/src/external/`, the plan's paths. Nothing in the files depends on the package name.

## 5. service: mounting the pages (wiring agent)
- On ACC's page server, only when `chat` resolves: `GET/POST CHAT_PATHS.link` → `handleLinkGet` / `handleLinkPost(links, session, form)`; `GET CHAT_PATHS.installStart` → `SlackInstall.start(session)` (302 to `location`, cookie `browserCookie`: HttpOnly, Secure, SameSite=Lax, Path=`/chat/install/callback`, Max-Age 600); `GET CHAT_PATHS.installCallback` → `SlackInstall.finish(session, query, cookie)`. All need ACC's session (sign-in first) and its CSP/Host checks.
- `ChatLinks({ workspace, store, isMember, notify: linkedNotifier(poster), log })`: one instance shared by the page and §2's actions. `isMember` = the v0.8 level lookup. `notify` needs a poster in the service process; if the service holds no bot token, have the door poll for new links instead, or drop the notice (it is defence in depth, not CHT-2's control).
- `resolveChat(deploy.chat, { accept, credentialKind, history: chatHistoryOn(applied) })` at start and again at each apply; the install's scopes follow `history`.
- `SlackInstall({ chat, client, web: createSlackWeb(), sink, ownerForgeId })`: `client` read from the `oauthClient` registry entry; `sink` writes the `botToken` entry (0600). Egress: `slack.com` only, from the service, during install.

## 6. kit
- Move `packages/chat-team/kit/manifest.yaml` and `manifest-history.yaml` to `kit/slack/` (plan "Manual"), and their test's paths. History off (`manifest.yaml`, the default): `chat:write, commands, im:write, users:read`, no event. History on (`manifest-history.yaml`): those plus `app_mentions:read, channels:history, groups:history`, event `app_mention`. Both: command `/factory`, Socket Mode, one redirect URL (`<accept.url>/chat/install/callback`). Setup docs (`packages/chat-team/README.md`, to move with them): replace the placeholder origin before creating the app; the Slack admin creates the Socket Mode app-level token by hand (`connections:write`); changing `chat.history` means reinstalling (and, to drop scopes, uninstalling first).

## 7. inv-X-1 to X-4 (wiring agent)
- X-1: with `chat` absent nothing is bound (no page route, no action listed for `slack`, no process started); `chat_links` empty. Record in the v0.8 snapshots; the three new actions must not appear in the served catalogue when off.
- X-2: `wiring.ts` imports `@asf/chat-team` by dynamic `import()` only when `chat` is set; `off-by-default.test.ts` shows importing it starts nothing.
- X-3 rows: `chat` is written only in `DeployConfig` (human-merged); a pack cannot add it; the install needs the owner's forge session; a link needs the person's own session.
- X-4: `ChatConfigError` fails start; a missing bot-token entry with `chat` set fails the door's start (`not started: …`), not the service's.

## 8. Layout
- `core/tsconfig.json`: add `{ "path": "./packages/chat-team" }`.
- `core/OWNERS`: an owner for `packages/chat-team`.
- `pnpm-lock.yaml` carries the importer.

## 9. Owner calls this raised
1. Status words: `failed` reads `declined` *(ours)*; decision 52 has no word for a failed item. **Answered, decision 64:** `failed` plus a fixed reason category (§2).
2. Team mode reads no plain DM (CHT-5: no `im:history`), so team members type `/factory …` in DMs too. The owner's pinned DM door needs `im:history` on the v0.1 app; with team mode on, either keep a second app for the owner, or drop the pinned door and give the owner the team door plus the CLI. Recommendation: the latter; owner actions are CLI-only in team mode (`OWNER_ONLY_COMMANDS`).
3. `channels` allowlist *(ours)*: unlisted channels are ignored; empty means DMs and the slash command only. **Amended by decision 65:** channels are read only with `chat.history: true` in the factory's code; then `channels`, when it lists any, narrows to those, and empty means every channel the bot is in.
4. The app-level token is still made by hand (Slack offers no API for it); "in place of pasted tokens" holds for the bot token only. **Confirmed, decision 65:** the Slack admin creates the Socket Mode token by hand at install (documented in `packages/chat-team/README.md`).
