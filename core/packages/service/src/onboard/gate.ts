// What an onboarding run needs before its `onboard` step starts (plan-v0.8 3.5; onboarding §3:
// the secret scan runs "before any model call"): the history gate and step 3's aggregates, which
// become the step's input (`OnboardInput.history`). The run module (V8-9's `run/**`) calls
// `onboardStepFacts` before `execStep` and fails the run `checks` on anything but `ok` (request
// §5). Reads only; writes nothing.
import type { EffectiveConfig, HistoryAggregates, Repo, Run, StoreQueries } from '@asf/api';
import type { Forge } from '@asf/seams';
import { denyFor } from '../mounts.js';
import { HISTORY_SCAN_LIMITS } from './constants.js';
import { readHistory } from './history.js';
import { ackState, scanHistory } from './history-secrets.js';
import { repoFixtures } from './secrets.js';

export interface StepFactsDeps {
  forge: Pick<Forge, 'mirror'>;
  store: Pick<StoreQueries, 'getAcceptedBrief'>;
  now: () => Date;
}

export type StepFacts =
  | { ok: true; history: HistoryAggregates | null; gate: 'clean' | 'acknowledged' }
  /** `unacknowledged`: a finding the accepted estimate does not name; `unreadable`: fail closed. */
  | { ok: false; why: 'unacknowledged' | 'unreadable' };

/** The history gate and the aggregates for `run`'s `onboard` step, at its start commit. */
export async function onboardStepFacts(
  deps: StepFactsDeps,
  i: { run: Pick<Run, 'workItemId' | 'appCommit'>; repo: Repo; config: Pick<EffectiveConfig, 'policy' | 'apps'> },
): Promise<StepFacts> {
  try {
    const { gitDir } = await deps.forge.mirror(i.repo);
    // Issue 24: the same fixture list as the estimate's scan, so the fingerprint can match.
    const fixtures = repoFixtures(i.config, i.repo)?.fixtures ?? [];
    const scan = await scanHistory(gitDir, i.run.appCommit, HISTORY_SCAN_LIMITS, fixtures);
    if (!scan.ok) return { ok: false, why: 'unreadable' };
    const accepted = await deps.store.getAcceptedBrief(i.run.workItemId);
    const gate = ackState(scan, accepted?.body.acceptance ?? null);
    if (gate === 'unacknowledged') return { ok: false, why: 'unacknowledged' };
    const policy = i.config.policy;
    const history = await readHistory({
      gitDir,
      head: i.run.appCommit,
      now: deps.now(),
      mode: policy.history ?? 'none',
      // v1.x MAP (fix round): deny as the checkout reads it, under the repo's app roots too.
      deny: denyFor(i.config, i.repo),
    });
    return { ok: true, history, gate };
  } catch {
    return { ok: false, why: 'unreadable' };
  }
}
