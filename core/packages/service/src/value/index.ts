// Value and the no-owner notice (plan-v0.8 3.4; V8-6). The gates' blockers are `gates/`, the
// digest's fields `observe/digest-launch.ts`, "Merged" at merge `review/tracker-merged.ts`.
export { type BranchChange, parseBranchLog, prNumberOf, readBranchChanges } from './branch.js';
export {
  FACT_ROW_LIMIT,
  type FactsContext,
  type FactsRequest,
  firstRunAt,
  type Gathered,
  gatherFacts,
  ITEM_LOOKBACK_WEEKS,
  runUsd,
  teamSize,
} from './facts.js';
export { BASELINE_PATH, CRITERIA_PATH, committedBaseline, fileHistory, VALUE_DIR, valueApp } from './files.js';
export { lastNotice, sendOwnerNotice } from './notice.js';
export {
  BASELINE_BRANCH,
  BASELINE_WEEKS,
  baselineSeries,
  DEFAULT_JUDGED_NUMBERS,
  dueNote,
  noteBranch,
  openBaselinePr,
  openNotePr,
} from './prs.js';
export { newValueMemory, VALUE_TICK_MS, type ValueMemory, valueTick } from './tick.js';
