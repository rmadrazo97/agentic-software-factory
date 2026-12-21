// GitHub sign-in F1 (decision github-signin §5.5, §5.6): `whoami`'s `roles`, the caller's GitHub role
// on the control repository and on each app's repository, so the console and the CLI can show what
// a person may do before they try. A view only: every action still reads the role for itself.
//
// - Behind `access.fromGitHub`: with the switch off (the default) this answers nothing and the forge
//   is never asked, so `whoami` is what it was and the owner stays the only decider.
// - The person is the call's verified user (`caller.user`) only, never the door's token: a door
//   token alone holds nothing here.
// - Reads use the 60 s cache (§5.6), in parallel. Fail closed: a repository GitHub could not answer
//   for counts as none and sets `unreadable`.
// - Only apps the person holds a role on are listed, so a signed-in stranger learns no app's name.
import type { GitHubRole, Repo, WhoamiRoles } from '@asf/api';
import type { ServiceContext } from '../context.js';
import { roleReaderOf, rolesOn } from '../intake/decision-role.js';
import type { RoleReader, RoleReading } from './roles.js';

export interface WhoamiRolesDeps {
  /** `access.fromGitHub` of the applied configuration. */
  rolesOn: () => boolean;
  /** The role reader (`intake/decision-role.ts` `roleReaderOf`: its cache is shared with the gates). */
  reader: Pick<RoleReader, 'roleFor'>;
  /** The applied configuration's apps and their repositories; null with none applied. */
  apps: () => Readonly<Record<string, { readonly repo: Repo }>> | null;
  /** The control repository (factory-wide actions). */
  controlRepo: Repo;
}

/** The service's deps: the applied switch and apps, the shared role reader, the control repository. */
export function whoamiRolesDeps(ctx: Pick<ServiceContext, 'factory' | 'forge' | 'log' | 'config'>): WhoamiRolesDeps {
  return {
    rolesOn: () => rolesOn(ctx),
    reader: roleReaderOf(ctx),
    apps: () => ctx.factory.current()?.apps ?? null,
    controlRepo: ctx.config.controlRepo,
  };
}

/** `whoami`'s `roles` for the verified person `forgeId` (null: none on the call). Absent while the switch is off. */
export async function whoamiRoles(deps: WhoamiRolesDeps, forgeId: number | null): Promise<{ roles?: WhoamiRoles }> {
  if (!deps.rolesOn()) return {};
  if (forgeId === null) return { roles: { factory: null, apps: [] } };
  const apps = Object.entries(deps.apps() ?? {});
  const read = (repo: Repo): Promise<RoleReading> =>
    deps.reader.roleFor(forgeId, repo, { cached: true }).catch((): RoleReading => ({ kind: 'unreadable' }));
  const [factory, ...perApp] = await Promise.all([read(deps.controlRepo), ...apps.map(([, { repo }]) => read(repo))]);
  let unreadable = factory?.kind === 'unreadable';
  const rows: WhoamiRoles['apps'] = [];
  apps.forEach(([app], i) => {
    const r = perApp[i];
    if (r?.kind === 'unreadable') unreadable = true;
    const role = held(r);
    if (role !== null) rows.push({ app, role });
  });
  rows.sort((a, b) => (a.app < b.app ? -1 : a.app > b.app ? 1 : 0));
  return {
    roles: { factory: held(factory), apps: rows.slice(0, 200), ...(unreadable ? { unreadable: true as const } : {}) },
  };
}

function held(r: RoleReading | undefined): GitHubRole | null {
  return r?.kind === 'role' ? r.role : null;
}
