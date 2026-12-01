// Route `openrouter` (plan-v0.7 3.1). Built ahead of V7-0 on fakes; off until spikes OR-1 and
// T-1 pass and a person configures it. See core/.build/notes/ahead-v07-openrouter.md.
export {
  checkPriced,
  checkPriceTable,
  highestMaxCallUsd,
  type PricedCall,
  priceCall,
  readJsonAnswer,
  readMessagesAnswer,
  readSseAnswer,
  toUsageRecord,
} from './accounting.js';
export {
  ACCOUNT_CHECK_MAX_AGE_DAYS,
  type LoadedConfig,
  loadOpenRouterConfig,
  type OpenRouterRouteConfig,
  type SpikeResult,
} from './config.js';
export { checkOpenRouterKey, checkSlug } from './key-form.js';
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
export * from './proposed-contract.js';
