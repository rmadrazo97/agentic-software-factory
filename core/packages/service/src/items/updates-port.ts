// The AU-2 tracker-updates store port, on its own so intake and review can reach it without
// importing the status comments (which read the AU-1 rules: no import cycle).
import type { Store, TrackerUpdateStore } from '@asf/api';

/** The AU-2 store port of a store that has one (`PgStore.trackerUpdates`); null otherwise. */
export function trackerUpdatesOf(store: Store): TrackerUpdateStore | null {
  return (store as Store & { trackerUpdates?: TrackerUpdateStore }).trackerUpdates ?? null;
}
