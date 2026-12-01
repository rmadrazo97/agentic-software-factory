// A run start's class (plan-v0.7 3.3, ours; call 5), derived by the service, never by a run. Moved
// from route-anthropic `caps.ts` by V7-0.
import type { StartClass } from '@asf/api';

/** Service facts a start class is derived from. Nothing here comes from a run. */
export type StartFacts =
  | {
      kind: 'run';
      trigger: string;
      acceptedByLevelHolder: boolean;
      /**
       * v0.8 agentic defence (plan-v0.8-security §4): the run's item is a security item: an `sre`
       * item of severity `critical` or `high` or from a `MAL-` record, or an accepted private item.
       * The caller reads it from the item (VS-3); absent is false (the run keeps v0.8's class).
       */
      securityItem?: boolean;
    }
  | { kind: 'triage'; trigger: string; raisedBy: 'level-holder' | 'person' | 'agent' };

/**
 * `security` (v0.8 agentic defence): the alert trigger, or a run of a security item. `person-accepted`:
 * a level-holder accepted the brief, or the triage of a level-holder's own request. `background`:
 * everything else (evidence re-runs, update, CI-failure and scheduled triggers, replay, the triage of
 * an agent-raised item). `alert` is no longer returned: it stays for old rows (claimed as `security`).
 */
export function startClassOf(f: StartFacts): StartClass {
  if (f.trigger === 'alert') return 'security';
  if (f.kind === 'run' && f.securityItem === true) return 'security';
  if (f.kind === 'run') return f.acceptedByLevelHolder ? 'person-accepted' : 'background';
  return f.raisedBy === 'level-holder' ? 'person-accepted' : 'background';
}
