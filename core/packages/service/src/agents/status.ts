// The Agents read's status rules: whether each agent runs for an app, as the launcher itself decides
// it. Each rule calls the function the launcher calls (named on the rule), never a copy of its logic.
// Where the factory reports no such decision the status is `unknown` ("not reported"), never a guess.
// The reasons are the service's fixed copy: no file or config text is put in them, only app names and
// fixed words the config holds (event kinds).
import {
  type AgentStatus,
  CURATOR_AGENT,
  type DeployConfig,
  type EffectiveConfig,
  EVENT_KINDS,
  type ReviewKitState,
} from '@asf/api';
import { appTriggers, triggerAllowed } from '../onboard/levels.js';
import { selectedRoute } from '../run/key-route.js';
import { LaneUnreadable, laneMax } from '../session/slots.js';
import { alertAgentOf } from '../triggers/alert.js';
import { scheduleAgentRunnable, scheduledLanes } from '../triggers/clock.js';

export interface StatusFacts {
  config: EffectiveConfig;
  app: string;
  deploy: Pick<DeployConfig, 'hooks' | 'schedules' | 'ask'> | undefined;
  /** `reviewKitState` for the applied config (undefined: the switch is off, or the pack did not load). */
  reviewKit: ReviewKitState | undefined;
  /**
   * The ask door's switch as the service serves it (`askServingFor` → `AskServing.on()`); null when the
   * store has no ask port, so nothing is served.
   */
  askOn: boolean | null;
}

/** What a worker is, for the rules: its id, its agent ref, and which fixed role it fills. */
export interface StatusAgent {
  id: string;
  agentRef: string | null;
  /** The development lane's intake (`lane.intake`): the worker of the triage stage. */
  intake: boolean;
  /** The session review's worker (the session stage's). */
  session: boolean;
  /** The review agent's worker (the review stage's). */
  review: boolean;
  /** The onboard stage's worker. */
  onboard: boolean;
  /** The ask stage's worker (`core:answer`). */
  answer: boolean;
  /** A worker of a pinned add-on pack whose stages are scan stages (`scan-*`). */
  scan: boolean;
}

export interface Status {
  status: AgentStatus;
  reason: string;
}

const NOT_REPORTED: Status = { status: 'unknown', reason: 'Not reported: the factory does not say whether it runs' };

/** The event kinds `app`'s merged Policy lists (`events/poll.ts` `pollSreEvents`: `policy.apps.<app>.triggers`). */
export function eventKindsOf(config: Pick<EffectiveConfig, 'policy'>, app: string): string[] {
  const policy = Object.hasOwn(config.policy.apps, app) ? config.policy.apps[app] : undefined;
  return (policy?.triggers ?? []).filter((t) => (EVENT_KINDS as readonly string[]).includes(t));
}

/** True when the clock fires `agent`'s schedule for `app` (`triggers/clock.ts` `scheduledLanes`). */
function scheduledFor(f: StatusFacts, agent: string): boolean {
  return scheduledLanes(f.config, f.deploy?.schedules).some((s) => s.app === f.app && s.agent === agent);
}

/** Why a schedule lane of `agent` does not fire for the app, in the order `scheduledLanes` checks. */
function scheduleGap(f: StatusFacts, agent: string): string {
  const lanes = Object.entries(f.config.scanLanes ?? {}).filter(
    ([, l]) => l.trigger === 'schedule' && l.agent === agent,
  );
  if (lanes.length === 0) return 'No schedule lane in factory.yaml names it';
  const crons = f.deploy?.schedules ?? {};
  if (!lanes.some(([name]) => Object.hasOwn(crons, name))) return 'Its schedule lane has no cron in the deployment';
  return `${f.app} does not list the schedule trigger`;
}

/**
 * The status of one agent for the input app. Rules, each mirroring the decision it cites:
 * - development lane `agent` (`lane.agent`) and `intake`: the lane always runs (`EffectiveLane`).
 * - review: `policy.reviewAgent`, then the locked pack's review kit (`reviewKitState`,
 *   `review/kit-notice.ts`): without one every agent review is refused.
 * - `core:sre`: the app's Policy event triggers (`pollSreEvents` reads `policy.apps.<app>.triggers`).
 * - the curator (`core:context-review`): the clock's `scheduledLanes` for the app (`curateOnce` itself
 *   passes a fixed `['schedule']` to `curatorSwitch`, so the per-app gate is the clock's).
 * - `core:answer`: the ask door's switch as served (`askServingFor`, `askSwitch`).
 * - session: `laneMax` (`session/slots.ts`): `min(attended.maxOpenPRs, ceilings.maxOpenPRs)`, 0 is off.
 * - scan agents: a schedule lane the clock fires for the app (`scheduledLanes`, `scheduleAgentRunnable`),
 *   or an alert source of the app whose field set names the agent (`alertAgentOf`), with `alert`
 *   allowed for the app (`triggerAllowed`) on a route other than `seat` (`handleAlert`).
 * - onboard: `factory onboard` starts it whenever a person onboards an app.
 * - anything else: `unknown`.
 */
export function agentStatus(a: StatusAgent, f: StatusFacts): Status {
  const { config, app } = f;
  if (a.agentRef !== null && a.agentRef === config.lane.agent)
    return { status: 'active', reason: `The ${config.lane.name} lane runs it for every accepted request` };
  if (a.intake) return { status: 'active', reason: `The ${config.lane.name} lane's intake: it triages every request` };
  if (a.review) {
    if (!config.policy.reviewAgent)
      return { status: 'off', reason: 'The review agent is off: no local policy sets reviewAgent' };
    if (f.reviewKit === 'missing')
      return { status: 'off', reason: 'No review kit in the locked core pack: every agent review is refused' };
    if (f.reviewKit === 'ok')
      return { status: 'active', reason: 'policy.reviewAgent is on and the locked pack has its kit' };
    return { status: 'unknown', reason: 'policy.reviewAgent is on, but the locked core pack could not be read' };
  }
  if (a.agentRef === 'core:sre') {
    const kinds = eventKindsOf(config, app);
    return kinds.length === 0
      ? { status: 'off', reason: `${app} lists no event trigger (${EVENT_KINDS.join(', ')})` }
      : { status: 'active', reason: `${app} lists ${kinds.join(', ')}` };
  }
  if (a.agentRef === CURATOR_AGENT) {
    return scheduledFor(f, CURATOR_AGENT)
      ? { status: 'active', reason: `A schedule lane runs it for ${app}` }
      : { status: 'off', reason: scheduleGap(f, CURATOR_AGENT) };
  }
  if (a.answer) {
    if (f.askOn === null) return { status: 'off', reason: 'This service does not serve ask (no ask log)' };
    if (f.askOn) return { status: 'active', reason: 'The ask switch is on' };
    return {
      status: 'off',
      reason:
        f.deploy?.ask === false
          ? 'The host turned ask off (deploy ask: false)'
          : 'The ask switch is off: the locked core pack has no answer agent',
    };
  }
  if (a.session) {
    let n: number;
    try {
      n = laneMax(config);
    } catch (e) {
      if (e instanceof LaneUnreadable) return NOT_REPORTED;
      throw e;
    }
    if (n > 0) return { status: 'active', reason: `${n} session review slot${n === 1 ? '' : 's'}` };
    return {
      status: 'off',
      reason: config.attended === null ? 'No attended lane in factory.yaml' : 'The session lane has 0 review slots',
    };
  }
  if (a.scan && a.agentRef !== null) {
    const ref = a.agentRef;
    if (scheduledFor(f, ref) && scheduleAgentRunnable(config, ref))
      return { status: 'active', reason: `A schedule lane runs it for ${app}` };
    const hooks = f.deploy?.hooks ?? null;
    const sources = (hooks?.sources ?? []).filter((s) => s.app === app && alertAgentOf(s) === ref);
    if (sources.length > 0 && triggerAllowed(config, app, 'alert', hooks)) {
      if (selectedRoute(config) === 'seat') return { status: 'off', reason: 'Alert runs never use the seat route' };
      return { status: 'active', reason: `An alert source runs it for ${app}` };
    }
    if (sources.length > 0) return { status: 'off', reason: `${app} does not list the alert trigger` };
    // A schedule lane names it, but the clock does not fire it for this app: say which part is missing.
    const scheduled = Object.values(config.scanLanes ?? {}).some((l) => l.trigger === 'schedule' && l.agent === ref);
    const triggers = appTriggers(config, app) ?? [];
    return {
      status: 'off',
      reason:
        scheduled && triggers.includes('schedule')
          ? scheduleGap(f, ref)
          : `No schedule lane or alert source runs it for ${app}`,
    };
  }
  if (a.onboard) return { status: 'active', reason: 'Runs when a person onboards an app' };
  return NOT_REPORTED;
}
