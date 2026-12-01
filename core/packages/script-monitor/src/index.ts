// `@asf/script-monitor` (plan-v1.x SEC). Two halves:
// - `src/sensor/`: the client-CI sensor, Node built-ins only, bundled into the security pack's
//   template (`@asf/script-monitor/sensor` for tests and the bundle check). The service never runs it.
// - `src/ops/`: the service-side rules for an `alert` run: the fixed step input and withheld mount
//   (SEC-1), the fourth page (SEC-3), the digest line (SEC-2). Proposed for `service/src/...`.
//   v0.8 agentic defence (VS-2): the log-watch step input (inv-90), the page's dashboard link and
//   our count-only pages (inv-91).

export * from './contract.js';
export { type AlertRunFact, type AlertWeekInput, alertDigestLine, tallyAlertWeek } from './ops/digest.js';
export { type AlertLaneRef, alertRunMount, alertStepInput, withheldFromAlertRun } from './ops/input.js';
export {
  LOG_TRIAGE_AGENT,
  type LogAlertFields,
  type LogAlertScanInput,
  logAlertRaiseKey,
  logAlertStepInput,
} from './ops/log.js';
export {
  type AlertRaiseFacts,
  type AlertRaisePageOut,
  alertRaisePage,
  MemoryPagedKeys,
  oursCountPages,
  type PagedKeys,
} from './ops/page.js';
