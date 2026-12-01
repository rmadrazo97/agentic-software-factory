// The replay module (plan-v0.8 3.6, V8-10): the set, the runs, the grader and the table.
// `replayModule` registers the `replay` action and the module's tick over `createReplay`
// (`module.ts`). Until V8-9 builds `runStep`'s replay form, a run's step is refused and recorded
// `infra`; until an owner call names the baseline test command, no set is planned (`no-items`).
// A refusal starts nothing and publishes nothing.
import { replayModuleWith } from './module.js';

export {
  buildBrief,
  candidateOf,
  isTestPath,
  type MergedFilesReader,
  REPLAY_CANDIDATE_ROWS,
  readCandidates,
} from './candidates.js';
export {
  GRADE_SCRIPT,
  GRADER_ENV,
  heldOutFiles,
  PREPARE_SCRIPT,
  REPLAY_KIT_DIR,
  REPLAY_TEST_TIMEOUT_MS,
  ReplayGrader,
  replayScriptsOf,
} from './grader.js';
export {
  CANDIDATE_RUNNER,
  type ReplayWiring,
  replayExtrasFromContext,
  replayModuleWith,
  replayRunners,
} from './module.js';
export {
  createReplay,
  INCUMBENT_RUNNER,
  REPLAY_DEFAULT_SET_SIZE,
  type ReplayDeps,
  type ReplayExtras,
  type ReplayModule,
  replayDepsFromContext,
  replayWait,
} from './replay.js';
export * from './types.js';

export const replayModule = replayModuleWith();
