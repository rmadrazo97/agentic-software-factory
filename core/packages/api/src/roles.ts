// GitHub sign-in, plan item 3 (decision github-signin §5.5, owner's yes 2026-12-21): GitHub is the
// only access list. A person's role is GitHub's own role on a repository, one of the five below; it
// replaces the three levels (`PERSON_LEVELS`). An app's repository governs that app's actions, and
// the control repository governs the factory-wide ones. This file is the contract only: the role
// type and the table of what each action needs. Nothing reads it until `access.fromGitHub` is on
// (plan items 4 to 9); while it is off the owner stays the only decider and nothing changes.
import type { ActionName, OptionalActionName, TeamChatDecisionName } from './actions.js';
import { GITHUB_ROLES, type GitHubRole } from './github-roles.js';

// GitHub's five roles live in `github-roles.ts`, a leaf `actions.ts` can import (F1: `whoami`'s `roles`).
export { GITHUB_ROLES, type GitHubRole, GitHubRoleSchema } from './github-roles.js';

/** True when `held` reaches `needed` (`admin` > `maintain` > `write` > `triage` > `read`); `null` holds nothing. */
export function roleAtLeast(held: GitHubRole | null, needed: GitHubRole): boolean {
  return held !== null && GITHUB_ROLES.indexOf(held) >= GITHUB_ROLES.indexOf(needed);
}

/**
 * Whose repository a role is read on:
 * - `app`: the repository of the one app the input names, or the app of the item its `key` names.
 * - `apps`: a read across apps. Each row is shown only for an app on whose repository the person
 *   holds the role; the control repository opens no app (§5.5).
 * An `app` action whose input names no app (`getStepInput` without `key`) is refused to a person.
 * - `factory`: the control repository.
 * - `person`: any signed-in person, no role (what they may do, and the "ask for access" page).
 */
export const ROLE_SCOPES = ['app', 'apps', 'factory', 'person'] as const;
export type RoleScope = (typeof ROLE_SCOPES)[number];

/**
 * What one action needs. `role` is on the `scope`'s repository (absent for `person`).
 * `orFactory`: a control-repository role that also suffices, whatever the app (admin's "undo and
 * takeover anywhere"). `target`: a role the person must also hold on the repository the input
 * names (`onboard`: "a repo they admin"). `andApp`: a role the person must also hold on the
 * repository of the app the input names (a factory view of one app: the control repo opens no app).
 * `rowsByApp`: a factory-scoped action whose answer carries rows of several apps (item keys, kinds,
 * branches, paused apps) or acts on several apps (`replay`). The gate keeps only the rows, or acts
 * only on the apps, on whose repository the person holds this role: the control repo opens no app.
 *
 * The table does not say whether a call changes state. A change reads the role live and a read may
 * use a cache of at most 60 s (§5.6), but `mutates` is not that line (`config {refresh}` applies,
 * `digest {claimPost}` writes a row): the gate decides per call, not per row.
 */
export type RoleNeed =
  | { readonly scope: 'person' }
  | {
      readonly scope: Exclude<RoleScope, 'person'>;
      readonly role: GitHubRole;
      readonly orFactory?: GitHubRole;
      readonly target?: GitHubRole;
      readonly andApp?: GitHubRole;
      readonly rowsByApp?: GitHubRole;
    };

/** An action whose need depends on which of its input shapes was sent (`kill`, `resume`). */
export interface RoleNeedByInput {
  readonly byInput: Readonly<Record<string, RoleNeed>>;
}

/** The catalogue, the optional actions and `undo`; the team chat routes map onto these (below). */
export type RoleAction = ActionName | OptionalActionName | 'undo';

const person = { scope: 'person' } as const;
const app = (role: GitHubRole) => ({ scope: 'app', role }) as const;
const apps = (role: GitHubRole) => ({ scope: 'apps', role }) as const;
const factory = (role: GitHubRole) => ({ scope: 'factory', role }) as const;

/**
 * The role each action needs (§5.5). Reads are `read`; asking for work and approving its plan
 * (accept, adjust) are `triage`, so someone with no right to push can approve a plan (decision 103);
 * the other decisions (cancel, answer, retry, close, stop one item) are `write`; pausing, resuming and
 * killing one app is `maintain`; undo, takeover and stopping everything are `admin`. Choices the
 * section leaves open:
 * - `close` closes an agent-raised item, never a person's own request, so it is a decision (`write`).
 * - Triage's "close own requests" has no row yet: `cancel` is `write` for everyone, the requester
 *   included, until the decision gates (plan item 7) can see who asked.
 * - `pipeline`, `skills` and `agents` are the control repository's `read` (§5.5) and, because they
 *   name an app, also that app's `read`.
 * - `machines`, `slots` and `vmToolchains` are the control repository's `maintain` (§5.5 lists
 *   machines there), reads included.
 * - `replay` names a runner, not an app, so it is the control repository's `maintain`, and it
 *   re-runs only apps the person maintains (`rowsByApp`, §5.5 "replay the app").
 * - `digest` and `operations` are factory-wide, so they are the control repository's `read`; their
 *   per-app rows (and `slots`' live item keys) are shown only for apps the person reads (`rowsByApp`).
 * - `config` lists every app's name and repository to a control-repository reader: names, not app data.
 * - The Security & access screen is the control repository's `read`. `accessPeople` and
 *   `accessDecisions` show only the apps (their people, their decisions) the person reads
 *   (`rowsByApp`); `accessChecks` carries public App and door facts, no app's rows.
 * - `approve` and `requestChanges` (reviews from the console) are decisions, so `write` on the
 *   item's app: they lead to a merge, which `accept` never does. The review card is that app's `read`.
 * - `kill {app}` and `resume {app}` also pass for the control repository's `admin` and `maintain`, so
 *   an emergency on one app never needs the wider `kill {all}`.
 * - The chat-link actions are `person`: they link an account, and every action after them is checked.
 * A new action fails `tsc` here until it has a row.
 */
export const ACTION_ROLES = {
  // Reads.
  status: apps('read'),
  needsYou: apps('read'),
  history: apps('read'),
  getStepInput: app('read'),
  config: factory('read'),
  digest: { ...factory('read'), rowsByApp: 'read' },
  whoami: person,
  // Asking for work.
  request: app('triage'),
  // Approving a plan (decision 103). `run/level.ts` holds a run's requester to `accept`'s role too.
  accept: app('triage'),
  adjust: app('triage'),
  // Deciding.
  cancel: app('write'),
  answer: app('write'),
  retry: app('write'),
  close: app('write'),
  // Run control.
  kill: {
    byInput: {
      key: app('write'),
      app: { ...app('maintain'), orFactory: 'admin' },
      all: factory('admin'),
    },
  },
  pause: factory('maintain'),
  resume: {
    byInput: {
      all: factory('maintain'),
      app: { ...app('maintain'), orFactory: 'maintain' },
    },
  },
  replay: { ...factory('maintain'), rowsByApp: 'maintain' },
  takeover: { ...app('admin'), orFactory: 'admin' },
  undo: { ...app('admin'), orFactory: 'admin' },
  // Factory-wide.
  onboard: { ...factory('write'), target: 'admin' },
  settingsPropose: factory('write'),
  operations: { ...factory('read'), rowsByApp: 'read' },
  machines: factory('maintain'),
  vmToolchains: factory('maintain'),
  slots: { ...factory('maintain'), rowsByApp: 'read' },
  // The factory's view of one app.
  pipeline: { ...factory('read'), andApp: 'read' },
  skills: { ...factory('read'), andApp: 'read' },
  agents: { ...factory('read'), andApp: 'read' },
  // The Security & access screen (spec SA/RV §4.1).
  accessPeople: { ...factory('read'), rowsByApp: 'read' },
  accessChecks: factory('read'),
  accessDecisions: { ...factory('read'), rowsByApp: 'read' },
  // Reviews from the console (spec SA/RV §4.1): the card is a read of one item's app; approving and
  // requesting changes are decisions, `write` on that app's repository, read live by their handler.
  reviewCard: app('read'),
  approve: app('write'),
  requestChanges: app('write'),
  // Optional reads of one app or across apps.
  ask: apps('read'),
  learnSuggestions: apps('read'),
  externalStatus: apps('read'),
  contextFiles: app('read'),
  contextFile: app('read'),
  // Chat account linking.
  chatWhoami: person,
  chatLinkCode: person,
  chatUnlink: person,
} as const satisfies Record<RoleAction, RoleNeed | RoleNeedByInput>;

/**
 * The team chat door's decision routes (`TEAM_CHAT_DECISION_ACTIONS`) have no `levelAs`: today the
 * configured-owner check gates them. Each counts as the action it stands for, so the gate that
 * replaces that check (plan item 7) has a row: `confirm` accepts, and `decisionDoor` only reads.
 * (`TEAM_CHAT_ACTIONS` map through their own `levelAs`, and the raw item routes, `visuals` and
 * `explain`, need `read` on the item's app.)
 */
export const CHAT_DECISION_ROLE_AS = {
  decisionDoor: 'whoami',
  accept: 'accept',
  adjust: 'adjust',
  confirm: 'accept',
  cancel: 'cancel',
  answer: 'answer',
} as const satisfies Record<TeamChatDecisionName, RoleAction>;

/**
 * The need of one call. `kill`: `{all}`, `{app}` or `{key}`, the widest key first, so an input
 * holding two never gets the weaker need. `resume`: `{app}` alone is one app; anything else is
 * everything. Any other action ignores `input`. A `kill` input with none of the three keys needs
 * the control repository's `admin` (fail closed): the action's own schema refuses it first anyway.
 */
export function roleNeedFor(action: RoleAction, input?: unknown): RoleNeed {
  const row: RoleNeed | RoleNeedByInput = ACTION_ROLES[action];
  if (!('byInput' in row)) return row;
  const keys = typeof input === 'object' && input !== null ? Object.keys(input) : [];
  if (action === 'resume') {
    return keys.length === 1 && keys[0] === 'app' ? ACTION_ROLES.resume.byInput.app : ACTION_ROLES.resume.byInput.all;
  }
  if (keys.includes('all')) return ACTION_ROLES.kill.byInput.all;
  if (keys.includes('app')) return ACTION_ROLES.kill.byInput.app;
  if (keys.includes('key')) return ACTION_ROLES.kill.byInput.key;
  return factory('admin');
}

/**
 * Whether the roles held meet a need. `rowsByApp` is not checked here: the gate filters rows per app. `appRole` is the role on the app's repository (`app`, each
 * app for `apps`, and `andApp`), `factoryRole` on the control repository, `targetRole` on the
 * repository an `onboard` names. `null` or absent holds nothing.
 */
export function roleMeets(
  need: RoleNeed,
  held: { appRole?: GitHubRole | null; factoryRole?: GitHubRole | null; targetRole?: GitHubRole | null },
): boolean {
  if (need.scope === 'person') return true;
  const appRole = held.appRole ?? null;
  const factoryRole = held.factoryRole ?? null;
  const own = need.scope === 'factory' ? factoryRole : appRole;
  const base =
    roleAtLeast(own, need.role) || (need.orFactory !== undefined && roleAtLeast(factoryRole, need.orFactory));
  if (!base) return false;
  if (need.andApp !== undefined && !roleAtLeast(appRole, need.andApp)) return false;
  return need.target === undefined || roleAtLeast(held.targetRole ?? null, need.target);
}
