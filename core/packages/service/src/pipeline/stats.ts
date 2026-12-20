// The pipeline read's stats: which stored steps are a stage's. A stage is counted only where the store
// itself tells its steps apart from every other stage's; anything else is null ("not counted
// separately"), never a guess. What the store records of a step: its kind (`run_steps.kind`), whether
// it has a run (triage and the session lane's review have none), and the run's agent (`runs.agent`;
// the engine gives an event run the sre card exactly when it is `core:sre`, run/executor.ts).
//
// | stage              | steps counted                                | includes (when in the blueprint) |
// |--------------------|----------------------------------------------|----------------------------------|
// | triage             | kind triage, no run                          |                                  |
// | spec               | kind spec                                    |                                  |
// | build              | kind build, run agent not core:sre           |                                  |
// | event-build        | kind build, run agent core:sre               |                                  |
// | verify             | kind verify, in a run                        | review (the agent's verify steps)|
// | fix                | kind fix, run agent not core:sre             | conflict-fix (same kind)         |
// | event-fix          | kind fix, run agent core:sre                 | event-conflict-fix               |
// | session            | kind verify, no run                          |                                  |
// | ask                | kind ask                                     |                                  |
// | onboard            | kind onboard                                 |                                  |
// | scan-*             | kind scan, run agent = the worker's agentRef | (null: no agentRef, or two such) |
// | merge              | wait: live = runs waiting on review now (`state` waiting, `wait_kind` review); steps30d 0 |
// | conflict-fix       | null: a fix step; its cause is only in the run log, not on the step              |
// | event-conflict-fix | null: as conflict-fix                                                              |
// | review             | null: a verify-kind step, told apart only by the run log's order                 |
// | context-review     | null: the curator's review runs no step of that kind today                       |
// | any other stage id | null                                                                               |
import {
  type AppStepStats,
  type AppStepStatsGroup,
  PIPELINE_LIMITS,
  type PipelineOutcome,
  type PipelineStage,
  type PipelineStageStats,
  type PipelineWorker,
  type StepState,
} from '@asf/api';

/** The agent of an event run (`run/executor.ts`: the sre card). */
export const EVENT_RUN_AGENT = 'core:sre';

type Select = (g: AppStepStatsGroup) => boolean;

const notEvent = (g: AppStepStatsGroup) => g.inRun && g.agent !== EVENT_RUN_AGENT;
const event = (g: AppStepStatsGroup) => g.inRun && g.agent === EVENT_RUN_AGENT;

/** The fixed table above, by stage id. */
export const STAGE_STEPS: ReadonlyMap<string, Select> = new Map<string, Select>([
  ['triage', (g) => g.kind === 'triage' && !g.inRun],
  ['spec', (g) => g.kind === 'spec'],
  ['build', (g) => g.kind === 'build' && notEvent(g)],
  ['event-build', (g) => g.kind === 'build' && event(g)],
  ['verify', (g) => g.kind === 'verify' && g.inRun],
  ['fix', (g) => g.kind === 'fix' && notEvent(g)],
  ['event-fix', (g) => g.kind === 'fix' && event(g)],
  ['session', (g) => g.kind === 'verify' && !g.inRun],
  ['ask', (g) => g.kind === 'ask'],
  ['onboard', (g) => g.kind === 'onboard'],
]);

/** The stages counted inside another's (`includes`): theirs are null. */
export const COUNTED_INSIDE: ReadonlyMap<string, readonly string[]> = new Map([
  ['verify', ['review']],
  ['fix', ['conflict-fix']],
  ['event-fix', ['event-conflict-fix']],
]);

/** The merge stage: a wait, not a step; the store has the runs in the review wait now. */
export const MERGE_STAGE = 'merge';

/** The security pack's scan stages: a scan step of the stage worker's agent (its `agentRef`). */
const SCAN_STAGE = /^scan-/;

const own = <T>(r: Readonly<Record<string, T>>, k: string): T | undefined => (Object.hasOwn(r, k) ? r[k] : undefined);

/** The selector of `stage`, or null when no stored step kind maps to it alone. */
export function selectorOf(
  stage: PipelineStage,
  workers: Readonly<Record<string, PipelineWorker>>,
  stages: readonly PipelineStage[] = [stage],
): Select | null {
  const fixed = STAGE_STEPS.get(stage.id);
  if (fixed) return fixed;
  if (SCAN_STAGE.test(stage.id)) {
    const agent = own(workers, stage.worker)?.agentRef ?? null;
    if (agent === null) return null;
    // Two scan stages of the same agent could not be told apart: neither is counted.
    const same = stages.filter((o) => SCAN_STAGE.test(o.id) && own(workers, o.worker)?.agentRef === agent);
    if (same.length > 1) return null;
    return (g) => g.kind === 'scan' && g.inRun && g.agent === agent;
  }
  return null;
}

const OUTCOME: Record<StepState, PipelineOutcome> = {
  ok: 'passed',
  failed: 'failed',
  killed: 'failed',
  running: 'running',
};

/**
 * One stage's stats from the groups it selects. The store groups by exactly what the table reads, so
 * a mapped stage selects one group. Were it ever several, counts still add up, but a median and an
 * order across groups are not derivable from theirs: then `medianMs` is null and `recent` empty.
 */
function statsOf(groups: AppStepStatsGroup[], includes: string[]): PipelineStageStats {
  const one = groups.length === 1 ? groups[0] : undefined;
  return {
    steps30d: groups.reduce((n, g) => n + g.started, 0),
    live: groups.reduce((n, g) => n + g.running, 0),
    medianMs: one ? one.medianMs : null,
    recent: one ? one.recent.slice(-PIPELINE_LIMITS.recent).map((s) => OUTCOME[s]) : [],
    wait: false,
    includes,
  };
}

/**
 * Stats for every stage, in a record with no prototype (any id is an own key): null where no stored
 * step kind maps to it.
 */
export function stageStats(
  stages: readonly PipelineStage[],
  workers: Readonly<Record<string, PipelineWorker>>,
  stats: AppStepStats,
): Record<string, PipelineStageStats | null> {
  const ids = new Set(stages.map((s) => s.id));
  const out: Record<string, PipelineStageStats | null> = Object.create(null);
  for (const s of stages) {
    if (s.id === MERGE_STAGE) {
      out[s.id] = { steps30d: 0, live: stats.reviewWaits, medianMs: null, recent: [], wait: true, includes: [] };
      continue;
    }
    const select = selectorOf(s, workers, stages);
    const includes = (COUNTED_INSIDE.get(s.id) ?? []).filter((id) => ids.has(id));
    out[s.id] = select === null ? null : statsOf(stats.groups.filter(select), includes);
  }
  return out;
}
