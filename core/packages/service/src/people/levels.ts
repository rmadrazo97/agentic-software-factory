// Levels from host teams (plan-v0.8 3.5; F-005; inv-78). Pure: the roster and the effective
// levels go in, a level or "non-member" comes out. Missing data is never a level.
import type { ActionName, EffectiveLevels, OrgRoster, PersonLevel } from '@asf/api';
import { PERSON_LEVELS } from '@asf/api';

/** `'*'` (linked organisation members) or `@org/team`, as the Policy schema's `hostTeam`. */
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

export type ParsedTeam = { kind: 'members' } | { kind: 'team'; slug: string } | { kind: 'none'; why: TeamMiss };
/** Why a listed team grants nobody: another organisation, or a shape GitHub cannot name. */
export type TeamMiss = 'other-org' | 'bad-shape';

/**
 * One `levels.*` entry against the linked organisation. A team of another organisation, or a
 * multi-segment path the schema allows but GitHub cannot resolve, grants nobody (fail closed).
 * Organisation logins and team slugs compare case-insensitively, as on GitHub.
 */
export function parseHostTeam(entry: HostTeam, org: string): ParsedTeam {
  if (entry === '*') return { kind: 'members' };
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

/** Whether `forgeId` is in any entry of one level's list. */
function inList(forgeId: number, list: readonly HostTeam[], roster: OrgRoster): boolean {
  for (const e of list) {
    const p = parseHostTeam(e, roster.org);
    if (p.kind === 'members' && roster.members.includes(forgeId)) return true;
    if (p.kind === 'team') {
      const team = roster.teams.find((t) => t.slug.toLowerCase() === p.slug);
      if (team?.memberIds.includes(forgeId)) return true;
    }
  }
  return false;
}

/**
 * The highest level `forgeId` holds, or null (a non-member). A person must also be a member of
 * the organisation: a roster whose team lists someone the member list lacks is not trusted for
 * that person (fail closed). Levels do not inherit downward by list: a Ship team member is Ship
 * whatever the other lists say, and highest wins.
 */
export function levelFromRoster(forgeId: number, levels: EffectiveLevels, roster: OrgRoster): PersonLevel | null {
  if (!Number.isSafeInteger(forgeId) || forgeId <= 0) return null;
  if (!roster.members.includes(forgeId)) return null;
  for (const l of PERSON_LEVELS) {
    if (inList(forgeId, levels[l], roster)) return l;
  }
  return null;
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
  answer: 'build',
  retry: 'build',
  close: 'build',
  onboard: 'build',
  takeover: 'build',
  kill: 'build',
  pause: 'build',
  resume: 'build',
  replay: 'ship',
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
