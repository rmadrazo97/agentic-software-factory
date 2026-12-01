// v0.8 (plan-v0.8 §5 `store.ts`): the launch queries (`LaunchStore`). PLACEHOLDERS (V8-0): each
// throws `LaunchStoreNotBuilt` until V8-1 replaces this file with the queries over the tables of
// `20261207000000000_launch.sql` (see notes/V8-0.md). Nothing calls them before wave B.
import type { LaunchStore } from '@asf/api';
import type { Db } from './db.js';

/** A v0.8 store query that V8-1 has not built yet. Fixed text, fail closed. */
export class LaunchStoreNotBuilt extends Error {
  override readonly name = 'LaunchStoreNotBuilt';
  constructor(readonly query: keyof LaunchStore) {
    super(`store query ${query} is not built (v0.8 wave B, V8-1)`);
  }
}

const notBuilt =
  (query: keyof LaunchStore) =>
  async (..._args: unknown[]): Promise<never> => {
    throw new LaunchStoreNotBuilt(query);
  };

/** The launch queries bound to `db` (placeholders until V8-1). */
export function launchQueries(_db: Db): LaunchStore {
  return {
    itemRef: notBuilt('itemRef'),
    itemRefByTrackerId: notBuilt('itemRefByTrackerId'),
    putItemRef: notBuilt('putItemRef'),
    trackerCursor: notBuilt('trackerCursor'),
    setTrackerCursor: notBuilt('setTrackerCursor'),
    replayCandidates: notBuilt('replayCandidates'),
    putReplaySet: notBuilt('putReplaySet'),
    getReplaySet: notBuilt('getReplaySet'),
    openReplaySets: notBuilt('openReplaySets'),
    endReplaySet: notBuilt('endReplaySet'),
    createReplayRun: notBuilt('createReplayRun'),
    replayRunsOf: notBuilt('replayRunsOf'),
    endReplayRun: notBuilt('endReplayRun'),
    putReplayResult: notBuilt('putReplayResult'),
    replayResults: notBuilt('replayResults'),
    ownerActivity: notBuilt('ownerActivity'),
    personId: notBuilt('personId'),
    forgeIdOf: notBuilt('forgeIdOf'),
    forgetPerson: notBuilt('forgetPerson'),
    setOpsState: notBuilt('setOpsState'),
  };
}
