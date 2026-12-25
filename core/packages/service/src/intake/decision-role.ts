// GitHub sign-in, plan item 7 (decision github-signin §5.5, §5.6): the decision gates read the
// action-to-role table. With `access.fromGitHub` on, a decision (`accept`, `adjust`, `cancel`,
// `answer`, and the chat routes that stand for them) is the act of whoever holds the role the table
// names (`write`) on the repository of the item's app, read live from GitHub (`roleFor`, plan item 6),
// never cached. With the switch off (the default) nothing here is called: the gates keep the
// configured-owner check, the forge is never asked for a role, and the owner stays the only decider.
//
// - The person is a verified forge ID only: the CLI's user token (`caller.user`), the console's
//   verified user token, or the chat link book's account. Never the door's token (`caller.owner`).
// - Fail closed: no repository for the item, no role, a role below the need, or an unreadable
//   reading refuses. A refusal reuses the `not-owner` check with its own rule and fixed text; the
//   row carries `access` (PRD §4.5), written only while the switch is on.
// - Requester-coupled checks (`mayAccept`, `chatDecidable`, `retry`'s and MCP `answer`'s requester
//   rules) are left as they are: they still bound what a person other than the owner can decide.
// - Owner-only until the owner decides (review of #277, findings 1 and 2): an onboarding item (the
//   table's `onboard` row needs the control repo's role, not `write` on the new repo) and an item with
//   no requester (agent, tracker and gated items: a collaborator's accept would make them its
//   requester) stay the configured owner's alone. A run's steps read the accountable person's role
//   (plan item 9, `run/level.ts`); an onboarding run's app has no repository yet, so only the
//   owner's goes there too.
import {
  type AccessData,
  type Actor,
  type ApiErrorCode,
  type GitHubRole,
  ownerActor,
  type PeopleRefusal,
  type PersonLevel,
  personActor,
  type Repo,
  RepoSchema,
  type RoleAction,
  roleMeets,
  roleNeedFor,
  type WorkItem,
} from '@asf/api';
import type { ServiceContext } from '../context.js';
import { levelOfRole } from '../people/role-gate.js';
import { refusalActor } from '../people/role-refusal.js';
import { createRoleReader, type RoleReader } from '../people/roles.js';

/** Whether `access.fromGitHub` is on in the applied configuration. No applied configuration: off. */
export function rolesOn(ctx: Pick<ServiceContext, 'factory'>): boolean {
  return ctx.factory.current()?.policy.access?.fromGitHub === true;
}

const byForge = new WeakMap<object, RoleReader>();

/**
 * The service's role reader (one per `ctx.forge`). Its switch is always on: every gate asks
 * `rolesOn` first, so with `access.fromGitHub` off it is never called.
 */
export function roleReaderOf(ctx: Pick<ServiceContext, 'forge' | 'log'>): RoleReader {
  let r = byForge.get(ctx.forge);
  if (r === undefined) {
    r = createRoleReader({
      forge: ctx.forge,
      enabled: () => true,
      warn: (event) => ctx.log.warn(event),
    });
    byForge.set(ctx.forge, r);
  }
  return r;
}

/** A role refusal: the `not-owner` check (as the levels' refusals at accept), its own rule and text. */
export interface RoleRefusal {
  check: 'not-owner';
  code: ApiErrorCode;
  rule: 'role-none' | 'role-too-low' | 'role-unreadable' | 'role-no-repo' | 'role-owner-only';
  message: string;
}

export const ROLE_REFUSALS = {
  none: {
    check: 'not-owner',
    code: 'refused',
    rule: 'role-none',
    message: "you hold no role on this app's GitHub repository",
  },
  tooLow: {
    check: 'not-owner',
    code: 'refused',
    rule: 'role-too-low',
    message: "your role on this app's GitHub repository does not allow this decision",
  },
  unreadable: {
    check: 'not-owner',
    code: 'refused',
    rule: 'role-unreadable',
    message: 'GitHub roles could not be read; nothing was done',
  },
  ownerOnly: {
    check: 'not-owner',
    code: 'refused',
    rule: 'role-owner-only',
    message: 'only the factory owner may decide this item for now; nothing was done',
  },
  noRepo: {
    check: 'not-owner',
    code: 'refused',
    rule: 'role-no-repo',
    message: "the item's app has no repository to read a role on; nothing was done",
  },
} as const satisfies Record<string, RoleRefusal>;

/** The outcome of one decision's role read. `access` is the row's (PRD §4.5). */
export type DecisionRoleResult =
  | { ok: true; role: GitHubRole; access: AccessData }
  | { ok: false; refusal: RoleRefusal; access: AccessData };

/** The repository an item's decision is judged on: its app's, or for an onboarding item the new repo. */
export function decisionRepo(ctx: Pick<ServiceContext, 'factory'>, item: DecisionRoleItem): Repo | null {
  const config = ctx.factory.current();
  if (config && Object.hasOwn(config.apps, item.app)) return config.apps[item.app]?.repo ?? null;
  if (item.route !== 'onboard' || !item.onboardRepo) return null;
  const r = RepoSchema.safeParse(item.onboardRepo);
  return r.success ? r.data : null;
}

/** The item fields a decision's role read needs. */
export type DecisionRoleItem = Pick<WorkItem, 'app' | 'route' | 'requesterId'> & {
  onboardRepo?: Repo | null | undefined;
};

/**
 * Reads `forgeId`'s role live on the item's repository and checks it against the table's need for
 * `action`. Call only while `rolesOn(ctx)`. A decision action's need is the app's `write`.
 * `cached`: a read that only shows what the decision would say (the review card, RV-6) may reuse an
 * answer at most 60 s old; a decision never passes it.
 */
export async function decisionRole(
  ctx: Pick<ServiceContext, 'config' | 'factory' | 'forge' | 'log'>,
  action: RoleAction,
  forgeId: number,
  item: DecisionRoleItem,
  opts: { cached?: boolean } = {},
): Promise<DecisionRoleResult> {
  const access = (role: AccessData['role']): AccessData => ({
    scope: 'app',
    app: item.app,
    role,
    level: null,
    source: 'repo-role',
  });
  if (forgeId !== ctx.config.owner.id && (item.route === 'onboard' || item.requesterId === null)) {
    return { ok: false, refusal: ROLE_REFUSALS.ownerOnly, access: access(null) };
  }
  const repo = decisionRepo(ctx, item);
  if (repo === null) return { ok: false, refusal: ROLE_REFUSALS.noRepo, access: access(null) };
  const reader = roleReaderOf(ctx);
  const reading =
    opts.cached === true ? await reader.roleFor(forgeId, repo, { cached: true }) : await reader.roleFor(forgeId, repo);
  if (reading.kind === 'unreadable' || reading.kind === 'off') {
    return { ok: false, refusal: ROLE_REFUSALS.unreadable, access: access(null) };
  }
  if (reading.kind === 'none') return { ok: false, refusal: ROLE_REFUSALS.none, access: access('none') };
  if (!roleMeets(roleNeedFor(action), { appRole: reading.role })) {
    return { ok: false, refusal: ROLE_REFUSALS.tooLow, access: access(reading.role) };
  }
  return { ok: true, role: reading.role, access: access(reading.role) };
}

/** What a person may do on one app: their role there and the level it stands for, or why nothing. */
export type AppStanding = { ok: true; role: GitHubRole; level: PersonLevel } | { ok: false; why: PeopleRefusal };

/**
 * Switch-on gap SW-3: the readers that asked decision 60's level (the tracker gate, a standing rule's
 * requester, an accepter at auto-merge, an issue's answers) ask this while `rolesOn(ctx)`. It reads
 * `forgeId`'s role live on `app`'s own repository, never the control repository's, and checks it
 * against the table's need for `action`. `level` is `levelOfRole`'s. An app outside the configuration
 * has no repository, so nobody stands there; an unreadable role is `level-unreadable`.
 *
 * It does not say who may accept an item: `decisionRole` does (an item with no requester is the owner's).
 */
export async function standingOnApp(
  ctx: Pick<ServiceContext, 'config' | 'factory' | 'forge' | 'log'>,
  action: RoleAction,
  forgeId: number,
  app: string,
): Promise<AppStanding> {
  const apps = ctx.factory.current()?.apps ?? {};
  const repo = Object.hasOwn(apps, app) ? apps[app]?.repo : undefined;
  if (repo === undefined) return { ok: false, why: 'not-a-member' };
  const r = await roleReaderOf(ctx).roleFor(forgeId, repo);
  if (r.kind === 'none') return { ok: false, why: 'not-a-member' };
  if (r.kind !== 'role') return { ok: false, why: 'level-unreadable' };
  if (!roleMeets(roleNeedFor(action), { appRole: r.role })) return { ok: false, why: 'level-too-low' };
  return { ok: true, role: r.role, level: levelOfRole(forgeId, ctx.config.owner.id, r.role) };
}

/**
 * The run-log actor of a verified person whose role passed: the configured owner keeps
 * `owner:<id>@<door>` (today's rows); anyone else is their opaque ID at the door. Never called for a
 * refused person, so a stranger is never given an opaque ID (inv-78).
 */
export async function roleActor(
  ctx: Pick<ServiceContext, 'config' | 'store'>,
  forgeId: number,
  door: Parameters<typeof ownerActor>[1],
): Promise<Actor> {
  if (forgeId === ctx.config.owner.id) return ownerActor(forgeId, door);
  return personActor((await ctx.store.personId(forgeId)).id, door);
}

/**
 * A refused person's row actor: the configured owner's own, otherwise the service's (no opaque ID
 * minted, inv-78). With `access.fromGitHub` on, a person who already has an opaque ID is named by it
 * (spec SA/RV SA-7, gap 3); with it off, nothing changes.
 */
export async function refusedActor(
  ctx: Pick<ServiceContext, 'config' | 'factory' | 'store'>,
  forgeId: number | null,
  door: Parameters<typeof ownerActor>[1],
): Promise<Actor> {
  if (rolesOn(ctx)) return refusalActor(ctx, forgeId, door);
  return forgeId !== null && forgeId === ctx.config.owner.id ? ownerActor(forgeId, door) : 'service';
}
