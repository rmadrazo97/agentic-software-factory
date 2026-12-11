# Console door for accept with the owner's 8-hour GitHub proof

Adds a `console` door to the service's loopback API. Through it, the console server shows the whole brief and accepts it once the owner types the key and proves who they are with a recent GitHub sign-in.

## Goal

The owner wants to accept briefs from the web console, not only from the CLI. The console shows the whole brief and makes the owner type the key. It uses the same owner proof as the CLI: a GitHub sign-in from the console's own browser session, reused for at most 8 hours. The console server calls the service over loopback. The door is on when `console` is in the decision doors (the default, change 1).

## Today

- The loopback API (`core/packages/service/src/http.ts`) works out the door from the API token that matched: `api-token` for the CLI, `api-token-slack` for Slack (review m2). It never reads the `x-asf-door` header. `DOOR_KINDS` is `cli`, `slack` and `mcp` (`core/packages/api/src/door.ts`). Actors are `owner:<id>@<door>` or `person:<uuid>@<door>`, and their regex lists the three doors (`core/packages/api/src/events.ts`).
- `handleAccept` (`core/packages/service/src/intake/accept.ts`) checks the door first, then the typed key (`confirmKey`), then the owner. Next it checks the version, hash and expiry. Last it checks the user token with one `GET /user` through the identity-only client (`Forge.verifyUserSession`). Refusals write `brief.refused` with a check name (`intake/common.ts` `refuseAccept`).
- The CLI caches the identity token for at most 8 hours (`core/packages/cli/src/user-token.ts`) and sends it in every accept. The service does not know how old the sign-in is.
- An accept page served by the service already exists (`@asf/accept-screen`, plan-v1.x ACC, `caller.via === 'page'`). It is a separate path and stays as it is.
- The console's own code (pages, browser session) is not in this checkout.

## Change

- **Door kind.** Add `console` to `DOOR_KINDS`, `ActorSchema` and `opaqueIdOfActor`. Check the run-log store and any database check constraints on actor or door so `console` rows are accepted. Event schemas that use `z.enum(DOOR_KINDS)` take it.
- **Door token.** The console server gets its own API token file, `api-token-console`, next to `api-token-slack` (`LOCAL_FILES`, setup, `main.ts`). It must differ from the other tokens. With no console token, nothing passes as `console`. `http.ts` works out `console` from that token only.
- **What the console door holds.** `status`, `needsYou` and `accept` only (the decision actions come in change 3). Accept on `console` is refused with rule `door-off` when `decisionDoorOn(config, 'console')` is false.
- **Accept input on the console.** The same as on the CLI (`key`, `confirmKey`, `version`, `sha256`, `userToken`), plus `signedInAt`, the time the console's browser session finished the GitHub sign-in. The service refuses with rule `stale-proof` when `now - signedInAt` is over 8 hours or `signedInAt` is in the future. It then checks the token as for the CLI, through the identity-only client.
- **Owner only.** On the console, the verified GitHub user ID must equal the configured owner's ID. Any other identity is refused with rule `not-owner`, even one with a v0.8 level. The CLI keeps its current rules.
- **Whole brief.** `status { key }` on the console door returns the whole brief (route, title, intent, criteria, questions, version, sha256, expiry) as it does on the CLI, for every item, agent-raised ones included. The console must show all of it and ask for the key. The hash binds the accept to exactly what was shown.
- **Order of checks.** Door on, typed key, owner ID, then version, hash and expiry, then proof age, then token. Each refusal creates nothing.
- **Audit.** Every console accept, made or refused, writes a run-log row whose actor names the door (`@console`) and the identity. An accept writes `brief.accepted`. A refusal writes `brief.refused` with its check. `BRIEF_REFUSAL_CHECKS` gains `door-off` and `stale-proof`. A refusal before the token is checked records the caller as the owner's door session, with the forge ID stated in the row when the token was verified.
- **Client.** `@asf/api`'s client gains a typed console-door call, so the console server calls the same catalogue.
- Likely files: `api/src/door.ts`, `api/src/events.ts`, `api/src/actions.ts` (accept doors and input), `api/src/client.ts`, `service/src/http.ts`, `service/src/main.ts`, `service/src/config.ts` (token path), `service/src/intake/accept.ts`, `service/src/intake/common.ts`, setup script and docs, and the store migration if actors are constrained.

## Decisions

- **The console is a new door kind with its own token.** The run log must name the door (brief), and review m2 binds each door to its token. Reusing `cli` would make console decisions look like terminal ones.
- **The console server reports the sign-in age, and the service enforces the limit.** GitHub's `GET /user` does not say when a sign-in happened. The CLI has the same trust model: the client caches for 8 hours. The console server holds its own loopback token, so it is trusted to report `signedInAt`. The service still refuses anything over 8 hours. This is an assumption the reviewer can check.
- **Owner only, by forge ID.** The brief says every decision is owner-only. v0.8 level-holders keep the CLI and the accept page.
- **The console UI is out of this checkout.** This change specifies and tests the service door. Wiring the console's pages to it is the console's own work.

## Out of scope

- The console's pages, browser session and GitHub web sign-in (outside this checkout).
- Adjust, cancel and answer on the console (change 3).
- Changing the existing accept page (`@asf/accept-screen`) or the CLI accept.

## Acceptance criteria

- Console accept shows the whole brief and succeeds only when the typed key matches and the owner's GitHub proof is at most 8 hours old. A wrong key, stale proof or non-owner identity is refused and nothing is accepted.
- With console removed from the decision doors, a console accept is refused with rule door-off and nothing is accepted.
- Every console accept, accepted or refused, writes a run-log entry that names the console door and the identity.
- Tests cover the console door's owner check and each refusal.

## Tests

- `http.test.ts`: the console token gives door `console`. A console token with `x-asf-door: cli` stays `console`. With no console token configured, nothing passes as console.
- `intake/accept` tests on the console door: success, wrong `confirmKey`, `signedInAt` 8 h + 1 s old, `signedInAt` in the future, a bad token, a level-holder who is not the owner, a changed hash, and the door off. Each refusal asserts that no run was created and that a `brief.refused` row has the right check and an `@console` actor.
- `status { key }` on the console returns the whole brief and the hash.
- `events.test.ts`: `ActorSchema` accepts `owner:1@console` and `person:<uuid>@console`.

## Risks

- Adding a door kind touches every `z.enum(DOOR_KINDS)` and the actor regex. Exports, telemetry and the store may constrain actors. Grep for `cli|slack|mcp` in regexes and migrations.
- `signedInAt` is reported by the client. A compromised console server could lie about it, but it would still need a valid owner token from the identity-only client.
- Showing agent-raised briefs on the console reverses inv-41's "CLI only, by choice". Its text is masked and escaped, but the console must escape it as well.
