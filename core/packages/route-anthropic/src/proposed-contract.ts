// Proposed contract (plan v0.7 §5), defined here until V7-0 lands it in `@asf/seams` and `@asf/api`.
// Nothing in this file is new design: each type is the plan's §5 shape, with the additions marked
// *(proposed)*. The exact diff is in core/.build/requests/ahead-v07-anthropic.md. When V7-0 applies
// it, this file becomes a re-export of `@asf/seams` and the package code is unchanged.
import type { ModelRoute, Refusal } from '@asf/seams';

/** `@asf/api` states.ts: the key routes (V7-11 removes `seat`). */
export type KeyRouteName = 'anthropic-api' | 'openrouter';

/** `@asf/api` states.ts `METER_MODES`. Count mode reads no body; usage mode reads `usage` (after spike T-1). */
export const METER_MODES = ['count', 'usage'] as const;
export type MeterMode = (typeof METER_MODES)[number];

/**
 * `@asf/api` states.ts `MODEL_REFUSALS`. Plan: run-cap, call-cap, open-calls, drift, key-form.
 * *(proposed)* `price-modifier`: a request asking for a billed premium the price row does not hold
 * (`speed` other than standard, a pinned `inference_geo`). Decision 42 keeps every multiplier out of
 * `prices`, so such a call could not be priced honestly; it is refused instead of under-counted.
 */
export const MODEL_REFUSALS = ['run-cap', 'call-cap', 'open-calls', 'drift', 'key-form', 'price-modifier'] as const;
export type ModelRefusal = (typeof MODEL_REFUSALS)[number];

/** `@asf/api` states.ts `START_CLASSES` (plan 3.3). Derived by the service, never by a run. */
export const START_CLASSES = ['person-accepted', 'alert', 'background'] as const;
export type StartClass = (typeof START_CLASSES)[number];

/** At most four model calls of one run are open at once (cost: Envoy's connection limit). */
export const MAX_OPEN_CALLS = 4;

/**
 * The proxy's model rule (seams §5). The key is bound to one host, `POST`, and exact paths: never a
 * prefix, so `/v1/messages/batches` (no `usage`, bills later) never carries the key.
 */
export interface ModelRule {
  host: string;
  methods: ['POST'];
  /** Exact match on the path before `?`; the query is ignored. Never a prefix. Each is an admitted call. */
  paths: string[];
  /**
   * *(proposed)* Exact paths that carry the key but are never admitted as a call (token counting, only
   * if spike KR-2 shows the harness needs it). Empty by default.
   */
  unmeteredPaths: string[];
  header: 'x-api-key' | 'authorization';
  valuePrefix: '' | 'Bearer ';
  /** Name of the SDS secret the proxy reads at step start; never the value. */
  secretRef: string;
  /** Inbound headers removed from every request (lower case), credential headers first. */
  strip: string[];
  /** The tier's concrete model ID(s): the answer check compares against the request's model. */
  models: string[];
  mode: MeterMode;
  maxOpenCalls: typeof MAX_OPEN_CALLS;
}

/** One record per model call (seams §5). `runId` null: triage. `model` null: count mode. */
export interface UsageRecord {
  runId: string | null;
  stepId: string;
  seq: number;
  model: string | null;
  provider: string | null;
  status: number;
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
}

/** The service's meter as the proxy sees it (seams §5). */
export interface Meter {
  admit(stepId: string): Promise<{ ok: true; seq: number } | { ok: false; reason: ModelRefusal }>;
  /** Never throws; `(stepId, seq)` twice counts once. */
  record(r: UsageRecord): Promise<void>;
  /** Step end: prices calls admitted and never recorded. */
  close(stepId: string): Promise<void>;
}

/** What a usage reader makes of one response body (route-specific format). *(proposed)* */
export interface UsageReading {
  /** The answering model; a fallback answer names the model that served it (never equal to a pin). */
  model: string | null;
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  /** True only when the body ended with its final usage (a non-stream JSON body, or `message_stop`). */
  complete: boolean;
}

/** Incremental reader, fed the response body as it streams through the proxy. *(proposed)* */
export interface UsageReader {
  push(chunk: string | Uint8Array): void;
  /** Called once, at body end or when either side cut the stream. */
  finish(): UsageReading;
}

/** Result of the usage-mode request check: the asked model, or a refusal. *(proposed)* */
export type RequestCheck = { ok: true; model: string } | { ok: false; reason: ModelRefusal; detail: string };

/**
 * A key route (seams §5's `ModelRoute`, v0.7 shape). It also satisfies today's `ModelRoute` (name,
 * `countsSpend`, `prepare({ runId })`) so v0.1's `modelRouteContract` runs on it unchanged; V7-11
 * removes `countsSpend`.
 */
export interface KeyModelRoute extends ModelRoute {
  readonly name: KeyRouteName;
  readonly countsSpend: true;
  /** Shape only; never logs or echoes the value. */
  checkKey(value: string): Refusal | null;
  prepare(run: { runId: string; modelId?: string }): Promise<{ env: Record<string, string>; model: ModelRule }>;
  /** False when the answer names another model than the one asked (drift: the call ends). */
  checkAnswer(asked: string, r: UsageRecord): boolean;
  /** *(proposed)* Usage mode: the proxy reads the request body and refuses what cannot be priced or pinned. */
  checkRequest(body: unknown): RequestCheck;
  /** *(proposed)* A fresh reader for one response, so `packages/proxy` needs no provider format. */
  usageReader(contentType: string | undefined): UsageReader;
  /** *(proposed)* What an answer means for the run (plan 3.1 "Errors, never retried elsewhere"). */
  classifyAnswer(status: number, body: unknown): AnswerClass;
}

/**
 * `ok`: 2xx. `budget`: the provider's spend limit or billing refused the call; the run queues with
 * reason `budget`. `auth`: the key was refused (401); the run queues. `queue`: 403/404, never retried
 * elsewhere; the run queues. `retryable`: rate limit or overload; the harness may retry the same call.
 * `refused`: any other 4xx (the request itself is wrong).
 */
export type AnswerClass = 'ok' | 'budget' | 'auth' | 'queue' | 'retryable' | 'refused';

/** `@asf/api` config.ts `PriceRow` (USD per million tokens, each > 0; `maxCallUsd` call 7). Strict. */
export interface PriceRow {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  maxCallUsd: number;
}

/** `DeployConfig.modelAccount` (plan 3.4): what a person read in the provider console. */
export interface ModelAccount {
  spendLimitUsd: number;
  tierUsd: number;
  /** `YYYY-MM-DD`. */
  checkedOn: string;
  dedicated: boolean;
}
