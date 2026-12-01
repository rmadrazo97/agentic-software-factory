// The proxy's half of a usage record (plan-v0.7 3.2): one record per admitted call, built at call
// end from the route's reading of the answer. The IDs come from the binding (the service, through
// the rendered config), never from the request or the answer. Nothing a sandbox or an upstream
// sends can make a count wrong in the cheap direction: a count that is not a safe non-negative
// integer, or a reading that did not reach its final usage, is stored as null, which the meter
// prices unpriced at the highest row's `maxCallUsd` (inv-58). The vendor format is the route's
// (`KeyRoute.usageReader`); this file only guards and assembles.
//
// `parseUsageLine` reads one record line as the Envoy model filter is to write it (spike T-1): a
// JSON object with `seq`, `status` and the counts. A line without a usable `seq` is dropped (the
// admitted call then stays unrecorded and `Meter.close` prices it at `maxCallUsd`); a bad count is
// null. Either way a malformed record is charged at the highest row, never at $0 with tokens.
import {
  ANSWER_CLASSES,
  type AnswerClass,
  MODEL_CALL_MODEL_RE,
  MODEL_CALL_PROVIDER_RE,
  type MeterMode,
  storableName,
  type UsageReader,
  type UsageReading,
  type UsageRecord,
} from '@asf/seams';

/** Longest model or provider name kept on a record; a longer one is null (answer data, hostile). */
export const NAME_MAX = 128;
/** Review fix S9: the model and provider patterns are the store's own (`@asf/api`), so every kept name can be written. */
/** Longest record line read; a longer one is dropped. */
export const USAGE_LINE_MAX = 4096;

export interface RecordIds {
  runId: string | null;
  stepId: string;
  seq: number;
}

function count(v: unknown): number | null {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
}

function modelName(v: unknown): string | null {
  return storableName(v, MODEL_CALL_MODEL_RE);
}

function providerName(v: unknown): string | null {
  return storableName(v, MODEL_CALL_PROVIDER_RE);
}

/** A known answer class, else undefined. */
function answerClass(v: unknown): AnswerClass | undefined {
  return typeof v === 'string' && (ANSWER_CLASSES as readonly string[]).includes(v) ? (v as AnswerClass) : undefined;
}

/** An HTTP status, or 0 (forwarded, no answer). */
function status(v: unknown): number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 100 && v <= 599 ? v : 0;
}

/**
 * The record of one call. Count mode reads no body: model, provider and counts are null. Usage
 * mode keeps the counts only when the reading is complete and every count is sane; the answering
 * model and provider are kept either way (the drift check reads them).
 */
export function usageRecordOf(
  ids: RecordIds,
  httpStatus: number,
  reading: UsageReading | null,
  mode: MeterMode,
): UsageRecord {
  const r = mode === 'usage' ? reading : null;
  const counts = r ? [count(r.input), count(r.output), count(r.cacheRead), count(r.cacheWrite)] : [];
  const whole = r?.complete === true && counts.every((c) => c !== null);
  return {
    runId: ids.runId,
    stepId: ids.stepId,
    seq: ids.seq,
    model: modelName(r?.model),
    provider: providerName(r?.provider),
    status: status(httpStatus),
    input: whole ? (counts[0] ?? null) : null,
    output: whole ? (counts[1] ?? null) : null,
    cacheRead: whole ? (counts[2] ?? null) : null,
    cacheWrite: whole ? (counts[3] ?? null) : null,
  };
}

/** The empty reading: what a reader that threw, or was never made, yields. Never complete. */
export const NO_READING: UsageReading = {
  model: null,
  provider: null,
  input: null,
  output: null,
  cacheRead: null,
  cacheWrite: null,
  complete: false,
};

/**
 * A route's reader behind a guard: a throw from `push` stops the reading (the call is then
 * incomplete), a throw from `finish` yields `NO_READING`, and `finish` answers once.
 */
export function guardedReader(make: () => UsageReader): UsageReader {
  let inner: UsageReader | null;
  try {
    inner = make();
  } catch {
    inner = null;
  }
  let broken = inner === null;
  let done: UsageReading | null = null;
  return {
    push(chunk) {
      if (broken || done) return;
      try {
        inner?.push(chunk);
      } catch {
        broken = true;
      }
    },
    finish() {
      if (done) return done;
      let got: UsageReading = NO_READING;
      if (!broken && inner) {
        try {
          got = inner.finish();
        } catch {
          got = NO_READING;
        }
      }
      done = broken ? NO_READING : got;
      return done;
    },
  };
}

/**
 * One record line, with the IDs the proxy was started with. Null (dropped) when the line is not a
 * JSON object of at most `USAGE_LINE_MAX` bytes or has no positive integer `seq`. Any `runId` or
 * `stepId` in the line is ignored. Counts are read as usage mode reads them: all four sane, or all
 * null.
 */
export function parseUsageLine(
  line: string,
  ids: { runId: string | null; stepId: string },
  mode: MeterMode,
): UsageRecord | null {
  if (typeof line !== 'string' || Buffer.byteLength(line) > USAGE_LINE_MAX) return null;
  let o: unknown;
  try {
    o = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return null;
  const x = o as Record<string, unknown>;
  const seq = x.seq;
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 1) return null;
  const reading: UsageReading = {
    model: modelName(x.model),
    provider: providerName(x.provider),
    input: count(x.input),
    output: count(x.output),
    cacheRead: count(x.cacheRead),
    cacheWrite: count(x.cacheWrite),
    complete: x.complete === true,
  };
  const rec = usageRecordOf({ ...ids, seq }, typeof x.status === 'number' ? x.status : 0, reading, mode);
  const answer = answerClass(x.answer);
  return { ...rec, ...(x.drift === true ? { drift: true } : {}), ...(answer ? { answer } : {}) };
}
