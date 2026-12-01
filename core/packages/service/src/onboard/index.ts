// The `onboard` module (v0.3, V3-14; plan-v0.3 §3.4): the `onboard` action, the control-repo
// pull request (`ControlPublisher`) and an onboarding run's end (both pull requests merged).
//
// V3-0 placeholder (wave A): the action is registered so the service starts with every HTTP
// action handled, and refuses with `unavailable` (rule `not-built`), creating nothing. V3-14
// replaces this file and keeps the export name; V3-15 moves the module into `wiring.ts`.
import { ApiError } from '@asf/api';
import type { Module } from '../context.js';

export const onboardModule: Module = {
  name: 'onboard',
  register(_ctx, http) {
    http.handle('onboard', async () => {
      throw new ApiError('unavailable', 'onboarding is not available yet', 'not-built');
    });
  },
};
