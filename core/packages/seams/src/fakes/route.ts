import type { AnswerClass, MeterMode } from '@asf/api';
import type { KeyRoute, ModelRule, SeatRoute, UsageReader, UsageReading, UsageRecord } from '../types.js';

/**
 * The model and login hosts the fake `seat` route passes through on the seat listener (v0.6 §3.4;
 * spike PoC-4 confirms the real list).
 */
export const FAKE_SEAT_PASS_THROUGH = ['api.anthropic.com', 'console.anthropic.com'] as const;

/** A `seat`-shaped route for tests: no key, spend uncounted, the harness in the seat box (v0.6 §5). */
export const fakeSeatRoute: SeatRoute = {
  name: 'seat',
  countsSpend: false,
  prepare: async () => ({ env: {}, passThroughHosts: [...FAKE_SEAT_PASS_THROUGH], harnessHost: 'seat-box' }),
};

// ---- v0.7 (plan-v0.7 §5 fakes): a key route for service and proxy tests ----

/** The fake key form: `fake-model-key-` and 32 lower-case hex digits. Never a real credential. */
export const FAKE_KEY_RE = /^fake-model-key-[0-9a-f]{32}$/;
/** What the harness holds instead of a key; refused by `checkKey`. */
export const FAKE_KEY_PLACEHOLDER = 'asf-placeholder-fake-key-at-the-proxy';
/** The fake route's model host and its one metered path (exact). */
export const FAKE_MODEL_HOST = 'model.fake.example';
export const FAKE_MODEL_PATH = '/v1/messages';

export interface FakeKeyRouteOptions {
  mode?: MeterMode;
  /** The concrete model the route pins (default `fake-model-1`). */
  model?: string;
  /** The model host the rule binds (default `FAKE_MODEL_HOST`); the harness's base URL uses it. */
  host?: string;
  secretRef?: string;
  /** Every answer reads as drift (`checkAnswer` false), to drive the kill path. */
  drift?: boolean;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const count = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

/**
 * A whole-body Messages reader (JSON, or SSE to `message_stop` after a `message_delta` with usage).
 * The real routes' reader (`route-key`) is incremental and stricter; this one is enough for fakes.
 */
class FakeUsageReader implements UsageReader {
  private text = '';
  private readonly decoder = new TextDecoder();
  constructor(private readonly sse: boolean) {}
  push(chunk: string | Uint8Array): void {
    this.text += typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true });
  }
  finish(): UsageReading {
    const none: UsageReading = {
      model: null,
      provider: null,
      input: null,
      output: null,
      cacheRead: null,
      cacheWrite: null,
      complete: false,
    };
    const fromUsage = (r: UsageReading, u: unknown): UsageReading =>
      isObject(u)
        ? {
            ...r,
            input: count(u.input_tokens) ?? r.input,
            output: count(u.output_tokens) ?? r.output,
            cacheRead: count(u.cache_read_input_tokens) ?? r.cacheRead,
            cacheWrite: count(u.cache_creation_input_tokens) ?? r.cacheWrite,
          }
        : r;
    if (!this.sse) {
      try {
        const m: unknown = JSON.parse(this.text);
        if (!isObject(m) || m.type === 'error') return none;
        const r = fromUsage({ ...none, model: str(m.model), provider: str(m.provider) }, m.usage);
        const complete = r.input !== null && r.output !== null;
        return complete ? { ...r, cacheRead: r.cacheRead ?? 0, cacheWrite: r.cacheWrite ?? 0, complete } : none;
      } catch {
        return none;
      }
    }
    let r = none;
    let delta = false;
    let stop = false;
    for (const line of this.text.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue;
      let ev: unknown;
      try {
        ev = JSON.parse(line.slice(5));
      } catch {
        return none;
      }
      if (!isObject(ev)) continue;
      if (ev.type === 'error') return none;
      if (ev.type === 'message_start' && isObject(ev.message)) {
        r = fromUsage({ ...r, model: str(ev.message.model), provider: str(ev.message.provider) }, ev.message.usage);
      } else if (ev.type === 'message_delta' && isObject(ev.usage)) {
        r = fromUsage(r, ev.usage);
        delta = true;
      } else if (ev.type === 'message_stop') stop = true;
    }
    const complete = delta && stop && r.input !== null && r.output !== null;
    return complete
      ? { ...r, cacheRead: r.cacheRead ?? 0, cacheWrite: r.cacheWrite ?? 0, complete }
      : { ...none, model: r.model };
  }
}

/**
 * A key route (`anthropic-api` by name) for tests that may not import `route-key`: one fake host,
 * `POST` and `/v1/messages` exactly, `x-api-key` from `secretRef`, the harness given the base URL
 * and a placeholder. It passes `keyRouteContract`.
 */
export function fakeKeyRoute(o: FakeKeyRouteOptions = {}): KeyRoute {
  const model = o.model ?? 'fake-model-1';
  const host = o.host ?? FAKE_MODEL_HOST;
  const mode = o.mode ?? 'count';
  const rule = (): ModelRule => ({
    host,
    methods: ['POST'],
    paths: [FAKE_MODEL_PATH],
    unmeteredPaths: [],
    header: 'x-api-key',
    valuePrefix: '',
    secretRef: o.secretRef ?? 'model-key',
    strip: ['x-api-key', 'authorization', 'proxy-authorization', 'cookie'],
    stripValues: [],
    keepValues: [],
    models: [model],
    mode,
    maxOpenCalls: 4,
  });
  return {
    name: 'anthropic-api',
    countsSpend: true,
    checkKey: (value) => (FAKE_KEY_RE.test(value) ? null : { rule: 'key-form', message: 'Not the fake API-key form.' }),
    async prepare(run) {
      if (run.modelId !== model) throw new Error('the fake route pins one model');
      return {
        env: { ANTHROPIC_BASE_URL: `https://${host}`, ANTHROPIC_API_KEY: FAKE_KEY_PLACEHOLDER },
        passThroughHosts: [],
        harnessHost: 'sandbox',
        model: rule(),
      };
    },
    checkAnswer: (asked: string, r: UsageRecord) =>
      !o.drift && (r.model === null || r.model === asked) && r.provider === null,
    checkRequest(body) {
      if (!isObject(body) || typeof body.model !== 'string' || body.model === '') {
        return { ok: false, reason: 'drift', detail: 'no model' };
      }
      if ('fallbacks' in body) return { ok: false, reason: 'drift', detail: 'fallbacks are not allowed' };
      // As route-key's guard (review fix S1), in short: no remote MCP server, no provider-run tool.
      const typed =
        Array.isArray(body.tools) && body.tools.some((t) => isObject(t) && 'type' in t && t.type !== 'custom');
      if ('mcp_servers' in body || typed) return { ok: false, reason: 'server-tool', detail: 'a provider-side tool' };
      return { ok: true, model: body.model };
    },
    usageReader: (contentType) => new FakeUsageReader(/^\s*text\/event-stream\b/i.test(contentType ?? '')),
    classifyAnswer(status): AnswerClass {
      if (status >= 200 && status < 300) return 'ok';
      if (status === 401) return 'auth';
      if (status === 402) return 'budget';
      if (status === 403 || status === 404) return 'queue';
      if (status === 408 || status === 429 || status >= 500) return 'retryable';
      return 'refused';
    },
  };
}
