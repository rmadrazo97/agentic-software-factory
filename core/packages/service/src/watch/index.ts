// The dependency watch (plan-v0.8-security §5 VS-4): a daily service job, off unless VS-6 wires its
// ports (`ServiceContext.defence`: the store, OSV-Scanner and, unless `depWatch.osv` is false, OSV).
export { findingsOf, type WatchFinding, wakeupOf } from './findings.js';
export {
  DEP_WATCH_RUN_CAP,
  type DepWatchAppReport,
  type DeniedVersion,
  depWatchOn,
  maliciousRunGuard,
  NOT_WATCHED_MAX,
  openMalicious,
  runDepWatch,
  tickDepWatch,
  type WatchCtx,
  type WatchStore,
} from './watch.js';
