// A small model of how Envoy picks a virtual host and route for the subset `renderEnvoy` emits, so
// tests can ask the rendered config "is this request allowed?" without an Envoy binary. It follows
// Envoy's documented order: exact domain, then the longest suffix wildcard (`*:443`), then the
// longest prefix wildcard, then `*`; within a virtual host the first matching route wins.
// Wave D's real Envoy run is what proves Envoy agrees with this model.
import type { EnvoyBootstrap, EnvoyRoute, EnvoyVirtualHost, HostClass, ListenerName } from '../schema.js';

export interface SimRequest {
  method: string;
  /** The `:authority` (Host header, or the CONNECT target). */
  authority: string;
  /** Ignored for CONNECT. */
  path?: string;
  /** Other request headers, lower-case names (the model rule's value guards read them). */
  headers?: Record<string, string>;
}

export interface SimVerdict {
  action: 'allow' | 'deny';
  class: HostClass;
  cluster: string | null;
  vhost: string;
  route: string;
  /** Injector filters this route enables. */
  injectors: string[];
}

function pickVhost(vhosts: EnvoyVirtualHost[], authority: string): EnvoyVirtualHost | undefined {
  const a = authority.toLowerCase();
  const exact = vhosts.find((v) => v.domains.includes(a));
  if (exact) return exact;
  let best: { v: EnvoyVirtualHost; len: number } | undefined;
  for (const v of vhosts)
    for (const d of v.domains) {
      if (d.length > 1 && d.startsWith('*') && a.length > d.length - 1 && a.endsWith(d.slice(1)))
        if (!best || d.length > best.len) best = { v, len: d.length };
    }
  if (best) return best.v;
  for (const v of vhosts)
    for (const d of v.domains) {
      if (d.length > 1 && d.endsWith('*') && a.length > d.length - 1 && a.startsWith(d.slice(0, -1)))
        if (!best || d.length > best.len) best = { v, len: d.length };
    }
  if (best) return best.v;
  return vhosts.find((v) => v.domains.includes('*'));
}

function routeMatches(r: EnvoyRoute, req: SimRequest): boolean {
  const connect = req.method === 'CONNECT';
  if ('connect_matcher' in r.match) {
    if (!connect) return false;
  } else {
    if (connect) return false;
    const path = req.path ?? '/';
    // Envoy's exact `path` match compares `:path` without its query.
    if ('path' in r.match ? path.split('?')[0] !== r.match.path : !path.startsWith(r.match.prefix)) return false;
  }
  for (const h of r.match.headers ?? []) {
    const value = h.name === ':method' ? req.method : h.name === ':authority' ? req.authority : req.headers?.[h.name];
    if (value === undefined) return false;
    const m = h.string_match;
    if ('exact' in m) {
      if (value !== m.exact) return false;
    } else if ('contains' in m) {
      if (!value.toLowerCase().includes(m.contains.toLowerCase())) return false;
    } else if (!new RegExp(m.safe_regex.regex).test(value)) return false;
  }
  return true;
}

/** The verdict of `listener` in `config` for one request; a request no route matches is a 404 (deny). */
export function simulateEnvoy(config: EnvoyBootstrap, listener: ListenerName, req: SimRequest): SimVerdict {
  const l = config.static_resources.listeners.find((x) => x.name === listener);
  const none: SimVerdict = { action: 'deny', class: 'default', cluster: null, vhost: '', route: '', injectors: [] };
  if (!l) return none;
  const hcm = l.filter_chains[0].filters[0].typed_config;
  const v = pickVhost(hcm.route_config.virtual_hosts, req.authority);
  if (!v) return none;
  const r = v.routes.find((x) => routeMatches(x, req));
  if (!r) return { ...none, vhost: v.name };
  const md = r.metadata.filter_metadata['asf.egress'];
  if ('direct_response' in r)
    return { action: 'deny', class: md.class, cluster: null, vhost: v.name, route: r.name, injectors: [] };
  return {
    action: 'allow',
    class: md.class,
    cluster: r.route.cluster,
    vhost: v.name,
    route: r.name,
    injectors: Object.keys(r.typed_per_filter_config ?? {}),
  };
}
