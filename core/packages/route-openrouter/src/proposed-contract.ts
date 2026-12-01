// Proposed seam contract for v0.7's key routes (plan-v0.7 §5), defined locally because this
// package is built ahead of wave A (V7-0). The shapes of §5 are copied unchanged; additions
// this package needs are marked "proposed". The exact diff is in
// core/.build/requests/ahead-v07-openrouter.md. When V7-0 lands, these types are imported from
// `@asf/seams` and this file is deleted.
import type { Refusal } from '@asf/seams';

/** plan-v0.7 §5, `api/states.ts`: the two key routes (`seat` leaves in V7-11). */
export const KEY_ROUTES = ['anthropic-api', 'openrouter'] as const;
export type KeyRouteName = (typeof KEY_ROUTES)[number];

/** plan-v0.7 §5, `api/states.ts`: why the meter or a route refused a model call. */
export const MODEL_REFUSALS = ['run-cap', 'call-cap', 'open-calls', 'drift', 'key-form'] as const;
export type ModelRefusal = (typeof MODEL_REFUSALS)[number];

/** plan-v0.7 §5, `api/states.ts`. */
export const METER_MODES = ['count', 'usage'] as const;
export type MeterMode = (typeof METER_MODES)[number];

/** plan-v0.7 §5: what the proxy binds the key to. Paths match exactly (query ignored), never as a prefix. */
export interface ModelRule {
  host: string;
  methods: ['POST'];
  paths: string[];
  header: 'x-api-key' | 'authorization';
  valuePrefix: '' | 'Bearer ';
  /** The name of the secret the proxy injects (an SDS resource name). Never the value. */
  secretRef: string;
  /** Request headers removed before the key is added (lower case). */
  strip: string[];
  /** The only model IDs a request may name (proposed: for OpenRouter, any other is refused as `drift`). */
  models: string[];
  mode: MeterMode;
  maxOpenCalls: 4;
}

/** plan-v0.7 §5: one per model call, written by the proxy at call end. */
export interface UsageRecord {
  /** Null for triage (no run row). */
  runId: string | null;
  stepId: string;
  seq: number;
  /** The answering model; null in count mode. */
  model: string | null;
  /** The answering upstream; null when the answer names none. */
  provider: string | null;
  status: number;
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
}

/** plan-v0.7 §5, `api/config.ts`: USD per million tokens, each > 0; `maxCallUsd` is the dearest single call. Strict: no other key. */
export interface PriceRow {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  maxCallUsd: number;
}
export type PriceTable = Readonly<Record<string, PriceRow>>;

/** Proposed: a model request as the proxy sees it, before the key is added. */
export interface ModelRequest {
  method: string;
  /** Path and query, as sent (`/api/v1/messages?beta=true`). */
  path: string;
  /** Header names in any case; values as sent. */
  headers: Readonly<Record<string, string>>;
  body: string;
}

/** Proposed: why a route refused a request before it left the proxy. The key is never added to a refused request. */
export type RequestRefusal = 'method' | 'path' | 'body' | 'drift';

/** Proposed: the request to forward (headers lower case, the key not yet added), or a refusal. */
export type FilteredRequest =
  | { ok: true; headers: Record<string, string>; body: string }
  | { ok: false; status: 400 | 403; reason: RequestRefusal };

/** Proposed: what a route reads from an answer (the inputs of a `UsageRecord`). */
export interface Answer {
  model: string | null;
  provider: string | null;
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  /** False for a stream cut before its last usage event, or a 2xx body with no usage. */
  complete: boolean;
}

/**
 * Proposed: what the service does with a non-2xx answer. `retry` is always false: the proxy
 * never retries elsewhere (security 6); the harness may retry the same pinned call itself.
 */
export interface ErrorAction {
  /** `budget`: queue the run with reason `budget`. `queue`: queue the run (upstream or model gone). `fail`: the step ends. `wait`: the harness may retry the same call. */
  outcome: 'budget' | 'queue' | 'fail' | 'wait';
  retry: false;
}

/**
 * plan-v0.7 §5 `ModelRoute`, plus `countsSpend` (the v0.1 field, removed in V7-11) and the
 * proposed `filterRequest`, `readAnswer` and `onError`, so the proxy (V7-4) stays free of
 * vendor knowledge.
 */
export interface KeyModelRoute {
  readonly name: KeyRouteName;
  readonly countsSpend: true;
  /** Shape only. The refusal's text is fixed and never holds the value. */
  checkKey(value: string): Refusal | null;
  /** `modelId` defaults to the route's pinned model; any other ID is refused. */
  prepare(run: { runId: string; modelId?: string }): Promise<{ env: Record<string, string>; model: ModelRule }>;
  /** True when the answer came from the pinned upstream and the asked model. */
  checkAnswer(asked: string, r: UsageRecord): boolean;
  /** Proposed: strips and pins a request; refuses one that names an unpinned model. */
  filterRequest(req: ModelRequest): FilteredRequest;
  /** Proposed: reads model, provider and the four counts from a JSON or SSE answer. */
  readAnswer(a: { status: number; contentType: string; body: string }): Answer;
  /** Proposed: how the service treats a non-2xx answer. */
  onError(status: number): ErrorAction;
}
