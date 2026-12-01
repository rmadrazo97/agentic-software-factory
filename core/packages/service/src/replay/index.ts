// The replay module (plan-v0.8 3.6, V8-10): the set, the runs, the grader and the table.
// `replayModule` is still V8-0's SCAFFOLD: it registers the `replay` action and refuses it until
// V8-10 wires `createReplay` into it (and V8-9 builds `runStep`'s replay form). A refusal starts
// nothing and publishes nothing.
import { ApiError } from '@asf/api';
import type { Module } from '../context.js';

export { buildBrief, candidateOf, isTestPath, REPLAY_CANDIDATE_ROWS, readCandidates } from './candidates.js';
export { GRADER_ENV, heldOutFiles, REPLAY_TEST_TIMEOUT_MS, ReplayGrader } from './grader.js';
export * from './proposed-contract.js';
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

export const replayModule: Module = {
  name: 'replay',
  register(_ctx, http) {
    http.handle('replay', async () => {
      throw new ApiError('refused', 'replay is not built yet', 'replay-not-built');
    });
  },
};
