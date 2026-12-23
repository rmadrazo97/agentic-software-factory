// `ServiceContext.people` (plan-v0.8 §5, 3.5; identity 8; inv-78; decision 60). Reads the
// repository permission from the forge on every call: no cache, so a person whose write access is
// taken away loses the level at the next action or step start. A forge error or an unapplied
// configuration is never a level.
//
// Sign-in plan item 9 (decision github-signin §5.5): GitHub's repo roles replace `policy.levels`, so
// the levels read from host teams are gone. Only decision 60's built-in rule is left, for while
// `access.fromGitHub` is off: the configured owner Ship (no forge read), the control repository's
// writers Build, its readers Propose. SA-5 (§5.5, "read on a public repo gives nothing"): a reader
// counts only as a confirmed collaborator (`roleName` set, which for `read` means the collaborator
// check answered 204); GitHub's legacy `permission` alone answers `read` for any account on a public
// repository, so it never gives Propose by itself. With an old configuration that still sets the
// removed `levels`, nobody but the configured owner acts (`ownerOnly`); the owner is Ship whatever
// the old team lists said.

import { isRepoWriter, type Repo } from '@asf/api';
import type { LevelReading, People } from '../launch-context.js';
import type { PersonAction } from './levels.js';
import { ACCOUNTABLE_LEVEL, atLeast, requiredLevel } from './levels.js';
import type { ForgePeople, PersonStore } from './types.js';

export interface PeopleDeps {
  /** `permission` for decision 60's writers (absent: unreadable for anyone but the owner). */
  forge: Pick<ForgePeople, 'permission'>;
  store: Pick<PersonStore, 'personId' | 'forgeIdOf'>;
  /**
   * Decision 60: the configured owner's forge ID while a configuration is applied, else null (with
   * none applied nobody acts). That owner holds Ship (no forge read: stopping never waits on the
   * forge); repository writers of `writersRepo` hold Build, its confirmed collaborators who can read
   * it Propose (SA-5: never someone who reads it only because it is public), everyone else is a
   * non-member.
   */
  builtIn: () => number | null;
  /**
   * True while the applied configuration still sets the removed `policy.levels` (an old config,
   * loaded with `access.fromGitHub` off): the configured owner alone acts, everyone else is a
   * non-member; the owner is Ship whatever the old team lists said. Absent: false.
   */
  ownerOnly?: () => boolean;
  /** The repository whose writers hold Build: the control repository. Absent: nobody writes. */
  writersRepo?: Repo;
  /** Fixed-text warnings only: never a forge ID, login or team name. */
  warn?: (event: 'people.forge-unreadable') => void;
}

export function createPeople(deps: PeopleDeps): People {
  /** The person's access to the writers' repository; null when it cannot be read. */
  async function accessOf(forgeId: number) {
    const permission = deps.forge.permission;
    if (!deps.writersRepo || !permission) return null;
    try {
      return await permission.call(deps.forge, deps.writersRepo, forgeId);
    } catch {
      deps.warn?.('people.forge-unreadable');
      return null;
    }
  }

  async function levelOf(forgeId: number): Promise<LevelReading> {
    const owner = deps.builtIn();
    if (owner === null) return { kind: 'unreadable', why: 'policy' };
    if (!Number.isSafeInteger(forgeId) || forgeId <= 0) return { kind: 'non-member' };
    if (forgeId === owner) return { kind: 'level', level: 'ship' };
    if (deps.ownerOnly?.() === true) return { kind: 'non-member' };
    const a = await accessOf(forgeId);
    if (a === null) return { kind: 'unreadable', why: 'forge' };
    if (isRepoWriter(a.permission)) return { kind: 'level', level: 'build' };
    // SA-5: on a public repository GitHub answers `read` for any account. `roleName` is null unless
    // the forge confirmed a collaborator (for `read`, the collaborator check answered 204), so a
    // stranger is no member. A check that could not be made throws: unreadable, above.
    return a.permission === 'read' && a.roleName !== null
      ? { kind: 'level', level: 'propose' }
      : { kind: 'non-member' };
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
