// Reads `usage` from an Anthropic Messages answer as it streams through the proxy (plan 3.2, usage
// mode): the reading half of the shared accounting, for both key routes (OpenRouter serves the same
// format at `/api/v1/messages`, S-489; V7-0 merged route-openrouter's `accounting.ts` reader here).
// An answer's `provider` (OpenRouter names its upstream at the top level, in `message_start.message`
// or in `message_delta`; Anthropic names none) is read beside the model. Two body forms:
//   - JSON (`stream` false): `model` and `usage.{input_tokens, output_tokens, cache_read_input_tokens,
//     cache_creation_input_tokens}`.
//   - SSE (`stream` true): `message_start` carries `message.model` and the opening `message.usage`;
//     each `message_delta` carries cumulative `usage` (output, and on newer API versions the input
//     counts too); `message_stop` ends the message. An `error` event ends it without usage.
// A reading is `complete` only when the final usage arrived: a JSON body that parsed with every count,
// or a stream that reached `message_stop` after a `message_delta` with usage. Anything else (a stream
// cut by either side, an `error` event, a 2xx with no count) is incomplete, and the caller stores the
// call unpriced at `maxCallUsd` (inv-58). Nothing here throws on hostile input.
// Sources: Anthropic Messages API and streaming docs (platform.claude.com/docs: "Messages",
// "Streaming Messages", "Errors"); see notes/ahead-v07-anthropic.md.
import type { MeterMode, UsageReader, UsageReading, UsageRecord } from '@asf/seams';

/** Upper bound on bytes buffered for a JSON body or one SSE line; past it the reading is incomplete. */
export const MAX_BUFFER_BYTES = 8 * 1024 * 1024;

interface Counts {
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
}

const EMPTY: Counts = { input: null, output: null, cacheRead: null, cacheWrite: null };

function count(v: unknown): number | null {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Counts present in one `usage` object; a missing field stays as it was (deltas are cumulative). */
function mergeUsage(prev: Counts, usage: unknown): Counts {
  if (!isObject(usage)) return prev;
  const pick = (k: string, old: number | null) => (k in usage ? count(usage[k]) : old);
  return {
    input: pick('input_tokens', prev.input),
    output: pick('output_tokens', prev.output),
    cacheRead: pick('cache_read_input_tokens', prev.cacheRead),
    cacheWrite: pick('cache_creation_input_tokens', prev.cacheWrite),
  };
}

/** The `usage` keys the four counts are read from, and `iterations` (read below). */
const COUNTED_KEYS = new Set([
  'input_tokens',
  'output_tokens',
  'cache_read_input_tokens',
  'cache_creation_input_tokens',
  'iterations',
]);

function anyPositive(v: unknown, depth = 0): boolean {
  if (typeof v === 'number') return v > 0;
  if (depth > 4 || typeof v !== 'object' || v === null) return false;
  return Object.values(v).some((x) => anyPositive(x, depth + 1));
}

/**
 * v0.7 review fix C5: billed usage a price row does not hold. One-hour cache writes
 * (`cache_creation.ephemeral_1h_input_tokens`, twice the input price), server-tool fees
 * (`server_tool_use.*`), a premium tier or speed, and any other positive count a later API adds.
 * Such an answer is read as a lost count (priced at the highest row's `maxCallUsd`, inv-58,
 * inv-61), never at the four counts alone. The request guard refuses what asks for them; this is
 * the answer-side backstop.
 */
export function billedBeyondCounts(usage: unknown): boolean {
  if (!isObject(usage)) return false;
  for (const [k, v] of Object.entries(usage)) {
    if (COUNTED_KEYS.has(k)) continue;
    if (k === 'cache_creation') {
      if (isObject(v) && anyPositive(v.ephemeral_1h_input_tokens)) return true;
      continue;
    }
    if (k === 'service_tier' || k === 'speed') {
      if (v !== null && v !== 'standard') return true;
      continue;
    }
    if (anyPositive(v)) return true;
  }
  return false;
}

/**
 * Server-side fallback reports each attempt in `usage.iterations`; top-level `usage` covers only the
 * last. The proxy strips the fallback beta, so iterations should never appear. If they do, the answer
 * is marked as from another model (drift) and the counts are the sum over attempts, never less.
 */
const FALLBACK_SENTINEL = 'fallback:unpinned';

function readIterations(usage: unknown): { fallback: boolean; sum: Counts | null } {
  if (!isObject(usage) || !Array.isArray(usage.iterations)) return { fallback: false, sum: null };
  let fallback = false;
  let whole = true;
  const sum = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (const it of usage.iterations) {
    if (!isObject(it)) return { fallback: true, sum: null };
    if (it.type !== 'message') fallback = true;
    const c = mergeUsage(EMPTY, it);
    if (c.input === null || c.output === null) whole = false;
    sum.input += c.input ?? 0;
    sum.output += c.output ?? 0;
    sum.cacheRead += c.cacheRead ?? 0;
    sum.cacheWrite += c.cacheWrite ?? 0;
  }
  return { fallback, sum: whole ? sum : null };
}

function maxCounts(a: Counts, b: Counts | null): Counts {
  if (!b) return a;
  const m = (x: number | null, y: number | null) => (x === null ? null : y === null ? x : Math.max(x, y));
  return {
    input: m(a.input, b.input),
    output: m(a.output, b.output),
    cacheRead: m(a.cacheRead, b.cacheRead),
    cacheWrite: m(a.cacheWrite, b.cacheWrite),
  };
}

/** The cache counts may be absent on an answer with no cache use; input and output never. */
function hasCounts(c: Counts): boolean {
  return c.input !== null && c.output !== null;
}

/** A provider name: a non-empty string, else null (an answer naming none). */
function providerOf(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

function settle(model: string | null, provider: string | null, c: Counts, complete: boolean): UsageReading {
  // Absent cache counts on a complete answer mean no cache use: zero, not unknown.
  const full = complete && hasCounts(c);
  return {
    model,
    provider,
    input: full ? c.input : null,
    output: full ? c.output : null,
    cacheRead: full ? (c.cacheRead ?? 0) : null,
    cacheWrite: full ? (c.cacheWrite ?? 0) : null,
    complete: full,
  };
}

/** Reads a non-streamed JSON body. */
export function readJsonBody(text: string): UsageReading {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return settle(null, null, EMPTY, false);
  }
  if (!isObject(body) || body.type === 'error') return settle(null, null, EMPTY, false);
  let model = typeof body.model === 'string' ? body.model : null;
  const its = readIterations(body.usage);
  if (its.fallback) model = FALLBACK_SENTINEL;
  const counts = maxCounts(mergeUsage(EMPTY, body.usage), its.sum);
  return settle(model, providerOf(body.provider), counts, !billedBeyondCounts(body.usage));
}

/** Incremental SSE reader: lines may be split anywhere across chunks; `\r\n` and `\n` both end a line. */
class SseUsageReader implements UsageReader {
  private readonly decoder = new TextDecoder('utf-8');
  private pending = '';
  private data: string[] = [];
  private model: string | null = null;
  private provider: string | null = null;
  private counts: Counts = EMPTY;
  private sawStart = false;
  private sawDeltaUsage = false;
  private stopped = false;
  private broken = false;
  private fallback = false;
  private extra = false;
  private done: UsageReading | null = null;

  push(chunk: string | Uint8Array): void {
    if (this.done || this.broken) return;
    this.pending += typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true });
    let nl = this.pending.search(/\r?\n/);
    while (nl !== -1) {
      const line = this.pending.slice(0, nl);
      this.pending = this.pending.slice(this.pending[nl] === '\r' ? nl + 2 : nl + 1);
      this.line(line);
      nl = this.pending.search(/\r?\n/);
    }
    if (this.pending.length > MAX_BUFFER_BYTES) this.broken = true;
  }

  private line(line: string): void {
    if (line === '') {
      this.dispatch();
      return;
    }
    if (line.startsWith('data:')) this.data.push(line.slice(line[5] === ' ' ? 6 : 5));
    // `event:`, `id:`, `retry:` and comments carry nothing we need: the JSON names its own type.
  }

  private dispatch(): void {
    if (this.data.length === 0) return;
    const raw = this.data.join('\n');
    this.data = [];
    let ev: unknown;
    try {
      ev = JSON.parse(raw);
    } catch {
      this.broken = true;
      return;
    }
    if (!isObject(ev) || this.stopped) return;
    switch (ev.type) {
      case 'message_start': {
        if (this.sawStart || !isObject(ev.message)) {
          this.broken = true;
          return;
        }
        this.sawStart = true;
        const m = ev.message;
        this.model = typeof m.model === 'string' ? m.model : null;
        this.provider = providerOf(m.provider) ?? this.provider;
        this.counts = mergeUsage(this.counts, m.usage);
        if (billedBeyondCounts(m.usage)) this.extra = true;
        return;
      }
      case 'message_delta': {
        if (!this.sawStart) {
          this.broken = true;
          return;
        }
        this.provider = providerOf(ev.provider) ?? this.provider;
        if (isObject(ev.usage)) {
          this.counts = mergeUsage(this.counts, ev.usage);
          if (billedBeyondCounts(ev.usage)) this.extra = true;
          const its = readIterations(ev.usage);
          if (its.fallback) this.fallback = true;
          this.counts = maxCounts(this.counts, its.sum);
          this.sawDeltaUsage = true;
        }
        return;
      }
      case 'message_stop':
        this.stopped = true;
        return;
      case 'error':
        this.broken = true;
        return;
      default:
        return; // content_block_*, ping: no usage
    }
  }

  finish(): UsageReading {
    if (this.done) return this.done;
    // A final event without its trailing blank line still counts once the body has ended.
    if (!this.broken && this.pending.length > 0) {
      this.line(this.pending);
      this.pending = '';
    }
    if (!this.broken) this.dispatch();
    const complete = !this.broken && !this.extra && this.sawStart && this.sawDeltaUsage && this.stopped;
    this.done = settle(this.fallback ? FALLBACK_SENTINEL : this.model, this.provider, this.counts, complete);
    return this.done;
  }
}

class JsonUsageReader implements UsageReader {
  private readonly decoder = new TextDecoder('utf-8');
  private text = '';
  private tooBig = false;
  private done: UsageReading | null = null;

  push(chunk: string | Uint8Array): void {
    if (this.done || this.tooBig) return;
    this.text += typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true });
    if (this.text.length > MAX_BUFFER_BYTES) this.tooBig = true;
  }

  finish(): UsageReading {
    if (this.done) return this.done;
    this.done = this.tooBig ? settle(null, null, EMPTY, false) : readJsonBody(this.text + this.decoder.decode());
    return this.done;
  }
}

/**
 * A reader for one answer, chosen by its content type (`text/event-stream` or JSON); both key
 * routes use it.
 */
export function messagesUsageReader(contentType: string | undefined): UsageReader {
  return /^\s*text\/event-stream\b/i.test(contentType ?? '') ? new SseUsageReader() : new JsonUsageReader();
}

/**
 * The proxy's record of one call from a reading (plan 3.2). IDs come from the rendered proxy config,
 * never from the request. Count mode stores no model and no counts.
 */
export function toUsageRecord(
  ids: { runId: string | null; stepId: string; seq: number },
  status: number,
  reading: UsageReading | null,
  mode: MeterMode,
): UsageRecord {
  const r = mode === 'usage' ? reading : null;
  return {
    runId: ids.runId,
    stepId: ids.stepId,
    seq: ids.seq,
    model: r?.model ?? null,
    provider: r?.provider ?? null,
    status,
    input: r?.complete ? r.input : null,
    output: r?.complete ? r.output : null,
    cacheRead: r?.complete ? r.cacheRead : null,
    cacheWrite: r?.complete ? r.cacheWrite : null,
  };
}
