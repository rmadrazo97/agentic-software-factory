// `ServiceContext.people` (plan-v0.8 §5, 3.5; identity 8; inv-78). Reads the roster from the
// forge on every call: no cache, so a person removed from a team loses the level at the next
// action or step start. A forge error, an unapplied Policy or a forgotten person is never a level.

import type { EffectiveLevels } from '@asf/api';
import type { LevelReading, People } from '../launch-context.js';
import type { PersonAction } from './levels.js';
import { ACCOUNTABLE_LEVEL, atLeast, levelFromRoster, namedSlugs, requiredLevel } from './levels.js';
import type { ForgeTeams, PersonStore } from './types.js';

export interface PeopleDeps {
  forge: ForgeTeams;
  store: Pick<PersonStore, 'personId' | 'forgeIdOf'>;
  /** The linked organisation: the control repo's owner (DeployConfig holds one, inv-84). */
  org: string;
  /** `EffectivePolicy.levels` of the applied configuration; null when none is applied. */
  levels: () => EffectiveLevels | null;
  /**
   * v0.7's single-owner rule (api `EffectivePolicy.levels`: "absent: only the configured owner
   * acts"): the configured owner's forge ID when a configuration is applied whose Policy sets no
   * `levels`, else null. That owner then holds Ship and everyone else is a non-member; no team is
   * read. Absent: no such rule (every reading needs `levels`).
   */
  ownerOnly?: () => number | null;
  /** Fixed-text warnings only: never a forge ID, login or team name. */
  warn?: (event: 'people.forge-unreadable') => void;
}

export function createPeople(deps: PeopleDeps): People {
  async function levelOf(forgeId: number): Promise<LevelReading> {
    const levels = deps.levels();
    if (!levels) {
      const owner = deps.ownerOnly?.() ?? null;
      if (owner === null) return { kind: 'unreadable', why: 'policy' };
      return Number.isSafeInteger(forgeId) && forgeId > 0 && forgeId === owner
        ? { kind: 'level', level: 'ship' }
        : { kind: 'non-member' };
    }
    let roster: Awaited<ReturnType<ForgeTeams['teams']>>;
    try {
      roster = await deps.forge.teams(deps.org, namedSlugs(levels, deps.org));
    } catch {
      deps.warn?.('people.forge-unreadable');
      return { kind: 'unreadable', why: 'forge' };
    }
    // A roster for another organisation is not this one's (a misrouted adapter): unreadable.
    if (roster.org.toLowerCase() !== deps.org.toLowerCase()) return { kind: 'unreadable', why: 'forge' };
    const level = levelFromRoster(forgeId, levels, roster);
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
