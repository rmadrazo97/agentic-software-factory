// GitHub sign-in F1: `whoami`'s `roles`. Switch off: nothing, and GitHub is never asked. Switch on:
// the verified person's role on the control repository and on each app they hold one on (cached
// reads), none left out, and an unreadable repository flagged and counted as none.
import type { GitHubRole, Repo } from '@asf/api';
import { describe, expect, it } from 'vitest';
import type { RoleForOptions, RoleReading } from './roles.js';
import { type WhoamiRolesDeps, whoamiRoles } from './whoami-roles.js';

const CONTROL: Repo = { owner: 'acme', name: 'control' };
const APPS = {
  web: { repo: { owner: 'acme', name: 'web' } },
  api: { repo: { owner: 'acme', name: 'api' } },
  docs: { repo: { owner: 'acme', name: 'docs' } },
};
type Answer = GitHubRole | null | 'unreadable' | 'throw';

function deps(on: boolean, answers: Record<string, Answer>) {
  const reads: { forgeId: number; repo: string; opts?: RoleForOptions }[] = [];
  const d: WhoamiRolesDeps = {
    rolesOn: () => on,
    reader: {
      async roleFor(forgeId, repo, opts): Promise<RoleReading> {
        reads.push({ forgeId, repo: repo.name, ...(opts ? { opts } : {}) });
        const a = answers[repo.name] ?? null;
        if (a === 'throw') throw new Error('down');
        if (a === 'unreadable') return { kind: 'unreadable' };
        return a === null ? { kind: 'none' } : { kind: 'role', role: a };
      },
    },
    apps: () => APPS,
    controlRepo: CONTROL,
  };
  return { d, reads };
}

describe('whoamiRoles', () => {
  it('switch off: no roles, and GitHub is never asked', async () => {
    const { d, reads } = deps(false, { control: 'admin', web: 'write' });
    expect(await whoamiRoles(d, 77)).toEqual({});
    expect(await whoamiRoles(d, null)).toEqual({});
    expect(reads).toEqual([]);
  });

  it('switch on, no verified person: holds nothing, and GitHub is never asked', async () => {
    const { d, reads } = deps(true, { control: 'admin' });
    expect(await whoamiRoles(d, null)).toEqual({ roles: { factory: null, apps: [] } });
    expect(reads).toEqual([]);
  });

  it('switch on: the control repository role and each app the person holds a role on, sorted; none left out', async () => {
    const { d, reads } = deps(true, { control: 'read', web: 'write', api: 'maintain', docs: null });
    expect(await whoamiRoles(d, 77)).toEqual({
      roles: {
        factory: 'read',
        apps: [
          { app: 'api', role: 'maintain' },
          { app: 'web', role: 'write' },
        ],
      },
    });
    // Reads for a view: the person's own forge ID, the 60 s cache allowed.
    expect(reads.map((r) => r.repo).sort()).toEqual(['api', 'control', 'docs', 'web']);
    expect(reads.every((r) => r.forgeId === 77 && r.opts?.cached === true)).toBe(true);
  });

  it('a stranger (no role anywhere) learns no app name', async () => {
    const { d } = deps(true, {});
    expect(await whoamiRoles(d, 99)).toEqual({ roles: { factory: null, apps: [] } });
  });

  it('fail closed: an unreadable or failing repository counts as none and is flagged', async () => {
    const { d } = deps(true, { control: 'unreadable', web: 'write', api: 'throw' });
    expect(await whoamiRoles(d, 77)).toEqual({
      roles: { factory: null, apps: [{ app: 'web', role: 'write' }], unreadable: true },
    });
  });

  it('no applied configuration: the control repository only', async () => {
    const { d } = deps(true, { control: 'admin' });
    expect(await whoamiRoles({ ...d, apps: () => null }, 77)).toEqual({ roles: { factory: 'admin', apps: [] } });
  });
});
