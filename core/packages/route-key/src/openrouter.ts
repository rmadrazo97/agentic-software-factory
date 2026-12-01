// Route `openrouter` (plan-v0.7 3.1, inv-62, inv-63, inv-65). One host, one method, one exact
// path; BYOK; model and upstream pinned; fallbacks, presets, routers and response caching off.
// Built on fakes and off until spikes OR-1 and T-1 pass and a person configures it
// (`DeployConfig.openrouter`; `openrouter-config.ts`). From the ahead package route-openrouter (V7-0).
//
// The harness never holds the key: it gets the base URL and a fixed placeholder; the proxy strips
// every credential, cache, attribution and `x-openrouter-*` header (`ModelRule.strip`) and adds
// `Authorization: Bearer <key>` from `secretRef` on the bound host, method and path only. The proxy
// also reads each body (always usage mode): `checkRequest` strips OpenRouter's routing fields and
// sets the route's own pin, and `usageReader` + `checkAnswer` end a call from another upstream or
// model as `drift`.
import type {
  AnswerClass,
  KeyRoute,
  KeyRoutePrep,
  ModelRule,
  OpenRouterRouteConfig,
  Refusal,
  RequestCheck,
  UsageRecord,
} from '@asf/seams';
import { requestGuard } from './answers.js';
import { checkOpenRouterKey, checkSlug } from './key-form.js';
import { loadOpenRouterConfig } from './openrouter-config.js';
import { METERED_BETA_PREFIXES, STRIPPED_BETA_PREFIXES } from './rules.js';
import { messagesUsageReader } from './usage.js';

export const OPENROUTER_HOST = 'openrouter.ai';
/** The Anthropic Messages "skin" (S-489). Bound exactly: no other path on the host gets the key. */
export const OPENROUTER_MESSAGES_PATH = '/api/v1/messages';
/** What the harness sets as `ANTHROPIC_BASE_URL` (S-489: `/api`, not `/api/v1`). */
export const OPENROUTER_BASE_URL = `https://${OPENROUTER_HOST}/api`;
/** The harness's fixed stand-in credential (spike KR-2). It is not a key and fails `checkKey`. */
export const PLACEHOLDER_CREDENTIAL = 'asf-placeholder-the-proxy-adds-the-key';

/** Request headers the proxy removes before it adds the key (identity 3; S-487, S-489). */
export const OPENROUTER_STRIP_HEADERS = [
  'authorization',
  'x-api-key',
  'proxy-authorization',
  'cookie',
  'x-openrouter-cache',
  'x-openrouter-cache-ttl',
  'x-openrouter-cache-clear',
  // Attribution headers feed OpenRouter's public app rankings (S-489): nothing about the factory leaves.
  'http-referer',
  'x-title',
  'x-openrouter-title',
  // Any other OpenRouter control header, present or future (a prefix entry, `ModelRule.strip`).
  'x-openrouter-*',
] as const;

/** Body fields that let a request pick another host, model or plugin (S-487). Removed, then the route's pin is set. */
export const OPENROUTER_ROUTING_FIELDS = [
  'provider',
  'models',
  'fallbacks',
  'preset',
  'route',
  'plugins',
  'transforms',
] as const;

/** Thrown by `prepare` for a model the route does not pin. */
export class RouteRefused extends Error {
  constructor(readonly refusals: Refusal[]) {
    super(`route openrouter refused: ${refusals.map((r) => r.rule).join(', ')}`);
    this.name = 'RouteRefused';
  }
}

export interface OpenRouterRoute extends KeyRoute {
  readonly name: 'openrouter';
  /** The config the route was built from (no key in it). */
  readonly config: Readonly<OpenRouterRouteConfig>;
  /** The provider object every forwarded request carries. */
  readonly pin: Readonly<Record<string, unknown>>;
}

type Json = Record<string, unknown>;
function isObject(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Builds the route. The config is checked again here, so no caller can build a route that is
 * off: an unsafe or incomplete config throws `RouteRefused` with every reason.
 */
export function createOpenRouterRoute(config: OpenRouterRouteConfig, now: Date = new Date()): OpenRouterRoute {
  const loaded = loadOpenRouterConfig(config, now);
  if (!loaded.on) throw new RouteRefused(loaded.refusals);
  return build(loaded.config);
}

function deepFreeze<T>(v: T): T {
  if (typeof v === 'object' && v !== null) {
    for (const x of Object.values(v)) deepFreeze(x);
    Object.freeze(v);
  }
  return v;
}

function build(raw: OpenRouterRouteConfig): OpenRouterRoute {
  // A private frozen copy: the caller's object can change after this without moving the route.
  const config = deepFreeze(structuredClone(raw));
  const models = [config.model, ...config.helperModels];
  const pin = Object.freeze({
    only: [config.upstream.slug],
    order: [config.upstream.slug],
    allow_fallbacks: false,
    data_collection: 'deny',
    zdr: config.account.zdr,
  });

  const rule = (): ModelRule => ({
    host: OPENROUTER_HOST,
    methods: ['POST'],
    paths: [OPENROUTER_MESSAGES_PATH],
    unmeteredPaths: [],
    header: 'authorization',
    valuePrefix: 'Bearer ',
    secretRef: config.secretRef,
    strip: [...OPENROUTER_STRIP_HEADERS],
    // OpenRouter forwards `anthropic-beta` to an Anthropic upstream: the same fallback and fast-mode
    // values are removed as on route `anthropic-api` (security 6, decision 42).
    stripValues: [{ header: 'anthropic-beta', prefixes: [...STRIPPED_BETA_PREFIXES] }],
    // Default deny (review fix S1): only the metered betas, as on `anthropic-api`.
    keepValues: [{ header: 'anthropic-beta', prefixes: [...METERED_BETA_PREFIXES] }],
    models: [...models],
    // Body reading is always on for this route (strip and drift need it), so usage mode only.
    mode: 'usage',
    maxOpenCalls: 4,
  });

  return {
    name: 'openrouter',
    countsSpend: true,
    config,
    pin,

    checkKey: checkOpenRouterKey,

    async prepare(run: { runId: string; modelId?: string }): Promise<KeyRoutePrep> {
      const modelId = run.modelId ?? config.model;
      const bad = checkSlug(modelId);
      if (bad) throw new RouteRefused([bad]);
      if (modelId !== config.model) {
        throw new RouteRefused([{ rule: 'model-pin', message: 'the run asks for a model the route does not pin' }]);
      }
      const helper = config.helperModels[0] ?? config.model;
      return {
        env: {
          ANTHROPIC_BASE_URL: OPENROUTER_BASE_URL,
          ANTHROPIC_AUTH_TOKEN: PLACEHOLDER_CREDENTIAL,
          ANTHROPIC_MODEL: config.model,
          ANTHROPIC_DEFAULT_OPUS_MODEL: config.model,
          ANTHROPIC_DEFAULT_SONNET_MODEL: config.model,
          ANTHROPIC_DEFAULT_HAIKU_MODEL: helper,
          CLAUDE_CODE_SUBAGENT_MODEL: config.model,
          // Claude Code sends version checks and telemetry straight to Anthropic (S-489): off.
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        },
        // v0.7 (3.5): the harness runs inside the microVM; no seat host.
        harnessHost: 'sandbox',
        passThroughHosts: [],
        model: rule(),
      };
    },

    checkRequest(body: unknown): RequestCheck {
      // The method, the exact path and the headers are the rule's (the proxy applies them first).
      if (!isObject(body)) return { ok: false, reason: 'drift', detail: 'body is not a JSON object' };
      if (typeof body.model !== 'string' || checkSlug(body.model) !== null || !models.includes(body.model)) {
        return { ok: false, reason: 'drift', detail: 'the model is not pinned' };
      }
      // The routing fields are removed below (the route sets its own pin); everything else is the
      // shared guard's (v0.7 review fix S1: no server tool, remote MCP or priced field).
      const guard = requestGuard(body, OPENROUTER_ROUTING_FIELDS);
      if (guard) return guard;
      const out: Json = {};
      for (const [k, v] of Object.entries(body)) {
        if (!(OPENROUTER_ROUTING_FIELDS as readonly string[]).includes(k)) out[k] = v;
      }
      out.provider = { ...pin, only: [...pin.only], order: [...pin.order] };
      return { ok: true, model: body.model, body: out };
    },

    usageReader: messagesUsageReader,

    checkAnswer(asked: string, r: UsageRecord): boolean {
      if (!models.includes(asked)) return false;
      const ok2xx = r.status >= 200 && r.status < 300;
      if (!ok2xx) {
        // An error answer may name nothing; whatever it names must still match.
        return (
          (r.model === null || r.model === asked) && (r.provider === null || r.provider === config.upstream.answersAs)
        );
      }
      return r.model === asked && r.provider === config.upstream.answersAs;
    },

    classifyAnswer(status: number): AnswerClass {
      // OpenRouter errors (docs, "Errors"; unverified until OR-1): 401 bad key, 402 no credit, 403
      // key/guardrail/budget limit, 404 no endpoint (exclusive BYOK upstream down or model gone),
      // 503 no provider meets the routing pin, 408/429/502/529 transient. Never retried elsewhere
      // (security 6): `retryable` lets the harness retry the same pinned call only.
      if (status >= 200 && status < 300) return 'ok';
      if (status === 402 || status === 403) return 'budget';
      if (status === 401) return 'auth';
      if (status === 404 || status === 503) return 'queue';
      if (status === 408 || status === 429 || status >= 500) return 'retryable';
      return 'refused';
    },
  };
}

/** Off unless configured: loads the config and builds the route, or says why it is off. */
export function openRouterRoute(
  raw: unknown,
  now: Date,
): { on: true; route: OpenRouterRoute; needsYou: Refusal[] } | { on: false; refusals: Refusal[] } {
  const loaded = loadOpenRouterConfig(raw, now);
  if (!loaded.on) return loaded;
  return { on: true, route: build(loaded.config), needsYou: loaded.needsYou };
}
