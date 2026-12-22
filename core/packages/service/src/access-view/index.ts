// The Security & access screen (api `access-view.ts`, spec SA/RV §5.1): who can do what, read live
// from GitHub, view only. Three reads, bound always, on the `cli` and `console` doors:
// - `accessPeople`: the apps the caller holds a role on (the control repository included), the
//   people on them and GitHub's role per app (`Forge.collaborators`).
// - `accessChecks`: the sign-in App, the review App and the remote MCP door. Codes and public IDs.
// - `accessDecisions`: recent decisions and refusals by person, from the run log (`recentLog`).
//
// Who sees what:
// - The role gate (`people/role-gate.ts`) has already checked the control repository's `read` (with
//   the switch on, for a verified person). `accessPeople` and `accessDecisions` cut their own rows per
//   app here, so they can count what they leave out (`hiddenApps`, `hidden`): a person sees an app
//   only while they hold `read` or more on its repository (the role reader's 60 s cache). Inside
//   these handlers the configured owner, or the CLI's door token (the owner's credential), sees
//   every app with no further role read. The gate before them still reads the owner's role on the
//   control repository like anyone's (cached 60 s): when GitHub does not answer that read, the call
//   is refused `role-unreadable` before it gets here, so the console draws its "GitHub not
//   answering" state from that refusal (the `unreadable` state and `since` below then reach the CLI
//   only).
// - With `access.fromGitHub` on, a console call with no signed-in person is refused
//   (`sign-in-again`), all three reads: the console's token is no person's credential.
// - With the switch off nothing here calls the forge: `accessPeople` answers the owner only and
//   `accessDecisions` the owner's rows (role `owner`). `accessChecks` is the same in both states.
//
// Reads from GitHub:
// - Collaborators per repository: cached 60 s, single-flight. A repository GitHub does not answer
//   for is `unreadable`; its last good list (kept in memory, at most 24 hours) still names its
//   people, with no role there, so the screen prints "not known" per cell.
// - Logins in `accessDecisions` are resolved when served (actor → opaque ID → forge ID → login, from
//   the lists of repositories the caller sees, and the owner from the config), never stored. A person
//   none of those lists names is `login: null`.
// - `github` is `not-answering` from the first failed role or collaborator read until one succeeds.
//
// Never served: e-mail, avatar URL, team names, pending invitations, a token, a secret, a path.
// The log gets fixed codes and counts only: never a login, a forge ID or a repository.
import {
  ACCESS_LIMITS,
  type AccessApp,
  type AccessChecksInput,
  type AccessChecksOutput,
  type AccessDecisionRow,
  AccessDecisionRowSchema,
  type AccessDecisionsInput,
  type AccessDecisionsOutput,
  type AccessMcpPublic,
  type AccessPeopleInput,
  type AccessPeopleOutput,
  type AccessPerson,
  type AccessRefusedAction,
  ApiError,
  ForgeLoginSchema,
  forgeIdOfActor,
  GITHUB_ROLES,
  type GitHubRole,
  LOOPBACK_CALLBACK_USES,
  LOOPBACK_CALLBACKS,
  opaqueIdOfActor,
  type Repo,
  type RunLogEntry,
  roleAtLeast,
  type StoreQueries,
  type VerifiedUser,
} from '@asf/api';
import type { Collaborators } from '@asf/seams';
import type { Caller, ServiceLogger } from '../context.js';
import type { RoleReader } from '../people/roles.js';
import { createDeviceFlowProbe, type DeviceFlowReading, type FetchLike } from './probe.js';
import { DECISION_EVENTS, doorOfActor, meaningOf, type RowMeaning } from './verbs.js';

/** How long a repository's collaborator list is reused (spec §5.1: 60 s). */
export const PEOPLE_CACHE_MS = 60_000;
/** How long a repository's last good list still names its people while GitHub does not answer. */
export const LAST_GOOD_MS = 24 * 60 * 60_000;
/** How many log rows `accessDecisions` reads (the store's own cap), newest first. */
export const DECISIONS_READ = 1000;
/** `accessDecisions`' default `limit`. */
export const DECISIONS_DEFAULT = 50;

export interface AccessViewDeps {
  /** The configured owner (`service.yaml` / `host.yaml`). */
  owner: { login: string; id: number };
  /** The control repository (the factory-wide reads). */
  controlRepo: Repo;
  /** The applied configuration's apps and their repositories; null with none applied. */
  apps: () => Readonly<Record<string, { readonly repo: Repo }>> | null;
  /** `access.fromGitHub` of the applied configuration, read on every call. */
  rolesOn: () => boolean;
  /** The service's role reader (`roleReaderOf`), its 60 s cache shared with the gates. */
  roles: Pick<RoleReader, 'roleFor'>;
  /** `Forge.collaborators` (SA-3). Absent: every repository is `unreadable` (fail closed). */
  forge: { collaborators?(r: Repo): Promise<Collaborators> };
  store: Pick<StoreQueries, 'recentLog' | 'getWorkItems' | 'forgeIdOf'>;
  /** The sign-in App, as the host config holds it (public facts only). */
  identityApp?: { clientId: string; kind: 'github-app' | 'oauth-app'; slug?: string | undefined } | undefined;
  /** The review App (H-1), as the host config holds it. */
  reviewApp?: { clientId: string; slug?: string | undefined } | undefined;
  /** The remote MCP door (`mcp.public`), once the service runs its listener; absent: `null`. */
  mcpPublic?: () => AccessMcpPublic | null;
  /** The device-code request (tests pass a fake). Default: the global `fetch`. */
  fetch?: FetchLike;
  /** Milliseconds since the epoch (tests). Default `Date.now`. */
  now?: () => number;
  log: ServiceLogger;
}

export interface AccessView {
  people(input: AccessPeopleInput, caller: Caller, user: VerifiedUser | null): Promise<AccessPeopleOutput>;
  checks(input: AccessChecksInput, caller: Caller, user: VerifiedUser | null): Promise<AccessChecksOutput>;
  decisions(input: AccessDecisionsInput, caller: Caller, user: VerifiedUser | null): Promise<AccessDecisionsOutput>;
}

/** One repository the screen may show: the control repository (`app` null) or an app's. */
interface Shown {
  app: string | null;
  repo: Repo;
}

/** One collaborator list as read. */
interface List {
  at: number;
  people: { id: number; login: string; role: GitHubRole }[];
  more: boolean;
}

type ListReading = { state: 'ok'; list: List } | { state: 'unreadable'; last: List | null };

/** Who is looking: everything (the owner), or a person whose roles decide per app. */
type Viewer = { kind: 'owner' } | { kind: 'person'; id: number };

/** Which repositories a viewer sees, and whether rows of an app outside the configuration show. */
interface Seen {
  shown: Shown[];
  hiddenApps: number;
  /** Apps (by name) the viewer reads. */
  apps: ReadonlySet<string>;
  /** An app outside the configuration (an onboarding, a removed app): only the full view shows it. */
  unconfigured: boolean;
}

const ROLES: ReadonlySet<string> = new Set(GITHUB_ROLES);

function repoKey(r: Repo): string {
  return `${r.owner.toLowerCase()}/${r.name.toLowerCase()}`;
}

/** A collaborator list off its shape loses the entries that are; nothing from it is served unchecked. */
function cleanList(c: Collaborators, at: number): List {
  const people: List['people'] = [];
  for (const p of Array.isArray(c.people) ? c.people : []) {
    if (!Number.isSafeInteger(p.id) || p.id <= 0) continue;
    if (!ForgeLoginSchema.safeParse(p.login).success) continue;
    if (typeof p.roleName !== 'string' || !ROLES.has(p.roleName)) continue;
    people.push({ id: p.id, login: p.login, role: p.roleName });
  }
  return { at, people, more: c.more === true };
}

export function createAccessView(deps: AccessViewDeps): AccessView {
  const now = deps.now ?? (() => Date.now());
  const probe = createDeviceFlowProbe({ fetch: deps.fetch ?? ((u, i) => fetch(u, i)), now });

  // ---- GitHub's answers, as this module last saw them ----
  // Settled once per call, after all its reads: any failed read in the call keeps GitHub
  // `not-answering` (its `since` the first failure), so the order parallel reads finish in never
  // flips it, and one repository that always fails does not make it flicker.
  let failingSince: number | null = null;
  /** What one call's reads saw. */
  interface Seen1 {
    ok: boolean;
    failed: boolean;
  }
  const settle = (b: Seen1): void => {
    if (b.failed) {
      if (failingSince === null) failingSince = now();
    } else if (b.ok) failingSince = null;
  };

  // ---- collaborator lists: 60 s, single-flight, the last good one kept 24 h ----
  const lists = new Map<string, List>();
  const reading = new Map<string, Promise<ListReading>>();

  function lastGood(key: string, at: number): List | null {
    const l = lists.get(key);
    if (!l) return null;
    if (at - l.at >= LAST_GOOD_MS) {
      lists.delete(key);
      return null;
    }
    return l;
  }

  async function listOf(repo: Repo, b: Seen1): Promise<ListReading> {
    const r = await listRead(repo);
    if (r.state === 'ok') b.ok = true;
    else b.failed = true;
    return r;
  }

  async function listRead(repo: Repo): Promise<ListReading> {
    const key = repoKey(repo);
    const started = now();
    const hit = lists.get(key);
    if (hit && started - hit.at >= 0 && started - hit.at < PEOPLE_CACHE_MS) return { state: 'ok', list: hit };
    const inFlight = reading.get(key);
    if (inFlight) return inFlight;
    const p = (async (): Promise<ListReading> => {
      const read = deps.forge.collaborators;
      if (!read) return { state: 'unreadable', last: lastGood(key, started) };
      try {
        const list = cleanList(await read.call(deps.forge, repo), started);
        lists.set(key, list);
        return { state: 'ok', list };
      } catch {
        deps.log.warn('access.collaborators_unreadable');
        return { state: 'unreadable', last: lastGood(key, started) };
      }
    })().finally(() => reading.delete(key));
    reading.set(key, p);
    return p;
  }

  // ---- who sees what ----

  function viewerOf(caller: Caller, user: VerifiedUser | null, signInNeeded: boolean): Viewer {
    if (user === null) {
      // The console's token is no person's credential: with the switch on, the screen is a person's.
      if (signInNeeded && caller.door === 'console' && deps.rolesOn()) {
        deps.log.info('access.person_refused', { rule: 'sign-in-again' });
        throw new ApiError('refused', 'sign in on the console to see who can do what', 'sign-in-again');
      }
      // The CLI's door token is the owner's credential (as the role gate treats it).
      return { kind: 'owner' };
    }
    return user.id === deps.owner.id ? { kind: 'owner' } : { kind: 'person', id: user.id };
  }

  function allShown(): Shown[] {
    const apps = deps.apps() ?? {};
    const names = Object.keys(apps).sort();
    return [
      { app: null, repo: deps.controlRepo },
      ...names.flatMap((app) => {
        const repo = apps[app]?.repo;
        return repo ? [{ app, repo }] : [];
      }),
    ];
  }

  /** The repositories `viewer` holds `read` or more on (cached role reads; the owner reads none). */
  async function seenBy(viewer: Viewer, b: Seen1): Promise<Seen> {
    const all = allShown();
    const appNames = all.flatMap((s) => (s.app === null ? [] : [s.app]));
    if (viewer.kind === 'owner') return { shown: all, hiddenApps: 0, apps: new Set(appNames), unconfigured: true };
    const held = await Promise.all(
      all.map(async (s) => {
        const r = await deps.roles.roleFor(viewer.id, s.repo, { cached: true });
        if (r.kind === 'unreadable') b.failed = true;
        else if (r.kind === 'role' || r.kind === 'none') b.ok = true;
        return r.kind === 'role' ? r.role : null;
      }),
    );
    const shown = all.filter((_, i) => roleAtLeast(held[i] ?? null, 'read'));
    const apps = new Set(shown.flatMap((s) => (s.app === null ? [] : [s.app])));
    const controlAdmin = roleAtLeast(held[0] ?? null, 'admin');
    return {
      shown,
      hiddenApps: all.length - shown.length,
      apps,
      // As the role gate's full view: an admin of the control repository who reads every app.
      unconfigured: controlAdmin && apps.size === appNames.length,
    };
  }

  /** Forge ID → login, from the lists of the repositories shown (and the owner). */
  async function loginsOf(shown: readonly Shown[], b: Seen1): Promise<Map<number, string>> {
    const out = new Map<number, string>([[deps.owner.id, deps.owner.login]]);
    const read = await Promise.all(shown.map((s) => listOf(s.repo, b)));
    for (const r of read) {
      const list = r.state === 'ok' ? r.list : r.last;
      for (const p of list?.people ?? []) if (!out.has(p.id)) out.set(p.id, p.login);
    }
    return out;
  }

  // ---- the three reads ----

  async function people(
    _input: AccessPeopleInput,
    caller: Caller,
    user: VerifiedUser | null,
  ): Promise<AccessPeopleOutput> {
    const viewer = viewerOf(caller, user, true);
    const owner = { login: deps.owner.login, id: deps.owner.id };
    if (!deps.rolesOn()) {
      // Switch off: the owner only, and nothing is read from GitHub.
      return { fromGitHub: false, owner, readAt: null, apps: [], people: [], hiddenApps: 0, more: false };
    }
    const b: Seen1 = { ok: false, failed: false };
    const seen = await seenBy(viewer, b);
    let more = seen.shown.length > ACCESS_LIMITS.apps;
    const shown = seen.shown.slice(0, ACCESS_LIMITS.apps);
    const read = await Promise.all(shown.map((s) => listOf(s.repo, b)));
    settle(b);

    const apps: AccessApp[] = [];
    const byId = new Map<number, AccessPerson>();
    const okAt: number[] = [];
    const lastAt: number[] = [];
    shown.forEach((s, i) => {
      const r = read[i] as ListReading;
      apps.push({
        app: s.app,
        repo: { owner: s.repo.owner, name: s.repo.name },
        control: s.app === null,
        state: r.state,
        // A repository under the owner's own account is a personal one (every collaborator `write`).
        // Another account's personal repository is not detected: the seam names no owner type.
        personal: s.repo.owner.toLowerCase() === deps.owner.login.toLowerCase(),
      });
      const list = r.state === 'ok' ? r.list : r.last;
      if (r.state === 'ok') okAt.push(r.list.at);
      else if (r.last) lastAt.push(r.last.at);
      if (!list) return;
      if (list.more) more = true;
      for (const p of list.people) {
        let person = byId.get(p.id);
        if (!person) {
          person = { login: p.login, id: p.id, roles: [] };
          byId.set(p.id, person);
        }
        // An unreadable repository lists its last known people, with no role there ("not known").
        if (r.state === 'ok') person.roles.push({ app: s.app, role: p.role });
      }
    });
    const sorted = [...byId.values()].sort((a, b) => {
      const x = a.login.toLowerCase();
      const y = b.login.toLowerCase();
      return x < y ? -1 : x > y ? 1 : a.id - b.id;
    });
    if (sorted.length > ACCESS_LIMITS.people) more = true;
    const readAt = okAt.length > 0 ? Math.min(...okAt) : lastAt.length > 0 ? Math.max(...lastAt) : null;
    deps.log.info('access.people', { apps: apps.length, hidden: seen.hiddenApps, people: sorted.length });
    return {
      fromGitHub: true,
      owner,
      readAt: readAt === null ? null : new Date(readAt).toISOString(),
      apps,
      people: sorted.slice(0, ACCESS_LIMITS.people),
      hiddenApps: seen.hiddenApps,
      more,
    };
  }

  async function checks(caller: Caller, user: VerifiedUser | null): Promise<AccessChecksOutput> {
    // The same rule as the other two reads: with the switch on, the console names its person.
    viewerOf(caller, user, true);
    const [signIn, review] = await Promise.all([
      deps.identityApp ? probe(deps.identityApp.clientId) : Promise.resolve(null),
      deps.reviewApp ? probe(deps.reviewApp.clientId) : Promise.resolve(null),
    ]);
    const id = deps.identityApp;
    const ra = deps.reviewApp;
    const since = failingSince;
    return {
      signIn:
        id && signIn
          ? {
              clientId: id.clientId,
              kind: id.kind,
              ...(id.slug !== undefined ? { slug: id.slug } : {}),
              deviceFlow: signIn.state,
              checkedAt: new Date((signIn as DeviceFlowReading).at).toISOString(),
              callbacks: LOOPBACK_CALLBACKS.map((url) => ({ url, use: LOOPBACK_CALLBACK_USES[url] })),
            }
          : null,
      reviewApp:
        ra && review
          ? { clientId: ra.clientId, ...(ra.slug !== undefined ? { slug: ra.slug } : {}), deviceFlow: review.state }
          : null,
      mcp: { public: deps.mcpPublic?.() ?? null },
      ...(since === null
        ? { github: 'ok' as const }
        : { github: 'not-answering' as const, since: new Date(since).toISOString() }),
    };
  }

  async function decisions(
    input: AccessDecisionsInput,
    caller: Caller,
    user: VerifiedUser | null,
  ): Promise<AccessDecisionsOutput> {
    const viewer = viewerOf(caller, user, true);
    const on = deps.rolesOn();
    const limit = Math.min(input.limit ?? DECISIONS_DEFAULT, ACCESS_LIMITS.decisions);
    const want = input.person?.toLowerCase();
    // Switch off: no forge call; only the owner is named.
    const b: Seen1 = { ok: false, failed: false };
    const seen: Seen = on
      ? await seenBy(viewer, b)
      : { shown: [], hiddenApps: 0, apps: new Set(Object.keys(deps.apps() ?? {})), unconfigured: true };
    const configured = new Set(Object.keys(deps.apps() ?? {}));
    const logins = on ? await loginsOf(seen.shown, b) : new Map([[deps.owner.id, deps.owner.login]]);
    if (on) settle(b);

    const log = await deps.store.recentLog({ events: DECISION_EVENTS, limit: DECISIONS_READ });
    const itemIds = [...new Set(log.flatMap((r) => (r.workItemId === null ? [] : [r.workItemId])))];
    const items = new Map(
      (itemIds.length > 0 ? await deps.store.getWorkItems(itemIds) : []).map((i) => [i.id, i] as const),
    );
    /** Opaque ID → forge ID, looked up once per call; never kept. */
    const forgeIds = new Map<string, Promise<number | null>>();
    const forgeIdOf = (r: RunLogEntry): Promise<number | null> => {
      const direct = forgeIdOfActor(r.actor);
      if (direct !== null) return Promise.resolve(direct);
      const opaque = opaqueIdOfActor(r.actor);
      if (opaque === null) return Promise.resolve(null);
      let p = forgeIds.get(opaque);
      if (!p) {
        p = deps.store.forgeIdOf(opaque).catch(() => null);
        forgeIds.set(opaque, p);
      }
      return p;
    };
    /**
     * Whether the viewer sees a row of `app`. A row that names an item or a run whose app is not
     * known (an item gone, a run-only row) is shown in the full view only (fail closed), and so is a
     * refusal of an app's action that names no app (`request.refused` and onboarding's refusals carry
     * no `access.app`). Any other row that names neither is factory-wide (the gate checked the control
     * repository).
     */
    const sees = (app: string | undefined, r: RunLogEntry, m: RowMeaning): boolean => {
      if (app === undefined) {
        if (r.workItemId !== null || r.runId !== null) return seen.unconfigured;
        if (m.refused !== undefined && !FACTORY_WIDE_REFUSALS.has(m.refused.action)) return seen.unconfigured;
        return true;
      }
      return configured.has(app) ? seen.apps.has(app) : seen.unconfigured;
    };
    /** Newer rows that one act wrote beside an older one (see `companionOf`), by actor and item. */
    const acts = new Map<string, number>();

    const rows: AccessDecisionRow[] = [];
    let hidden = 0;
    let unnamedRefusals = 0;
    let skipped = 0;
    for (const r of log) {
      const meaning = meaningOf(r);
      if (meaning === null) continue;
      // One act, one row: a cancel writes `item.cancelled` beside its run's `kill_switch` or the
      // agent item's `raise.closed`; `kill {all}` writes `kill_switch` beside `factory.paused`.
      const pair = companionOf(r);
      const actKey = `${r.actor}|${r.workItemId ?? ''}|`;
      if (pair.part !== undefined) {
        const at = acts.get(actKey + pair.part);
        if (at !== undefined && at - r.at.getTime() <= ONE_ACT_MS) continue;
      }
      if (pair.whole !== undefined) acts.set(actKey + pair.whole, r.at.getTime());

      const door = doorOfActor(r.actor);
      if (door === null) {
        // `service`: a refusal of someone the log does not name (a stranger gets no opaque ID).
        // Counted apart, never folded into `hidden` (which means "on apps you hold no role on").
        if (meaning.verb === 'refused' && want === undefined) unnamedRefusals++;
        continue;
      }
      const item = r.workItemId === null ? undefined : items.get(r.workItemId);
      const app = item?.app ?? meaning.app;
      if (!sees(app, r, meaning)) {
        hidden++;
        continue;
      }
      const forgeId = await forgeIdOf(r);
      const isOwner = forgeId === deps.owner.id;
      // Switch off: the owner decides alone; anything else is not listed (a refusal is counted).
      if (!on && !isOwner) {
        if (meaning.verb === 'refused' && want === undefined) unnamedRefusals++;
        continue;
      }
      if (rows.length >= limit) continue;
      const login = forgeId === null ? null : (logins.get(forgeId) ?? null);
      if (want !== undefined && login?.toLowerCase() !== want) continue;
      const role = roleOf(r, on, isOwner);
      const row = {
        at: r.at.toISOString(),
        login,
        verb: meaning.verb,
        ...(item ? { key: item.key } : {}),
        ...(app !== undefined ? { app } : {}),
        ...(role !== undefined ? { role } : {}),
        door,
        ...(meaning.refused ? { refused: meaning.refused } : {}),
      };
      // Old rows vary: one that would not parse is left out, never a failed read.
      const ok = AccessDecisionRowSchema.safeParse(row);
      if (ok.success) rows.push(ok.data);
      else skipped++;
    }
    deps.log.info('access.decisions', { rows: rows.length, hidden, unnamed: unnamedRefusals, skipped });
    return { rows, hidden, unnamedRefusals };
  }

  return {
    people,
    checks: (_input, caller, user) => checks(caller, user),
    decisions,
  };
}

/** Refused actions that may name no app (`kill {all}`, pause and resume of the factory). */
const FACTORY_WIDE_REFUSALS: ReadonlySet<AccessRefusedAction> = new Set<AccessRefusedAction>([
  'kill',
  'pause',
  'resume',
]);

/** How far apart (ms) two rows of one act may be: they are written in one call, usually one transaction. */
const ONE_ACT_MS = 60_000;

/**
 * The rows one act writes beside each other, newest first: `whole` is the row that names the act,
 * `part` a row of the same actor and item it wrote just before (dropped from the list).
 */
function companionOf(r: RunLogEntry): { whole?: string; part?: string } {
  if (r.event === 'item.cancelled') return { whole: 'cancel' };
  if (r.event === 'raise.closed') return { part: 'cancel' };
  if (r.event === 'kill_switch') {
    const scope = (r.data as { scope?: unknown }).scope;
    if (scope === 'run') return { part: 'cancel' };
    if (scope === 'factory') return { whole: 'kill-all' };
    return {};
  }
  if (r.event === 'factory.paused') return { part: 'kill-all' };
  return {};
}

/** The role a row was judged on: its `access.role`, the approver's at a merge, or `owner`. */
function roleOf(r: RunLogEntry, on: boolean, isOwner: boolean): GitHubRole | 'owner' | undefined {
  if (!on) return isOwner ? 'owner' : undefined;
  const d = r.data as { access?: { role?: unknown }; approverRole?: unknown };
  const stored = d.access?.role ?? d.approverRole;
  if (typeof stored === 'string' && ROLES.has(stored)) return stored as GitHubRole;
  return isOwner ? 'owner' : undefined;
}
