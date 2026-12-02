// The `raise` tool's sink (plan-v0.5 §3.1; inv-39, inv-41). The MCP door parses the payload and
// hands it here with the run token's hash; everything the decision rests on is read here, from
// the step row and the effective config, never from the door or the harness (a fooled harness
// changes nothing). Raised text is data: it is scanned and masked before the store sees it, and
// nothing here logs, echoes or returns it. The agent learns the item key or a refusal code.
import {
  type AdmitRaiseResult,
  type AlertRaiseInput,
  type EffectiveConfig,
  type RaiseAnswer,
  type RaiseFacts,
  type RaiseInput,
  type Store,
  StoreConflictError,
} from '@asf/api';
import {
  decideRaise,
  parseRaiseInput,
  prepareRaise,
  raiseAnswer,
  raiseCaps,
  raiseFacts,
  scanRaiseText,
} from '@asf/raise';
import type { Clock } from '@asf/seams';
import type { AppliedConfig, ServiceLogger } from '../context.js';

export interface RaiseSinkDeps {
  store: Pick<Store, 'findRunningStepByTokenHash' | 'getRun' | 'admitRaise'>;
  factory: Pick<AppliedConfig, 'current'>;
  clock: Pick<Clock, 'now'>;
  log: ServiceLogger;
  /**
   * v0.8 agentic defence (VS-6): the `tools` of an `alert` run's add-on agent (`security:<name>`), as
   * the security pack the step launched with declares them; null or absent: none (fail closed).
   */
  alertAgentTools?: (agent: string) => readonly string[] | null;
  /**
   * v1.x ASK (wave 1): the `tools` of the locked core pack's `core:answer` agent, which an `ask`
   * step's raise is held to (never the development lane's); null or absent: none (fail closed).
   */
  answerAgentTools?: () => readonly string[] | null;
}

/** The answer to a token with no running step of a run: nothing is stored or logged (no run to log on). */
const NOT_ALLOWED: RaiseAnswer = { refused: 'not-allowed' };

/**
 * The facts of 3.1 step 3 from the step and the config. With no applied config the tool is not
 * allowed (fail closed); the store then logs that refusal once for the run.
 */
export function factsFor(
  config: EffectiveConfig | null,
  stepKind: string,
  input: RaiseInput | AlertRaiseInput,
): RaiseFacts {
  if (!config) {
    return { toolAllowed: false, appAllowed: false, hiddenText: scanRaiseText(input), caps: raiseCaps({}) };
  }
  return raiseFacts({
    input,
    stepKind,
    agentTools: config.lane.agentTools,
    ceilings: config.policy.ceilings,
    config,
  });
}

/** `RaiseSink.raise`: never throws; a failure is a `not-allowed` answer and one operator log line (codes only). */
export async function raiseFromRunToken(
  deps: RaiseSinkDeps,
  tokenHash: string,
  raw: RaiseInput | AlertRaiseInput,
): Promise<RaiseAnswer> {
  try {
    // Check 1: the token and a running step of a run. Triage and session reviews have no run.
    const step = await deps.store.findRunningStepByTokenHash(tokenHash);
    if (step?.state !== 'running' || step.runId === null) return NOT_ALLOWED;
    const run = await deps.store.getRun(step.runId);
    if (run?.state !== 'running') return NOT_ALLOWED;
    // v0.8 (3.6, inv-80): a replay run has no `raise`, whatever its step's token asks.
    if (run.trigger === 'replay') return NOT_ALLOWED;
    // v0.8 agentic defence (VS-6): a `scan` step raises only on an `alert` run, and an `alert` run
    // only from its `scan` step; there it may cite its own alert (evidence `alert`, checked later).
    // v1.x TRG: a `schedule` run's scan step likewise (its agent an add-on agent; no alert evidence).
    const scanRun = run.trigger === 'alert' || run.trigger === 'schedule';
    const scanStep = scanRun && step.kind === 'scan';
    if ((scanRun || step.kind === 'scan') && !scanStep) return NOT_ALLOWED;
    const alertScan = run.trigger === 'alert' && scanStep;
    // v1.x ASK: an `ask` step raises only on its own `ask` run, and an `ask` run only from that step.
    const askStep = run.trigger === 'ask' && step.kind === 'ask';
    if ((run.trigger === 'ask' || step.kind === 'ask') && !askStep) return NOT_ALLOWED;
    // The door parsed it; the sink is the authority, so it parses again (a bypassed door changes nothing).
    const parsed = parseRaiseInput(raw, { alertEvidence: alertScan });
    if (!parsed.ok) {
      deps.log.warn('raise.malformed', { fields: parsed.fields.length });
      return NOT_ALLOWED;
    }
    // v1.x wave 1 fix (security review 5): an `ask` run reads every repo its asker can read and an
    // untrusted question, so a gap it raises may quote another app's private context. Its raises are
    // always private (only the owner and the app's readers see them), whatever the agent asked for.
    // A security agent's scheduled scan raises privately too (its skill says so; the sink holds it).
    const forcePrivate = askStep || (scanStep && run.agent.startsWith('security:'));
    const input = forcePrivate ? { ...parsed.input, private: true } : parsed.input;

    // An alert run's tools are its add-on agent's (`raise` only, VS-2), read from the security pack
    // the launch loaded (`alertAgentTools`); never the development lane's.
    const applied = deps.factory.current();
    const alertTools = scanStep ? (deps.alertAgentTools?.(run.agent) ?? null) : null;
    const askTools = askStep ? (deps.answerAgentTools?.() ?? null) : null;
    const ownTools = scanStep ? alertTools : askStep ? askTools : undefined;
    const facts =
      ownTools !== undefined
        ? factsFor(
            applied && ownTools ? { ...applied, lane: { ...applied.lane, agentTools: [...ownTools] } } : null,
            step.kind,
            input,
          )
        : factsFor(applied, step.kind, input);
    // The mask runs whatever the decision: a refusal stores nothing, so masking early costs nothing.
    const prepared = prepareRaise(input);
    const admit = () => {
      const now = deps.clock.now();
      return deps.store.admitRaise({
        runId: run.id,
        raisedBy: run.agent,
        raise: prepared,
        facts,
        now,
        decide: (s) => decideRaise(facts, s, now),
      });
    };
    let result: AdmitRaiseResult;
    try {
      result = await admit();
    } catch (err) {
      // Store invariant 2: a backstop violation is a retry, never a second item. The retry reads a
      // fresh snapshot under the lock (an occurrence, or `one-per-run`).
      if (!(err instanceof StoreConflictError && err.code === 'unique')) throw err;
      result = await admit();
    }
    if ('admitted' in result) deps.log.info('raise.admitted', { runId: run.id, kind: result.admitted });
    // As the run log: one operator line per run and code, so a looping agent cannot fill it.
    else if (result.logged) deps.log.info('raise.refused', { runId: run.id, check: result.refused });
    return raiseAnswer(result);
  } catch (err) {
    deps.log.error('raise.failed', { error: err instanceof Error ? err.name : 'unknown' });
    return NOT_ALLOWED;
  }
}
