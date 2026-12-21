// GitHub sign-in, plan item 6 (decision github-signin §5.5, §5.6): a person's GitHub role on one
// repository. GitHub is the only access list: the role is GitHub's own (`Forge.permission`'s
// `roleName`, plan item 5), on the app's repository for app actions and on the control repository
// for factory-wide ones. The gates that ask (plan items 7 and 8) choose the repository.
//
// - A change (a decision, run control, a request) reads the role from GitHub at that moment, with no
//   cache: remove someone on GitHub and their next action is refused. This is the default.
// - A read may use a cache of at most 60 s per person and repository (`{ cached: true }`). A live
//   reading refreshes the cache, so a removal a change has seen is seen by reads at once.
// - Fail closed: a forge error, a forge with no `permission`, or an answer off its shape is
//   `unreadable`, never a role, and is never cached. An expired entry is never served when GitHub is
//   down. Known gap: the GitHub adapter's collaborator check still answers "not a collaborator" on
//   any error, so that failure reads as `none` (still refused, but cached for reads up to 60 s)
//   until the adapter throws on anything but 404 (left open by plan item 8: that change would also
//   reach the levels' `permission` read while the switch is off).
// - Only `roleName` counts, never the legacy `permission` (a public repository answers `read` for any
//   account; `roleName` is `read` only for a confirmed collaborator, spike §1).
//
// Behind `access.fromGitHub`: with the switch off (the default) every reading is `off` and the forge
// is never called, so the owner stays the only decider and nothing changes. Read by the decision
// gates (plan item 7, `intake/decision-role.ts`) and the run-control and read gates (item 8, `role-gate.ts`).
import { GITHUB_ROLES, type GitHubRole, type Repo } from '@asf/api';
import type { ForgePeople } from './types.js';

/** How long a role read for a read may be reused (§5.6: at most 60 s). */
export const ROLE_CACHE_MS = 60_000;
/** At most this many person × repository entries are kept; the oldest go first. */
export const ROLE_CACHE_MAX = 10_000;

/**
 * A role reading:
 * - `role`: the person holds `role` on the repository now (or, for a cached read, within 60 s).
 * - `none`: no role (not a collaborator, or a public repository read by anyone).
 * - `unreadable`: the forge could not answer; refuse.
 * - `off`: `access.fromGitHub` is off; roles decide nothing.
 */
export type RoleReading =
  | { kind: 'role'; role: GitHubRole }
  | { kind: 'none' }
  | { kind: 'unreadable' }
  | { kind: 'off' };

export interface RoleForOptions {
  /** A read: an answer at most `ROLE_CACHE_MS` old may be reused. Absent or false: live (a change). */
  cached?: boolean;
}

export interface RoleReader {
  /** The role `forgeId` holds on `repo`: live by default, from the 60 s cache with `{ cached: true }`. */
  roleFor(forgeId: number, repo: Repo, opts?: RoleForOptions): Promise<RoleReading>;
  /**
   * Drops cached answers: all of them, one person's, one repository's, or one pair's. For a role
   * change seen early (a webhook, plan "later"); nothing depends on it being called.
   */
  invalidate(which?: { forgeId?: number; repo?: Repo }): void;
}

export interface RoleReaderDeps {
  /** `Forge.permission` (plan item 5). Absent: every reading is `unreadable`. */
  forge: Pick<ForgePeople, 'permission'>;
  /** `access.fromGitHub` of the applied configuration, read on every call. */
  enabled: () => boolean;
  /** Milliseconds since the epoch (tests). Default `Date.now`. */
  now?: () => number;
  /** Fixed-text warnings only: never a forge ID, login or repository. */
  warn?: (event: 'people.forge-unreadable') => void;
}

type Held = { kind: 'role'; role: GitHubRole } | { kind: 'none' };
interface Entry {
  /** When the forge read that produced it started. */
  at: number;
  reading: Held;
}

const ROLES: ReadonlySet<string> = new Set(GITHUB_ROLES);

function repoKey(repo: Repo): string {
  return `${repo.owner.toLowerCase()}/${repo.name.toLowerCase()}`;
}

export function createRoleReader(deps: RoleReaderDeps): RoleReader {
  const now = deps.now ?? (() => Date.now());
  const cache = new Map<string, Entry>();

  function store(key: string, entry: Entry): void {
    const old = cache.get(key);
    // A slower read that started earlier never replaces a newer answer.
    if (old && old.at > entry.at) return;
    cache.delete(key);
    cache.set(key, entry);
    while (cache.size > ROLE_CACHE_MAX) {
      const oldest = cache.keys().next();
      if (oldest.done) break;
      cache.delete(oldest.value);
    }
  }

  async function read(forgeId: number, repo: Repo): Promise<Held | { kind: 'unreadable' }> {
    const permission = deps.forge.permission;
    const unreadable = (): { kind: 'unreadable' } => {
      deps.warn?.('people.forge-unreadable');
      return { kind: 'unreadable' };
    };
    if (!permission) return unreadable();
    try {
      const { roleName } = await permission.call(deps.forge, repo, forgeId);
      if (roleName === null) return { kind: 'none' };
      if (typeof roleName === 'string' && ROLES.has(roleName)) return { kind: 'role', role: roleName };
      return unreadable();
    } catch {
      return unreadable();
    }
  }

  return {
    async roleFor(forgeId, repo, opts) {
      if (!deps.enabled()) return { kind: 'off' };
      if (!Number.isSafeInteger(forgeId) || forgeId <= 0) return { kind: 'none' };
      const key = `${repoKey(repo)}#${forgeId}`;
      const started = now();
      if (opts?.cached === true) {
        const hit = cache.get(key);
        if (hit) {
          const age = started - hit.at;
          if (age >= 0 && age < ROLE_CACHE_MS) return hit.reading;
          cache.delete(key);
        }
      }
      const reading = await read(forgeId, repo);
      if (reading.kind === 'unreadable') {
        // A failed live read drops what a read would otherwise reuse: fail closed for both.
        const old = cache.get(key);
        if (old && old.at <= started) cache.delete(key);
        return reading;
      }
      store(key, { at: started, reading });
      return reading;
    },

    invalidate(which) {
      if (!which || (which.forgeId === undefined && which.repo === undefined)) {
        cache.clear();
        return;
      }
      const r = which.repo ? `${repoKey(which.repo)}#` : null;
      const p = which.forgeId !== undefined ? `#${which.forgeId}` : null;
      for (const key of [...cache.keys()]) {
        if (r !== null && !key.startsWith(r)) continue;
        if (p !== null && !key.endsWith(p)) continue;
        cache.delete(key);
      }
    },
  };
}
