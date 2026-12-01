// Test doubles for `people/**`: a roster-backed `ForgeTeams` (the proposed seam method, until
// `FakeForge` gains it at V8-0) and an in-memory `PersonStore`. Test code only.
import { randomUUID } from 'node:crypto';
import type { ForgeTeams, OrgRoster, PersonStore } from '../proposed-contract.js';

export class FakeTeams implements ForgeTeams {
  members = new Set<number>();
  readonly teamMap = new Map<string, Set<number>>();
  down = false;
  readonly calls: { org: string; only: string[] }[] = [];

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
