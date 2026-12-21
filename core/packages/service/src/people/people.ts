// `ServiceContext.people` (plan-v0.8 §5, 3.5; identity 8; inv-78; decision 60). Reads the roster
// and the repository permission from the forge on every call: no cache, so a person removed from a
// team, or whose write access is taken away, loses the level at the next action or step start. A
// forge error, an unapplied Policy or a forgotten person is never a level.

import { type EffectiveLevels, isRepoWriter, type OrgRoster, type PersonLevel, type Repo } from '@asf/api';
import type { LevelReading, People } from '../launch-context.js';
import type { PersonAction } from './levels.js';
import {
  ACCOUNTABLE_LEVEL,
  atLeast,
  levelFromFacts,
  namedSlugs,
  needsRoster,
  needsWriters,
  requiredLevel,
} from './levels.js';
import type { ForgePeople, PersonStore } from './types.js';

export interface PeopleDeps {
  /** `teams` always; `permission` for `writers` and decision 60's default (absent: unreadable). */
  forge: ForgePeople;
  store: Pick<PersonStore, 'personId' | 'forgeIdOf'>;
  /** The linked organisation: the control repo's owner (DeployConfig holds one, inv-84). */
  org: string;
  /** `EffectivePolicy.levels` of the applied configuration; null when none is applied or it sets none. */
  levels: () => EffectiveLevels | null;
  /**
   * Decision 60 (the built-in default; was v0.7's single-owner rule): the configured owner's forge
   * ID when a configuration is applied whose Policy sets no `levels`, else null. That owner then
   * holds Ship (no forge read: stopping never waits on the forge); repository writers of
   * `writersRepo` hold Build, anyone else who can read it Propose, everyone else is a non-member.
   * Absent: no default (every reading needs `levels`).
   */
  builtIn?: () => number | null;
  /** The repository whose writers `writers` names: the control repository. Absent: nobody writes. */
  writersRepo?: Repo;
  /** Fixed-text warnings only: never a forge ID, login or team name. */
  warn?: (event: 'people.forge-unreadable') => void;
}

export function createPeople(deps: PeopleDeps): People {
  /** The person's permission on the writers' repository; null when it cannot be read. */
  async function permissionOf(forgeId: number) {
    const permission = deps.forge.permission;
    if (!deps.writersRepo || !permission) return null;
    try {
      return (await permission.call(deps.forge, deps.writersRepo, forgeId)).permission;
    } catch {
      deps.warn?.('people.forge-unreadable');
      return null;
    }
  }

  async function builtInLevel(forgeId: number, owner: number): Promise<LevelReading> {
    if (!Number.isSafeInteger(forgeId) || forgeId <= 0) return { kind: 'non-member' };
    if (forgeId === owner) return { kind: 'level', level: 'ship' };
    const p = await permissionOf(forgeId);
    if (p === null) return { kind: 'unreadable', why: 'forge' };
    if (isRepoWriter(p)) return { kind: 'level', level: 'build' };
    return p === 'read' ? { kind: 'level', level: 'propose' } : { kind: 'non-member' };
  }

  async function levelOf(forgeId: number): Promise<LevelReading> {
    const levels = deps.levels();
    if (!levels) {
      const owner = deps.builtIn?.() ?? null;
      if (owner === null) return { kind: 'unreadable', why: 'policy' };
      return builtInLevel(forgeId, owner);
    }
    let roster: OrgRoster | null = null;
    if (needsRoster(levels, deps.org)) {
      try {
        roster = await deps.forge.teams(deps.org, namedSlugs(levels, deps.org));
      } catch {
        deps.warn?.('people.forge-unreadable');
        return { kind: 'unreadable', why: 'forge' };
      }
      // A roster for another organisation is not this one's (a misrouted adapter): unreadable.
      if (roster.org.toLowerCase() !== deps.org.toLowerCase()) return { kind: 'unreadable', why: 'forge' };
    }
    let writer = false;
    if (needsWriters(levels) && Number.isSafeInteger(forgeId) && forgeId > 0) {
      const p = await permissionOf(forgeId);
      if (p === null) return { kind: 'unreadable', why: 'forge' };
      writer = isRepoWriter(p);
    }
    const level: PersonLevel | null = levelFromFacts(forgeId, levels, deps.org, { roster, writer });
    return level ? { kind: 'level', level } : { kind: 'non-member' };
  }

  return {
    levelOf,

    async authorize(forgeId: number, action: PersonAction) {
      const r = await levelOf(forgeId);
      if (r.kind === 'unreadable') return { ok: false, rule: 'level-unreadable' } as const;
      if (r.kind === 'non-member') return { ok: false, rule: 'not-a-member' } as const;
      if (!atLeast(r.level, requiredLevel(action))) return { ok: false, rule: 'level-too-low' } as const;
      // Only now: a refused stranger never gets a person_ids row.
      const { id } = await deps.store.personId(forgeId);
      return { ok: true, person: { opaqueId: id, level: r.level } } as const;
    },

    async stepStart(accountable: string) {
      const forgeId = await deps.store.forgeIdOf(accountable);
      if (forgeId === null) return { go: false, why: 'not-a-member' } as const;
      const r = await levelOf(forgeId);
      if (r.kind === 'unreadable') return { go: false, why: 'level-unreadable' } as const;
      if (r.kind === 'non-member') return { go: false, why: 'not-a-member' } as const;
      if (!atLeast(r.level, ACCOUNTABLE_LEVEL)) return { go: false, why: 'level-too-low' } as const;
      return { go: true, level: r.level } as const;
    },
  };
}
