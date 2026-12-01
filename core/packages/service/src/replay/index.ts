// The `replay` module (plan-v0.8 3.6, inv-80). SCAFFOLD (V8-0): it registers the `replay` action
// and refuses it until V8-10 builds the set, the runs (`StepExecutor.runReplayStep`, V8-9), the
// grader and the table over `@asf/release`'s `planReplay`/`scoreReplay`. A refusal starts nothing
// and publishes nothing.
import { ApiError } from '@asf/api';
import type { Module } from '../context.js';

export const replayModule: Module = {
  name: 'replay',
  register(_ctx, http) {
    http.handle('replay', async () => {
      throw new ApiError('refused', 'replay is not built yet', 'replay-not-built');
    });
  },
};
