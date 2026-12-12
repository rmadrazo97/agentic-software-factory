# Console door for accept with the owner's 8-hour GitHub proof

Adds a `console` door to the service's loopback API. Through it, the console server shows the whole brief and accepts it once the owner types the key and proves who they are with a recent GitHub sign-in.

## Goal

The owner wants to accept briefs from the web console, not only from the CLI. The console shows the whole brief and makes the owner type the key. It uses the same owner proof as the CLI: a GitHub sign-in through the same identity-only client, from the console's own browser session, reused for at most 8 hours. The console server calls the service over loopback with its own token, `api-token-console`, and never holds the CLI `api-token`. Each console accept needs a single-use decision nonce from `status {key}` on the console door, so a forged or replayed browser request cannot accept. The door is on when `console` is in the decision doors (the default, change 1). Order: this is change 2 and comes after change 1. Implement as specified in `specs/GH-115/2-console-accept-door.md`: read that file first and follow its Change, Decisions and Tests.

## Today

- The loopback API (`core/packages/service/src/http.ts`) works out the door from the API token that matched: `api-token` for the CLI, `api-token-slack` for Slack, `api-token-slack-team` for the team chat door (review m2, `doorTokens`). It never reads the `x-asf-door` header. `HttpSetupError` refuses a team token equal to another door's token at start, and `config.ts` refuses equal token paths. `DOOR_KINDS` is `cli`, `slack` and `mcp` (`core/packages/api/src/door.ts`). Actors are `owner:<id>@<door>` or `person:<uuid>@<door>`, and their regex lists the three doors (`core/packages/api/src/events.ts`).
- The run log's actor check constraint lists the three doors too: `store/migrations/20261202000000000_full_line.sql:59` and `20261207000000000_launch.sql:207` allow only `@(cli|slack|mcp)`. A `@console` row is refused by the database today.
- `handleAccept` (`core/packages/service/src/intake/accept.ts`) checks the door first, then the typed key (`confirmKey`), then the owner. Next it checks the version, hash and expiry. Last it checks the user token with one `GET /user` through the identity-only client (`Forge.verifyUserSession`, `forge-github/src/forge.ts`), which also requires GitHub's `x-oauth-client-id` to name that client. Refusals write `brief.refused` with a check name (`intake/common.ts` `refuseAccept`). `BRIEF_REFUSAL_CHECKS` already has `not-owner`, `stale-version`, `sha-mismatch` and `bad-token`.
- The CLI caches the identity token for at most 8 hours (`core/packages/cli/src/user-token.ts`) and sends it in every accept. The service does not know how old the sign-in is.
- An accept page served by the service already exists (`@asf/accept-screen`, plan-v1.x ACC, `caller.via === 'page'`). It is a separate path and stays as it is.
- The console's own code (pages, browser session) is not in this checkout.

## Change

- **Door kind.** Add `console` to `DOOR_KINDS`, `ActorSchema` and `opaqueIdOfActor`. Event schemas that use `z.enum(DOOR_KINDS)` take it.
- **Migration (required).** A new store migration replaces `run_log_actor_check` so the door group is `(cli|slack|mcp|console)` in both the `owner:` and the `person:` forms. Without it every console row fails at the database. Grep the migrations and the store for any other actor or door check.
- **Door token.** The console server gets its own API token file, `api-token-console`, next to `api-token-slack` (`LOCAL_FILES`, setup, `main.ts`, a `consoleApiTokenPath` in `config.ts`). `http.ts` works out door `console` from that token only, and ignores `x-asf-door` as it does today. A console token equal to any other door's token (CLI, Slack, team chat) is refused at start with an `HttpSetupError`, and equal paths are refused by `config.ts`. With no console token, nothing passes as `console`. The console server holds `api-token-console` only and must never hold the CLI `api-token`: setup writes the two to different files and the docs say so.
- **What the console door holds.** `status`, `needsYou` and `accept` only (the decision actions come in change 3). Accept on `console` is refused with rule `door-off` when `decisionDoorOn(config, 'console')` is false.
- **Whole brief and nonce.** `status { key }` on the console door returns the whole brief (route, title, intent, criteria, questions, version, sha256, expiry) as it does on the CLI, for every item, agent-raised ones included. It also returns `decisionNonce`: a random single-use value the service keeps (in memory or the store), bound to `(key, version, sha256, door)` and valid for 10 minutes. The console must show the whole brief and ask for the key. Only the console door gets a nonce.
- **Accept input on the console.** The same as on the CLI (`key`, `confirmKey`, `version`, `sha256`, `userToken`), plus `nonce` and `signedInAt`, the time the console's browser session finished the GitHub sign-in. The nonce must exist, be unexpired, be unused and match the key, version, sha256 and door, or the accept is refused with rule `bad-nonce`. A nonce is consumed by the first accept that presents it, made or refused after the nonce check.
- **Order of checks on the console.** Door on, typed key, version/sha256/expiry, nonce, proof age, token, verified forge ID == owner. `stale-version` and `sha-mismatch` when the version or hash is not the latest draft's. `stale-proof` when `now - signedInAt` is over 8 hours or `signedInAt` is in the future. `bad-token` when `verifyUserSession` refuses. `not-owner` when the verified GitHub user ID is not the configured owner's, even for a v0.8 level-holder. Each refusal creates nothing. The CLI keeps its current order and rules.
- **Audit.** Every console accept, made or refused, writes a run-log row whose actor names the door. An accept writes `brief.accepted` with the version, sha256 and `signedInAt`, and actor `owner:<id>@console` (or the owner's `person:<uuid>@console`). A refusal writes `brief.refused` with its check. A refusal before the token check is recorded as actor `service` with `unverified: true` and `door: 'console'` in the row's data, never as the owner. A refusal after the token check (`not-owner`) names the verified identity in its opaque form with `@console`. `BRIEF_REFUSAL_CHECKS` gains `door-off`, `bad-nonce` and `stale-proof`.
- **Client.** `@asf/api`'s client gains a typed console-door call, so the console server calls the same catalogue.
- Likely files: `api/src/door.ts`, `api/src/events.ts`, `api/src/actions.ts` (accept doors and input, status output), `api/src/client.ts`, `api/src/local.ts`, `service/src/http.ts`, `service/src/main.ts`, `service/src/config.ts` (token path), `service/src/intake/accept.ts`, `service/src/intake/common.ts`, a nonce store, a new `store/migrations/*_console_door.sql`, the setup script and docs.

## Decisions

- **The console is a new door kind with its own token.** The run log must name the door (brief), and review m2 binds each door to its token. Reusing `cli` would make console decisions look like terminal ones, and handing the console server the CLI token would let a compromised console act as the terminal.
- **The nonce stops cross-site and replayed requests.** The console is a browser app. A request forged from another site, or a replayed request, has no fresh nonce for that exact brief. Binding it to version and sha256 also ties the accept to the brief that was shown.
- **The service checks the token before the owner.** The owner check needs a verified forge ID. Before the token is verified the caller is not known, so those refusals are recorded as the service with `unverified: true`, never as the owner.
- **The console server reports the sign-in age, and the service enforces the limit.** GitHub's `GET /user` does not say when a sign-in happened. The console's web sign-in must use the same identity-only client as `verifyUserSession` (the `x-oauth-client-id` check refuses any other client). Limits of `signedInAt`, stated honestly: it is a claim of the console server, which holds `api-token-console`, and the service cannot verify it. It bounds proof age only while the console server is honest. A console server that lies, or a stolen token replayed through it, passes the 8-hour check for as long as GitHub accepts the token. If the identity client is a GitHub App with expiring user tokens (`ghu_`, `forge-github/src/options.ts`), GitHub's own expiry bounds the token as well. An OAuth App token (`gho_`) has no such expiry, so `signedInAt` is the only age limit there. The CLI has the same trust model: the client caches for 8 hours.
- **Owner only, by forge ID.** The brief says every decision is owner-only. v0.8 level-holders keep the CLI and the accept page.
- **The console UI is out of this checkout.** This change specifies and tests the service door. Wiring the console's pages to it is the console's own work, filed as a separate console-repo request (Origin/Host check, JSON only, SameSite=Strict, no GitHub token in the browser, only `api-token-console` on the server, and no CORS headers on the proxy: the nonce relies on other sites' pages being unable to read status).

## Out of scope

- The console's pages, browser session and GitHub web sign-in (outside this checkout).
- Adjust, cancel and answer on the console (change 3).
- Changing the existing accept page (`@asf/accept-screen`) or the CLI accept.

## Acceptance criteria

- Console accept shows the whole brief and succeeds only when the typed key matches, the version, sha256 and nonce are valid, the proof is at most 8 hours old and the verified forge ID is the owner's. Every refusal creates nothing.
- The console door comes from a distinct api-token-console only; the x-asf-door header is ignored; a console token equal to another door's token is refused at start.
- status {key} on the console door returns a single-use decision nonce bound to (key, version, sha256, door), valid for 10 minutes. A console accept without a valid, unused nonce is refused with rule bad-nonce.
- A console accept with a changed hash is refused sha-mismatch, with an old version stale-version, and with signedInAt over 8 hours old or in the future stale-proof. Each creates no run.
- A v0.8 level-holder who is not the configured owner is refused not-owner on the console, and nothing is accepted.
- With console removed from the decision doors, a console accept is refused with rule door-off and nothing is accepted.
- Console checks run in this order: door on, typed key, version/sha256/expiry, nonce, proof age, token, verified forge id == owner.
- A store migration that allows @console in run_log actors is required (full_line.sql:59 and launch.sql:207 allow only cli, slack and mcp), and console rows are written in a real database test.
- Every console accept writes a run-log row naming @console; accepted rows carry version, sha256 and signedInAt. Refusals before the token check are actor service with unverified:true and door console in the data, never the owner.

## Tests

- `http.test.ts`: the console token gives door `console`. A console token with `x-asf-door: cli` stays `console`. With no console token configured, nothing passes as console. A console token equal to the CLI, Slack or team token fails at start.
- `intake/accept` tests on the console door: success; wrong `confirmKey`; old version; changed hash; missing, expired, reused and mismatched nonce; `signedInAt` 8 h + 1 s old; `signedInAt` in the future; a bad token; a level-holder who is not the owner; the door off. Each refusal asserts that no run was created and that a `brief.refused` row has the right check and the right actor (`service` with `unverified: true` before the token check, the verified identity `@console` after it). A test asserts the check order with inputs that fail two checks at once.
- `status { key }` on the console returns the whole brief, the hash and a nonce. On the CLI it returns no nonce.
- `events.test.ts`: `ActorSchema` accepts `owner:1@console` and `person:<uuid>@console`.
- Store test against Postgres: the migration accepts `@console` actors and still refuses an unknown door.

## Risks

- Adding a door kind touches every `z.enum(DOOR_KINDS)` and the actor regex. Exports and telemetry may constrain actors too. Grep for `cli|slack|mcp` in regexes and migrations.
- `signedInAt` is reported by the console server. A compromised console server could lie about it, but it would still need a valid owner token from the identity-only client and a fresh nonce.
- A nonce store in memory is lost on restart. That only makes the owner reload the brief.
- Showing agent-raised briefs on the console reverses inv-41's "CLI only, by choice". Its text is masked and escaped, but the console must escape it as well.
- **Open question: the token expiration header.** GitHub documents a `GitHub-Authentication-Token-Expiration` response header for personal access tokens. `verifyUserSession` refuses personal access tokens, and it is not confirmed that GitHub sends the header for identity-client tokens (`ghu_`, `gho_`). If it does, the service could refuse a token whose expiry is more than 8 hours away as a second check. Until that is confirmed, no check depends on it.
