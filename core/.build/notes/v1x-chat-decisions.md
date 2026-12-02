# v1x-chat: owner decisions 64 and 65 in CHT (team chat)

Branch `v1x-chat`, on `v1x-wave23` (c770127). Source: `docs/decisions/README.md` Round 11, rows 64
and 65. Module: `packages/chat-team`, with the contract changes in `packages/api` and the
factory-as-code field in `packages/spec`. The request `requests/ahead-v1x-cht.md` is updated to
match (Round 11 note at the top, §1a new, §1, §2, §4 to §6 and §9 amended).

CHT stays off by default (inv-X-1): nothing here is wired, `DeployConfig.chat` absent loads nothing,
`EffectiveConfig.chat` is absent unless `factory.yaml` writes `chat`, and the X-1 snapshots
(`e2e/src/x1-default-install.test.ts`) pass unchanged (the `validate` snapshot included).

## Decision 64: outsiders see `failed` and a fixed reason category

- `api/src/chat.ts`: `STATUS_WORDS` gains `failed` (six words). `FAILED_REASONS` = `checks did not
  pass`, `over limit`, `needs a person`, `could not start`, `could not finish`.
  `ExternalStatusViewSchema` items are a strict union: `{ key, word }` for the five plain words, or
  `{ key, word: 'failed', reason }` with `reason` one of `FAILED_REASONS`. A `failed` with no reason,
  a reason on any other word, a reason not in the list, or any extra field fails the parse.
- `chat-team/src/external-status.ts`: `statusWord('failed')` is `failed` (was `declined`);
  `cancelled` stays `declined`. `FAILED_REASON_OF: Record<RunReason, FailedReason>` is the closed
  table (frozen; a new `RunReason` fails `tsc` until it has a row). `failedReason(x)` reads `x` only
  as a key of that table (`Object.hasOwn`), so a value outside it, `__proto__` included, reads the
  fallback `needs a person`, never itself. `externalItem` builds each item field by field from
  `key`, `state`, `accepted`, `reason`; `ExternalItemInput.reason?` is the item's `RunReason`.
- Table *(ours: the rows)*: `checks`, `ci-check` → checks did not pass; `limit`, `budget` → over
  limit; `preflight`, `sandbox`, `isolation-unavailable`, `route-changed` → could not start;
  `harness`, `interrupted`, `proxy-lost` → could not finish; `forbidden-path`, `hidden-text`,
  `expired`, `killed`, `closed` → needs a person. "could not finish" is the fifth category, added
  to the owner's four examples for runs that started and then broke.
- Tests: every `RunReason` has a row and every category is used; failed rows carry canaries in
  every failure field (title, brief, login, requester, app, error, message, log with a stack line,
  stderr, stdout, path, paths, code, diff, last failed commit, failed step, check names and
  summaries, nested run and failure objects) and in the reason itself (a canary, `checks: <canary>`,
  `__proto__`, null, undefined); the view JSON holds none of them, no path, no code. api test: the
  schema refuses free text as a reason.

## Decision 65: channel history is the factory's code, off by default

- Field: `factory.yaml` `spec.chat.history: boolean` (`factory.schema.json` `$defs.chat`, strict,
  generated type `Chat`). Subset rows `factory:spec.chat` and `factory:spec.chat.history`,
  enforced. `buildEffectiveConfig` sets `EffectiveConfig.chat = { history }` only when the factory
  writes `chat` (absent stays absent, X1); `chatHistoryOn(config)` in api reads it (absent: false).
  Not a `DeployConfig.chat` field: `ChatDeployConfigSchema` still refuses `history` (`invalid`).
  `docs/factory-as-code/README.md` Factory table has the row.
- Scopes (api): `TEAM_BOT_SCOPES` is now the minimal set `chat:write, commands, im:write,
  users:read` (dropped `app_mentions:read`). `TEAM_HISTORY_SCOPES` = `app_mentions:read,
  channels:history, groups:history`. `teamBotScopes(history)` is the sorted set the install asks
  for and checks exactly. Never `im:history` or `mpim:history`.
- `resolveChat(raw, { accept, credentialKind, history })`; `ResolvedChat` gains `history` and
  `scopes`. `SlackInstall` asks for and checks `chat.scopes`, so with history off a grant that
  carries history scopes is refused and revoked, and with it on a minimal grant is refused.
- Gate (`channels.ts`), new drop reason `history-off`: off, a mention anywhere, or `/factory` in a
  channel, is dropped before any call; only `/factory` in a `D…` channel passes. On, also mentions
  and the command in channels. The help reply says "`/factory <command>` in a DM" when off.
- Kit: `kit/manifest.yaml` (off: four scopes, no event subscription) and
  `kit/manifest-history.yaml` (on: seven scopes, `app_mention`). The test holds each to
  `teamBotScopes` and checks they differ only in scopes, events and description.
- `packages/chat-team/README.md` (new): the two switches, the install steps, the Socket Mode
  app-level token created by hand by the Slack admin (`connections:write`; Slack has no manifest
  field or API for it), and what changing `chat.history` later takes.

## Calls made here (ours)

1. `DeployConfig.chat.channels` with history on: a non-empty list narrows to those channels; empty
   reads every channel the bot is in (decision 65: "the channels it's in"). Before, empty meant DMs
   only; with history off, the default, that still holds. With history off a listed channel is
   ignored, not an error (the two settings live in different files and change independently).
2. History on grants scopes but builds no history reader: the door still reads only mentions and
   the command. `channels:history`/`groups:history` are what the owner's switch allows a later
   feature to read; no `message.*` event is subscribed, so no plain channel message reaches the door.
3. The fifth reason category `could not finish` and the fallback `needs a person` (above).
4. The Slack package (`team-port.ts`) registers `app_mention` only with history on, and the team
   process restarts when an apply changes `history` (request §4, §5): wiring agent's.

## Checks

`tsc -b` (whole tree), `biome check`, `depcruise` clean. Tests: `@asf/chat-team`, `@asf/api`,
`@asf/spec` (all files pass), and `e2e/src/x1-default-install.test.ts` (snapshots unchanged).
