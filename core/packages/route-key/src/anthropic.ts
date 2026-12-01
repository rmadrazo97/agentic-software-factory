// Route `anthropic-api` (plan 3.1). The route holds no key: `prepare` hands the harness the base URL
// and a fixed placeholder, and the proxy one `ModelRule` naming the SDS secret. The key itself is
// read by the proxy at step start; the service checks its form once at load (`checkKey`).
import type { KeyRoute, KeyRoutePrep, MeterMode, Refusal, UsageRecord } from '@asf/seams';
import { checkAnthropicRequest, classifyAnthropicAnswer } from './answers.js';
import { checkAnthropicKey, KEY_PLACEHOLDER } from './key-form.js';
import { ANTHROPIC_HOST, anthropicRule } from './rules.js';
import { messagesUsageReader } from './usage.js';

/** A concrete Anthropic model ID: no `-latest` alias, no wildcard (price rows use `priceModelFits`). */
export const ANTHROPIC_MODEL_ID_RE = /^claude-[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isConcreteAnthropicModel(id: string): boolean {
  return ANTHROPIC_MODEL_ID_RE.test(id) && !/-latest$/.test(id);
}

export interface AnthropicRouteOptions {
  /** Name of the SDS secret the proxy reads (`DeployConfig.modelKey`); never the value. */
  secretRef: string;
  /** `DeployConfig.meter.usage.anthropic`: usage mode only after spike T-1. */
  mode: MeterMode;
  /** The tier's concrete model ID, used when `prepare` is called without one. */
  defaultModel: string;
  /** `https://api.anthropic.com` unless a test points at a fake. The rule binds this URL's host. */
  baseUrl?: string;
  /** Carry the key on the token-counting path too (spike KR-2); never admitted as a call. */
  countTokens?: boolean;
}

const SECRET_REF_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

export class RouteConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RouteConfigError';
  }
}

function hostOf(baseUrl: string): string {
  let u: URL;
  try {
    u = new URL(baseUrl);
  } catch {
    throw new RouteConfigError('baseUrl is not a URL');
  }
  if (u.pathname !== '/' || u.search || u.hash || u.username || u.password) {
    throw new RouteConfigError('baseUrl must be an origin only');
  }
  return u.host.toLowerCase();
}

/** Builds the `anthropic-api` route. Throws `RouteConfigError` on a bad configuration (fail closed). */
export function anthropicRoute(o: AnthropicRouteOptions): KeyRoute {
  const baseUrl = o.baseUrl ?? `https://${ANTHROPIC_HOST}`;
  const host = hostOf(baseUrl);
  if (!SECRET_REF_RE.test(o.secretRef)) throw new RouteConfigError('secretRef must be a short lower-case name');
  if (!isConcreteAnthropicModel(o.defaultModel)) throw new RouteConfigError('defaultModel must be a concrete model ID');
  if (o.mode !== 'count' && o.mode !== 'usage') throw new RouteConfigError('mode must be count or usage');
  const origin = baseUrl.replace(/\/$/, '');

  return {
    name: 'anthropic-api',
    countsSpend: true,

    checkKey(value: string): Refusal | null {
      return checkAnthropicKey(value);
    },

    async prepare(run: { runId: string; modelId?: string }): Promise<KeyRoutePrep> {
      const modelId = run.modelId ?? o.defaultModel;
      if (!isConcreteAnthropicModel(modelId)) throw new RouteConfigError('the tier must map to a concrete model ID');
      return {
        // The harness sees the base URL and a placeholder only (identity 3; spike KR-2). The proxy
        // strips the placeholder and injects the key on the bound path.
        env: { ANTHROPIC_BASE_URL: origin, ANTHROPIC_API_KEY: KEY_PLACEHOLDER },
        // v0.7 (3.5): the harness runs inside the microVM; no seat host.
        harnessHost: 'sandbox',
        passThroughHosts: [],
        model: anthropicRule({
          host,
          secretRef: o.secretRef,
          models: [modelId],
          mode: o.mode,
          ...(o.countTokens ? { countTokens: true } : {}),
        }),
      };
    },

    checkAnswer(asked: string, r: UsageRecord): boolean {
      // Anthropic answers name no upstream: one that does came from something else (a gateway, a
      // fallback), so it fails closed. Count mode reads no body (model null): nothing to compare. A
      // named model must be the asked one.
      if (r.provider !== null) return false;
      return r.model === null || r.model === asked;
    },

    checkRequest: checkAnthropicRequest,
    usageReader: messagesUsageReader,
    classifyAnswer: classifyAnthropicAnswer,
  };
}
