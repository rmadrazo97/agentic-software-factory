// `@asf/route-key` (plan-v0.7 §4, 3.1): the two key routes. `anthropicRoute` (`anthropic-api`) and
// `openRouterRoute` (`openrouter`, off until spikes OR-1 and T-1). Imports `@asf/seams` only. V7-0
// merged the ahead packages route-anthropic and route-openrouter here; their contract changes are in
// seams and api (requests ahead-v07-*), the pricing half moved to `@asf/api` and the budget rules
// to `service/src/budget/`.
export {
  checkAnthropicRequest,
  classifyAnthropicAnswer,
  GUARD_MAX_NODES,
  METERED_BODY_FIELDS,
  priceModifier,
  requestGuard,
} from './answers.js';
export {
  ANTHROPIC_MODEL_ID_RE,
  type AnthropicRouteOptions,
  anthropicRoute,
  isConcreteAnthropicModel,
  RouteConfigError,
} from './anthropic.js';
export { checkAnthropicKey, checkOpenRouterKey, checkSlug, KEY_PLACEHOLDER } from './key-form.js';
export {
  createOpenRouterRoute,
  OPENROUTER_BASE_URL,
  OPENROUTER_HOST,
  OPENROUTER_MESSAGES_PATH,
  OPENROUTER_ROUTING_FIELDS,
  OPENROUTER_STRIP_HEADERS,
  type OpenRouterRoute,
  openRouterRoute,
  PLACEHOLDER_CREDENTIAL,
  RouteRefused,
} from './openrouter.js';
export {
  ACCOUNT_CHECK_MAX_AGE_DAYS,
  type LoadedConfig,
  loadOpenRouterConfig,
  type OpenRouterRouteConfig,
  type SpikeResult,
} from './openrouter-config.js';
export * from './rules.js';
export { MAX_BUFFER_BYTES, messagesUsageReader, readJsonBody, toUsageRecord } from './usage.js';
