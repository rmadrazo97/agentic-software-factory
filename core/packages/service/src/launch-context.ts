// Service-internal contracts of v0.8 (plan-v0.8 §5: "`ServiceContext` gains `tracker`, `dumpStore`,
// `people`, `heartbeat`"; "`RunStepRequest` gains the replay form"). Re-exported by `context.ts`;
// kept apart so v0.7's and v0.8's additions do not interleave.
//
// Where each part comes from (v0.8, wired in wave C):
//   ServiceContext.tracker: `@asf/tracker-github` from `deploy.tracker` (wiring.ts); `FakeTracker` in tests
//   ServiceContext.dumpStore: `@asf/dump-s3` from `deploy.dump` (wiring.ts); `FakeDumpStore` in tests
//   ServiceContext.people: `people/createPeople` (main.ts), decision 60's levels, read on every call
//   ServiceContext.heartbeat: the `@asf/heartbeat` module itself (main.ts)
//   StepExecutor.runStep's replay form (`ReplayStepRequest`): `run/executor.ts`
//   the `replay` module and action: `replay/`
//   factory-admin's commands (`admin.ts`): `items/admin.ts`, `people/admin.ts`, `ops/admin.ts`
// `notWiredLaunchParts` remains the fail-closed placeholder for a part a deployment does not name.
import type { ActionName, PeopleRefusal, PersonLevel, Repo } from '@asf/api';
import type * as HeartbeatModule from '@asf/heartbeat';
import { type DumpStore, DumpStoreError, type Tracker, TrackerError } from '@asf/seams';

/** What `People` reads a level from: a member's level, a non-member, or nothing readable. */
export type LevelReading =
  | { kind: 'level'; level: PersonLevel }
  | { kind: 'non-member' }
  | { kind: 'unreadable'; why: 'forge' | 'policy' };

/** A person allowed to act: the opaque ID every stored row uses, and the level read just now. */
export interface ActingPerson {
  opaqueId: string;
  level: PersonLevel;
}

/**
 * People and their levels (3.5, identity 8, inv-78; request ahead-v08-people 6, V8-8's shape). Every
 * answer is read again from the forge (decision 60: the control repository's permission): no cache, so a level
 * removed on the forge takes effect at the next call or step start. Missing data is never a level.
 * - `levelOf`: the level `forgeId` holds now.
 * - `authorize`: may `forgeId` invoke `action`? On yes, the opaque ID (created on first use) and the
 *   level; on no, the rule. Nothing is created for a refused person.
 * - `stepStart`: the run's accountable person (an opaque ID) must still hold Build; `go: false`
 *   parks the run `waiting (level)`.
 */
export interface People {
  levelOf(forgeId: number): Promise<LevelReading>;
  authorize(
    forgeId: number,
    action: ActionName,
  ): Promise<{ ok: true; person: ActingPerson } | { ok: false; rule: PeopleRefusal }>;
  stepStart(accountable: string): Promise<{ go: true; level: PersonLevel } | { go: false; why: PeopleRefusal }>;
}

/**
 * The heartbeat script (3.4): `@asf/heartbeat`'s pure functions, the module itself (no state, no
 * store, no network). `gates` calls `applyNoOwner` after v0.5's `autoMergeReport`, at tier and merge.
 */
export type HeartbeatScript = Pick<
  typeof HeartbeatModule,
  | 'weekHeartbeat'
  | 'series'
  | 'seriesToCsv'
  | 'seriesFromCsv'
  | 'renderHeartbeat'
  | 'visibleBlocks'
  | 'parseCodeowners'
  | 'factoryOwners'
  | 'ownerStatus'
  | 'applyNoOwner'
  | 'ownerNotice'
  | 'verdict'
  | 'noteSchedule'
>;

/** The four v0.8 parts of `ServiceContext`. */
export interface LaunchParts {
  tracker: Tracker;
  dumpStore: DumpStore;
  people: People;
  heartbeat: HeartbeatScript;
}

/** A v0.8 part that is not wired yet. Every call fails, so a caller fails closed. */
export class LaunchPartNotWired extends Error {
  override readonly name = 'LaunchPartNotWired';
  constructor(readonly part: 'tracker' | 'dumpStore' | 'people' | 'heartbeat') {
    super(`${part} is not wired`);
  }
}

/**
 * Placeholders for a part the deployment does not name (and for test contexts that do not use them):
 * - `tracker`: every call rejects `TrackerError('unavailable')`; `authorOf` answers `unavailable`
 *   (never throws, so the gate reads a non-member); `url` throws `bad-key`.
 * - `dumpStore`: every call rejects `DumpStoreError('unavailable')`: no dump leaves, none restores.
 * - `people`: every level reads `unreadable`: nobody is authorised, no step of a person's run starts.
 * - `heartbeat`: every function throws: no block, no verdict, and `applyNoOwner` is not applied
 *   silently (a caller that needs it fails).
 */
export function notWiredLaunchParts(): LaunchParts {
  const trackerDown = (): Promise<never> => Promise.reject(new TrackerError('unavailable', 'tracker is not wired'));
  const dumpDown = (): Promise<never> => Promise.reject(new DumpStoreError('unavailable', 'dump store is not wired'));
  const heartbeatDown = (): never => {
    throw new LaunchPartNotWired('heartbeat');
  };
  return {
    tracker: {
      keyPrefix: 'GH',
      create: trackerDown,
      facts: trackerDown,
      changedSince: trackerDown,
      rawText: trackerDown,
      setMerged: trackerDown,
      authorOf: async () => ({ forgeId: null, reason: 'unavailable' }),
      url: () => {
        throw new TrackerError('bad-key', 'tracker is not wired');
      },
    },
    dumpStore: { put: dumpDown, latest: dumpDown, get: dumpDown },
    people: {
      levelOf: async () => ({ kind: 'unreadable', why: 'policy' }),
      authorize: async () => ({ ok: false, rule: 'level-unreadable' }),
      stepStart: async () => ({ go: false, why: 'level-unreadable' }),
    },
    heartbeat: {
      weekHeartbeat: heartbeatDown,
      series: heartbeatDown,
      seriesToCsv: heartbeatDown,
      seriesFromCsv: heartbeatDown,
      renderHeartbeat: heartbeatDown,
      visibleBlocks: heartbeatDown,
      parseCodeowners: heartbeatDown,
      factoryOwners: heartbeatDown,
      ownerStatus: heartbeatDown,
      applyNoOwner: heartbeatDown,
      ownerNotice: heartbeatDown,
      verdict: heartbeatDown,
      noteSchedule: heartbeatDown,
    },
  };
}

/** The v0.8 parts a deployment passes to `startService` (each absent: `notWiredLaunchParts`). */
export interface LaunchAdapters {
  tracker?: Tracker;
  dumpStore?: DumpStore;
  /**
   * AU-2 (plan-autonomy §3): builds one app's own tracker (the deployment's App and label on that
   * repo, with that key prefix). Absent: no app tracker is ever polled or written (the control
   * tracker serves every app, as before).
   */
  appTracker?: (repo: Repo, keyPrefix: string) => Tracker;
}
