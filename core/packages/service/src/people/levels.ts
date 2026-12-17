// Levels from host teams (plan-v0.8 3.5; F-005; inv-78). Pure: the roster and the effective
// levels go in, a level or "non-member" comes out. Missing data is never a level.
import type { ActionName, EffectiveLevels, OrgRoster, PersonLevel } from '@asf/api';
import { PERSON_LEVELS } from '@asf/api';

/**
 * `'*'` (linked organisation members), `writers` (decision 60: the control repository's writers) or
 * `@org/team`, as the Policy schema's `hostTeam`.
 */
export type HostTeam = string;
/** Actions a person invokes: the catalogue, v0.8's `replay` included. */
export type PersonAction = ActionName;

/** Rank: higher reaches further. */
const RANK: Readonly<Record<PersonLevel, number>> = { propose: 1, build: 2, ship: 3 };

export function atLeast(held: PersonLevel, required: PersonLevel): boolean {
  return RANK[held] >= RANK[required];
}

/** The policy schema's `hostTeam`: `'*'` or `@org/team` (GitHub has no nested slug path). */
const TEAM_RE = /^@([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9][A-Za-z0-9._-]*)$/;

export type ParsedTeam =
  | { kind: 'members' }
  | { kind: 'writers' }
  | { kind: 'team'; slug: string }
  | { kind: 'none'; why: TeamMiss };

/** Decision 60's selector: the people with write (or admin) on the control repository. */
export const WRITERS = 'writers';

/** Why a listed team grants nobody: another organisation, or a shape GitHub cannot name. */
export type TeamMiss = 'other-org' | 'bad-shape';

/**
 * One `levels.*` entry against the linked organisation. A team of another organisation, or a
 * multi-segment path the schema allows but GitHub cannot resolve, grants nobody (fail closed).
 * Organisation logins and team slugs compare case-insensitively, as on GitHub.
 */
export function parseHostTeam(entry: HostTeam, org: string): ParsedTeam {
  if (entry === '*') return { kind: 'members' };
  if (entry === WRITERS) return { kind: 'writers' };
  const m = TEAM_RE.exec(entry);
  if (!m?.[1] || !m[2]) return { kind: 'none', why: 'bad-shape' };
  if (m[1].toLowerCase() !== org.toLowerCase()) return { kind: 'none', why: 'other-org' };
  return { kind: 'team', slug: m[2].toLowerCase() };
}

/** The team slugs the levels name in `org`, for `Forge.teams(org, only)`. Sorted, unique. */
export function namedSlugs(levels: EffectiveLevels, org: string): string[] {
  const out = new Set<string>();
  for (const l of PERSON_LEVELS) {
    for (const e of levels[l]) {
      const p = parseHostTeam(e, org);
      if (p.kind === 'team') out.add(p.slug);
    }
  }
  return [...out].sort();
}

/** Whether the levels name `'*'` or a team of `org`: only then is the roster read. */
export function needsRoster(levels: EffectiveLevels, org: string): boolean {
  return PERSON_LEVELS.some((l) => levels[l].some((e) => ['members', 'team'].includes(parseHostTeam(e, org).kind)));
}

/** Whether the levels name `writers`: only then is the person's repository permission read. */
export function needsWriters(levels: EffectiveLevels): boolean {
  return PERSON_LEVELS.some((l) => levels[l].includes(WRITERS));
}

/** What a level is read from: the roster (null when none was read) and whether the person writes. */
export interface LevelFacts {
  roster: OrgRoster | null;
  writer: boolean;
}

/** Whether `forgeId` is in any entry of one level's list. */
function inList(forgeId: number, list: readonly HostTeam[], org: string, f: LevelFacts): boolean {
  // A person must also be a member of the organisation for `'*'` and teams: a roster whose team
  // lists someone the member list lacks is not trusted for that person (fail closed).
  const member = f.roster?.members.includes(forgeId) === true;
  for (const e of list) {
    const p = parseHostTeam(e, org);
    if (p.kind === 'writers' && f.writer) return true;
    if (p.kind === 'members' && member) return true;
    if (p.kind === 'team' && member) {
      const team = f.roster?.teams.find((t) => t.slug.toLowerCase() === p.slug);
      if (team?.memberIds.includes(forgeId)) return true;
    }
  }
  return false;
}

/**
 * The highest level `forgeId` holds, or null (a non-member). Levels do not inherit downward by
 * list: a Ship team member is Ship whatever the other lists say, and highest wins. `writers` is
 * the forge's own answer for the repository (an outside collaborator who writes is a writer).
 */
export function levelFromFacts(
  forgeId: number,
  levels: EffectiveLevels,
  org: string,
  f: LevelFacts,
): PersonLevel | null {
  if (!Number.isSafeInteger(forgeId) || forgeId <= 0) return null;
  for (const l of PERSON_LEVELS) {
    if (inList(forgeId, levels[l], org, f)) return l;
  }
  return null;
}

/** `levelFromFacts` from a roster alone (nobody is a writer). */
export function levelFromRoster(forgeId: number, levels: EffectiveLevels, roster: OrgRoster): PersonLevel | null {
  return levelFromFacts(forgeId, levels, roster.org, { roster, writer: false });
}

/**
 * The level each person action needs *(ours; F-005, plan 3.5, 3.6, (bv))*. Reads and asking are
 * Propose. Deciding what runs (accept, answer, retry, close, onboard) and stopping or restarting
 * runs is Build: stopping must never wait for a Ship holder, and resuming starts nothing that a
 * Build holder did not accept. `replay` is Ship (3.6). `raise` is not here: it is the agent's
 * MCP tool on its run token, never a person's action. A new catalogue action fails `tsc` here
 * until it has a row.
 */
export const ACTION_LEVELS = {
  request: 'propose',
  needsYou: 'propose',
  status: 'propose',
  config: 'propose',
  digest: 'propose',
  getStepInput: 'propose',
  accept: 'build',
  // GH-115 part 3: owner only in their handlers too (`not-owner`).
  adjust: 'build',
  cancel: 'build',
  answer: 'build',
  retry: 'build',
  close: 'build',
  onboard: 'build',
  takeover: 'build',
  kill: 'build',
  pause: 'build',
  resume: 'build',
  replay: 'ship',
  // Inbox reads.
  whoami: 'propose',
  history: 'propose',
} as const satisfies Record<PersonAction, PersonLevel>;

export function requiredLevel(action: PersonAction): PersonLevel {
  return ACTION_LEVELS[action];
}

/** The level an accountable person must still hold for the run's next step (identity 8). */
export const ACCOUNTABLE_LEVEL: PersonLevel = 'build';

/** How far a run's change may go for its accountable person's level (F-005). */
export function mergeReach(level: PersonLevel | null): 'merge-tiers' | 'pull-request' | 'none' {
  if (level === 'ship') return 'merge-tiers';
  if (level === 'build') return 'pull-request';
  return 'none';
}
