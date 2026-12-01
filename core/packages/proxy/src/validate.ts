// Structural checks of a rendered bootstrap (plan-v0.6 §3.3 "Validation", inv-53): the zod schema
// of the subset we emit, then the narrowing rules against the plan the config was rendered from.
// `envoyValidate` runs `envoy --mode validate -c` when a binary exists (CI); nothing here needs it.
import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import type { EgressPlan } from '@asf/seams';
import {
  injectorName,
  modelStrippedHeaders,
  OPEN_ALLOW_AUTHORITY,
  OPEN_DENY_AUTHORITY,
  SANDBOX_CREDENTIAL_HEADERS,
} from './render.js';
import {
  DENY_STATUS,
  type EnvoyBootstrap,
  type EnvoyHcm,
  type EnvoyRoute,
  type EnvoyVirtualHost,
  envoyBootstrapSchema,
  type HostClass,
  type ListenerName,
} from './schema.js';

const BANNED_KEYS = new Set(['admin', 'allow_any', 'original_dst_lb_config', 'use_original_dst']);
const BANNED_VALUE = /original_dst|ORIGINAL_DST|allow_any/;

function walk(x: unknown, at: string, out: string[]): void {
  if (Array.isArray(x))
    x.forEach((v, i) => {
      walk(v, `${at}[${i}]`, out);
    });
  else if (x !== null && typeof x === 'object') {
    for (const [k, v] of Object.entries(x)) {
      if (BANNED_KEYS.has(k)) out.push(`${at}.${k}: banned key`);
      walk(v, `${at}.${k}`, out);
    }
  } else if (typeof x === 'string' && BANNED_VALUE.test(x)) out.push(`${at}: banned value`);
}

// The only regexes a config may hold: each was measured under Envoy's RE2 program-size limit.
const KNOWN_REGEXES = new Set<string>([...Object.values(OPEN_DENY_AUTHORITY), OPEN_ALLOW_AUTHORITY]);

function unknownRegexes(x: unknown, at: string, out: string[]): void {
  if (Array.isArray(x))
    x.forEach((v, i) => {
      unknownRegexes(v, `${at}[${i}]`, out);
    });
  else if (x !== null && typeof x === 'object')
    for (const [k, v] of Object.entries(x)) {
      if (k === 'regex' && (typeof v !== 'string' || !KNOWN_REGEXES.has(v))) out.push(`${at}.regex: not a known regex`);
      else unknownRegexes(v, `${at}.${k}`, out);
    }
}

const isDeny = (r: EnvoyRoute): r is Extract<EnvoyRoute, { direct_response: unknown }> => 'direct_response' in r;
const isConnect = (r: EnvoyRoute) => 'connect_matcher' in r.match;
const routeClass = (r: EnvoyRoute): HostClass => r.metadata.filter_metadata['asf.egress'].class;

/** True when the route's only header matcher is `:authority` against exactly `regex`. */
function onlyAuthorityRegex(r: EnvoyRoute, regex: string | undefined): boolean {
  const hs = r.match.headers;
  const m = hs?.[0]?.string_match;
  return hs?.length === 1 && hs[0]?.name === ':authority' && !!m && 'safe_regex' in m && m.safe_regex.regex === regex;
}

function endsInDeny(v: EnvoyVirtualHost): boolean {
  const n = v.routes.length;
  const a = v.routes[n - 2];
  const b = v.routes[n - 1];
  return (
    !!a &&
    !!b &&
    isDeny(a) &&
    isDeny(b) &&
    a.direct_response.status === DENY_STATUS &&
    b.direct_response.status === DENY_STATUS &&
    'connect_matcher' in a.match &&
    a.match.headers === undefined &&
    'prefix' in b.match &&
    b.match.prefix === '/' &&
    b.match.headers === undefined
  );
}

function hcmOf(config: EnvoyBootstrap, name: ListenerName): EnvoyHcm | undefined {
  return config.static_resources.listeners.find((l) => l.name === name)?.filter_chains[0].filters[0];
}

/**
 * Every problem of `config` as the rendering of `plan`; empty when it passes. Checks: the schema;
 * no banned key or value anywhere; the expected listeners; every virtual host ends in the two
 * 403 routes and the `*` host only denies; every allow route's domains are hosts the plan gives
 * that listener and class, on the right cluster; mirror routes are GET/HEAD and strip the
 * sandbox's credential headers; inject routes match their rule and only enable its injector;
 * no seat host is allowed on the sandbox side, and under `open` each has an exact deny; the `open`
 * wildcard has exactly the four deny guards before it and its own plain-name match; every regex
 * is one of the measured constants (Envoy's RE2 program-size limit).
 */
export function checkEnvoyConfig(config: unknown, plan: EgressPlan): string[] {
  const parsed = envoyBootstrapSchema.safeParse(config);
  if (!parsed.success) return parsed.error.issues.map((i) => `schema: ${i.path.join('.')}: ${i.message}`);
  const c = parsed.data;
  const out: string[] = [];
  walk(c, '$', out);
  unknownRegexes(c, '$', out);

  const sb = plan.sandbox;
  const injectHosts = [...new Set(sb.inject.map((r) => r.host))];
  const ended = sb.mirrors.length + injectHosts.length > 0;
  const model = plan.model ?? null;
  const expectListeners = [
    'sandbox',
    ...(ended ? ['sandbox_ended'] : []),
    ...(model ? ['sandbox_model'] : []),
    ...(plan.seat ? ['seat'] : []),
  ].sort();
  const names = c.static_resources.listeners.map((l) => l.name).sort();
  if (names.join() !== expectListeners.join()) out.push(`listeners: ${names.join()} (want ${expectListeners.join()})`);
  if (!!c.bootstrap_extensions !== (ended || !!model))
    out.push('bootstrap_extensions: internal listener extension mismatch');
  for (const k of c.static_resources.clusters)
    if ('load_assignment' in k) {
      const at = k.load_assignment.endpoints[0].lb_endpoints[0].endpoint.address.envoy_internal_address;
      if (k.load_assignment.cluster_name !== k.name || at.server_listener_name !== k.name)
        out.push(`clusters: ${k.name} does not lead to its own internal listener`);
    }

  const clusterNames = new Set(c.static_resources.clusters.map((k) => k.name));
  if (clusterNames.size !== c.static_resources.clusters.length) out.push('clusters: duplicate name');

  const seatHosts = plan.seat?.passThrough ?? [];
  const port = (hs: string[]) => hs.map((h) => `${h}:443`);
  // Allowed domains per listener and class.
  const allowed: Record<ListenerName, Partial<Record<HostClass, Set<string>>>> = {
    sandbox: {
      tunnel: new Set(port(sb.tunnels)),
      mirror: new Set(port(sb.mirrors)),
      inject: new Set(port(injectHosts)),
      ...(sb.open ? { open: new Set(['*:443']) } : {}),
      ...(model ? { model: new Set(port([model.host])) } : {}),
    },
    sandbox_ended: {
      mirror: new Set([...sb.mirrors, ...port(sb.mirrors)]),
      inject: new Set([...injectHosts, ...port(injectHosts)]),
    },
    sandbox_model: model ? { model: new Set([model.host, ...port([model.host])]) } : {},
    seat: { seat: new Set(port(seatHosts)) },
  };
  const wantCluster: Record<ListenerName, Partial<Record<HostClass, string>>> = {
    sandbox: {
      tunnel: 'dfp_tunnel',
      open: 'dfp_tunnel',
      mirror: 'sandbox_ended',
      inject: 'sandbox_ended',
      model: 'sandbox_model',
    },
    sandbox_ended: { mirror: 'dfp_tls', inject: 'dfp_tls' },
    sandbox_model: { model: 'dfp_tls' },
    seat: { seat: 'dfp_tunnel' },
  };
  const internal = (l: ListenerName) => l === 'sandbox_ended' || l === 'sandbox_model';

  for (const listener of ['sandbox', 'sandbox_ended', 'sandbox_model', 'seat'] as const) {
    const h = hcmOf(c, listener);
    if (!h) continue;
    const at = `${listener}`;
    const tc = h.typed_config;
    if (internal(listener) !== (tc.upgrade_configs === undefined)) out.push(`${at}: CONNECT upgrade mismatch`);
    // Only the model listener compares paths as sent (byte-exact paths); every other one normalises.
    const exactPaths = listener === 'sandbox_model';
    if (tc.normalize_path === exactPaths || tc.merge_slashes === exactPaths) out.push(`${at}: path normalising`);
    if (tc.access_log[0].typed_config.log_format.json_format.listener !== listener)
      out.push(`${at}: access log listener`);
    const vhosts = tc.route_config.virtual_hosts;
    const stars = vhosts.filter((v) => v.domains.includes('*'));
    if (stars.length !== 1 || stars[0]?.domains.length !== 1) out.push(`${at}: want exactly one '*' virtual host`);
    const domains = vhosts.flatMap((v) => v.domains);
    if (new Set(domains).size !== domains.length) out.push(`${at}: duplicate domain`);

    const injectors = tc.http_filters.filter((f) => f.name.startsWith('asf.inject.'));
    if (listener !== 'sandbox_ended' && injectors.length > 0) out.push(`${at}: injector outside the ended listener`);
    // No key filter on the model listener until spike ID-1 (never `credential_injector` while
    // INJECTION_MODE is off) and no meter filter until T-1: only the forward proxy and the router.
    if (
      listener === 'sandbox_model' &&
      !tc.http_filters.every((f) =>
        ['envoy.filters.http.dynamic_forward_proxy', 'envoy.filters.http.router'].includes(f.name),
      )
    )
      out.push(`${at}: a filter other than the forward proxy and the router`);
    if (listener === 'sandbox_ended') {
      if (injectors.length !== sb.inject.length) out.push(`${at}: injector count`);
      sb.inject.forEach((rule, i) => {
        const f = injectors.find((x) => x.name === injectorName(i));
        if (!f || !('disabled' in f) || f.disabled !== true) {
          out.push(`${at}: injector ${i} missing or enabled by default`);
          return;
        }
        const g = f.typed_config.credential.typed_config;
        if (g.credential.name !== rule.secretRef || g.header !== rule.header) out.push(`${at}: injector ${i} binding`);
      });
    }
    if (tc.http_filters.at(-1)?.name !== 'envoy.filters.http.router') out.push(`${at}: router is not last`);

    for (const v of vhosts) {
      const vat = `${at}/${v.name}`;
      if (!endsInDeny(v)) out.push(`${vat}: does not end in the two 403 routes`);
      if (v.domains.includes('*') && v.routes.some((r) => !isDeny(r))) out.push(`${vat}: '*' allows something`);
      if (listener !== 'seat') {
        for (const s of seatHosts)
          if ((v.domains.includes(s) || v.domains.includes(`${s}:443`)) && v.routes.some((r) => !isDeny(r)))
            out.push(`${vat}: a seat host is allowed on the sandbox side`);
      }
      for (const r of v.routes) {
        if (isDeny(r)) continue;
        const cls = routeClass(r);
        const ok = allowed[listener][cls];
        if (!ok || !v.domains.every((d) => ok.has(d))) out.push(`${vat}/${r.name}: domain outside the plan for ${cls}`);
        if (r.route.cluster !== wantCluster[listener][cls]) out.push(`${vat}/${r.name}: cluster ${r.route.cluster}`);
        if (!clusterNames.has(r.route.cluster)) out.push(`${vat}/${r.name}: missing cluster`);
        if (isConnect(r) !== (r.route.upgrade_configs !== undefined)) out.push(`${vat}/${r.name}: upgrade mismatch`);
        if (!internal(listener) && (!isConnect(r) || (r.match.headers && cls !== 'open')))
          out.push(`${vat}/${r.name}: not CONNECT`);
        if ('path' in r.match && listener !== 'sandbox_model')
          out.push(`${vat}/${r.name}: an exact path outside the model`);
        if (listener === 'sandbox_model' && model) {
          const m = r.match.headers;
          const ok =
            'path' in r.match &&
            [...model.paths, ...model.unmeteredPaths].includes(r.match.path) &&
            m?.length === 1 &&
            m[0]?.name === ':method' &&
            'exact' in m[0].string_match &&
            m[0].string_match.exact === 'POST' &&
            v.domains.every((d) => d === model.host || d === `${model.host}:443`);
          if (!ok) out.push(`${vat}/${r.name}: a model route that is not POST on a bound exact path`);
          const strip = v.request_headers_to_remove ?? [];
          if (!modelStrippedHeaders(model).every((x) => strip.includes(x))) out.push(`${vat}: model headers kept`);
          const i = v.routes.indexOf(r);
          const guards = model.stripValues.flatMap((sv) => sv.prefixes.map((p) => ({ h: sv.header.toLowerCase(), p })));
          const before = v.routes.slice(0, i).filter(isDeny);
          if (
            !guards.every((g) =>
              before.some((d) =>
                d.match.headers?.some(
                  (x) =>
                    x.name === g.h &&
                    'contains' in x.string_match &&
                    x.string_match.contains === g.p &&
                    x.string_match.ignore_case,
                ),
              ),
            )
          )
            out.push(`${vat}/${r.name}: a stripped value is not refused before the allow`);
        }
        if (r.typed_per_filter_config && cls !== 'inject') out.push(`${vat}/${r.name}: filter config outside inject`);
        if (cls === 'open') {
          // The deny guards, in order, right before the allow, and nothing else before them.
          const guards = Object.values(OPEN_DENY_AUTHORITY);
          const i = v.routes.indexOf(r);
          const before = v.routes.slice(0, i);
          if (
            before.length !== guards.length ||
            !before.every((g, k) => isDeny(g) && isConnect(g) && onlyAuthorityRegex(g, guards[k]))
          )
            out.push(`${vat}/${r.name}: open without the local-name guard before it`);
          if (!onlyAuthorityRegex(r, OPEN_ALLOW_AUTHORITY))
            out.push(`${vat}/${r.name}: open without the plain-name authority match`);
        }
        if (listener === 'sandbox_ended' && cls === 'mirror') {
          const m = r.match.headers;
          if (
            !('prefix' in r.match) ||
            r.match.prefix !== '/' ||
            m?.length !== 1 ||
            m[0]?.name !== ':method' ||
            !('exact' in m[0].string_match) ||
            !['GET', 'HEAD'].includes(m[0].string_match.exact)
          )
            out.push(`${vat}/${r.name}: a mirror route that is not GET or HEAD`);
          const strip = v.request_headers_to_remove ?? [];
          if (!SANDBOX_CREDENTIAL_HEADERS.every((x) => strip.includes(x))) out.push(`${vat}: credential headers kept`);
        }
        if (listener === 'sandbox_ended' && cls === 'inject') {
          const keys = Object.keys(r.typed_per_filter_config ?? {});
          const idx = keys.length === 1 ? Number(keys[0]?.replace('asf.inject.', '')) : Number.NaN;
          const rule = sb.inject[idx];
          const m = r.match.headers?.[0]?.string_match;
          const method = m && 'exact' in m ? m.exact : '';
          if (
            !rule ||
            keys[0] !== injectorName(idx) ||
            !v.domains.every((d) => d === rule.host || d === `${rule.host}:443`) ||
            !('prefix' in r.match) ||
            r.match.prefix !== rule.pathPrefix ||
            r.match.headers?.length !== 1 ||
            !rule.methods.includes(method)
          ) {
            out.push(`${vat}/${r.name}: an inject route that does not match its rule`);
            continue;
          }
          const strip = r.request_headers_to_remove ?? [];
          if (strip.includes(rule.header)) out.push(`${vat}/${r.name}: strips its own injected header`);
          if (!SANDBOX_CREDENTIAL_HEADERS.filter((x) => x !== rule.header).every((x) => strip.includes(x)))
            out.push(`${vat}/${r.name}: credential headers kept`);
        }
      }
    }
    if (listener === 'sandbox' && sb.open) {
      for (const s of seatHosts) {
        const d = vhosts.find((v) => v.domains.includes(`${s}:443`));
        if (!d || d.routes.some((r) => !isDeny(r))) out.push(`${at}: open without an exact deny for a seat host`);
      }
    }
  }
  return out;
}

/** The Envoy binary to validate with: `ENVOY_BIN`, else `envoy` on PATH, else null. */
export async function findEnvoyBinary(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const candidates = env.ENVOY_BIN
    ? [env.ENVOY_BIN]
    : (env.PATH ?? '')
        .split(delimiter)
        .filter(Boolean)
        .map((d) => join(d, 'envoy'));
  for (const c of candidates) {
    try {
      await access(c, constants.X_OK);
      return c;
    } catch {}
  }
  return null;
}

/** `envoy --mode validate -c <configPath>`: exit 0 and Envoy's verdict text. */
export function envoyValidate(
  bin: string,
  configPath: string,
  timeoutMs = 60_000,
): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(bin, ['--mode', 'validate', '-c', configPath, '--log-level', 'warn'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
    });
    let output = '';
    const add = (b: Buffer) => {
      if (output.length < 64 * 1024) output += b.toString('utf8');
    };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ ok: false, output: String(e) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, output });
    });
  });
}
