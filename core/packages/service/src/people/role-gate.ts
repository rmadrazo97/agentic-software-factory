// GitHub sign-in, plan item 8 (decision github-signin §5.5, §5.6): the run-control and read gates
// read the action-to-role table (`ACTION_ROLES`). With `access.fromGitHub` on, a call that names a
// verified person (the CLI's or console's user token, an MCP session's user, a linked chat account)
// is judged by that person's GitHub role instead of a level on the control repository:
// - `app`: the role on the repository of the app the input names, or of the item its `key` names
//   (`orFactory`: the control repository's role also suffices).
// - `apps`: with an app or key named, as `app`; with none, the person sees only the apps on whose
//   repository they hold the role (rows of other apps are dropped from the answer, `filterRoleRows`).
//   An answer the gate cannot cut per app (`ask`, `externalStatus`, `learnSuggestions` with no app,
//   the chat door's views) is refused unless the person holds the role on every app.
// - `factory`: the control repository's role (`andApp`: and the named app's). `rowsByApp`: rows of
//   apps the person does not hold that role on are dropped; `replay` acts on several apps, so it is
//   refused unless the person holds it on every app.
// - `person`: any verified person.
//
// A change (run control, `config {refresh}`, `digest {claimPost}`) reads the role live; a read may
// use the 60 s cache (§5.6). Fail closed: GitHub unreadable for the repository the call needs (a
// read across apps drops the unreadable app's rows instead), no role, a role below the need, an
// unknown item or app, or no app where one is needed refuses, with
// fixed text and no opaque ID minted. With the switch off nothing here is called: the levels decide
// and the forge is never asked for a role.
//
// The decisions (`accept`, `adjust`, `cancel`, `answer`) are item 7's (`intake/decision-role.ts`).
// Switch-on sweep: `request` (triage on the app's repo), `retry` and `close` (write on the item's
// app's repo) and `onboard` are judged here too, each read live: decision 60's level reads the
// control repository's legacy permission, which on a public control repository is `read` for any
// account and opens no app. `onboard` stays the configured owner's (its item records the owner as
// its requester, `onboard/action.ts`), judged on the control repository's `write`; the repository it
// names is not read (the factory's App may not be installed there yet). `settingsPropose` keeps the
// owner-only level check (`replay`'s Ship); `whoami` is any verified person's (sign-in F1, `http.ts`),
// and so is the console's `config` without `refresh`.
// Handlers still read `Caller.person.level`: the configured owner acts at `ship`, anyone else at
// `build` (write and above) or `propose`, never `ship`. So `replay` (its handler needs Ship) stays
// the owner's end to end; `takeover` and `undo` record against the configured owner, so this gate
// refuses them to anyone else until a later change attributes them to the person (item 9 did not:
// it deleted the host-team levels only). An app outside the
// configuration (an onboarding's proposed name) is judged on the control repository's admin.
import {
  DECISION_REFUSAL_ACTIONS,
  type GitHubRole,
  type Repo,
  type RoleAction,
  type RoleNeed,
  roleAtLeast,
  roleMeets,
  roleNeedFor,
} from '@asf/api';
import type { ActingPerson } from '../launch-context.js';
import type { RoleReader, RoleReading } from './roles.js';

/** The actions this gate judges while `access.fromGitHub` is on (plan item 8). */
export const RUN_READ_ROLE_ACTIONS: ReadonlySet<RoleAction> = new Set<RoleAction>([
  // Run control.
  'kill',
  'pause',
  'resume',
  'replay',
  'takeover',
  'undo',
  // Reads.
  'status',
  'needsYou',
  'history',
  'getStepInput',
  'config',
  'digest',
  'operations',
  'machines',
  'vmToolchains',
  'slots',
  'pipeline',
  'skills',
  'agents',
  'ask',
  'learnSuggestions',
  'externalStatus',
  'contextFiles',
  'contextFile',
  // The Security & access reads (SA-5): `accessPeople` and `accessDecisions` cut their own rows.
  'accessPeople',
  'accessChecks',
  'accessDecisions',
  // The review card (RV-6): the app's `read`, of the item its `key` names.
  'reviewCard',
  // Asking for work and the deciding actions item 7 left on the level (switch-on sweep).
  'request',
  'retry',
  'close',
  'onboard',
]);

/**
 * Spec SA/RV SA-7 (owner decision D3): the gated actions whose refusal here is also a run-log row
 * (`decision.refused`): those in `DECISION_REFUSAL_ACTIONS` (`retry`, `close`, `kill`, `pause`,
 * `resume`, `onboard`, `request`). A refused read writes no row (reads are polled).
 */
export type RoleRefusalLoggedAction = (typeof DECISION_REFUSAL_ACTIONS)[number] & RoleAction;
export const ROLE_REFUSAL_LOGGED: ReadonlySet<RoleRefusalLoggedAction> = new Set(
  DECISION_REFUSAL_ACTIONS.filter((a): a is RoleRefusalLoggedAction => RUN_READ_ROLE_ACTIONS.has(a as RoleAction)),
);

/** Whether a refusal of `action` here is also a `decision.refused` row (SA-7). */
export function isRoleRefusalLogged(action: string): action is RoleRefusalLoggedAction {
  return ROLE_REFUSAL_LOGGED.has(action as RoleRefusalLoggedAction);
}

/** Whether `action` is judged by this gate while the switch is on. */
export function isRunReadRoleAction(action: string): action is RoleAction {
  return RUN_READ_ROLE_ACTIONS.has(action as RoleAction);
}

/** `apps`-scoped and `rowsByApp` actions whose answer `filterRoleRows` can cut per app. */
const ROWS_CUT: ReadonlySet<RoleAction> = new Set<RoleAction>([
  'status',
  'needsYou',
  'history',
  'digest',
  'operations',
  'slots',
]);

/**
 * `rowsByApp` actions whose handler cuts its own rows per app, so it can count what it leaves out
 * (`access-view/`: `hiddenApps`, `hidden`). The gate checks the control repository's role and
 * passes the whole view; the handler reads the person's role per app (the same 60 s cache).
 */
const ROWS_CUT_BY_HANDLER: ReadonlySet<RoleAction> = new Set<RoleAction>(['accessPeople', 'accessDecisions']);

/** Which apps' rows a person may see in this call's answer. */
export type AppVisibility = { kind: 'all' } | { kind: 'some'; apps: ReadonlySet<string> };

export interface RoleGateRefusal {
  rule: 'role-none' | 'role-too-low' | 'role-unreadable' | 'role-no-app' | 'role-some-apps';
  message: string;
}

export const ROLE_GATE_REFUSALS = {
  none: { rule: 'role-none', message: 'you hold no role on the GitHub repository this needs' },
  tooLow: { rule: 'role-too-low', message: 'your role on the GitHub repository does not allow this action' },
  unreadable: { rule: 'role-unreadable', message: 'GitHub roles could not be read; nothing was done' },
  noApp: { rule: 'role-no-app', message: 'name the app or the item: this action is judged on its repository' },
  someApps: {
    rule: 'role-some-apps',
    message: 'you hold a role on some apps only: name the app or the item',
  },
} as const satisfies Record<string, RoleGateRefusal>;

/**
 * What a refusal was judged on, for its run-log row (`access`, PRD §4.5): the named app's repository
 * or the control repository, the configured app the call named (never a name outside the
 * configuration: that is request text), and the role read there (`none`: no role; null: none read).
 */
export interface RoleGateJudged {
  scope: 'app' | 'control';
  app?: string;
  role: GitHubRole | 'none' | null;
}

export type RoleGateResult =
  | { ok: true; person: ActingPerson; visible: AppVisibility }
  | { ok: false; refusal: RoleGateRefusal; judged?: RoleGateJudged };

export interface RoleGateDeps {
  /** The role reader (`intake/decision-role.ts` `roleReaderOf`: one per forge, its cache shared). */
  reader: Pick<RoleReader, 'roleFor'>;
  /** The applied configuration's apps and their repositories; null with none applied. */
  apps: () => Readonly<Record<string, { readonly repo: Repo }>> | null;
  /** The control repository (the factory-wide actions). */
  controlRepo: Repo;
  /** The configured owner (their acting level stays `ship`, as today). */
  ownerId: number;
  /** The app of the item `key` names; null when there is no such item. */
  itemApp: (key: string) => Promise<string | null>;
  /** The person's opaque ID (created on first use): called only for a person who passed. */
  personId: (forgeId: number) => Promise<string>;
}

export interface RoleGateOptions {
  /** The answer cannot be cut per app (the chat door's views): a partial view is refused. */
  whole?: boolean;
}

export interface RoleGate {
  check(forgeId: number, action: RoleAction, input: unknown, opts?: RoleGateOptions): Promise<RoleGateResult>;
  /** Drops the rows of apps outside `visible` from `action`'s answer (`filterRoleRows`). */
  filter(action: RoleAction, out: unknown, visible: AppVisibility): Promise<unknown>;
}

/** A change: the role is read live. Everything else may use the 60 s cache. */
export function roleReadIsLive(action: RoleAction, input: unknown): boolean {
  const i = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  if (action === 'config') return i.refresh === true;
  if (action === 'digest') return i.claimPost === true;
  return ['kill', 'pause', 'resume', 'replay', 'takeover', 'undo', 'request', 'retry', 'close', 'onboard'].includes(
    action,
  );
}

/**
 * Whether the call only reads, so a recent check of its person's token will do (`token-checks.ts`).
 * Anything not named here is checked fresh. `ask` is: a question spends the model budget.
 */
export function readsOnly(action: RoleAction, input: unknown): boolean {
  if (action === 'whoami') return true;
  return isRunReadRoleAction(action) && action !== 'ask' && !roleReadIsLive(action, input);
}

/**
 * The one mapping from a role that passed its need to a level: handlers still read it off
 * `Caller.person`, and the standing rules off an item's `level:<x>` origin. The configured owner is
 * `ship`, `write` and above `build`, anything less `propose`; nobody else is ever `ship`. Only for a
 * person who passed: no role is no level, which this cannot say.
 */
export function levelOfRole(forgeId: number, ownerId: number, role: GitHubRole | null): ActingPerson['level'] {
  if (forgeId === ownerId) return 'ship';
  return roleAtLeast(role, 'write') ? 'build' : 'propose';
}

type Named = { kind: 'none' } | { kind: 'app'; app: string } | { kind: 'unknown-item' };

/** The actions only the configured owner takes while the switch is on. */
const OWNER_ONLY: ReadonlySet<RoleAction> = new Set<RoleAction>(['takeover', 'undo', 'onboard']);

/** `onboard`'s need without its `target` (the named repository is not read: the owner's only). */
function withoutTarget(action: RoleAction, need: RoleNeed): RoleNeed {
  if (action !== 'onboard' || need.scope === 'person' || need.target === undefined) return need;
  const { target: _target, ...rest } = need;
  return rest;
}

export function createRoleGate(deps: RoleGateDeps): RoleGate {
  return {
    async check(forgeId, action, input, opts = {}) {
      if (!Number.isSafeInteger(forgeId) || forgeId <= 0) return { ok: false, refusal: ROLE_GATE_REFUSALS.none };
      // `onboard`: the owner's only (below), so the repository it names is not read (`target`).
      const need = withoutTarget(action, roleNeedFor(action, input));
      const cached = !roleReadIsLive(action, input);
      const apps = deps.apps() ?? {};
      const read = (repo: Repo): Promise<RoleReading> => deps.reader.roleFor(forgeId, repo, { cached });
      const pass = async (role: GitHubRole | null, visible: AppVisibility): Promise<RoleGateResult> => ({
        ok: true,
        person: { opaqueId: await deps.personId(forgeId), level: levelOfRole(forgeId, deps.ownerId, role) },
        visible,
      });
      if (need.scope === 'person') return pass(null, { kind: 'all' });
      /** A refusal with what it was judged on (its run-log row's `access`, SA-7). */
      const refuse = (refusal: RoleGateRefusal, judged: RoleGateJudged): RoleGateResult => ({
        ok: false,
        refusal,
        judged,
      });
      /** The app as the row may name it: only a configured app's name (never request text). */
      const inConfig = (app: string | undefined): { app?: string } =>
        app !== undefined && Object.hasOwn(apps, app) ? { app } : {};
      const needScope = need.scope === 'factory' ? 'control' : 'app';
      // `takeover` and `undo` record against the configured owner (the takeover marker is bound to
      // them) until a later change attributes them to the person; onboarding stays the owner's as
      // #277 left it (the owner's choice, narrower than §5.5). Until then they stay the owner's,
      // whatever the table allows. The owner still needs the role below.
      if (OWNER_ONLY.has(action) && forgeId !== deps.ownerId) {
        return refuse(ROLE_GATE_REFUSALS.tooLow, { scope: needScope, role: null });
      }

      const named = await namedApp(deps, input);
      if (named.kind === 'unknown-item') return refuse(ROLE_GATE_REFUSALS.none, { scope: needScope, role: null });
      const namedInConfig = inConfig(named.kind === 'app' ? named.app : undefined);

      /** The role on one repository: a role, null for none, or `unreadable`. */
      const roleOn = async (repo: Repo | undefined): Promise<GitHubRole | null | 'unreadable'> => {
        if (repo === undefined) return null;
        const r = await read(repo);
        if (r.kind === 'role') return r.role;
        if (r.kind === 'none') return null;
        return 'unreadable';
      };
      const repoOf = (app: string): Repo | undefined => (Object.hasOwn(apps, app) ? apps[app]?.repo : undefined);
      /** Admin on the control repository: "today's owner", anywhere (§5.5). Unreadable is not admin. */
      const controlAdmin = async (): Promise<boolean | 'unreadable'> => {
        const r = await roleOn(deps.controlRepo);
        return r === 'unreadable' ? r : roleAtLeast(r, 'admin');
      };

      /**
       * The apps on whose repository the person holds `role`, and whether that is every configured
       * app (`every`, never with none configured). An app whose role GitHub cannot read is left out of
       * the view (its rows dropped), not the whole read refused; with nothing left to show and a read
       * failed, the call is `unreadable`. Rows of an app outside the configuration (an onboarding in
       * flight, a removed app's history) are shown only to an admin of the control repository who
       * holds the role on every configured app (none configured included): the full view.
       */
      const visibleFor = async (
        role: GitHubRole,
      ): Promise<{ visible: AppVisibility; every: boolean; failed: boolean } | 'unreadable'> => {
        const names = Object.keys(apps);
        const held = await Promise.all(names.map((a) => roleOn(repoOf(a))));
        const failed = held.includes('unreadable');
        const seen = new Set(
          names.filter((_, i) => held[i] !== 'unreadable' && roleAtLeast(held[i] as GitHubRole | null, role)),
        );
        const every = names.length > 0 && seen.size === names.length;
        if (seen.size === names.length) {
          const admin = await controlAdmin();
          if (admin === true) return { visible: { kind: 'all' }, every: true, failed };
          if (admin === 'unreadable' && names.length === 0) return 'unreadable';
        }
        if (seen.size === 0 && failed) return 'unreadable';
        return { visible: { kind: 'some', apps: seen }, every, failed };
      };

      const appNeed = async (app: string, n: Extract<RoleNeed, { role: GitHubRole }>): Promise<RoleGateResult> => {
        const repo = repoOf(app);
        if (repo === undefined) {
          // An app outside the configuration (an onboarding's proposed name, a removed app) has no
          // repository to judge: only an admin of the control repository acts on it (§5.5).
          const control = await roleOn(deps.controlRepo);
          if (control === 'unreadable') return refuse(ROLE_GATE_REFUSALS.unreadable, { scope: 'control', role: null });
          if (roleAtLeast(control, 'admin')) return pass('admin', { kind: 'all' });
          return refuse(ROLE_GATE_REFUSALS.none, { scope: 'control', role: control ?? 'none' });
        }
        const appRole = await roleOn(repo);
        if (appRole === 'unreadable') return refuse(ROLE_GATE_REFUSALS.unreadable, { scope: 'app', app, role: null });
        const judged: RoleGateJudged = { scope: 'app', app, role: appRole ?? 'none' };
        const need1 = { ...n, scope: 'app' } as const;
        if (roleMeets(need1, { appRole })) return pass(appRole, { kind: 'all' });
        if (n.orFactory !== undefined) {
          const factoryRole = await roleOn(deps.controlRepo);
          if (factoryRole === 'unreadable') return refuse(ROLE_GATE_REFUSALS.unreadable, judged);
          if (roleMeets(need1, { appRole, factoryRole })) return pass(factoryRole, { kind: 'all' });
        }
        return refuse(appRole === null ? ROLE_GATE_REFUSALS.none : ROLE_GATE_REFUSALS.tooLow, judged);
      };

      if (need.scope === 'app') {
        if (named.kind !== 'app') {
          // `kill {app}` and the like name their app; an `orFactory` row with no app is refused too.
          return refuse(ROLE_GATE_REFUSALS.noApp, { scope: 'app', role: null });
        }
        return appNeed(named.app, need);
      }

      if (need.scope === 'apps') {
        if (named.kind === 'app') return appNeed(named.app, need);
        const v = await visibleFor(need.role);
        if (v === 'unreadable') return { ok: false, refusal: ROLE_GATE_REFUSALS.unreadable };
        if (v.visible.kind === 'some' && v.visible.apps.size === 0)
          return { ok: false, refusal: ROLE_GATE_REFUSALS.none };
        if (opts.whole === true || !ROWS_CUT.has(action)) {
          // An answer that cannot be cut: only for a person who holds the role on every app.
          if (v.every || v.visible.kind === 'all') return pass(null, { kind: 'all' });
          return { ok: false, refusal: v.failed ? ROLE_GATE_REFUSALS.unreadable : ROLE_GATE_REFUSALS.someApps };
        }
        return pass(null, v.visible);
      }

      // `factory`: the control repository's role, and the named app's for `andApp`.
      const factoryRole = await roleOn(deps.controlRepo);
      if (factoryRole === 'unreadable') {
        return refuse(ROLE_GATE_REFUSALS.unreadable, { scope: 'control', ...namedInConfig, role: null });
      }
      const judged: RoleGateJudged = { scope: 'control', ...namedInConfig, role: factoryRole ?? 'none' };
      let appRole: GitHubRole | null = null;
      if (need.andApp !== undefined) {
        if (named.kind !== 'app') return refuse(ROLE_GATE_REFUSALS.noApp, judged);
        const r = await roleOn(repoOf(named.app));
        if (r === 'unreadable') return refuse(ROLE_GATE_REFUSALS.unreadable, judged);
        appRole = r;
      }
      if (!roleMeets(need, { factoryRole, appRole })) {
        return refuse(
          factoryRole === null || (need.andApp !== undefined && appRole === null)
            ? ROLE_GATE_REFUSALS.none
            : ROLE_GATE_REFUSALS.tooLow,
          judged,
        );
      }
      if (need.rowsByApp === undefined) return pass(factoryRole, { kind: 'all' });
      if (ROWS_CUT_BY_HANDLER.has(action) && opts.whole !== true) return pass(factoryRole, { kind: 'all' });
      const v = await visibleFor(need.rowsByApp);
      if (v === 'unreadable') return { ok: false, refusal: ROLE_GATE_REFUSALS.unreadable };
      if (opts.whole === true || !ROWS_CUT.has(action)) {
        // `replay` re-runs several apps: only for a person who holds the role on every one.
        if (v.every || v.visible.kind === 'all') return pass(factoryRole, { kind: 'all' });
        return { ok: false, refusal: v.failed ? ROLE_GATE_REFUSALS.unreadable : ROLE_GATE_REFUSALS.tooLow };
      }
      return pass(factoryRole, v.visible);
    },

    filter: (action, out, visible) => filterRoleRows(action, out, visible, deps.itemApp),
  };
}

/** The app the input names: `app`, or the app of the item `key` names. */
async function namedApp(deps: Pick<RoleGateDeps, 'itemApp'>, input: unknown): Promise<Named> {
  if (typeof input !== 'object' || input === null) return { kind: 'none' };
  const i = input as Record<string, unknown>;
  if (typeof i.app === 'string') return { kind: 'app', app: i.app };
  if (typeof i.key === 'string') {
    const app = await deps.itemApp(i.key);
    return app === null ? { kind: 'unknown-item' } : { kind: 'app', app };
  }
  return { kind: 'none' };
}

/**
 * The answer with the rows of apps outside `visible` dropped. Generic over the answer's shape: an
 * array element with an `app` (or a `scope` `{ kind: 'app', app }`) outside it goes, as does a name
 * in a `pausedApps` list. A live step (`status`'s `liveStep`, `slots`' `liveStep`) names only its
 * item, so its app is looked up. `needsYou`'s totals are counted again from the rows that are left,
 * and its agent-item counts (not per app) are left out. Factory-wide counts stay: they are the
 * control repository's, not an app's.
 */
export async function filterRoleRows(
  action: RoleAction,
  out: unknown,
  visible: AppVisibility,
  itemApp: (key: string) => Promise<string | null>,
): Promise<unknown> {
  if (visible.kind === 'all') return out;
  const sees = (app: unknown): boolean => typeof app === 'string' && visible.apps.has(app);
  const cut = cutRows(out, sees);
  if (typeof cut !== 'object' || cut === null) return cut;
  const o = cut as Record<string, unknown>;
  const liveStepSeen = async (step: unknown): Promise<boolean> => {
    if (typeof step !== 'object' || step === null) return true;
    const key = (step as { key?: unknown }).key;
    return typeof key === 'string' && sees(await itemApp(key));
  };
  if (action === 'status' && o.kind === 'factory' && !(await liveStepSeen(o.liveStep))) o.liveStep = null;
  if (action === 'slots' && Array.isArray(o.slots)) {
    for (const s of o.slots as Record<string, unknown>[]) {
      if (!(await liveStepSeen(s.liveStep))) s.liveStep = null;
    }
  }
  if (action === 'needsYou' && Array.isArray(o.rows)) {
    const rows = o.rows as { kind?: unknown }[];
    o.briefsTotal = rows.filter((r) => r.kind === 'brief').length;
    o.openSessionPrs = rows.filter((r) => r.kind === 'session-pr').length;
    delete o.raisedTotal;
    delete o.raisedUnverified;
    delete o.raisedPending;
    delete o.raisedPrivate;
  }
  return o;
}

function isAppRow(v: unknown, sees: (app: unknown) => boolean): boolean {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return true;
  const r = v as Record<string, unknown>;
  // A row with `app: null` (a digest step of no app) is factory-wide and stays.
  if (Object.hasOwn(r, 'app') && r.app !== null && !sees(r.app)) return false;
  const scope = r.scope as { kind?: unknown; app?: unknown } | undefined;
  if (typeof scope === 'object' && scope !== null && scope.kind === 'app' && !sees(scope.app)) return false;
  return true;
}

/** A copy of `v` with every array element that names an app outside the view dropped. */
function cutRows(v: unknown, sees: (app: unknown) => boolean): unknown {
  if (Array.isArray(v)) return v.filter((e) => isAppRow(e, sees)).map((e) => cutRows(e, sees));
  if (typeof v !== 'object' || v === null) return v;
  const copy: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    copy[k] = k === 'pausedApps' && Array.isArray(x) ? x.filter((a) => sees(a)) : cutRows(x, sees);
  }
  return copy;
}
