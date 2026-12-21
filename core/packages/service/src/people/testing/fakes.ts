// Test doubles for `people/**`: a roster-backed `ForgePeople` (the seam's `Forge.teams` and, for
// decision 60, `Forge.permission`) and an in-memory `PersonStore`. Test code only.
import { randomUUID } from 'node:crypto';
import type { OrgRoster, Repo, RepoPermission } from '@asf/api';
import type { RepoAccess } from '@asf/seams';
import type { ForgePeople, PersonStore } from '../types.js';

export class FakeTeams implements Required<ForgePeople> {
  members = new Set<number>();
  readonly teamMap = new Map<string, Set<number>>();
  down = false;
  readonly calls: { org: string; only: string[] }[] = [];
  /** Decision 60: permissions on any repository by forge ID (unset: `none`). */
  readonly perms = new Map<number, RepoPermission>();
  permissionDown = false;
  readonly permissionCalls: { repo: Repo; userId: number }[] = [];
  /**
   * GitHub sign-in, plan item 6: full answers by `<owner>/<name>#<forge ID>` (lower case), which win
   * over `perms`: the roles `perms` cannot say (`triage`, `maintain`) and a public repository's
   * `{ permission: 'read', roleName: null }`.
   */
  readonly access = new Map<string, RepoAccess>();

  async permission(repo: Repo, userId: number): Promise<RepoAccess> {
    this.permissionCalls.push({ repo, userId });
    if (this.permissionDown) throw new Error('forge unavailable');
    const set = this.access.get(`${repo.owner.toLowerCase()}/${repo.name.toLowerCase()}#${userId}`);
    if (set) return { ...set };
    const permission = this.perms.get(userId) ?? 'none';
    return { permission, roleName: permission === 'none' ? null : permission };
  }

  constructor(readonly org: string) {}

  addTeam(slug: string, ...ids: number[]): this {
    const t = this.teamMap.get(slug) ?? new Set<number>();
    for (const id of ids) {
      t.add(id);
      this.members.add(id);
    }
    this.teamMap.set(slug, t);
    return this;
  }

  removeFromTeam(slug: string, id: number): void {
    this.teamMap.get(slug)?.delete(id);
  }

  async teams(org: string, only: readonly string[]): Promise<OrgRoster> {
    this.calls.push({ org, only: [...only] });
    if (this.down) throw new Error('forge unavailable');
    if (org.toLowerCase() !== this.org.toLowerCase()) throw new Error('not-found');
    return {
      org: this.org,
      members: [...this.members],
      teams: only.flatMap((slug) => {
        const t = this.teamMap.get(slug);
        return t ? [{ slug, memberIds: [...t] }] : [];
      }),
    };
  }
}

export class MemoryPersonStore implements PersonStore {
  readonly rows = new Map<string, number>();
  readonly log: { kind: 'person.created' | 'person.forgotten'; id: string }[] = [];

  async personId(forgeId: number): Promise<{ id: string; created: boolean }> {
    for (const [id, f] of this.rows) if (f === forgeId) return { id, created: false };
    const id = randomUUID();
    this.rows.set(id, forgeId);
    this.log.push({ kind: 'person.created', id });
    return { id, created: true };
  }

  async forgeIdOf(opaqueId: string): Promise<number | null> {
    return this.rows.get(opaqueId) ?? null;
  }

  async forgetPerson(opaqueId: string): Promise<boolean> {
    if (!this.rows.delete(opaqueId)) return false;
    this.log.push({ kind: 'person.forgotten', id: opaqueId });
    return true;
  }
}
