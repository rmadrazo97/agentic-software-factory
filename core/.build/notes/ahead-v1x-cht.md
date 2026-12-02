# Ahead v1x-cht: chat door for a team (plan-v1.x CHT)

Built ahead of v1.x wave 2 in its own worktree, on fakes only. **Off unless `DeployConfig.chat` is set**; needs ACC's forge session (plan §2 "Needs"). No real workspace, token or network call in any test.

State: `tsc -b packages/chat-team` passes; 116 tests in 10 files pass (`pnpm --filter @asf/chat-team test`); Biome passes over the whole tree; dependency-cruiser passes (no config change). Contract changes and the Slack-package diff: `core/.build/requests/ahead-v1x-cht.md`.

## What is here (`core/packages/chat-team`, `@asf/chat-team`)
- `src/proposed-contract.ts`: `DeployConfig.chat` schema, registry kinds, team scopes and paths, `ChatUserRef`/`chat_links` row, `LinkStore`, `TeamApi` (the service port the door calls as a person), team views, ASK reply shape, decision 52's five words and the external view schema. Deleted once wave 2's contracts land.
- `src/config.ts`: `resolveChat` (absent → null; wrong → `ChatConfigError`, `chat door:` prefix, field names only).
- Door half (plan path `packages/slack/src/`): `inbound.ts` (Socket Mode `events_api`/`slash_commands` envelope → `TeamInbound`), `channels.ts` (the gate), `commands.ts`, `templates.ts`, `door.ts` (`startTeamDoor`, `createSlackPoster`, `linkedNotifier`), `slack-web.ts` (six Web API methods over `fetch`; no new dependency).
- Service half (plan paths `service/src/people/`, `service/src/external/`): `install.ts` (`SlackInstall`, OAuth v2), `link.ts` (`ChatLinks`, `MemoryLinkStore`), `link-page.ts` (HTML for ACC's page server), `external-status.ts`.
- `kit/manifest.yaml`: the team app manifest (proposed home `kit/slack/manifest.yaml`).
- Test code (`src/testing/`): `fake-slack-api.ts` (HTTP fake), `envelopes.ts`, `team-service.ts` (stand-in service that resolves through the real `ChatLinks`), `harness.ts`.

## Fake sources (public docs only)
- api.slack.com/authentication/oauth-v2 (authorize URL params incl. `team`, `user_scope`; redirect with `code`/`state` or `error=access_denied`; single-use codes, 10 min).
- api.slack.com/methods: `oauth.v2.access` (`access_token`, `token_type`, `scope`, `bot_user_id`, `app_id`, `team`, `enterprise`, `authed_user`, `is_enterprise_install`; errors `invalid_code`, `bad_client_secret`, `invalid_client_id`, `bad_redirect_uri`), `auth.test`, `auth.revoke`, `users.info` (`is_restricted`, `is_ultra_restricted`, `is_bot`, `deleted`, `team_id`, `is_stranger`; `user_not_found`), `conversations.open`, `chat.postMessage` (`unfurl_links`, `unfurl_media`). Form-encoded POST, `Authorization: Bearer`, HTTP 200 with `ok`.
- api.slack.com/apis/socket-mode (envelope `type`, `payload`, `envelope_id`), api.slack.com/events/app_mention (not sent for DMs; `team`, `user_team`, `source_team`, `context_team_id`, `is_ext_shared_channel`), api.slack.com/interactivity/slash-commands (payload fields, `trigger_id`, empty ack shows nothing).
- api.slack.com/reference/manifests (`oauth_config.redirect_urls`, `features.slash_commands`, `settings.socket_mode_enabled`).

## Invariants covered
- **CHT-1** (`door.test.ts`, `channels.test.ts`): another workspace (any team field, Slack Connect, enterprise) is dropped before Slack is even asked; a guest (multi- or single-channel), deleted, bot or other-org user is dropped after `users.info` with no service call and no post; `users.info` failing drops (fail closed); an unlinked member gets one fixed DM and no action call (only `link`); the stub service also refuses an unlinked `chatUser` (rule `unlinked`).
- **CHT-2** (`link.test.ts`): code to the asker's own DM only, also when asked in a channel; 50-bit code, digest only, 10 min, single use, replaced by a newer one; typed on the page, never in a URL; claimed by the first forge session that presents it; the confirm page names the chat account and workspace (escaped labels plus IDs) and the forge login; confirm needs the session's CSRF token and a nonce bound to the session; "not my account" burns the code; 5 wrong codes lock the session; one chat account per forge login and back; non-members are not linked; the linked account gets a DM naming the forge login.
- **CHT-3**: the door's only output is `TeamPoster.dm`, which posts only to the conversation `conversations.open` returns for that one user and refuses anything not `D…`; tests assert no post to any channel, replies never echo request or question text, and every post is masked.
- **CHT-4** (`external-status.test.ts`): five words and a key; strict schema; canary titles, names, logins and apps never appear; per-agent switch; unregistered or none registered → off.
- **CHT-5**: manifest has no history scope and one event (`app_mention`); plain channel messages are not read even when they look like commands; unlisted channels are ignored; text goes to the service unchanged (hostile multi-line text with a fake command and links); a fetch spy shows no request to any host but the Slack API base; posts set `unfurl_links=false`, `unfurl_media=false`.
- **Install** (`install.test.ts`): owner-only; state single-use, 10 min, bound to the starting browser cookie and the forge session; denied, replayed code, other workspace, enterprise install, extra or missing scope, a user token, a non-bot token, `auth.test` failing and a failed registry write all store nothing and revoke what Slack issued; no token, code, state or secret in logs.
- **E-CHT-a** (`scenario.test.ts`): Alice and Bob link through the real flow, Sam (unlinked) and Gina (guest) in the same channel; each linked person acts as their own forge ID, Bob cannot read Alice's item, nothing is posted to the channel, Sam gets two fixed notices, Gina nothing.
- **X-1/X-2/X-4** (`config.test.ts`, `off-by-default.test.ts`): absent → null; importing makes no request and sets no timer; deps are api and zod only; no Slack SDK import; every misconfiguration fails with a named rule. The snapshot half of X-1 and X-3's table are the wiring agent's (request §7).

## Choices (ours, one line each)
- Mentions plus a `/factory` slash command, no message events: the only way to satisfy "no history scope" (CHT-5) and still serve DMs (`app_mention` is not sent in DMs).
- Replies always to the person's DM (not ephemeral in the channel): CHT-3's "go to the person" read strictly.
- `chat_links.opaque_id` = `forge:<id>`, the existing actor form; both columns unique.
- Codes are typed, not carried in the link; first presenting session claims a code.
- `channels` allowlist in `DeployConfig.chat`, empty by default.
- Owner actions (`pause`, `kill`, `onboard`, `answer`, …) are not team commands.
- `failed` maps to `declined` in the external view (owner call, request §9).
- The bot token comes from the install flow; the app-level token is still created by the admin (Slack has no API for it).
