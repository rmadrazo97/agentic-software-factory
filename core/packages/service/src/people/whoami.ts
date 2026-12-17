// Inbox `whoami`: who the caller is on this door, and whether the owner's decisions and the run
// control actions would pass their gates now. Read only. It mirrors the gates, it does not replace
// them: every action still checks for itself.
// - A door's own token is the owner's credential (`kill` and the CLI's decisions read it so), except
//   the console's, which is no person: there `login` is null until a user token names one.
// - Decisions (`intake/decision.ts`, `intake/accept.ts`): owner only, on a door that holds `accept`
//   and is on in `decisionDoors`. On the CLI the API token is the owner's, and a user token through
//   it must be the owner's (`decision.ts` checks the person); the console's are the verified owner's.
//   So false on MCP and Slack. Not covered: `answer` under the requester rule (every door), and
//   Slack's chat decisions (`intake/chat-decision.ts`), which have their own route.
// - Run control: Build or above, and on the console a signed-in person (`CONSOLE_SIGNED_IN_ACTIONS`).
import {
  type ActionInput,
  type ActionOutput,
  CONSOLE_PROOF_MAX_AGE_MS,
  type DecisionDoorsConfig,
  decisionDoorOn,
  decisionDoorsOf,
  doorHolds,
} from '@asf/api';
import type { Caller } from '../context.js';
import { atLeast, requiredLevel } from './levels.js';

export function whoami(
  config: DecisionDoorsConfig | null,
  input: ActionInput<'whoami'>,
  caller: Caller,
  now: Date,
): ActionOutput<'whoami'> {
  const onConsole = caller.door === 'console';
  const user = caller.user ?? null;
  // Nobody signed in on the console: reads run at the owner's level, but no one is named.
  const login = user?.login ?? (onConsole ? null : caller.owner.login);
  const owner = user !== null ? user.id === caller.owner.id : !onConsole;
  const level = caller.person?.level ?? null;
  const decides = owner && doorHolds(caller.door, 'accept') && decisionDoorOn(config, caller.door);
  // No level read (no applied config): the owner acts as before, anyone else does not.
  const acts = (level !== null ? atLeast(level, requiredLevel('retry')) : owner) && (!onConsole || user !== null);
  return {
    login,
    level,
    owner,
    canDecide: decides,
    canAct: acts,
    ...freshUntil(input, onConsole, now),
    decisionDoors: decisionDoorsOf(config),
  };
}

/** The end of the console's 8-hour sign-in proof, when it sent a sign-in that is not in the future. */
function freshUntil(input: ActionInput<'whoami'>, onConsole: boolean, now: Date): { signInFreshUntil?: string } {
  // The console's own field (`consoleInput`); no other door's input can carry it.
  const at = onConsole ? (input as { signedInAt?: string }).signedInAt : undefined;
  if (at === undefined) return {};
  const t = Date.parse(at);
  if (!Number.isFinite(t) || t > now.getTime()) return {};
  return { signInFreshUntil: new Date(t + CONSOLE_PROOF_MAX_AGE_MS).toISOString() };
}
