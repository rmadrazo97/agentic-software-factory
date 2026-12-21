// GitHub sign-in, plan item 3 (decision github-signin §5.5, owner's yes 2026-12-21): GitHub is the
// only access list. A person's role is GitHub's own role on a repository, one of the five below; it
// replaces the three levels (`PERSON_LEVELS`). An app's repository governs that app's actions, and
// the control repository governs the factory-wide ones. This file is the contract only: the role
// type and the table of what each action needs. Nothing reads it until `access.fromGitHub` is on
// (plan items 4 to 9); while it is off the owner stays the only decider and nothing changes.
import { z } from 'zod';
import type { ActionName, OptionalActionName } from './actions.js';

/**
 * GitHub's repository roles, weakest first. A custom role counts as its base role. On a personal
 * account a collaborator is always `write` and the owner `admin`; `read`, `triage` and `maintain`
 * need an organisation. Not a role: no access at all, which is `null` wherever a role is held.
 */
export const GITHUB_ROLES = ['read', 'triage', 'write', 'maintain', 'admin'] as const;
export type GitHubRole = (typeof GITHUB_ROLES)[number];
export const GitHubRoleSchema = z.enum(GITHUB_ROLES);

/** True when `held` reaches `needed` (`admin` > `maintain` > `write` > `triage` > `read`); `null` holds nothing. */
export function roleAtLeast(held: GitHubRole | null, needed: GitHubRole): boolean {
  return held !== null && GITHUB_ROLES.indexOf(held) >= GITHUB_ROLES.indexOf(needed);
}

/**
 * Whose repository a role is read on:
 * - `app`: the repository of the one app the input names, or the app of the item its `key` names.
 * - `apps`: a read across apps. Each row is shown only for an app on whose repository the person
 *   holds the role; the control repository opens no app (§5.5).
 * - `factory`: the control repository.
 * - `person`: any signed-in person, no role (what they may do, and the "ask for access" page).
 */
export const ROLE_SCOPES = ['app', 'apps', 'factory', 'person'] as const;
export type RoleScope = (typeof ROLE_SCOPES)[number];

/**
 * What one action needs. `role` is on the `scope`'s repository (absent for `person`).
 * `orFactory`: a control-repository role that also suffices, whatever the app (admin's "undo and
 * takeover anywhere"). `target`: a role the person must also hold on the repository the input
 * names (`onboard`: "a repo they admin").
 */
export type RoleNeed =
  | { readonly scope: 'person' }
  | {
      readonly scope: Exclude<RoleScope, 'person'>;
      readonly role: GitHubRole;
      readonly orFactory?: GitHubRole;
      readonly target?: GitHubRole;
    };

/** An action whose need depends on which of its input shapes was sent (`kill`, `resume`). */
export interface RoleNeedByInput {
  readonly byInput: Readonly<Record<string, RoleNeed>>;
}

/** Every action a person invokes: the catalogue, the optional actions and `undo`. */
export type RoleAction = ActionName | OptionalActionName | 'undo';

const person = { scope: 'person' } as const;
const app = (role: GitHubRole) => ({ scope: 'app', role }) as const;
const apps = (role: GitHubRole) => ({ scope: 'apps', role }) as const;
const factory = (role: GitHubRole) => ({ scope: 'factory', role }) as const;

/**
 * The role each action needs (§5.5). Reads are `read`; asking for work is `triage`; deciding
 * (accept, adjust, cancel, answer, retry, close, stop one item) is `write`; pausing, resuming and
 * killing one app is `maintain`; undo, takeover and stopping everything are `admin`. Choices the
 * section leaves open, each the stricter reading:
 * - `close` closes an agent-raised item, never a person's own request, so it is a decision (`write`).
 * - `pipeline`, `skills` and `agents` name an app, so they need `read` on that app's repository.
 * - `replay` names a runner, not an app, so it is the control repository's `maintain`.
 * - `digest` and `operations` are factory-wide, so they are the control repository's `read`.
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
  digest: factory('read'),
  whoami: person,
  // Asking for work.
  request: app('triage'),
  // Deciding.
  accept: app('write'),
  adjust: app('write'),
  cancel: app('write'),
  answer: app('write'),
  retry: app('write'),
  close: app('write'),
  // Run control.
  kill: {
    byInput: {
      key: app('write'),
      app: app('maintain'),
      all: factory('admin'),
    },
  },
  pause: factory('maintain'),
  resume: {
    byInput: {
      all: factory('maintain'),
      app: app('maintain'),
    },
  },
  replay: factory('maintain'),
  takeover: { ...app('admin'), orFactory: 'admin' },
  undo: { ...app('admin'), orFactory: 'admin' },
  // Factory-wide.
  onboard: { ...factory('write'), target: 'admin' },
  settingsPropose: factory('write'),
  operations: factory('read'),
  machines: factory('read'),
  vmToolchains: factory('read'),
  slots: factory('read'),
  // Optional reads of one app or across apps.
  ask: apps('read'),
  learnSuggestions: apps('read'),
  externalStatus: apps('read'),
  contextFiles: app('read'),
  contextFile: app('read'),
  pipeline: app('read'),
  skills: app('read'),
  agents: app('read'),
  // Chat account linking.
  chatWhoami: person,
  chatLinkCode: person,
  chatUnlink: person,
} as const satisfies Record<RoleAction, RoleNeed | RoleNeedByInput>;

/**
 * The need of one call. `kill`: `{key}`, `{app}` or `{all}`. `resume`: `{app}`, else everything.
 * Any other action ignores `input`. An input that matches no shape needs the control repository's
 * `admin` (fail closed): the action's own schema refuses it first anyway.
 */
export function roleNeedFor(action: RoleAction, input?: unknown): RoleNeed {
  const row: RoleNeed | RoleNeedByInput = ACTION_ROLES[action];
  if (!('byInput' in row)) return row;
  const has = (k: string) => typeof input === 'object' && input !== null && k in input;
  if (action === 'kill') {
    if (has('key')) return ACTION_ROLES.kill.byInput.key;
    if (has('app')) return ACTION_ROLES.kill.byInput.app;
    if (has('all')) return ACTION_ROLES.kill.byInput.all;
  }
  if (action === 'resume') return has('app') ? ACTION_ROLES.resume.byInput.app : ACTION_ROLES.resume.byInput.all;
  return factory('admin');
}

/**
 * Whether the roles held meet a need. `appRole` is the role on the app's repository (`app`, and
 * each app for `apps`), `factoryRole` on the control repository, `targetRole` on the repository an
 * `onboard` names. `null` or absent holds nothing.
 */
export function roleMeets(
  need: RoleNeed,
  held: { appRole?: GitHubRole | null; factoryRole?: GitHubRole | null; targetRole?: GitHubRole | null },
): boolean {
  if (need.scope === 'person') return true;
  const own = need.scope === 'factory' ? (held.factoryRole ?? null) : (held.appRole ?? null);
  const base =
    roleAtLeast(own, need.role) ||
    (need.orFactory !== undefined && roleAtLeast(held.factoryRole ?? null, need.orFactory));
  if (!base) return false;
  return need.target === undefined || roleAtLeast(held.targetRole ?? null, need.target);
}
