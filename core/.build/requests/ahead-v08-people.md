# Request ahead-v08-people: contract deltas for `service/src/people/**` (V8-8; apply at v0.8 wave A, V8-0)

From: build-ahead agent `v08-people`. Folder: `core/packages/service/src/people/` (only that folder was created;
nothing else in service was touched). It is built against `people/proposed-contract.ts`; once V8-0 lands the shapes
below, that file becomes re-exports from `@asf/api` / `@asf/seams` and nothing else in `people/**` changes.

Mostly plan §5 rows (`EffectivePolicy.levels`, `DeployConfig.listen`, Forge `teams(org)`, `forgetPerson`,
`ServiceContext.people`). Additions beyond §5 are marked **(new)** with the reason.

## 0. Conflict with ahead-v08-release (read first)

`ahead-v08-release.md` §2 proposes `export const LEVELS = ['ship','build','propose']` in `api/states.ts`. `api/export.ts`
already exports `LEVELS` (`['DEFAULT','WARNING','ERROR']`) and `type Level`, and `api/index.ts` does `export *` from both,
so it would not compile. Proposed names: `PERSON_LEVELS` / `PersonLevel` (same values, same order). `release` uses only the
type, so it renames with no behaviour change.

## 1. `packages/api/src/states.ts`

```diff
+/** People levels (F-005), most reach first. */
+export const PERSON_LEVELS = ['ship', 'build', 'propose'] as const;
+export type PersonLevel = (typeof PERSON_LEVELS)[number];
+/** Why a person may not act (ApiError rule codes and refusal rows). */
+export const PEOPLE_REFUSALS = ['not-a-member', 'level-too-low', 'level-unreadable'] as const;
+export type PeopleRefusal = (typeof PEOPLE_REFUSALS)[number];
-export const WAIT_KINDS = ['ci', 'review', 'answer', 'accept'] as const;
+export const WAIT_KINDS = ['ci', 'review', 'answer', 'accept', 'level'] as const;   // identity 8 (V8-9 parks it)
 export const AUTO_MERGE_BLOCKERS = [ ..., 'no-owner', 'non-member',
+  'below-ship',   // (new) the run's accountable person holds Build: F-005 stops it at a PR for a Ship holder
 ] as const;
```
`below-ship` (new): F-005 says a Build person's change "stops at a pull request for someone with Ship"; without a blocker
the report-only auto-merge line would read "yes" for it. `mergeReach(level)` in `people/levels.ts` gives V8-6 the rule.
`level` wait (new in name; plan 3.5 says "the run waits"): needs an expiry constant, suggest `LEVEL_WAIT_EXPIRY_DAYS = 14`.

## 2. `packages/api/src/config.ts`

```diff
 export interface EffectivePolicy {
+  /**
+   * Combined `levels.*` (lists intersect across policies). Entries are `'*'` (linked organisation
+   * members) or `@org/team`. Absent or null: no one holds a level (people/** fails closed).
+   */
+  levels?: { ship: string[]; build: string[]; propose: string[] } | null;
 }
 export interface DeployConfig {
+  /**
+   * plan 3.1: the address the API and MCP doors bind. An IP literal, loopback or private
+   * (RFC 1918, RFC 6598, fc00::/7); never 0.0.0.0, ::, link-local or public. `names`: DNS names
+   * people use (lower case, dotted), allowed in `Host`. Checked by `people.checkListen` at start.
+   */
+  listen: { host: string; names: string[] };
 }
```
V8-2 note: the factory-as-code default with no `levels` policy is "everyone Propose, repository writers Build". "Repository
writers" has no team form and no Forge read; people/** does not implement it. Owner call: either the spec default is
`{ ship: [], build: [], propose: ['*'] }` (then a first `levels` policy must come with onboarding, else nobody can accept),
or V8-0 adds `Forge.permission(repo, userId)` and a `writers` selector. Recommendation: the former; onboarding's Policy PR
(V8-7) proposes `levels` from the teams the client names.

## 3. `packages/seams/src/types.ts`: Forge

```diff
+export interface ForgeTeam { slug: string; memberIds: number[] }
+/** One consistent snapshot of the linked organisation. */
+export interface OrgRoster { org: string; members: number[]; teams: ForgeTeam[] }
 export interface Forge {
+  /**
+   * plan §5 `teams(org)`, narrowed by `only` (new): the org's members and the named teams that exist, each with
+   * member forge IDs, child-team members included. An unknown slug is absent. Throws ForgeError on any failure,
+   * never a partial roster. GitHub: GET /orgs/{org}/members, GET /orgs/{org}/teams/{slug}/members (per_page 100,
+   * all pages); App permission "organisation members: read" (plan 3.1).
+   */
+  teams(org: string, only: readonly string[]): Promise<OrgRoster>;
 }
```
`only` (new): `teams(org)` alone means listing every team of a large organisation on every action. `FakeForge` needs
`setRoster(roster)` and a "down" switch; `people/testing/fakes.ts#FakeTeams` is the model. Contract suite: `teams` on an
unknown org throws `not-found`; a team listed twice comes once.

## 4. `packages/api/src/store.ts` (V8-1 implements)

```diff
-  opaqueId(i: { forgeId: number; ownerId: number }): Promise<{ id: string; created: boolean } | null>;
+  /** Opaque ID of forgeId, created on first use with `person.created` (one row per forge ID). Callers pass level-holders only. */
+  personId(forgeId: number): Promise<{ id: string; created: boolean }>;
+  /** The forge ID behind an opaque ID; null once forgotten. Never creates. (new: identity 8 re-reads a stored requester) */
+  forgeIdOf(opaqueId: string): Promise<number | null>;
+  /** Deletes the person_ids row and writes `person.forgotten` (actor service) in one tx. False: no row, nothing written. */
+  forgetPerson(opaqueId: string): Promise<boolean>;
```
`observe/export.ts` calls `opaqueId({forgeId, ownerId})` today; it becomes `personId(forgeId)` behind a level check (or
keeps the owner-only form until V8-14). `forgeIdOf` (new) is needed because `work_items.requester` becomes a uuid (§6).

## 5. `packages/api/src/events.ts`

```diff
-export type Actor = 'service' | `owner:${number}@${DoorKind}` | `forge:${number}`;
+export type Actor = 'service' | `owner:${number}@${DoorKind}` | `person:${string}@${DoorKind}` | `forge:${number}`;
 ActorSchema regex gains: person:<lower-case uuid>@(cli|slack|mcp)
 LOG_EVENTS:
+  'person.forgotten': z.object({}).strict(),
```
`owner:` stays parseable for old rows until V8-1's opaque rewrite (§6); new rows use `personActor(id, door)`.

## 6. `packages/service/src/context.ts`

```diff
 export interface Caller {
   door: DoorKind;
+  /** v0.8: the person behind the call, after `people.authorize` (opaque ID and level read just now). */
+  person?: { opaqueId: string; level: PersonLevel };
 }
 export interface ServiceContext {
+  people: People;   // people/proposed-contract.ts: levelOf, authorize, stepStart
 }
```
`admin.ts` (V8-0's command table): add `forgetCommand` from `people/index.ts` (shape `AdminCommand<{ store }>`:
`name`, `usage`, `run(args, deps) → {code: 0|1|2, out}`).

## 7. Wiring and callers (V8-9, V8-13, V8-14; not contract)

- `wiring.ts`: `createPeople({ forge, store, org: config.controlRepo.owner, levels: () => factory.current()?.policy.levels ?? null, warn })`.
- HTTP API / MCP door: before a handler, verify the person's forge login (one `GET /user`, as `accept` does today) and call
  `people.authorize(forgeId, action)`; refusal → `peopleRefusal(rule)` (`refused` 422). Every request also passes
  `checkRequest({remoteAddress, host, origin}, listen, port)` (replaces `http.ts`'s loopback guard).
- `main.ts`: `checkListen(deploy.listen)` before binding (any refusal: `ServiceStartError('listen')`), bind
  `listen.host` (replaces `LOOPBACK_HOST`), then `boundMatches(address, listen)`. `api/client.ts`'s loopback-only URL check
  widens to the same rule (the CLI reaches a private address).
- `run/**` (V8-9): `people.stepStart(run.requester)` before each step; `go: false` parks the run `waiting (level)` with
  zero harness calls.
- `review/**` / `gates/**` (V8-6): the auto-merge report adds `below-ship` when `mergeReach(level) !== 'merge-tiers'`.
