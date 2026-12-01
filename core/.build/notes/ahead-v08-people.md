# ahead-v08-people (V8-8 People, built ahead): notes

Folder `packages/service/src/people/**` only (brief exception: inside service, nothing else edited). Request:
`.build/requests/ahead-v08-people.md`. Tests: `npx vitest run --config vitest.workspace.ts --project @asf/service packages/service/src/people` (124 tests, no Postgres).

## What is here
- `levels.ts`: `parseHostTeam` (`'*'` or `@org/team` of the linked org; another org or a nested path grants nobody),
  `levelFromRoster` (highest level wins; must also be an org member), `ACTION_LEVELS` (`satisfies Record<ActionName |
  'replay', PersonLevel>`, so a new catalogue action fails tsc until it has a row), `ACCOUNTABLE_LEVEL = 'build'`, `mergeReach`.
- `people.ts`: `createPeople` → `People { levelOf, authorize, stepStart }`. No cache: every call reads the forge.
  Forge error, no applied Policy, a roster for another org, a forgotten person → never a level. A person row is
  created only after a yes.
- `listener.ts`: the listener rule. `classifyAddress` on `node:net` `BlockList`; `checkListen` (loopback or private
  only: RFC 1918, RFC 6598, fc00::/7; refuses wildcard, public, link-local, names, mapped forms, zone IDs),
  `boundMatches`, `checkRequest` (peer private/loopback, loopback-only when listening on loopback; `Host` = listen IP or a
  configured name with the port; any `Origin` refused).
- `forget.ts`: `factory-admin forget <uuid>` (fixed output; lower-case UUID only; exit 0/1/2).
- `testing/fakes.ts`: `FakeTeams` (the proposed `Forge.teams`), `MemoryPersonStore`.

## Choices *(ours)*
- Action levels: reads and `request` Propose; `accept`, `answer`, `retry`, `close`, `onboard`, `takeover`, `kill`,
  `pause`, `resume` Build (stopping never waits for a Ship holder; resuming starts nothing a Build holder did not accept);
  `replay` Ship (plan 3.6). Matches (bv): Propose accept refused, Build accept runs.
- Identity 8's "requester" is read as the run's accountable person (the accepter), who must still hold Build.
- Forge down at an action → `refused` (`level-unreadable`, inv-78); at a step start → wait, never go.
- Team membership must agree with the org member list (fail closed on an inconsistent roster).
- `LEVELS` name clash with `api/export.ts` (see request §0): proposed `PERSON_LEVELS`.

## Not here (other owners)
Token verification at the doors and the `http.ts`/`main.ts` swap (V8-13/V8-14); parking `waiting (level)` (V8-9); the
digest's "new accountable person" line and `below-ship` in the report (V8-6); `levels` subset move and default (V8-2);
store queries (V8-1); `areas[].ship/build` stay refused in v0.8.

## Overlap check
`packages/operator-access` (ahead-v08-operator) covers host operator sessions (PAM hook, grant documents): no people
levels, teams or listener code, so nothing is duplicated. It also keeps actors opaque (user class, not login), consistent here.

## Sources (GitHub REST, for the `teams` adapter)
- List organization members: `GET /orgs/{org}/members` (docs.github.com/rest/orgs/members).
- List team members: `GET /orgs/{org}/teams/{team_slug}/members`, "Team members will include the members of child
  teams" (docs.github.com/rest/teams/members). App permission: organization "Members: read".
