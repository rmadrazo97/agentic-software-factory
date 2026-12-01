// The `onboard` module (v0.3, V3-14; plan-v0.3 §3.4, invariant 26): the `onboard` action (the
// estimate, `action.ts`) and the control-repo pull request (`ControlPublisher`, `control.ts`).
// The run's step sequence (one `onboard` step, the control pull request first, the `AGENTS.md`
// pull request second) is the run module's (V3-10); the run's end (both pull requests merged by
// a person → `done`, either closed → `cancelled`) is the review poller's (V3-12,
// `review/onboarding.ts`), so one writer moves it. V3-15 wires `createControlPublisher` into
// `ServiceContext.controlPublisher`. v0.5 (V5-8): the service-computed gate gaps (`gaps.ts`).
import type { Module } from '../context.js';
import { handleOnboard } from './action.js';

export { DAY_MS, handleOnboard, ONBOARD_TEXT_DAYS, type OnboardActionDeps } from './action.js';
export type { OnboardV08Deps } from './control.js';
export {
  autoMergeKept,
  type ControlPrPatch,
  type ControlPublisherDeps,
  createControlPublisher,
  ONBOARD_REFUSAL_REASON,
  ONBOARD_REFUSALS,
  type OnboardRefusal,
  OnboardRefused,
  onboardRepo,
} from './control.js';
// v0.8 (V8-7, plan-v0.8 3.5): levels 1 to 4, the history gate and aggregates, step 5's drafts.
export { draftFiles, handoverMd, verifySkillMd } from './drafts.js';
export { canonicalRepoUrl, countRepo, onboardBrief, onboardLimits } from './estimate.js';
export {
  CODE_HEALTH_WORKFLOW_PATHS,
  DIFF_COVERAGE_WORKFLOW_PATHS,
  type GapForge,
  type GateFacts,
  gateGaps,
  onboardGateGaps,
  readGateFacts,
} from './gaps.js';
export { onboardStepFacts, type StepFacts, type StepFactsDeps } from './gate.js';
export { readHistory } from './history.js';
export { ackLine, ackState, scanFingerprint, scanHistory } from './history-secrets.js';
export { appTriggers, assessLevel, proposedTriggers, triggerAllowed, triggersKept } from './levels.js';
export { ciOnEveryPr, codeownersCovers, contractCheckRequired, readRepoFacts } from './repo-facts.js';
export { checkReport } from './report.js';

export const onboardModule: Module = {
  name: 'onboard',
  register(ctx, http) {
    http.handle('onboard', (input, caller) => handleOnboard(ctx, input, caller));
  },
};
