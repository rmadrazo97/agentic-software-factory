// @asf/value: the value verdict (docs/value, plan-v0.8 §3.4). Pure functions over committed
// files and the weekly series: no store, no model, no network, no workspace package. The heartbeat
// (V8-5) calls `judge` and `computeDLine` as its `judge` and `simulate`; the client's CI can run
// the same functions on its own committed files.

export {
  type Criteria,
  criteriaVoided,
  type Edit,
  type JudgedNumbers,
  type OtherChange,
  type ParsedCriteria,
  PINNED_KEYS,
  type PinnedFile,
  parseCriteria,
  parseExcludedWeeks,
  parseJudgedNumbers,
  pinFile,
  pinnedLines,
  REQUIRED_CONSTANTS,
  type Revision,
  TERM_CANNOT_TELL,
  TERM_NO_BETTER,
} from './criteria.js';
export {
  checkPlainFacts,
  type FactCheck,
  type ObservedFacts,
  type PlainFact,
  parsePlainFact,
  type TermInput,
  type TermOutcome,
  termOutcome,
} from './facts.js';
export {
  assertJudgingWeek,
  checkDLine,
  computeDLine,
  computeDOutcomes,
  D_LINE_HORIZONS,
  governingWord,
  type JudgeInput,
  judge,
  type NumberVerdict,
  noteTerms,
  type ReadingResult,
  type RuleInput,
  standingOf,
  type ValueNote,
  wordFor,
} from './judge.js';
export {
  bootstrapInterval,
  buildSeries,
  type Fit,
  fitLevelChange,
  type Interval,
  type ModelResult,
  type Point,
  pointValue,
  runModel,
  type Series,
} from './model.js';
export { dDisplay, renderCriteriaTemplate, renderDLine, type VerdictLineInput, verdictLine } from './render.js';
export { DEFAULT_SEED, mulberry32, type Rng, rngFor } from './rng.js';
export {
  type ChangeFact,
  computeSeries,
  type ParsedSeries,
  parseSeriesCsv,
  type ReviewFact,
  renderSeriesCsv,
  SERIES_CSV_HEADER,
  seriesDrift,
} from './series.js';
export { type DOutcome, type DResult, dExceedsLevel, smallestDetectableChange } from './simulate.js';
export * from './types.js';
export { isoWeekOf, weekFromOrdinal, weekIndex, weekOrdinal } from './weeks.js';
