// `@asf/script-monitor` (plan-v1.x SEC). Two halves:
// - `src/sensor/`: the client-CI sensor, Node built-ins only, bundled into the security pack's
//   template (`@asf/script-monitor/sensor` for tests and the bundle check). The service never runs it.
// - `src/ops/`: the service-side rules for an `alert` run: the fixed step input and withheld mount
//   (SEC-1), the fourth page (SEC-3), the digest line (SEC-2). Proposed for `service/src/...`.

export * from './contract.js';
export { type AlertRunFact, type AlertWeekInput, alertDigestLine, tallyAlertWeek } from './ops/digest.js';
export { alertRunMount, alertStepInput, withheldFromAlertRun } from './ops/input.js';
export { type AlertRaiseFacts, alertRaisePage, MemoryPagedKeys, type PagedKeys } from './ops/page.js';
