// v0.7 (plan-v0.7 3.5; inv-62, inv-66): the harness inside the run's microVM on a key route. The
// harness holds no key: the route's `prepare` hands it a base URL and a fixed placeholder, and the
// proxy strips that placeholder and adds the key on the bound path. So the launch environment is
// closed again, now with three more parts: the route's exact variables (checked here, by name and
// by form), the run's proxy (the only way out of the microVM) and the harness's own switches.
//
// The MCP door is reached through the proxy's one service rule (call 6, inv-69): the URL is plain
// http to loopback or to the proxy's own address, path `MCP_PATH` exactly. The run token stays in
// the 0600 MCP config file only.
import { isKeyRoute, type KeyRouteName, MCP_PATH, proxyEnvFor, type Refusal } from '@asf/seams';

/** Refusal rule of a key-route environment that is not exactly the route's. */
export const ROUTE_ENV_RULE = 'route-env';

/**
 * What each key route's `prepare` hands the harness (`route-key`; request ahead-v07-openrouter §7):
 * exactly these variables, every one of them. Spike KR-2 confirms the names on the pinned CLI.
 */
export const KEY_ROUTE_ENV_KEYS: Readonly<Record<KeyRouteName, readonly string[]>> = {
  'anthropic-api': ['ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY'],
  openrouter: [
    'ANTHROPIC_BASE_URL',
    'ANTHROPIC_AUTH_TOKEN',
    'ANTHROPIC_MODEL',
    'ANTHROPIC_DEFAULT_OPUS_MODEL',
    'ANTHROPIC_DEFAULT_SONNET_MODEL',
    'ANTHROPIC_DEFAULT_HAIKU_MODEL',
    'CLAUDE_CODE_SUBAGENT_MODEL',
    'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
  ],
};

/** The one credential variable of each route. Its value is a placeholder, never a key (inv-62). */
export const KEY_ROUTE_CREDENTIAL_ENV: Readonly<Record<KeyRouteName, string>> = {
  'anthropic-api': 'ANTHROPIC_API_KEY',
  openrouter: 'ANTHROPIC_AUTH_TOKEN',
};

/**
 * The form of every route's placeholder (`route-key`'s `KEY_PLACEHOLDER`, `PLACEHOLDER_CREDENTIAL`).
 * A value of any other form in the credential variable could be a real key that leaked into the
 * route's output: refused, so no key ever reaches the microVM through the harness's environment.
 */
export const KEY_PLACEHOLDER_RE = /^asf-placeholder-[a-z0-9-]{1,80}$/;

/** Model variables of a route: a concrete model ID or slug, never a flag. */
const MODEL_ENV_KEYS = [
  'ANTHROPIC_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'CLAUDE_CODE_SUBAGENT_MODEL',
] as const;
const MODEL_VALUE_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,199}$/;

/**
 * Variables that never enter a key-route launch, whatever a route returns (3.5: "still refuses
 * `CLAUDE_CODE_OAUTH_TOKEN` and the cloud-provider flags"): a subscription login and the switches
 * that move billing to another provider. Named in the refusal so the owner sees which.
 */
export const KEY_ROUTE_NEVER_ENV = [
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
] as const;

/**
 * What the harness itself adds on a key route. Nonessential traffic (telemetry, error reports,
 * update checks) off: in the microVM nothing but the model call and the MCP door goes out, and the
 * proxy would deny the rest anyway. `NODE_EXTRA_CA_CERTS` is added per launch from the options.
 */
export const KEY_ROUTE_HARNESS_ENV: Readonly<Record<string, string>> = {
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
};

/** The variable naming the CA file the harness trusts besides its own (the proxy ends TLS; KR-2). */
export const CA_FILE_ENV = 'NODE_EXTRA_CA_CERTS';

/** The proxy variables (`proxyEnvFor`), by name, for the environment checks and snapshots. */
export const PROXY_ENV_KEYS = Object.keys(proxyEnvFor({ url: 'http://127.0.0.1:1', caPem: '' }));

// Printable ASCII only: a value goes into an `env -i` list.
const SAFE_VALUE_RE = /^[\x20-\x7e]*$/;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;

const refusal = (message: string): Refusal => ({ rule: ROUTE_ENV_RULE, message });

function baseUrlOk(value: string): boolean {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  // The proxy ends TLS for the model host: the harness always speaks https to it.
  return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash && u.port === '';
}

/**
 * Refusals unless `env` is exactly `route`'s environment: every name of `KEY_ROUTE_ENV_KEYS[route]`,
 * nothing else, the base URL an https origin (a path is allowed: OpenRouter's `/api`), the
 * credential a placeholder, model variables plain IDs. Messages name variables, never values.
 */
export function routeEnvRefusals(route: unknown, env: unknown): Refusal[] {
  if (typeof route !== 'string' || !isKeyRoute(route)) return [refusal('not a key route')];
  if (env === null || typeof env !== 'object' || Array.isArray(env))
    return [refusal('the route environment is not a map')];
  const want = KEY_ROUTE_ENV_KEYS[route];
  const have = env as Record<string, unknown>;
  const out: Refusal[] = [];
  for (const name of Object.keys(have).sort()) {
    if ((KEY_ROUTE_NEVER_ENV as readonly string[]).includes(name)) {
      out.push(refusal(`${name} is never set on a key route`));
    } else if (!want.includes(name)) {
      out.push(refusal(`${name} is not part of route ${route}'s environment`));
    }
  }
  for (const name of want) {
    const v = have[name];
    if (!Object.hasOwn(have, name) || typeof v !== 'string') {
      out.push(refusal(`${name} is missing from route ${route}'s environment`));
      continue;
    }
    if (!SAFE_VALUE_RE.test(v)) out.push(refusal(`${name} is not plain text`));
    else if (name === 'ANTHROPIC_BASE_URL' && !baseUrlOk(v)) out.push(refusal(`${name} is not an https URL`));
    else if (name === KEY_ROUTE_CREDENTIAL_ENV[route] && !KEY_PLACEHOLDER_RE.test(v)) {
      out.push(refusal(`${name} is not the route's placeholder`));
    } else if ((MODEL_ENV_KEYS as readonly string[]).includes(name) && !MODEL_VALUE_RE.test(v)) {
      out.push(refusal(`${name} is not a model ID`));
    } else if (name in KEY_ROUTE_HARNESS_ENV && v !== KEY_ROUTE_HARNESS_ENV[name]) {
      out.push(refusal(`${name} must be ${KEY_ROUTE_HARNESS_ENV[name]}`));
    }
  }
  return out;
}

/**
 * The sandbox listener's address as a harness proxy URL: `http://<IPv4 or loopback>:<port>`, an
 * explicit port, nothing else (the microVM resolves no name). Null when it is not.
 */
export function proxyHostOf(url: unknown): string | null {
  if (typeof url !== 'string' || !SAFE_VALUE_RE.test(url)) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname;
  if (u.protocol !== 'http:' || u.username || u.password || u.port === '') return null;
  if ((u.pathname !== '/' && u.pathname !== '') || u.search || u.hash) return null;
  if (!IPV4_RE.test(host) && !LOOPBACK_HOSTS.has(host)) return null;
  return host;
}

/**
 * The MCP door's URL on a key-route launch: plain http, no credentials, path `MCP_PATH` exactly, to
 * loopback or the proxy's own address (the proxy's MCP rule forwards that one path, inv-69). The
 * run token in its header then reaches the proxy and nothing else.
 */
export function keyRouteMcpUrlOk(url: string, proxyHost: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' || u.username || u.password || u.search || u.hash) return false;
  if (u.pathname !== MCP_PATH) return false;
  return LOOPBACK_HOSTS.has(u.hostname) || u.hostname === proxyHost;
}
