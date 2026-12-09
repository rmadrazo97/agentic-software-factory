// Issue #35: factory `status` names each app tracker's poll label with the deployment's label name;
// without app trackers (or without `deploy.tracker`) the field is left out, so earlier installs read
// the same. The view parses as the `status` action's output says.
import { ACTIONS } from '@asf/api';
import { describe, expect, it } from 'vitest';
import type { ServiceContext } from '../context.js';
import { appTrackersView } from './status.js';

type Ctx = Pick<ServiceContext, 'config' | 'appTrackerLabels'>;

const withTracker = { deploy: { tracker: { label: 'factory' } } } as unknown as ServiceContext['config'];

describe('issue #35: app tracker labels in factory status', () => {
  it('names each app tracker, its repo, the label and its state', () => {
    const ctx: Ctx = {
      config: withTracker,
      appTrackerLabels: () => [
        { app: 'getrusty', repo: { owner: 'o', name: 'getrusty' }, state: 'missing' },
        { app: 'web', repo: { owner: 'o', name: 'web' }, state: 'ok' },
      ],
    };
    const view = appTrackersView(ctx);
    expect(view).toEqual([
      { app: 'getrusty', repo: { owner: 'o', name: 'getrusty' }, label: 'factory', state: 'missing' },
      { app: 'web', repo: { owner: 'o', name: 'web' }, label: 'factory', state: 'ok' },
    ]);
    const out = ACTIONS.status.output.safeParse({
      kind: 'factory',
      health: {
        postgres: { status: 'ok' },
        vm: { status: 'ok' },
        harnessPin: { status: 'ok', pinned: null, found: null },
        config: { status: 'ok', appliedCommit: null, lastFailedCommit: null },
        ciCheck: [],
        extraUsageOffConfirmedAt: null,
      },
      paused: false,
      pauseReason: null,
      dailyRuns: { used: 0, cap: 1 },
      liveStep: null,
      items: [],
      appTrackers: view,
    });
    expect(out.success).toBe(true);
  });

  it('nothing without app trackers or without deploy.tracker', () => {
    expect(appTrackersView({ config: withTracker })).toEqual([]);
    expect(appTrackersView({ config: withTracker, appTrackerLabels: () => [] })).toEqual([]);
    const noTracker = {} as unknown as ServiceContext['config'];
    expect(
      appTrackersView({
        config: noTracker,
        appTrackerLabels: () => [{ app: 'web', repo: { owner: 'o', name: 'web' }, state: 'ok' }],
      }),
    ).toEqual([]);
  });
});
