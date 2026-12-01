// A hand-kept zod schema of exactly the Envoy v3 bootstrap subset `renderEnvoy` emits
// (plan-v0.6 §3.3 "Validation"). Every object is strict: an unknown key fails, so an `admin`
// block, an `allow_any` match or an original-destination cluster cannot appear without changing
// this file first. The render types are inferred from it, so the renderer is type-checked against
// the schema. Field names follow the Envoy v3 API; `envoy --mode validate` (CI, ENVOY_BIN) is the
// check that Envoy reads them the same way.
import { z } from 'zod';

const T = <const U extends string>(name: U) => z.literal(`type.googleapis.com/${name}` as const);

export const TYPE = {
  hcm: 'type.googleapis.com/envoy.extensions.filters.network.http_connection_manager.v3.HttpConnectionManager',
  dfpFilter: 'type.googleapis.com/envoy.extensions.filters.http.dynamic_forward_proxy.v3.FilterConfig',
  dfpCluster: 'type.googleapis.com/envoy.extensions.clusters.dynamic_forward_proxy.v3.ClusterConfig',
  router: 'type.googleapis.com/envoy.extensions.filters.http.router.v3.Router',
  credentialInjector: 'type.googleapis.com/envoy.extensions.filters.http.credential_injector.v3.CredentialInjector',
  genericCredential: 'type.googleapis.com/envoy.extensions.http.injected_credentials.generic.v3.Generic',
  fileAccessLog: 'type.googleapis.com/envoy.extensions.access_loggers.file.v3.FileAccessLog',
  downstreamTls: 'type.googleapis.com/envoy.extensions.transport_sockets.tls.v3.DownstreamTlsContext',
  upstreamTls: 'type.googleapis.com/envoy.extensions.transport_sockets.tls.v3.UpstreamTlsContext',
  httpProtocolOptions: 'type.googleapis.com/envoy.extensions.upstreams.http.v3.HttpProtocolOptions',
  internalListener: 'type.googleapis.com/envoy.extensions.bootstrap.internal_listener.v3.InternalListener',
  routeFilterConfig: 'type.googleapis.com/envoy.config.route.v3.FilterConfig',
} as const;

/** Listener names. `sandbox_ended` is Envoy-internal (no socket): it ends TLS for read hosts. */
export const LISTENERS = ['sandbox', 'seat', 'sandbox_ended'] as const;
export type ListenerName = (typeof LISTENERS)[number];
export const CLUSTERS = ['dfp_tunnel', 'dfp_tls', 'sandbox_ended'] as const;
export type ClusterName = (typeof CLUSTERS)[number];
/** The `class` field of every route and log line. */
export const HOST_CLASSES = ['mirror', 'tunnel', 'inject', 'open', 'seat', 'default'] as const;
export type HostClass = (typeof HOST_CLASSES)[number];
export const DENY_STATUS = 403;
export const DENY_BODY = 'egress denied by the factory proxy\n';
export const DNS_CACHE_NAME = 'asf_dns';
export const SYSTEM_CA_BUNDLE = '/etc/ssl/certs/ca-certificates.crt';
/** The fixed fields of every access-log line (the denial reader drops lines with any other). */
export const ACCESS_LOG_FIELDS = ['listener', 'authority', 'method', 'code', 'action', 'class'] as const;

const name = z.string().regex(/^[A-Za-z0-9_.:*/-]{1,300}$/);
const absPath = z.string().regex(/^\/[A-Za-z0-9._/-]+$/);
const empty = z.strictObject({});

const sdsConfig = z.strictObject({
  path_config_source: z.strictObject({ path: absPath }),
  resource_api_version: z.literal('V3'),
});
const sdsSecret = z.strictObject({ name, sds_config: sdsConfig });

const dnsCache = z.strictObject({
  name: z.literal(DNS_CACHE_NAME),
  dns_lookup_family: z.literal('V4_ONLY'),
  max_hosts: z.number().int().min(1).max(4096),
});

const meta = <A extends 'allow' | 'deny'>(action: A) =>
  z.strictObject({
    filter_metadata: z.strictObject({
      'asf.egress': z.strictObject({ action: z.literal(action), class: z.enum(HOST_CLASSES) }),
    }),
  });

const headerMatcher = z.strictObject({
  name: z.enum([':method', ':authority']),
  string_match: z.union([
    z.strictObject({ exact: z.string().min(1) }),
    z.strictObject({ safe_regex: z.strictObject({ regex: z.string().min(1) }) }),
  ]),
});

const connectMatch = z.strictObject({ connect_matcher: empty, headers: z.array(headerMatcher).min(1).optional() });
const prefixMatch = z.strictObject({
  prefix: z.string().regex(/^\//),
  headers: z.array(headerMatcher).min(1).optional(),
});
export const routeMatchSchema = z.union([connectMatch, prefixMatch]);

const allowRoute = z.strictObject({
  name,
  match: routeMatchSchema,
  metadata: meta('allow'),
  route: z.strictObject({
    cluster: z.enum(CLUSTERS),
    timeout: z.string().regex(/^[0-9]+s$/),
    upgrade_configs: z
      .tuple([z.strictObject({ upgrade_type: z.literal('CONNECT'), connect_config: empty })])
      .optional(),
  }),
  request_headers_to_remove: z
    .array(z.string().regex(/^[a-z0-9-]+$/))
    .min(1)
    .optional(),
  typed_per_filter_config: z
    .record(name, z.strictObject({ '@type': T('envoy.config.route.v3.FilterConfig') }))
    .optional(),
});
const denyRoute = z.strictObject({
  name,
  match: routeMatchSchema,
  metadata: meta('deny'),
  direct_response: z.strictObject({
    status: z.literal(DENY_STATUS),
    body: z.strictObject({ inline_string: z.literal(DENY_BODY) }),
  }),
});
export const routeSchema = z.union([allowRoute, denyRoute]);

export const virtualHostSchema = z.strictObject({
  name,
  domains: z.array(name).min(1),
  routes: z.array(routeSchema).min(2),
  request_headers_to_remove: z
    .array(z.string().regex(/^[a-z0-9-]+$/))
    .min(1)
    .optional(),
});

const dfpFilter = z.strictObject({
  name: z.literal('envoy.filters.http.dynamic_forward_proxy'),
  typed_config: z.strictObject({
    '@type': T('envoy.extensions.filters.http.dynamic_forward_proxy.v3.FilterConfig'),
    dns_cache_config: dnsCache,
  }),
});
const injectorFilter = z.strictObject({
  name: z.string().regex(/^asf\.inject\.[0-9]{1,3}$/),
  disabled: z.literal(true),
  typed_config: z.strictObject({
    '@type': T('envoy.extensions.filters.http.credential_injector.v3.CredentialInjector'),
    overwrite: z.literal(true),
    allow_request_without_credential: z.literal(false),
    credential: z.strictObject({
      name: z.literal('envoy.http.injected_credentials.generic'),
      typed_config: z.strictObject({
        '@type': T('envoy.extensions.http.injected_credentials.generic.v3.Generic'),
        credential: sdsSecret,
        header: z.string().regex(/^[a-z0-9-]+$/),
      }),
    }),
  }),
});
const routerFilter = z.strictObject({
  name: z.literal('envoy.filters.http.router'),
  typed_config: z.strictObject({ '@type': T('envoy.extensions.filters.http.router.v3.Router') }),
});

const accessLog = z.strictObject({
  name: z.literal('envoy.access_loggers.file'),
  typed_config: z.strictObject({
    '@type': T('envoy.extensions.access_loggers.file.v3.FileAccessLog'),
    path: absPath,
    log_format: z.strictObject({
      json_format: z.strictObject({
        listener: z.enum(LISTENERS),
        authority: z.literal('%REQ(:AUTHORITY)%'),
        method: z.literal('%REQ(:METHOD)%'),
        code: z.literal('%RESPONSE_CODE%'),
        action: z.literal('%METADATA(ROUTE:asf.egress:action)%'),
        class: z.literal('%METADATA(ROUTE:asf.egress:class)%'),
      }),
    }),
  }),
});

export const hcmSchema = z.strictObject({
  name: z.literal('envoy.filters.network.http_connection_manager'),
  typed_config: z.strictObject({
    '@type': T('envoy.extensions.filters.network.http_connection_manager.v3.HttpConnectionManager'),
    stat_prefix: name,
    codec_type: z.literal('AUTO'),
    normalize_path: z.literal(true),
    merge_slashes: z.literal(true),
    path_with_escaped_slashes_action: z.literal('REJECT_REQUEST'),
    common_http_protocol_options: z.strictObject({ headers_with_underscores_action: z.literal('REJECT_REQUEST') }),
    upgrade_configs: z.tuple([z.strictObject({ upgrade_type: z.literal('CONNECT') })]).optional(),
    route_config: z.strictObject({
      name,
      ignore_port_in_host_matching: z.literal(false),
      virtual_hosts: z.array(virtualHostSchema).min(1),
    }),
    http_filters: z.array(z.union([dfpFilter, injectorFilter, routerFilter])).min(1),
    access_log: z.tuple([accessLog]),
  }),
});

const socketListener = z.strictObject({
  name: z.enum(['sandbox', 'seat']),
  address: z.strictObject({
    socket_address: z.strictObject({
      address: z.string().regex(/^[0-9.]+$/),
      port_value: z.number().int().min(1).max(65535),
    }),
  }),
  filter_chains: z.tuple([z.strictObject({ filters: z.tuple([hcmSchema]) })]),
});
const internalListener = z.strictObject({
  name: z.literal('sandbox_ended'),
  internal_listener: empty,
  filter_chains: z.tuple([
    z.strictObject({
      filters: z.tuple([hcmSchema]),
      transport_socket: z.strictObject({
        name: z.literal('envoy.transport_sockets.tls'),
        typed_config: z.strictObject({
          '@type': T('envoy.extensions.transport_sockets.tls.v3.DownstreamTlsContext'),
          common_tls_context: z.strictObject({ tls_certificate_sds_secret_configs: z.tuple([sdsSecret]) }),
        }),
      }),
    }),
  ]),
});
export const listenerSchema = z.union([socketListener, internalListener]);

const dfpClusterType = z.strictObject({
  name: z.literal('envoy.clusters.dynamic_forward_proxy'),
  typed_config: z.strictObject({
    '@type': T('envoy.extensions.clusters.dynamic_forward_proxy.v3.ClusterConfig'),
    dns_cache_config: dnsCache,
  }),
});
const tunnelCluster = z.strictObject({
  name: z.literal('dfp_tunnel'),
  connect_timeout: z.string().regex(/^[0-9]+s$/),
  lb_policy: z.literal('CLUSTER_PROVIDED'),
  cluster_type: dfpClusterType,
});
const tlsCluster = z.strictObject({
  name: z.literal('dfp_tls'),
  connect_timeout: z.string().regex(/^[0-9]+s$/),
  lb_policy: z.literal('CLUSTER_PROVIDED'),
  cluster_type: dfpClusterType,
  transport_socket: z.strictObject({
    name: z.literal('envoy.transport_sockets.tls'),
    typed_config: z.strictObject({
      '@type': T('envoy.extensions.transport_sockets.tls.v3.UpstreamTlsContext'),
      common_tls_context: z.strictObject({
        validation_context: z.strictObject({ trusted_ca: z.strictObject({ filename: absPath }) }),
      }),
    }),
  }),
  typed_extension_protocol_options: z.strictObject({
    'envoy.extensions.upstreams.http.v3.HttpProtocolOptions': z.strictObject({
      '@type': T('envoy.extensions.upstreams.http.v3.HttpProtocolOptions'),
      upstream_http_protocol_options: z.strictObject({
        auto_sni: z.literal(true),
        auto_san_validation: z.literal(true),
      }),
      explicit_http_config: z.strictObject({ http_protocol_options: empty }),
    }),
  }),
});
const endedCluster = z.strictObject({
  name: z.literal('sandbox_ended'),
  connect_timeout: z.string().regex(/^[0-9]+s$/),
  load_assignment: z.strictObject({
    cluster_name: z.literal('sandbox_ended'),
    endpoints: z.tuple([
      z.strictObject({
        lb_endpoints: z.tuple([
          z.strictObject({
            endpoint: z.strictObject({
              address: z.strictObject({
                envoy_internal_address: z.strictObject({ server_listener_name: z.literal('sandbox_ended') }),
              }),
            }),
          }),
        ]),
      }),
    ]),
  }),
});
export const clusterSchema = z.union([tunnelCluster, tlsCluster, endedCluster]);

export const envoyBootstrapSchema = z.strictObject({
  node: z.strictObject({ id: z.string().regex(/^asf-egress-[A-Za-z0-9-]{1,64}$/), cluster: z.literal('asf-egress') }),
  bootstrap_extensions: z
    .tuple([
      z.strictObject({
        name: z.literal('envoy.bootstrap.internal_listener'),
        typed_config: z.strictObject({
          '@type': T('envoy.extensions.bootstrap.internal_listener.v3.InternalListener'),
        }),
      }),
    ])
    .optional(),
  static_resources: z.strictObject({
    listeners: z.array(listenerSchema).min(1).max(3),
    clusters: z.array(clusterSchema).max(3),
  }),
});

export type EnvoyBootstrap = z.infer<typeof envoyBootstrapSchema>;
export type EnvoyListener = z.infer<typeof listenerSchema>;
export type EnvoyCluster = z.infer<typeof clusterSchema>;
export type EnvoyHcm = z.infer<typeof hcmSchema>;
export type EnvoyVirtualHost = z.infer<typeof virtualHostSchema>;
export type EnvoyRoute = z.infer<typeof routeSchema>;
export type EnvoyRouteMatch = z.infer<typeof routeMatchSchema>;
export type EnvoyHttpFilter = EnvoyHcm['typed_config']['http_filters'][number];
