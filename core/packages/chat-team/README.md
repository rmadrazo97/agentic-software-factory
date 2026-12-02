# @asf/chat-team

The factory's chat door for a team (plan-v1.x CHT), built ahead on fakes. Off unless
`DeployConfig.chat` is set: with it absent nothing of this package loads (inv-X-1).

## Two switches

| Where | Field | Who sets it | What it does |
|---|---|---|---|
| Deployment config (human-merged) | `DeployConfig.chat` | the operator | Turns the team door on: workspace, credential names, optional `channels` |
| Factory code (`.factory/factory.yaml`, always-human) | `spec.chat.history` | the client, in a reviewed pull request | Channel history (decision 65). Default `false` |

- **`chat.history: false` (default).** The bot works only through `/factory` in a DM. It reads no
  mention and no channel, and the app asks for the minimal scopes: `chat:write`, `commands`,
  `im:write`, `users:read` (`TEAM_BOT_SCOPES`). Use `packs/kit/slack/manifest.yaml`.
- **`chat.history: true`.** The install also asks for `app_mentions:read`, `channels:history` and
  `groups:history` (`TEAM_HISTORY_SCOPES`), and the bot may read the public and private channels it
  is a member of: mentions and `/factory` there. When `DeployConfig.chat.channels` lists channels,
  only those are read. Never a DM's or a group DM's history. Use `packs/kit/slack/manifest-history.yaml`.

Replies always go to the person's own DM, whatever the setting.

## Install (the client's Slack admin, once)

1. Pick the manifest for the factory's `chat.history` setting (above). Replace
   `https://factory.example.com` with `DeployConfig.accept.url`.
2. In Slack: **Create New App → From an app manifest**, in the client's own workspace. We
   distribute no app.
3. Put the app's client ID and client secret in the credential registry under the name in
   `DeployConfig.chat.install.oauthClient` (kind `slack-oauth-client`).
4. **Create the Socket Mode token by hand.** In the app's settings, **Basic Information →
   App-Level Tokens → Generate Token and Scopes**, with the single scope `connections:write`. Slack
   offers no manifest field or API for app-level tokens, so this step stays manual. Store the
   `xapp-…` value in the registry under `DeployConfig.chat.install.appToken` (kind
   `slack-app-token`). Do not paste it anywhere else.
5. The factory owner opens `<accept.url>/chat/install`, signed in with their forge login, and
   approves. The flow checks the workspace and that Slack granted exactly the scopes for the
   setting, then writes the bot token into the registry entry `install.botToken`. Nobody sees or
   pastes the bot token. (The entry must exist before the install, kind `slack-bot-token`, its
   0600 file holding a placeholder such as `pending-install`: the service reads every registry
   file at start, and a missing or wrong-kind entry refuses the start naming `chat door`. The
   install replaces the file whole.)
6. With history on, invite the bot to each channel it should read (`/invite @factory`).
7. Create the team door's own API token, `~/.config/asf/api-token-slack-team` (0600, 32 or more
   random characters from `[A-Za-z0-9._~+/=-]`, e.g. `od -An -tx1 -N32 /dev/urandom | tr -d ' \n'`).
   It is not the pinned DM door's token: it reaches only the team routes and the three link
   actions, never an owner action, and those routes take no other token. With `chat` set and the
   file missing, the service refuses to start, naming `chat door`.
8. Render `~/.config/asf/slack-team.yaml` (0600; `packages/slack/src/team-config.ts` lists its
   fields: workspace, accept origin, `history`, optional channels, the two token files) and start
   the team door, `node packages/slack/dist/team-main.js`, beside the service. Each person then
   links once: `/factory link` in a DM, and the code on `<accept.url>/chat/link`.

Accepting a brief stays on the accept page, which only the factory owner can use (ACC). A team
member's `accept <key>` gets the page link and the line that the owner accepts; `needs-you` lists
a brief to accept for the owner only.

## Owner decisions this follows

- **71, per-client app.** Each client runs its own Slack app, made from these manifests by the
  client's admin in the client's workspace. Its client secret, bot token and Socket Mode token live
  only in that deployment's credential registry; they never reach us.
- **72, hooks-only ingress.** The team door uses Socket Mode (an outbound connection), so Slack's
  events add no inbound webhook route: the client's ingress still exposes only `/v1/hooks/*` for
  webhooks (the install callback is on ACC's accept page, which people's browsers reach).
- **73, history scope.** With `chat.history: true` and no `DeployConfig.chat.channels` list, the bot
  reads every channel it is in; a list narrows it (`channel-not-allowed`). The client chooses what
  is read by inviting the bot.

## Changing `chat.history` later

- **Off → on:** merge the change, switch the app to `packs/kit/slack/manifest-history.yaml` (or add the three
  scopes and the `app_mention` event in the app's settings), and run step 5 again. Until then the
  old token has no mention or history scope, so Slack sends the door no mention, and an install
  against the old manifest is refused (`scopes`).
- **On → off:** merge the change. Once it is applied the door reads no channel (the gate drops
  them, `history-off`). To give the scopes back, uninstall the app from the workspace (or revoke
  the bot token), switch to `packs/kit/slack/manifest.yaml`, and run step 5 again: a reinstall alone keeps
  scopes Slack already granted, and the install flow refuses a grant with more than the minimal
  scopes.

## Outsiders' status view

An external agent a person registered (and switched on) reads, per item, its key and one word:
`queued`, `accepted`, `in review`, `done`, `declined`, or `failed`. A failed item also carries one
fixed reason category (decision 64): `checks did not pass`, `over limit`, `needs a person`,
`could not start` or `could not finish`, mapped from the run's reason code by a closed table
(`FAILED_REASON_OF`). Never a log, path, code, name or title.
