import { readFileSync, writeFileSync } from 'node:fs';
import type { EgressPlan, ModelRule } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { hostProblem, splitAuthority } from './hosts.js';
import type { EgressPlanInput } from './plan.js';
import { buildEgressPlan, isEgressPlan } from './plan.js';
import {
  envoyRunFiles,
  OPEN_DENY_AUTHORITY,
  type RenderOptions,
  RenderRefused,
  renderEnvoy,
  renderEnvoyJson,
} from './render.js';
import { type EnvoyBootstrap, envoyBootstrapSchema, type ListenerName } from './schema.js';
import { simulateEnvoy } from './testing/envoy-sim.js';
import { randomPlan, seededRandom } from './testing/random-plan.js';
import { checkEnvoyConfig } from './validate.js';

const OPTS: RenderOptions = {
  runDir: '/var/lib/asf/proxy/run-1',
  sandboxListener: { address: '10.200.0.1', port: 15001 },
  seatListener: { address: '10.200.0.1', port: 15002 },
};
const NO_SEAT: RenderOptions = { ...OPTS, seatListener: null };
const SEAT = ['api.anthropic.com', 'console.anthropic.com'];

function built(over: Partial<EgressPlanInput>): EgressPlan {
  const p = buildEgressPlan({
    runId: 'run-1',
    egress: 'package-mirrors',
    allowHosts: [],
    mirrors: [],
    seat: null,
    inject: [],
    ...over,
  });
  if (!isEgressPlan(p)) throw new Error(JSON.stringify(p));
  return p;
}

/** Injection is built and tested though no wiring path can build it (inv-54): this plan is hand-made. */
const INJECT_PLAN: EgressPlan = {
  runId: 'run-1',
  sandbox: {
    mirrors: ['registry.npmjs.org'],
    tunnels: ['codeload.github.com'],
    open: false,
    inject: [
      {
        host: 'api.github.com',
        methods: ['GET', 'POST'],
        pathPrefix: '/repos/o/r/',
        header: 'authorization',
        secretRef: 'gh',
      },
      { host: 'api.github.com', methods: ['GET'], pathPrefix: '/user/', header: 'x-api-key', secretRef: 'gh-ro' },
    ],
  },
  seat: null,
};

/** v0.7: an Anthropic-shaped model rule (route-key's `anthropicRule`, rebuilt here: proxy imports only seams). */
const MODEL_RULE: ModelRule = {
  host: 'api.anthropic.com',
  methods: ['POST'],
  paths: ['/v1/messages'],
  unmeteredPaths: [],
  header: 'x-api-key',
  valuePrefix: '',
  secretRef: 'model-key',
  strip: ['x-api-key', 'authorization', 'proxy-authorization', 'cookie'],
  stripValues: [{ header: 'anthropic-beta', prefixes: ['server-side-fallback-', 'fallback-credit-', 'fast-mode-'] }],
  keepValues: [],
  models: ['claude-x-1'],
  mode: 'count',
  maxOpenCalls: 4,
};

const GOLDENS: [string, EgressPlan, RenderOptions][] = [
  ['none', built({ egress: 'none', allowHosts: ['api.github.com'], mirrors: ['registry.npmjs.org'] }), NO_SEAT],
  [
    'mirrors-seat',
    built({
      allowHosts: ['api.github.com', 'codeload.github.com'],
      mirrors: ['registry.npmjs.org', 'pypi.org', 'files.pythonhosted.org'],
      seat: { passThroughHosts: SEAT },
    }),
    OPTS,
  ],
  [
    'open-seat',
    built({
      egress: 'open',
      allowHosts: ['api.github.com'],
      mirrors: ['registry.npmjs.org'],
      seat: { passThroughHosts: SEAT },
    }),
    OPTS,
  ],
  ['inject', INJECT_PLAN, NO_SEAT],
  [
    'model-count',
    built({ allowHosts: ['codeload.github.com'], mirrors: ['registry.npmjs.org'], model: MODEL_RULE }),
    NO_SEAT,
  ],
  [
    'model-usage-open',
    built({
      egress: 'open',
      allowHosts: ['api.github.com'],
      model: { ...MODEL_RULE, mode: 'usage', unmeteredPaths: ['/v1/messages/count_tokens'], stripValues: [] },
    }),
    NO_SEAT,
  ],
];

const goldenUrl = (name: string) => new URL(`../test/golden/${name}.json`, import.meta.url);

describe('renderEnvoy: golden files', () => {
  it.each(GOLDENS)('%s matches its golden file and passes every structural check', (name, plan, opts) => {
    const text = renderEnvoyJson(plan, opts);
    if (process.env.UPDATE_GOLDEN === '1') writeFileSync(goldenUrl(name), text);
    // Compared as data: Biome formats the golden files.
    expect(JSON.parse(text)).toEqual(JSON.parse(readFileSync(goldenUrl(name), 'utf8')));
    expect(checkEnvoyConfig(JSON.parse(text), plan)).toEqual([]);
  });

  it('is deterministic', () => {
    for (const [, plan, opts] of GOLDENS) expect(renderEnvoyJson(plan, opts)).toBe(renderEnvoyJson(plan, opts));
  });
});

function verdict(
  c: EnvoyBootstrap,
  l: ListenerName,
  method: string,
  authority: string,
  path = '/',
  headers?: Record<string, string>,
) {
  return simulateEnvoy(c, l, { method, authority, path, ...(headers ? { headers } : {}) });
}

describe('default deny and host allow-listing in the rendered config', () => {
  const mirrorsSeat = GOLDENS[1]?.[1] as EgressPlan;
  const c = renderEnvoy(mirrorsSeat, OPTS);

  it('egress none: the sandbox listener has only the deny-all host, and nothing else exists', () => {
    const none = renderEnvoy(GOLDENS[0]?.[1] as EgressPlan, NO_SEAT);
    expect(none.static_resources.listeners.map((l) => l.name)).toEqual(['sandbox']);
    expect(none.static_resources.clusters).toEqual([]);
    const vh = none.static_resources.listeners[0]?.filter_chains[0].filters[0].typed_config.route_config.virtual_hosts;
    expect(vh?.map((v) => v.domains)).toEqual([['*']]);
    for (const a of ['api.github.com:443', 'registry.npmjs.org:443', '169.254.169.254:80', 'x.example:443'])
      for (const m of ['CONNECT', 'GET', 'POST']) expect(verdict(none, 'sandbox', m, a).action).toBe('deny');
  });

  it('a listed tunnel host on 443 is allowed, as an unread CONNECT tunnel', () => {
    expect(verdict(c, 'sandbox', 'CONNECT', 'api.github.com:443')).toMatchObject({
      action: 'allow',
      class: 'tunnel',
      cluster: 'dfp_tunnel',
    });
  });

  it.each([
    ['an unlisted host', 'evil.example:443'],
    ['a listed host on port 22', 'api.github.com:22'],
    ['a listed host on port 80', 'api.github.com:80'],
    ['a listed host with no port', 'api.github.com'],
    ['an IP literal', '140.82.112.3:443'],
    ['the metadata address', '169.254.169.254:80'],
    ['an IPv6 literal', '[::1]:443'],
    ['a suffix of a listed host', 'evilapi.github.com:443'],
    ['a sub-domain of a listed host', 'x.api.github.com:443'],
    ['a seat host from the sandbox', 'api.anthropic.com:443'],
    ['localhost', 'localhost:443'],
  ])('CONNECT to %s is denied on the sandbox listener', (_why, authority) => {
    expect(verdict(c, 'sandbox', 'CONNECT', authority).action).toBe('deny');
  });

  it('a plain (non-CONNECT) request on the sandbox listener is denied, even to a listed host', () => {
    for (const a of ['api.github.com:443', 'api.github.com', 'registry.npmjs.org', 'registry.npmjs.org:443'])
      expect(verdict(c, 'sandbox', 'GET', a).action).toBe('deny');
  });

  it('a mirror is reached through the ended listener, read-only', () => {
    expect(verdict(c, 'sandbox', 'CONNECT', 'registry.npmjs.org:443')).toMatchObject({
      action: 'allow',
      cluster: 'sandbox_ended',
    });
    expect(verdict(c, 'sandbox_ended', 'GET', 'registry.npmjs.org', '/react')).toMatchObject({
      action: 'allow',
      cluster: 'dfp_tls',
    });
    expect(verdict(c, 'sandbox_ended', 'HEAD', 'registry.npmjs.org:443', '/react').action).toBe('allow');
    for (const m of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'])
      expect(verdict(c, 'sandbox_ended', m, 'registry.npmjs.org', '/react').action).toBe('deny');
    // Inside the ended listener the Host decides: a tunnel host or anything else is denied there.
    expect(verdict(c, 'sandbox_ended', 'GET', 'api.github.com', '/').action).toBe('deny');
    expect(verdict(c, 'sandbox_ended', 'GET', 'evil.example', '/').action).toBe('deny');
  });

  it('mirror virtual hosts remove the sandbox credential headers (security 4)', () => {
    const ended = c.static_resources.listeners.find((l) => l.name === 'sandbox_ended');
    const vhosts = ended?.filter_chains[0].filters[0].typed_config.route_config.virtual_hosts ?? [];
    for (const v of vhosts.filter((x) => x.name.startsWith('mirror:')))
      expect(v.request_headers_to_remove).toEqual(['authorization', 'cookie', 'proxy-authorization']);
  });

  it('the seat listener passes only its hosts; sandbox hosts are denied there', () => {
    expect(verdict(c, 'seat', 'CONNECT', 'api.anthropic.com:443')).toMatchObject({ action: 'allow', class: 'seat' });
    for (const a of ['api.github.com:443', 'registry.npmjs.org:443', 'api.anthropic.com:80', 'evil.example:443'])
      expect(verdict(c, 'seat', 'CONNECT', a).action).toBe('deny');
  });

  it('open: any public name on 443, but not IP literals, local names, other ports or seat hosts', () => {
    const open = renderEnvoy(GOLDENS[2]?.[1] as EgressPlan, OPTS);
    expect(verdict(open, 'sandbox', 'CONNECT', 'anything.example:443')).toMatchObject({
      action: 'allow',
      class: 'open',
    });
    for (const a of [
      '1.2.3.4:443',
      '[2606:4700::1111]:443',
      '0x7f000001:443',
      'localhost:443',
      'postgres:443',
      'metadata.google.internal:443',
      'foo.local:443',
      'anything.example:22',
      'api.anthropic.com:443',
      'console.anthropic.com:443',
    ])
      expect(verdict(open, 'sandbox', 'CONNECT', a).action, a).toBe('deny');
  });

  it('the open guard regexes match what they should (RE2-compatible syntax, checked here with JS)', () => {
    const guards = Object.values(OPEN_DENY_AUTHORITY).map((x) => new RegExp(x));
    const re = { test: (a: string) => guards.some((g) => g.test(a)) };
    for (const a of [
      '1.2.3.4:443',
      '[::1]:443',
      '0x7f.1:443',
      '1.0x7f:443',
      '2130706433:443',
      'a.b.123:443',
      'host:443',
      'a.localhost:443',
      'A.LOCALHOST:443',
      'x.Internal.:443',
      'x.internal:443',
      'x.home.arpa:443',
      '1.0.0.127.in-addr.arpa:443',
    ])
      expect(re.test(a), a).toBe(true);
    for (const a of ['registry.npmjs.org:443', 'a.b.example:443', 'xn--bcher-kva.example:443', '0xdead.example:443'])
      expect(re.test(a), a).toBe(false);
  });

  it('open allows exactly what hostProblem accepts, on 443, minus the seat (adversarial authorities)', () => {
    const plan = GOLDENS[2]?.[1] as EgressPlan;
    const open = renderEnvoy(plan, OPTS);
    const seat = plan.seat?.passThrough ?? [];
    for (const a of [
      'anything.example:443',
      'Anything.Example:443',
      'api.anthropic.com.:443',
      'API.ANTHROPIC.COM:443',
      'console.anthropic.com.:443',
      'registry.npmjs.org.:443',
      'a..example:443',
      '.example.com:443',
      'example.com..:443',
      'user@api.anthropic.com:443',
      'x_y.example:443',
      'x.example:0443',
      'x.example:443:443',
      'x.example:',
      'x.example',
      '-x.example:443',
      'x-.example:443',
      'X.LOCALHOST:443',
      'x.Home.Arpa:443',
      'metadata.google.INTERNAL:443',
      '1.0x7f:443',
      '0X7F.1:443',
      '127.1:443',
      'a.b.123:443',
      'printer.lan:443',
      '[::ffff:127.0.0.1]:443',
      // Not probed: a label over 63 characters. The guard leaves length to DNS (a counted
      // repetition would break Envoy's RE2 program-size limit), and such a name cannot resolve.
    ]) {
      const parts = splitAuthority(a, 0);
      const want =
        !!parts &&
        a.endsWith(':443') &&
        parts.port === 443 &&
        /^[A-Za-z0-9.-]+:443$/.test(a) &&
        hostProblem(parts.host) === null &&
        !seat.includes(parts.host);
      expect(verdict(open, 'sandbox', 'CONNECT', a).action, a).toBe(want ? 'allow' : 'deny');
    }
  });

  it('inject: only the bound host, method and path prefix enable the injector', () => {
    const ic = renderEnvoy(INJECT_PLAN, NO_SEAT);
    expect(verdict(ic, 'sandbox_ended', 'GET', 'api.github.com', '/repos/o/r/pulls')).toMatchObject({
      action: 'allow',
      injectors: ['asf.inject.0'],
    });
    expect(verdict(ic, 'sandbox_ended', 'POST', 'api.github.com', '/repos/o/r/issues').injectors).toEqual([
      'asf.inject.0',
    ]);
    expect(verdict(ic, 'sandbox_ended', 'GET', 'api.github.com', '/user/emails').injectors).toEqual(['asf.inject.1']);
    for (const [m, p] of [
      ['DELETE', '/repos/o/r/x'],
      ['POST', '/user/emails'],
      ['GET', '/repos/o/other/'],
      ['GET', '/admin'],
    ] as const)
      expect(verdict(ic, 'sandbox_ended', m, 'api.github.com', p).action, `${m} ${p}`).toBe('deny');
    // The mirror on the same ended listener never enables an injector.
    expect(verdict(ic, 'sandbox_ended', 'GET', 'registry.npmjs.org', '/repos/o/r/').injectors).toEqual([]);
  });

  it('injector filters are disabled by default and read their secret from an SDS file, never inline', () => {
    const text = renderEnvoyJson(INJECT_PLAN, NO_SEAT);
    const ic = JSON.parse(text) as EnvoyBootstrap;
    const ended = ic.static_resources.listeners.find((l) => l.name === 'sandbox_ended');
    const filters = ended?.filter_chains[0].filters[0].typed_config.http_filters ?? [];
    const inj = filters.filter((f) => f.name.startsWith('asf.inject.'));
    expect(inj).toHaveLength(2);
    for (const f of inj) expect('disabled' in f && f.disabled).toBe(true);
    expect(text).toContain(envoyRunFiles(NO_SEAT.runDir).secretSds('gh'));
    expect(text).not.toMatch(/inline_(string|bytes)":\s*"(?!egress denied)/);
  });
});

describe('structural checks catch a widened config (inv-53)', () => {
  const plan = GOLDENS[1]?.[1] as EgressPlan;
  const fresh = () => JSON.parse(renderEnvoyJson(plan, OPTS)) as EnvoyBootstrap;
  type Vh =
    EnvoyBootstrap['static_resources']['listeners'][number]['filter_chains'][0]['filters'][0]['typed_config']['route_config']['virtual_hosts'][number];
  const vhosts = (c: EnvoyBootstrap, l: ListenerName): Vh[] =>
    c.static_resources.listeners.find((x) => x.name === l)?.filter_chains[0].filters[0].typed_config.route_config
      .virtual_hosts ?? [];

  it('the schema refuses an unknown key anywhere (an admin block, allow_any, an extra field)', () => {
    const a = fresh() as unknown as Record<string, unknown>;
    a.admin = { address: { socket_address: { address: '127.0.0.1', port_value: 9901 } } };
    expect(envoyBootstrapSchema.safeParse(a).success).toBe(false);
    expect(checkEnvoyConfig(a, plan)[0]).toMatch(/^schema:/);

    const b = fresh();
    (vhosts(b, 'sandbox')[0]?.routes[0]?.match as Record<string, unknown>).allow_any = true;
    expect(envoyBootstrapSchema.safeParse(b).success).toBe(false);

    const c = fresh();
    (c.static_resources.clusters[0] as Record<string, unknown>).type = 'ORIGINAL_DST';
    expect(envoyBootstrapSchema.safeParse(c).success).toBe(false);
  });

  it('an allow route on the deny-all host is caught', () => {
    const c = fresh();
    const star = vhosts(c, 'sandbox').find((v) => v.domains.includes('*'));
    const allow = vhosts(c, 'sandbox')[0]?.routes[0];
    if (!star || !allow) throw new Error('fixture');
    star.routes.unshift(allow);
    expect(checkEnvoyConfig(c, plan).join('\n')).toMatch(/'\*' allows something/);
  });

  it('a domain outside the plan is caught', () => {
    const c = fresh();
    vhosts(c, 'sandbox')[0]?.domains.push('evil.example:443');
    expect(checkEnvoyConfig(c, plan).join('\n')).toMatch(/domain outside the plan/);
  });

  it('a host with no deny tail is caught', () => {
    const c = fresh();
    vhosts(c, 'sandbox')[0]?.routes.pop();
    expect(checkEnvoyConfig(c, plan).join('\n')).toMatch(/does not end in the two 403 routes/);
  });

  it('a seat host on the sandbox side is caught', () => {
    const c = fresh();
    vhosts(c, 'sandbox')[0]?.domains.push('api.anthropic.com:443');
    expect(checkEnvoyConfig(c, plan).join('\n')).toMatch(/seat host is allowed on the sandbox side/);
  });

  it('a mirror route that writes is caught, and so is a kept credential header', () => {
    const c = fresh();
    const m = vhosts(c, 'sandbox_ended').find((v) => v.name.startsWith('mirror:'));
    const r = m?.routes[0];
    if (!m || !r?.match.headers?.[0]) throw new Error('fixture');
    r.match.headers[0].string_match = { exact: 'POST' };
    m.request_headers_to_remove = ['cookie'];
    const p = checkEnvoyConfig(c, plan).join('\n');
    expect(p).toMatch(/not GET or HEAD/);
    expect(p).toMatch(/credential headers kept/);
  });

  it('a tunnel routed to the ended listener, or a missing cluster, is caught', () => {
    const c = fresh();
    const r = vhosts(c, 'sandbox').find((v) => v.name.startsWith('tunnel:'))?.routes[0];
    if (!r || !('route' in r)) throw new Error('fixture');
    r.route.cluster = 'sandbox_ended';
    expect(checkEnvoyConfig(c, plan).join('\n')).toMatch(/cluster sandbox_ended/);
    const d = fresh();
    d.static_resources.clusters = d.static_resources.clusters.filter((k) => k.name !== 'dfp_tunnel');
    expect(checkEnvoyConfig(d, plan).join('\n')).toMatch(/missing cluster/);
  });

  it('an injector enabled by default, or on the wrong route, is caught', () => {
    const c = JSON.parse(renderEnvoyJson(INJECT_PLAN, NO_SEAT)) as EnvoyBootstrap;
    const hcm = c.static_resources.listeners.find((l) => l.name === 'sandbox_ended')?.filter_chains[0].filters[0];
    const f = hcm?.typed_config.http_filters.find((x) => x.name === 'asf.inject.0') as
      | Record<string, unknown>
      | undefined;
    if (!f || !hcm) throw new Error('fixture');
    f.disabled = false;
    expect(checkEnvoyConfig(c, INJECT_PLAN).join('\n')).toMatch(/^schema:/m);

    const d = JSON.parse(renderEnvoyJson(INJECT_PLAN, NO_SEAT)) as EnvoyBootstrap;
    const vh = vhosts(d, 'sandbox_ended').find((v) => v.name === 'inject:api.github.com');
    const r = vh?.routes[0];
    if (!r || !('route' in r)) throw new Error('fixture');
    r.match = { prefix: '/', headers: r.match.headers };
    expect(checkEnvoyConfig(d, INJECT_PLAN).join('\n')).toMatch(/does not match its rule/);

    const e = JSON.parse(renderEnvoyJson(INJECT_PLAN, NO_SEAT)) as EnvoyBootstrap;
    const mr = vhosts(e, 'sandbox_ended').find((v) => v.name.startsWith('mirror:'))?.routes[0];
    if (!mr || !('route' in mr)) throw new Error('fixture');
    mr.typed_per_filter_config = {
      'asf.inject.0': { '@type': 'type.googleapis.com/envoy.config.route.v3.FilterConfig', config: {} },
    };
    expect(checkEnvoyConfig(e, INJECT_PLAN).join('\n')).toMatch(/filter config outside inject/);
  });

  it('an open wildcard route without its guard or its plain-name match is caught', () => {
    const openPlan = GOLDENS[2]?.[1] as EgressPlan;
    const openVhost = (c: EnvoyBootstrap) => vhosts(c, 'sandbox').find((v) => v.name === 'open');
    const a = JSON.parse(renderEnvoyJson(openPlan, OPTS)) as EnvoyBootstrap;
    const allow = openVhost(a)?.routes.find((x) => 'route' in x);
    if (!allow) throw new Error('fixture');
    allow.match = { connect_matcher: {} };
    expect(checkEnvoyConfig(a, openPlan).join('\n')).toMatch(/without the plain-name authority match/);

    for (const k of [0, 1, 2, 3]) {
      const b = JSON.parse(renderEnvoyJson(openPlan, OPTS)) as EnvoyBootstrap;
      openVhost(b)?.routes.splice(k, 1);
      expect(checkEnvoyConfig(b, openPlan).join('\n'), `guard ${k}`).toMatch(/without the local-name guard/);
    }

    const d = JSON.parse(renderEnvoyJson(openPlan, OPTS)) as EnvoyBootstrap;
    const g = openVhost(d)?.routes[0]?.match.headers?.[0];
    if (!g) throw new Error('fixture');
    g.string_match = { safe_regex: { regex: '^$' } };
    const p = checkEnvoyConfig(d, openPlan).join('\n');
    expect(p).toMatch(/not a known regex/);
    expect(p).toMatch(/without the local-name guard/);

    const c = JSON.parse(renderEnvoyJson(openPlan, OPTS)) as EnvoyBootstrap;
    const t = vhosts(c, 'sandbox').find((v) => v.name.startsWith('tunnel:'))?.routes[0];
    if (!t) throw new Error('fixture');
    t.match = { connect_matcher: {}, headers: [{ name: ':authority', string_match: { exact: 'x' } }] };
    expect(checkEnvoyConfig(c, openPlan).join('\n')).toMatch(/not CONNECT/);
  });

  it('a config checked against a narrower plan fails: the config may not exceed the plan', () => {
    const wider = renderEnvoy(plan, OPTS);
    const narrower = { ...plan, sandbox: { ...plan.sandbox, tunnels: ['api.github.com'] } };
    expect(checkEnvoyConfig(wider, narrower).join('\n')).toMatch(/domain outside the plan/);
  });
});

describe('renderEnvoy refuses what it cannot render safely', () => {
  it.each([
    ['a wildcard tunnel', { ...INJECT_PLAN, sandbox: { ...INJECT_PLAN.sandbox, tunnels: ['*.github.com'] } }, NO_SEAT],
    ['an IP tunnel', { ...INJECT_PLAN, sandbox: { ...INJECT_PLAN.sandbox, tunnels: ['1.2.3.4'] } }, NO_SEAT],
    [
      'a host in two classes',
      { ...INJECT_PLAN, sandbox: { ...INJECT_PLAN.sandbox, tunnels: ['registry.npmjs.org'] } },
      NO_SEAT,
    ],
    ['a seat host in the sandbox', { ...INJECT_PLAN, seat: { passThrough: ['codeload.github.com'] } }, OPTS],
    ['a seat block with no seat listener', { ...INJECT_PLAN, seat: { passThrough: ['api.anthropic.com'] } }, NO_SEAT],
    ['a relative run folder', INJECT_PLAN, { ...NO_SEAT, runDir: 'var/run' }],
    ['a run folder with ..', INJECT_PLAN, { ...NO_SEAT, runDir: '/var/../etc' }],
    ['a listener on a name', INJECT_PLAN, { ...NO_SEAT, sandboxListener: { address: 'proxy.local', port: 1 } }],
    ['review m1: a listener on 0.0.0.0', INJECT_PLAN, { ...NO_SEAT, sandboxListener: { address: '0.0.0.0', port: 1 } }],
    [
      'review m1: a multicast listener',
      INJECT_PLAN,
      { ...NO_SEAT, sandboxListener: { address: '239.0.0.1', port: 1 } },
    ],
    [
      'listeners sharing a port',
      { ...INJECT_PLAN, seat: { passThrough: ['api.anthropic.com'] } },
      { ...OPTS, seatListener: OPTS.sandboxListener },
    ],
    [
      'a bad inject path',
      {
        ...INJECT_PLAN,
        sandbox: { ...INJECT_PLAN.sandbox, inject: [{ ...INJECT_PLAN.sandbox.inject[0], pathPrefix: '/../' }] },
      },
      NO_SEAT,
    ],
  ] as [string, EgressPlan, RenderOptions][])('%s', (_why, plan, opts) => {
    expect(() => renderEnvoy(plan, opts)).toThrow(RenderRefused);
  });
});

describe('property: random plans render to configs that only narrow (inv-53)', () => {
  const SEEDS = 400;
  it(`over ${SEEDS} seeded random plans: schema, structural checks and simulated verdicts`, () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const r = seededRandom(seed);
      const plan = randomPlan(r);
      const opts = plan.seat ? OPTS : NO_SEAT;
      const config = renderEnvoy(plan, opts);
      const problems = checkEnvoyConfig(config, plan);
      expect(problems, `seed ${seed}`).toEqual([]);

      const sb = plan.sandbox;
      const injectHosts = new Set(sb.inject.map((x) => x.host));
      const seatHosts = plan.seat?.passThrough ?? [];
      const listed = [
        ...sb.mirrors,
        ...sb.tunnels,
        ...injectHosts,
        ...seatHosts,
        ...(plan.model ? [plan.model.host] : []),
      ];
      const probes = [
        ...listed,
        // Envoy lowercases to pick a virtual host; a trailing dot is another name to it.
        ...listed.map((h) => h.toUpperCase()),
        ...listed.map((h) => `${h}.`),
        'unlisted.example',
        'Unlisted.Example.',
        'evil.test.org',
        'metadata.google.internal',
        'x.LOCALHOST',
        'localhost',
        '10.0.0.1',
        '1.0x7f',
      ];
      for (const h of probes) {
        // Expected verdicts read the lowercased name; `hostProblem` refuses the trailing dot.
        const lh = h.toLowerCase();
        for (const port of [443, 22, 80]) {
          const a = `${h}:${port}`;
          const v = verdict(config, 'sandbox', 'CONNECT', a);
          const want =
            port === 443 &&
            !seatHosts.includes(lh) &&
            (sb.tunnels.includes(lh) ||
              sb.mirrors.includes(lh) ||
              injectHosts.has(lh) ||
              lh === plan.model?.host ||
              (sb.open && hostProblem(lh) === null));
          expect(v.action, `seed ${seed} sandbox CONNECT ${a}`).toBe(want ? 'allow' : 'deny');
          const s = verdict(config, 'seat', 'CONNECT', a);
          expect(s.action, `seed ${seed} seat CONNECT ${a}`).toBe(
            port === 443 && seatHosts.includes(lh) ? 'allow' : 'deny',
          );
          // A plain request on a socket listener is never allowed.
          expect(verdict(config, 'sandbox', 'GET', a).action).toBe('deny');
        }
        // On the ended listener: only read hosts, and only within their rules.
        for (const m of ['GET', 'HEAD', 'POST', 'PUT', 'DELETE']) {
          const v = verdict(config, 'sandbox_ended', m, h, '/repos/o/r/x');
          const mirrorOk = sb.mirrors.includes(lh) && (m === 'GET' || m === 'HEAD');
          const rule = sb.inject.find(
            (x) => x.host === lh && x.methods.includes(m) && '/repos/o/r/x'.startsWith(x.pathPrefix),
          );
          expect(v.action, `seed ${seed} ended ${m} ${h}`).toBe(mirrorOk || rule ? 'allow' : 'deny');
          if (v.action === 'allow' && rule) expect(v.injectors).toEqual([`asf.inject.${sb.inject.indexOf(rule)}`]);
          if (mirrorOk) expect(v.injectors).toEqual([]);
          // The model host is never reachable on the ended listener, and only POST on a bound exact path on its own.
          const mv = verdict(config, 'sandbox_model', m, h, '/v1/messages');
          expect(mv.action, `seed ${seed} model ${m} ${h}`).toBe(
            m === 'POST' && lh === plan.model?.host ? 'allow' : 'deny',
          );
        }
        for (const path of ['/v1/messages/batches', '/v1//messages', '/V1/messages', '/v1/messages/', '/v1/x']) {
          expect(verdict(config, 'sandbox_model', 'POST', h, path).action, `seed ${seed} model ${path}`).toBe('deny');
        }
      }
    }
  });
});

describe('v0.7: the model rule in the rendered config (plan-v0.7 3.1; inv-53 with a model rule)', () => {
  const plan = built({ mirrors: ['registry.npmjs.org'], model: MODEL_RULE });
  const config = renderEnvoy(plan, NO_SEAT);
  const H = MODEL_RULE.host;

  it('the model host is a CONNECT to its own internal listener, which compares paths as sent', () => {
    expect(verdict(config, 'sandbox', 'CONNECT', `${H}:443`)).toMatchObject({
      action: 'allow',
      class: 'model',
      cluster: 'sandbox_model',
    });
    expect(verdict(config, 'sandbox', 'CONNECT', `${H}:80`).action).toBe('deny');
    expect(verdict(config, 'sandbox_ended', 'POST', H, '/v1/messages').action).toBe('deny');
    const model = config.static_resources.listeners.find((l) => l.name === 'sandbox_model');
    const tc = model?.filter_chains[0].filters[0].typed_config;
    expect(tc).toMatchObject({
      normalize_path: false,
      merge_slashes: false,
      path_with_escaped_slashes_action: 'REJECT_REQUEST',
    });
    const ended = config.static_resources.listeners.find((l) => l.name === 'sandbox_ended');
    expect(ended?.filter_chains[0].filters[0].typed_config).toMatchObject({
      normalize_path: true,
      merge_slashes: true,
    });
  });

  it.each([
    ['POST', '/v1/messages', 'allow'],
    ['POST', '/v1/messages?beta=true', 'allow'],
    ['GET', '/v1/messages', 'deny'],
    ['PUT', '/v1/messages', 'deny'],
    ['POST', '/v1/messages/batches', 'deny'],
    ['POST', '/v1/messages/', 'deny'],
    ['POST', '/v1//messages', 'deny'],
    ['POST', '/V1/messages', 'deny'],
    ['POST', '/v1/messages/../messages/batches', 'deny'],
    ['POST', '/v1/messages/count_tokens', 'deny'],
  ])('%s %s → %s', (method, path, want) => {
    expect(verdict(config, 'sandbox_model', method, H, path).action).toBe(want);
  });

  it('removes every credential header; refuses a stripped beta value (narrower than the reference strip)', () => {
    const vh = config.static_resources.listeners
      .find((l) => l.name === 'sandbox_model')
      ?.filter_chains[0].filters[0].typed_config.route_config.virtual_hosts.find((v) => v.name === `model:${H}`);
    expect(vh?.request_headers_to_remove).toEqual(['authorization', 'cookie', 'proxy-authorization', 'x-api-key']);
    expect(
      verdict(config, 'sandbox_model', 'POST', H, '/v1/messages', { 'anthropic-beta': 'prompt-caching-1' }).action,
    ).toBe('allow');
    for (const beta of ['Server-Side-Fallback-2026', 'a, fast-mode-1', 'FALLBACK-CREDIT-x'])
      expect(verdict(config, 'sandbox_model', 'POST', H, '/v1/messages', { 'anthropic-beta': beta }).action).toBe(
        'deny',
      );
  });

  it('writes no key and no meter filter yet (spikes ID-1 and T-1); never credential_injector while injection is off', () => {
    const text = JSON.stringify(config);
    expect(text).not.toContain('credential_injector');
    expect(text).not.toContain('ext_authz');
    expect(text).not.toContain(MODEL_RULE.secretRef);
  });

  it('refuses what the subset cannot render: a prefix strip, the MCP door, a header allowlist', () => {
    expect(() =>
      renderEnvoy({ ...plan, model: { ...MODEL_RULE, strip: [...MODEL_RULE.strip, 'x-openrouter-*'] } }, NO_SEAT),
    ).toThrow(RenderRefused);
    expect(() => renderEnvoy({ ...plan, mcp: { port: 7462, path: '/mcp' } }, NO_SEAT)).toThrow(RenderRefused);
    // Review fix S1: the metered beta allowlist cannot be rendered yet: refused, never dropped.
    expect(() =>
      renderEnvoy(
        { ...plan, model: { ...MODEL_RULE, keepValues: [{ header: 'anthropic-beta', prefixes: ['claude-code-'] }] } },
        NO_SEAT,
      ),
    ).toThrow(RenderRefused);
    expect(() => renderEnvoy({ ...plan, seat: { passThrough: ['console.anthropic.com'] } }, OPTS)).toThrow(
      RenderRefused,
    );
  });

  describe('the structural checks catch a widened model listener', () => {
    const clone = (): EnvoyBootstrap => JSON.parse(JSON.stringify(config));
    const modelHcm = (c: EnvoyBootstrap) => {
      const l = c.static_resources.listeners.find((x) => x.name === 'sandbox_model');
      if (!l) throw new Error('no model listener');
      return l.filter_chains[0].filters[0].typed_config;
    };
    const modelVh = (c: EnvoyBootstrap) => {
      const v = modelHcm(c).route_config.virtual_hosts.find((x) => x.name === `model:${H}`);
      if (!v) throw new Error('no model vhost');
      return v;
    };
    const firstAllow = (c: EnvoyBootstrap) => {
      const r = modelVh(c).routes.find((x) => 'route' in x);
      if (!r || !('route' in r)) throw new Error('no allow');
      return r;
    };

    it('the rendered config passes', () => {
      expect(checkEnvoyConfig(config, plan)).toEqual([]);
    });

    it.each([
      ['path normalising on', (c: EnvoyBootstrap) => Object.assign(modelHcm(c), { merge_slashes: true })],
      [
        'a prefix allow',
        (c: EnvoyBootstrap) =>
          Object.assign(firstAllow(c), { match: { prefix: '/v1/', headers: firstAllow(c).match.headers } }),
      ],
      ['another path', (c: EnvoyBootstrap) => Object.assign(firstAllow(c).match, { path: '/v1/messages/batches' })],
      [
        'a PUT route',
        (c: EnvoyBootstrap) =>
          Object.assign(firstAllow(c).match, { headers: [{ name: ':method', string_match: { exact: 'PUT' } }] }),
      ],
      [
        'a kept credential header',
        (c: EnvoyBootstrap) => Object.assign(modelVh(c), { request_headers_to_remove: ['x-api-key'] }),
      ],
      ['a missing value guard', (c: EnvoyBootstrap) => modelVh(c).routes.splice(0, 1)],
      [
        'an injector on the model listener',
        (c: EnvoyBootstrap) => {
          const ended = renderEnvoy(INJECT_PLAN, NO_SEAT).static_resources.listeners.find(
            (l) => l.name === 'sandbox_ended',
          );
          const inj = ended?.filter_chains[0].filters[0].typed_config.http_filters.find((f) =>
            f.name.startsWith('asf.inject.'),
          );
          if (inj) modelHcm(c).http_filters.unshift(inj);
        },
      ],
      [
        'an exact path on the ended listener',
        (c: EnvoyBootstrap) => {
          const ended = c.static_resources.listeners.find((l) => l.name === 'sandbox_ended');
          const vh = ended?.filter_chains[0].filters[0].typed_config.route_config.virtual_hosts[0];
          const r = vh?.routes[0];
          if (r) Object.assign(r, { match: { path: '/x', headers: r.match.headers } });
        },
      ],
      [
        'the model cluster leading to the ended listener',
        (c: EnvoyBootstrap) => {
          const k = c.static_resources.clusters.find((x) => x.name === 'sandbox_model');
          if (k && 'load_assignment' in k)
            k.load_assignment.endpoints[0].lb_endpoints[0].endpoint.address.envoy_internal_address.server_listener_name =
              'sandbox_ended';
        },
      ],
    ])('%s', (_why, widen) => {
      const c = clone();
      widen(c);
      expect(checkEnvoyConfig(c, plan).length).toBeGreaterThan(0);
    });

    it('a config with a model listener checked against a plan without one fails', () => {
      expect(checkEnvoyConfig(config, { ...plan, model: null })).not.toEqual([]);
    });
  });
});
