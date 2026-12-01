// A run start's class (plan-v0.7 3.3, ours; call 5), derived by the service, never by a run. Moved
// from route-anthropic `caps.ts` by V7-0.
import type { StartClass } from '@asf/api';

/** Service facts a start class is derived from. Nothing here comes from a run. */
export type StartFacts =
  | { kind: 'run'; trigger: string; acceptedByLevelHolder: boolean }
  | { kind: 'triage'; trigger: string; raisedBy: 'level-holder' | 'person' | 'agent' };

/**
 * `person-accepted`: a level-holder accepted the brief, or the triage of a level-holder's own request.
 * `alert`: the alert trigger. `background`: everything else (evidence re-runs, update, CI-failure and
 * scheduled triggers, replay, the triage of an agent-raised item).
 */
export function startClassOf(f: StartFacts): StartClass {
  if (f.trigger === 'alert') return 'alert';
  if (f.kind === 'run') return f.acceptedByLevelHolder ? 'person-accepted' : 'background';
  return f.raisedBy === 'level-holder' ? 'person-accepted' : 'background';
}
