// GitHub sign-in F1 (decision github-signin §5.5, §5.6): `whoami`'s `roles`, the caller's GitHub role
// on the control repository and on each app's repository, so the console and the CLI can show what
// a person may do before they try. A view only: every action still reads the role for itself.
//
// - Behind `access.fromGitHub`: with the switch off (the default) this adds nothing and the forge is
//   never asked, so `whoami` is what it was and the owner stays the only decider.
// - The person is the call's verified user (`caller.user`) only, never the door's token: a door
//   token alone, or a console nobody is signed in on, holds nothing here and reads nothing.
// - Only apps the person holds a role on are listed, so a signed-in stranger learns no app's name.
// - Fail closed: a repository GitHub could not answer for counts as none and sets `unreadable`.
// - Bounded: one call reads each repository once however many apps share it, at most
//   `WHOAMI_REPOS_MAX` of them, `WHOAMI_READS_AT_ONCE` at a time, through the 60 s cache the gates
//   share (§5.6). An unreadable answer is never cached, so when GitHub answers none of a batch the
//   rest are not asked. All of it takes at most `WHOAMI_WAIT_MS` (the console gives up at 10 s), and
//   calls at the same time share one read per person and repository. Whatever was not asked, or not
//   answered in time, is shown as unreadable, never as a role.
import type { ActionInput, ActionOutput, GitHubRole, Repo, WhoamiRoles } from '@asf/api';
import type { Caller, ServiceContext } from '../context.js';
import { roleReaderOf, rolesOn } from '../intake/decision-role.js';
import type { RoleReader, RoleReading } from './roles.js';
import { whoami } from './whoami.js';

/** The most repositories one `whoami` reads a role on, the control repository included. */
export const WHOAMI_REPOS_MAX = 100;
/** How many of those reads run at the same time. */
export const WHOAMI_READS_AT_ONCE = 10;
/** How long one `whoami` waits for all its role reads together. */
export const WHOAMI_WAIT_MS = 5_000;
/** `WhoamiRolesSchema`'s most `apps`. */
const WHOAMI_APPS_MAX = 200;

export interface WhoamiRolesDeps {
  /** The role reader (`intake/decision-role.ts` `roleReaderOf`: its cache is shared with the gates). */
  reader: Pick<RoleReader, 'roleFor'>;
  /** The applied configuration's apps and their repositories. */
  apps: Readonly<Record<string, { readonly repo: Repo }>>;
  /** The control repository (factory-wide actions). */
  controlRepo: Repo;
}

/** The `whoami` action: who the caller is and, while `access.fromGitHub` is on, their GitHub roles. */
export async function whoamiAction(
  ctx: Pick<ServiceContext, 'factory' | 'forge' | 'log' | 'config' | 'clock'>,
  input: ActionInput<'whoami'>,
  caller: Caller,
): Promise<ActionOutput<'whoami'>> {
  const config = ctx.factory.current();
  const view = whoami(config, input, caller, ctx.clock.now());
  if (!rolesOn(ctx)) return view;
  const deps = { reader: roleReaderOf(ctx), apps: config?.apps ?? {}, controlRepo: ctx.config.controlRepo };
  return { ...view, roles: await whoamiRoles(deps, caller.user?.id ?? null) };
}

/** The roles of the verified person `forgeId` (null: the call names none). Call only while the switch is on. */
export async function whoamiRoles(deps: WhoamiRolesDeps, forgeId: number | null): Promise<WhoamiRoles> {
  if (forgeId === null) return { factory: null, apps: [] };
  const apps = Object.entries(deps.apps).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const repos = new Map<string, Repo>();
  for (const repo of [deps.controlRepo, ...apps.map(([, a]) => a.repo)]) {
    if (!repos.has(repoKey(repo))) repos.set(repoKey(repo), repo);
  }

  const readings = new Map<string, RoleReading>();
  const asked = [...repos].slice(0, WHOAMI_REPOS_MAX);
  let late = false;
  const readAll = async (): Promise<void> => {
    for (let i = 0; i < asked.length && !late; i += WHOAMI_READS_AT_ONCE) {
      const batch = await Promise.all(
        asked.slice(i, i + WHOAMI_READS_AT_ONCE).map(async ([key, repo]) => {
          const r = await sharedRead(deps.reader, forgeId, repo);
          readings.set(key, r);
          return r;
        }),
      );
      if (batch.every((r) => r.kind === 'unreadable')) break;
    }
  };
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<void>((done) => {
    timer = setTimeout(done, WHOAMI_WAIT_MS);
  });
  await Promise.race([readAll(), limit]);
  late = true;
  clearTimeout(timer);

  let unreadable = false;
  const held = (repo: Repo): GitHubRole | null => {
    const r = readings.get(repoKey(repo));
    if (r?.kind === 'role') return r.role;
    if (r?.kind !== 'none') unreadable = true;
    return null;
  };
  const factory = held(deps.controlRepo);
  const rows: WhoamiRoles['apps'] = [];
  for (const [app, { repo }] of apps) {
    const role = held(repo);
    if (role !== null) rows.push({ app, role });
  }
  // The contract's most rows (`WhoamiRolesSchema`): apps past it are left out, and the answer says so.
  if (rows.length > WHOAMI_APPS_MAX) unreadable = true;
  return { factory, apps: rows.slice(0, WHOAMI_APPS_MAX), ...(unreadable ? { unreadable: true as const } : {}) };
}

/** GitHub names are case-insensitive (the role reader's cache key too). */
function repoKey(r: Repo): string {
  return `${r.owner}/${r.name}`.toLowerCase();
}

/** The reads in flight, per role reader; each key names the person and the repository. */
const inFlight = new WeakMap<object, Map<string, { at: number; reading: Promise<RoleReading> }>>();

/**
 * One cached role read, shared with a `whoami` of the same person that asked for the same repository
 * less than `WHOAMI_WAIT_MS` ago and has no answer yet (an older one hangs: ask again). Never rejects.
 */
function sharedRead(reader: WhoamiRolesDeps['reader'], forgeId: number, repo: Repo): Promise<RoleReading> {
  const reads = inFlight.get(reader) ?? new Map<string, { at: number; reading: Promise<RoleReading> }>();
  inFlight.set(reader, reads);
  const key = `${forgeId}#${repoKey(repo)}`;
  const at = performance.now();
  const running = reads.get(key);
  if (running && at - running.at < WHOAMI_WAIT_MS) return running.reading;
  const reading = reader
    .roleFor(forgeId, repo, { cached: true })
    .catch((): RoleReading => ({ kind: 'unreadable' }))
    .finally(() => {
      if (reads.get(key)?.reading === reading) reads.delete(key);
    });
  reads.set(key, { at, reading });
  return reading;
}
