// V8-8 People (plan-v0.8 3.1, 3.5; inv-78): levels from host teams, the listener rule and
// `factory-admin forget`. Registers no HTTP action: doors call `people.authorize` before a
// handler runs, `run/**` calls `people.stepStart` before each step (V8-9), and `main.ts` checks
// `DeployConfig.listen` with `checkListen` / `boundMatches` and each request with `checkRequest`.
import { ApiError, type PeopleRefusal } from '@asf/api';

export { FORGET_USAGE, forgetCommand } from './forget.js';
export {
  ACCOUNTABLE_LEVEL,
  ACTION_LEVELS,
  atLeast,
  type HostTeam,
  levelFromRoster,
  mergeReach,
  namedSlugs,
  type ParsedTeam,
  parseHostTeam,
  type PersonAction,
  requiredLevel,
  type TeamMiss,
} from './levels.js';
export {
  type AddressClass,
  boundMatches,
  checkListen,
  checkRequest,
  classifyAddress,
  LISTEN_REFUSALS,
  type ListenRefusal,
  type RequestRefusal,
} from './listener.js';
export { createPeople, type PeopleDeps } from './people.js';
/** The stored actor of a person acting through a door: the opaque ID, never the forge ID (api, V8-0). */
export { personActor } from '@asf/api';
export type { ForgeTeams, PersonStore } from './types.js';

const MESSAGES: Readonly<Record<PeopleRefusal, string>> = {
  'not-a-member': 'you hold no level in this factory',
  'level-too-low': 'your level does not allow this action',
  'level-unreadable': 'levels could not be read; nothing was done',
};

/** The door's refusal for a person rule: fixed text, `refused` (inv-78: forge down → refused). */
export function peopleRefusal(rule: PeopleRefusal): ApiError {
  return new ApiError('refused', MESSAGES[rule], rule);
}

