// V8-8 People, built ahead of v0.8 wave A: the api, seams and store shapes this folder needs,
// defined here until V8-0 lands them (core/.build/requests/ahead-v08-people.md holds the exact
// diff). When it does, this file becomes re-exports from `@asf/api` / `@asf/seams` and nothing
// else in `people/**` changes.
import type { ActionName, DoorKind } from '@asf/api';

// ---- api/states.ts ----

/**
 * People levels (F-005), most reach first. Ship: changes merge through the merge tiers. Build:
 * changes stop at a pull request for someone with Ship. Propose: the person asks; others accept.
 * Named `PERSON_LEVELS`, not `LEVELS`: `api/export.ts` already exports `LEVELS` (telemetry), and
 * `export *` in `api/index.ts` would clash.
 */
export const PERSON_LEVELS = ['ship', 'build', 'propose'] as const;
export type PersonLevel = (typeof PERSON_LEVELS)[number];

/** `WAIT_KINDS` gains `level`: the accountable person's level is gone at a step start (identity 8). */
export const LEVEL_WAIT_KIND = 'level' as const;

/**
 * Why a person may not act (rule codes on `ApiError('refused', …, rule)` and in refusal rows).
 * `not-a-member`: in no team the levels name (unknown, a bot, a team of another organisation).
 * `level-too-low`: a member below the action's level. `level-unreadable`: the forge, the applied
 * Policy or the roster could not be read; missing data is never a level (inv-78).
 */
export const PEOPLE_REFUSALS = ['not-a-member', 'level-too-low', 'level-unreadable'] as const;
export type PeopleRefusal = (typeof PEOPLE_REFUSALS)[number];

/**
 * `AutoMergeBlocker` gains `below-ship` *(ours, beyond plan §5)*: the run's accountable person
 * holds Build, so the change stops at a pull request for someone with Ship (F-005). Report-only,
 * like every blocker (inv-43).
 */
export const BELOW_SHIP_BLOCKER = 'below-ship' as const;

// ---- api/config.ts ----

/** `'*'` (linked organisation members) or `@org/team`, as the Policy schema's `hostTeam`. */
export type HostTeam = string;

/**
 * `EffectivePolicy.levels` (plan §5): the combined `levels.*` (lists intersect across policies,
 * factory-as-code "Reuse and merging"). V8-2's combine fills the built-in default when no
 * policy sets it; this folder treats an absent `levels` as "no one holds a level" (fail closed).
 */
export interface EffectiveLevels {
  ship: HostTeam[];
  build: HostTeam[];
  propose: HostTeam[];
}

/**
 * `DeployConfig.listen` (plan §5; 3.1 "the service binds a private address … no public
 * listener"). `host` is an IP literal: loopback or a private address, never a wildcard, a public
 * or a link-local one. `names`: the DNS names people use to reach it on the client's network
 * (the `Host` header check); empty means the literal address only.
 */
export interface DeployListen {
  host: string;
  names: string[];
}

// ---- seams/types.ts: Forge ----

/** One team of the linked organisation: its slug and members' forge IDs (child teams included). */
export interface ForgeTeam {
  slug: string;
  memberIds: number[];
}

/** The linked organisation's members and teams, read in one call (one consistent snapshot). */
export interface OrgRoster {
  org: string;
  /** Every member of the organisation by forge ID (the `'*'` level). */
  members: number[];
  /** The teams asked for that exist; an unknown slug is absent, never an empty team by guess. */
  teams: ForgeTeam[];
}

/**
 * Forge gains `teams` (plan §5: `teams(org)`), narrowed by `only` *(ours)* so the adapter reads
 * the teams a Policy names, not every team of a large organisation. GitHub: `GET /orgs/{org}/members`
 * and `GET /orgs/{org}/teams/{slug}/members` (child-team members are included), App permission
 * "organisation members: read". Throws `ForgeError` on any failure, never a partial roster.
 */
export interface ForgeTeams {
  teams(org: string, only: readonly string[]): Promise<OrgRoster>;
}

// ---- api/store.ts ----

/**
 * The person-ID queries (plan §5 `forgetPerson`; v0.4's owner-only `opaqueId` widens). The
 * `person_ids` row is the only link between a forge ID and the opaque ID every stored actor uses.
 */
export interface PersonStore {
  /**
   * The opaque ID of `forgeId`, created on first use (one row per forge ID under concurrent first
   * use) with a `person.created` row in the same transaction. Called only for a level-holder, so a
   * refused stranger never gets an ID.
   */
  personId(forgeId: number): Promise<{ id: string; created: boolean }>;
  /** The forge ID behind an opaque ID; null once forgotten (or never known). Never creates. */
  forgeIdOf(opaqueId: string): Promise<number | null>;
  /**
   * `factory-admin forget <id>`: deletes the `person_ids` row and writes `person.forgotten` (actor
   * `service`) in one transaction. Log rows keep the opaque ID, which now names no one (C7).
   * False: no such row; nothing written.
   */
  forgetPerson(opaqueId: string): Promise<boolean>;
}

// ---- api/events.ts ----

/**
 * `Actor` gains `person:<opaque uuid>@<door>` (plan 3.5, "every stored actor becomes an opaque
 * ID"); `owner:<forge id>@<door>` stays parseable for old rows until V8-1's rewrite.
 */
export type PersonActor = `person:${string}@${DoorKind}`;
export const PERSON_ACTOR_RE =
  /^person:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}@(?:cli|slack|mcp)$/;

/** New log events: `person.forgotten {}` (actor `service`; the row's `data` holds nothing). */
export const PEOPLE_LOG_EVENTS = ['person.forgotten'] as const;

// ---- service/src/context.ts ----

/** What `People` reads a level from: a member's level, a non-member, or nothing readable. */
export type LevelReading =
  | { kind: 'level'; level: PersonLevel }
  | { kind: 'non-member' }
  | { kind: 'unreadable'; why: 'forge' | 'policy' };

/** A person allowed to act: the opaque ID every stored row uses, and the level read just now. */
export interface ActingPerson {
  opaqueId: string;
  level: PersonLevel;
}

/** Actions a person invokes: the catalogue plus v0.8's `replay` (plan §5 `actions.ts`). */
export type PersonAction = ActionName | 'replay';

/**
 * `ServiceContext.people` (plan §5). Every answer is read again from the forge: no cache, so a
 * level removed on the forge takes effect at the next call or step start (identity 8).
 */
export interface People {
  /** The level `forgeId` holds now. */
  levelOf(forgeId: number): Promise<LevelReading>;
  /**
   * May `forgeId` invoke `action`? On yes, the person's opaque ID (created on first use) and level;
   * on no, the rule. Nothing is created for a refused person.
   */
  authorize(
    forgeId: number,
    action: PersonAction,
  ): Promise<{ ok: true; person: ActingPerson } | { ok: false; rule: PeopleRefusal }>;
  /**
   * Identity 8 at a step start: the run's accountable person (stored as an opaque ID) must still
   * hold Build. `go` starts the step; `wait` parks the run `waiting (level)` and the digest asks
   * for a new accountable person. A forgotten person is gone.
   */
  stepStart(accountable: string): Promise<{ go: true; level: PersonLevel } | { go: false; why: PeopleRefusal }>;
}

/**
 * `service/src/admin.ts` (V8-0 scaffolds one command table; V8-8 exports `forget`). Output is
 * fixed text; exit 0 done, 1 refused, 2 usage.
 */
export interface AdminCommand<D> {
  name: string;
  usage: string;
  run(args: readonly string[], deps: D): Promise<{ code: 0 | 1 | 2; out: string }>;
}
