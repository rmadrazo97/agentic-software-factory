// renderEnvoy (plan-v0.6 §3.3): a static Envoy v3 bootstrap from an EgressPlan. Total over valid
// plans and deterministic (same plan and options, same bytes), so golden files can pin it.
//
// Shape *(ours, see notes/ahead-v06-egress.md)*:
// - `sandbox` listener (socket): CONNECT only. `<tunnel>:443` → `dfp_tunnel` (bytes, unread);
//   `<mirror|inject host>:443` → the internal listener `sandbox_ended`, which ends TLS with the
//   per-sandbox leaf (SDS file) and routes the inner request by its Host; `open` adds `*:443`
//   for plain DNS names only (a deny guard, then a positive `:authority` match), minus IP
//   literals, local-only names and the seat's hosts. Everything else: 403.
// - `sandbox_ended` (internal, no socket): mirrors GET/HEAD only with the sandbox's credential
//   headers removed; inject hosts only on their bound method and path prefix, where a
//   `credential_injector` disabled by default is enabled per route and overwrites any header of
//   that name the sandbox sent. Everything else: 403.
// - `seat` listener (socket): CONNECT `<pass-through>:443` → `dfp_tunnel`, nothing read or added.
// - Every virtual host ends in a CONNECT 403 and a catch-all 403; `*` is the deny-all default.
// - No admin listener, no `allow_any`, no original-destination cluster. One DNS cache, IPv4 only.

import type { EgressPlan, InjectRule } from '@asf/seams';
import { LOCAL_SUFFIXES } from './hosts.js';
import { planProblems } from './plan.js';
import {
  DENY_BODY,
  DENY_STATUS,
  DNS_CACHE_NAME,
  type EnvoyBootstrap,
  type EnvoyCluster,
  type EnvoyHcm,
  type EnvoyHttpFilter,
  type EnvoyListener,
  type EnvoyRoute,
  type EnvoyRouteMatch,
  type EnvoyVirtualHost,
  type HostClass,
  type ListenerName,
  SYSTEM_CA_BUNDLE,
  TYPE,
} from './schema.js';

/** Where Envoy's per-run files live. `EnvoyRunner` (V6-5) writes them, mode 0700/0600. */
export function envoyRunFiles(runDir: string) {
  return {
    config: `${runDir}/envoy.json`,
    accessLog: `${runDir}/access.log`,
    /** The per-sandbox leaf certificate for every ended host, signed by the per-sandbox CA. */
    leafSds: `${runDir}/sds/leaf.yaml`,
    secretSds: (secretRef: string) => `${runDir}/sds/secret-${secretRef}.yaml`,
  };
}

export interface ListenAddress {
  /** An IPv4 address (the KVM host's address the microVM may reach, or 127.0.0.1 in tests). */
  address: string;
  port: number;
}

export interface RenderOptions {
  /** Absolute; `[A-Za-z0-9._/-]` only. */
  runDir: string;
  sandboxListener: ListenAddress;
  /** Required when the plan has a seat block; its port is `DeployConfig.proxy.seatPort`. */
  seatListener: ListenAddress | null;
}

/** Headers a sandbox may use to bring its own credential; never forwarded to a read host. */
export const SANDBOX_CREDENTIAL_HEADERS = ['authorization', 'cookie', 'proxy-authorization'] as const;
export const MIRROR_METHODS = ['GET', 'HEAD'] as const;
/** RE2 (and JS) text matching a lowercase ASCII word in any case: `lan` → `[lL][aA][nN]`. */
function anyCase(word: string): string {
  return word.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`).replace(/\./g, '\\.');
}
const LABEL_RE = '[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?';
const ATON_PART = '(0[xX][0-9a-fA-F]*|[0-9]+)';
const PORT = '(:[0-9]+)?$';
// Every regex below is RE2 without inline flags (so the tests can run it as JS too) and has an
// RE2 program size under Envoy's default `re2.max_program_size.error_level` of 100, measured with
// google-re2 on 2026-12-01: literal 32, aton 35, numeric 21, local 49, allow 30. That limit is why
// the guard is four routes and not one regex, and why no counted repetition (`{0,61}`) is used.
/**
 * Under `open`, the CONNECT authorities refused before the wildcard, one deny route each, in this
 * order. Envoy matches the raw `:authority` while its virtual-host choice lowercases, so letters
 * match in any case. They mirror `hostProblem`: IPv6 literals and single labels; `inet_aton` forms
 * (`127.1`, `0x7f.1`, `1.0x7f`, `2130706433`); a numeric last label; the local-only suffixes.
 */
export const OPEN_DENY_AUTHORITY = {
  literal: `^(\\[.*\\]|[^.:]+)${PORT}`,
  aton: `^${ATON_PART}(\\.${ATON_PART})*\\.?${PORT}`,
  numeric: `^.*\\.[0-9]+\\.?${PORT}`,
  local: `^(.*\\.)?(${LOCAL_SUFFIXES.map(anyCase).join('|')})\\.?${PORT}`,
} as const;
/**
 * Under `open`, the only authorities the wildcard route allows: two or more DNS labels, then
 * `:443`. A positive match, so whatever the deny guards did not foresee (a trailing dot, which
 * would dodge a seat host's exact deny; an empty label; a user part; any other character) falls
 * to the 403 tail.
 */
export const OPEN_ALLOW_AUTHORITY = `^${LABEL_RE}(\\.${LABEL_RE})+:443$`;

function authorityIs(regex: string) {
  return { name: ':authority' as const, string_match: { safe_regex: { regex } } };
}
const TUNNEL_TIMEOUT = '0s';
const READ_TIMEOUT = '300s';
const CONNECT_TIMEOUT = '5s';
const DNS_MAX_HOSTS = 256;

const dnsCache = { name: DNS_CACHE_NAME, dns_lookup_family: 'V4_ONLY', max_hosts: DNS_MAX_HOSTS } as const;

function meta<A extends 'allow' | 'deny'>(action: A, cls: HostClass) {
  return { filter_metadata: { 'asf.egress': { action, class: cls } } };
}

function deny(name: string, match: EnvoyRouteMatch, cls: HostClass): EnvoyRoute {
  return {
    name,
    match,
    metadata: meta('deny', cls),
    direct_response: { status: DENY_STATUS, body: { inline_string: DENY_BODY } },
  };
}

/** The two routes every virtual host ends with. */
function denyTail(vh: string, cls: HostClass): EnvoyRoute[] {
  return [deny(`${vh}/deny-connect`, { connect_matcher: {} }, cls), deny(`${vh}/deny-other`, { prefix: '/' }, cls)];
}

function connectTo(vh: string, cls: HostClass, cluster: 'dfp_tunnel' | 'sandbox_ended'): EnvoyRoute {
  return {
    name: `${vh}/connect`,
    match: { connect_matcher: {} },
    metadata: meta('allow', cls),
    route: { cluster, timeout: TUNNEL_TIMEOUT, upgrade_configs: [{ upgrade_type: 'CONNECT', connect_config: {} }] },
  };
}

function connectVhost(host: string, cls: HostClass, cluster: 'dfp_tunnel' | 'sandbox_ended'): EnvoyVirtualHost {
  const vh = `${cls}:${host}`;
  return { name: vh, domains: [`${host}:443`], routes: [connectTo(vh, cls, cluster), ...denyTail(vh, cls)] };
}

function defaultVhost(): EnvoyVirtualHost {
  return { name: 'default', domains: ['*'], routes: denyTail('default', 'default') };
}

function methodIs(m: string) {
  return { name: ':method' as const, string_match: { exact: m } };
}

function mirrorVhost(host: string): EnvoyVirtualHost {
  const vh = `mirror:${host}`;
  return {
    name: vh,
    domains: [host, `${host}:443`],
    request_headers_to_remove: [...SANDBOX_CREDENTIAL_HEADERS],
    routes: [
      ...MIRROR_METHODS.map(
        (m): EnvoyRoute => ({
          name: `${vh}/${m}`,
          match: { prefix: '/', headers: [methodIs(m)] },
          metadata: meta('allow', 'mirror'),
          route: { cluster: 'dfp_tls', timeout: READ_TIMEOUT },
        }),
      ),
      ...denyTail(vh, 'mirror'),
    ],
  };
}

export function injectorName(index: number): string {
  return `asf.inject.${index}`;
}

function injectVhost(host: string, rules: { rule: InjectRule; index: number }[]): EnvoyVirtualHost {
  const vh = `inject:${host}`;
  const routes: EnvoyRoute[] = [];
  for (const { rule, index } of rules) {
    const strip = SANDBOX_CREDENTIAL_HEADERS.filter((h) => h !== rule.header);
    for (const m of rule.methods) {
      routes.push({
        name: `${vh}/${index}/${m}`,
        match: { prefix: rule.pathPrefix, headers: [methodIs(m)] },
        metadata: meta('allow', 'inject'),
        route: { cluster: 'dfp_tls', timeout: READ_TIMEOUT },
        ...(strip.length > 0 ? { request_headers_to_remove: strip } : {}),
        typed_per_filter_config: { [injectorName(index)]: { '@type': TYPE.routeFilterConfig } },
      });
    }
  }
  return { name: vh, domains: [host, `${host}:443`], routes: [...routes, ...denyTail(vh, 'inject')] };
}

function injectorFilter(rule: InjectRule, index: number, runDir: string): EnvoyHttpFilter {
  return {
    name: injectorName(index),
    disabled: true,
    typed_config: {
      '@type': TYPE.credentialInjector,
      overwrite: true,
      allow_request_without_credential: false,
      credential: {
        name: 'envoy.http.injected_credentials.generic',
        typed_config: {
          '@type': TYPE.genericCredential,
          credential: {
            name: rule.secretRef,
            sds_config: {
              path_config_source: { path: envoyRunFiles(runDir).secretSds(rule.secretRef) },
              resource_api_version: 'V3',
            },
          },
          header: rule.header,
        },
      },
    },
  };
}

const DFP_FILTER: EnvoyHttpFilter = {
  name: 'envoy.filters.http.dynamic_forward_proxy',
  typed_config: { '@type': TYPE.dfpFilter, dns_cache_config: dnsCache },
};
const ROUTER: EnvoyHttpFilter = { name: 'envoy.filters.http.router', typed_config: { '@type': TYPE.router } };

function hcm(
  listener: ListenerName,
  virtualHosts: EnvoyVirtualHost[],
  extraFilters: EnvoyHttpFilter[],
  runDir: string,
  connect: boolean,
): EnvoyHcm {
  const usesDfp = virtualHosts.some((v) =>
    v.routes.some((r) => 'route' in r && (r.route.cluster === 'dfp_tunnel' || r.route.cluster === 'dfp_tls')),
  );
  return {
    name: 'envoy.filters.network.http_connection_manager',
    typed_config: {
      '@type': TYPE.hcm,
      stat_prefix: listener,
      codec_type: 'AUTO',
      normalize_path: true,
      merge_slashes: true,
      path_with_escaped_slashes_action: 'REJECT_REQUEST',
      common_http_protocol_options: { headers_with_underscores_action: 'REJECT_REQUEST' },
      ...(connect ? { upgrade_configs: [{ upgrade_type: 'CONNECT' }] as [{ upgrade_type: 'CONNECT' }] } : {}),
      route_config: { name: `${listener}_routes`, ignore_port_in_host_matching: false, virtual_hosts: virtualHosts },
      http_filters: [...(usesDfp ? [DFP_FILTER] : []), ...extraFilters, ROUTER],
      access_log: [
        {
          name: 'envoy.access_loggers.file',
          typed_config: {
            '@type': TYPE.fileAccessLog,
            path: envoyRunFiles(runDir).accessLog,
            log_format: {
              json_format: {
                listener,
                authority: '%REQ(:AUTHORITY)%',
                method: '%REQ(:METHOD)%',
                code: '%RESPONSE_CODE%',
                action: '%METADATA(ROUTE:asf.egress:action)%',
                class: '%METADATA(ROUTE:asf.egress:class)%',
              },
            },
          },
        },
      ],
    },
  };
}

function socketListener(name: 'sandbox' | 'seat', at: ListenAddress, h: EnvoyHcm): EnvoyListener {
  return {
    name,
    address: { socket_address: { address: at.address, port_value: at.port } },
    filter_chains: [{ filters: [h] }],
  };
}

export class RenderRefused extends Error {
  constructor(readonly problems: string[]) {
    super(`renderEnvoy refused: ${problems.join('; ')}`);
    this.name = 'RenderRefused';
  }
}

function optionProblems(plan: EgressPlan, o: RenderOptions): string[] {
  const out: string[] = [];
  if (!/^\/[A-Za-z0-9._/-]+$/.test(o.runDir) || o.runDir.split('/').includes('..')) out.push('runDir');
  const addr = (a: ListenAddress) =>
    /^(25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])(\.(25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])){3}$/.test(a.address) &&
    // Review m1: one unicast address, never the wildcard, broadcast or multicast.
    !/^0\./.test(a.address) &&
    Number(a.address.split('.')[0]) < 224 &&
    Number.isInteger(a.port) &&
    a.port >= 1 &&
    a.port <= 65535;
  if (!addr(o.sandboxListener)) out.push('sandboxListener');
  if (plan.seat && (!o.seatListener || !addr(o.seatListener))) out.push('seatListener');
  if (!plan.seat && o.seatListener) out.push('seatListener without a seat block');
  if (
    o.seatListener &&
    o.seatListener.port === o.sandboxListener.port &&
    o.seatListener.address === o.sandboxListener.address
  )
    out.push('the seat and sandbox listeners share an address and port');
  return out;
}

/** The bootstrap for one run. Throws `RenderRefused` on a plan or options that fail their checks. */
export function renderEnvoy(plan: EgressPlan, options: RenderOptions): EnvoyBootstrap {
  const problems = [...planProblems(plan), ...optionProblems(plan, options)];
  if (problems.length > 0) throw new RenderRefused(problems);
  const { runDir } = options;
  const sb = plan.sandbox;

  const byHost = new Map<string, { rule: InjectRule; index: number }[]>();
  sb.inject.forEach((rule, index) => {
    byHost.set(rule.host, [...(byHost.get(rule.host) ?? []), { rule, index }]);
  });
  const injectHosts = [...byHost.keys()].sort();
  const ended = sb.mirrors.length + injectHosts.length > 0;

  // Outer sandbox listener.
  const outer: EnvoyVirtualHost[] = [
    ...sb.tunnels.map((h) => connectVhost(h, 'tunnel', 'dfp_tunnel')),
    ...sb.mirrors.map((h) => connectVhost(h, 'mirror', 'sandbox_ended')),
    ...injectHosts.map((h) => connectVhost(h, 'inject', 'sandbox_ended')),
  ];
  if (sb.open) {
    // Exact domains beat `*:443`, so the seat's hosts stay unreachable from the sandbox.
    for (const h of plan.seat?.passThrough ?? []) {
      const vh = `seat-denied:${h}`;
      outer.push({ name: vh, domains: [`${h}:443`, h], routes: denyTail(vh, 'seat') });
    }
    outer.push({
      name: 'open',
      domains: ['*:443'],
      routes: [
        ...Object.entries(OPEN_DENY_AUTHORITY).map(([why, regex]) =>
          deny(`open/deny-${why}`, { connect_matcher: {}, headers: [authorityIs(regex)] }, 'open'),
        ),
        {
          ...connectTo('open', 'open', 'dfp_tunnel'),
          match: { connect_matcher: {}, headers: [authorityIs(OPEN_ALLOW_AUTHORITY)] },
        },
        ...denyTail('open', 'open'),
      ],
    });
  }
  outer.push(defaultVhost());

  const listeners: EnvoyListener[] = [
    socketListener('sandbox', options.sandboxListener, hcm('sandbox', outer, [], runDir, true)),
  ];

  if (ended) {
    const inner: EnvoyVirtualHost[] = [
      ...sb.mirrors.map(mirrorVhost),
      ...injectHosts.map((h) => injectVhost(h, byHost.get(h) ?? [])),
      defaultVhost(),
    ];
    const injectors = sb.inject.map((r, i) => injectorFilter(r, i, runDir));
    listeners.push({
      name: 'sandbox_ended',
      internal_listener: {},
      filter_chains: [
        {
          filters: [hcm('sandbox_ended', inner, injectors, runDir, false)],
          transport_socket: {
            name: 'envoy.transport_sockets.tls',
            typed_config: {
              '@type': TYPE.downstreamTls,
              common_tls_context: {
                tls_certificate_sds_secret_configs: [
                  {
                    name: 'sandbox_leaf',
                    sds_config: {
                      path_config_source: { path: envoyRunFiles(runDir).leafSds },
                      resource_api_version: 'V3',
                    },
                  },
                ],
              },
            },
          },
        },
      ],
    });
  }

  if (plan.seat && options.seatListener) {
    const seatVhosts = [...plan.seat.passThrough.map((h) => connectVhost(h, 'seat', 'dfp_tunnel')), defaultVhost()];
    listeners.push(socketListener('seat', options.seatListener, hcm('seat', seatVhosts, [], runDir, true)));
  }

  const clusters: EnvoyCluster[] = [];
  const usesTunnel = sb.tunnels.length > 0 || sb.open || (plan.seat?.passThrough.length ?? 0) > 0;
  if (usesTunnel) {
    clusters.push({
      name: 'dfp_tunnel',
      connect_timeout: CONNECT_TIMEOUT,
      lb_policy: 'CLUSTER_PROVIDED',
      cluster_type: {
        name: 'envoy.clusters.dynamic_forward_proxy',
        typed_config: { '@type': TYPE.dfpCluster, dns_cache_config: dnsCache },
      },
    });
  }
  if (ended) {
    clusters.push({
      name: 'dfp_tls',
      connect_timeout: CONNECT_TIMEOUT,
      lb_policy: 'CLUSTER_PROVIDED',
      cluster_type: {
        name: 'envoy.clusters.dynamic_forward_proxy',
        typed_config: { '@type': TYPE.dfpCluster, dns_cache_config: dnsCache },
      },
      transport_socket: {
        name: 'envoy.transport_sockets.tls',
        typed_config: {
          '@type': TYPE.upstreamTls,
          common_tls_context: { validation_context: { trusted_ca: { filename: SYSTEM_CA_BUNDLE } } },
        },
      },
      typed_extension_protocol_options: {
        'envoy.extensions.upstreams.http.v3.HttpProtocolOptions': {
          '@type': TYPE.httpProtocolOptions,
          upstream_http_protocol_options: { auto_sni: true, auto_san_validation: true },
          explicit_http_config: { http_protocol_options: {} },
        },
      },
    });
    clusters.push({
      name: 'sandbox_ended',
      connect_timeout: CONNECT_TIMEOUT,
      load_assignment: {
        cluster_name: 'sandbox_ended',
        endpoints: [
          {
            lb_endpoints: [
              { endpoint: { address: { envoy_internal_address: { server_listener_name: 'sandbox_ended' } } } },
            ],
          },
        ],
      },
    });
  }

  return {
    node: { id: `asf-egress-${plan.runId}`, cluster: 'asf-egress' },
    ...(ended
      ? {
          bootstrap_extensions: [
            { name: 'envoy.bootstrap.internal_listener', typed_config: { '@type': TYPE.internalListener } },
          ] as EnvoyBootstrap['bootstrap_extensions'],
        }
      : {}),
    static_resources: { listeners, clusters },
  };
}

/** Stable JSON text for the config file and the golden files. */
export function renderEnvoyJson(plan: EgressPlan, options: RenderOptions): string {
  return `${JSON.stringify(renderEnvoy(plan, options), null, 2)}\n`;
}
