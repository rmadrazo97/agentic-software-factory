import { EGRESS_PLAN_RULES, type EgressPlan, INJECTION_MODE, type InjectRule, type ModelRule } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { hostProblem, isPublicIPv4, splitAuthority } from './hosts.js';
import type { EgressPlanInput } from './plan.js';
import { buildEgressPlan, isEgressPlan, planProblems } from './plan.js';

const base: EgressPlanInput = {
  runId: 'run-1',
  egress: 'package-mirrors',
  allowHosts: [],
  mirrors: ['registry.npmjs.org', 'pypi.org'],
  seat: null,
  inject: [],
};

function plan(over: Partial<EgressPlanInput>): EgressPlan {
  const p = buildEgressPlan({ ...base, ...over });
  if (!isEgressPlan(p)) throw new Error(`refused: ${JSON.stringify(p)}`);
  return p;
}
function rules(over: Partial<EgressPlanInput>): string[] {
  const p = buildEgressPlan({ ...base, ...over });
  return isEgressPlan(p) ? [] : p.map((r) => r.rule);
}

describe('hostProblem (inv-53: a listed host is a plain public name)', () => {
  it.each([['registry.npmjs.org'], ['a.b.example'], ['x-1.dev'], ['xn--bcher-kva.example']])('accepts %s', (h) =>
    expect(hostProblem(h)).toBeNull(),
  );

  it.each([
    ['', 'empty'],
    ['*.npmjs.org', 'a wildcard'],
    ['registry.*', 'a wildcard'],
    ['*', 'a wildcard'],
    ['registry.npmjs.org:443', 'a port'],
    ['registry.npmjs.org/path', 'a path'],
    ['user@registry.npmjs.org', 'user part'],
    ['1.2.3.4', 'an IP literal'],
    ['169.254.169.254', 'an IP literal'],
    ['127.1', 'an IP literal'],
    ['0x7f.1', 'an IP literal'],
    ['2130706433', 'an IP literal'],
    ['0x7f000001', 'an IP literal'],
    ['::1', 'an IP literal'],
    ['[::1]', 'an IP literal'],
    ['fe80::1', 'an IP literal'],
    ['localhost', 'a single label'],
    ['postgres', 'a single label'],
    ['foo.localhost', 'a local-only name'],
    ['metadata.google.internal', 'a local-only name'],
    ['printer.local', 'a local-only name'],
    ['nas.home.arpa', 'a local-only name'],
    ['1.0.0.127.in-addr.arpa', 'a local-only name'],
    ['any.arpa', 'a local-only name'],
    ['router.lan', 'a local-only name'],
    ['1.0x7f', 'an IP literal'],
    ['0x1.0x2.0x3.0x4.0x5', 'an IP literal'],
    ['api.example.com.', 'not a DNS name'],
    ['bad_label.example', 'not a DNS name'],
    ['-x.example', 'not a DNS name'],
    ['Upper.Example', 'not a DNS name'],
    ['a..example', 'not a DNS name'],
    ['example.123', 'an IP literal'],
  ])('refuses %j (%s)', (h, why) => expect(hostProblem(h)).toContain(why));
});

describe('isPublicIPv4', () => {
  it.each(['93.184.216.34', '8.8.8.8', '1.1.1.1', '151.101.0.1'])('public: %s', (a) =>
    expect(isPublicIPv4(a)).toBe(true),
  );
  it.each([
    '10.0.0.5',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '127.0.0.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '198.18.0.1',
    '192.0.2.1',
    '::1',
    '2606:4700::1111',
    '::ffff:127.0.0.1',
    'example.com',
    '',
  ])('never dialled: %s', (a) => expect(isPublicIPv4(a)).toBe(false));
});

describe('splitAuthority', () => {
  it('splits names, ports and bracketed IPv6', () => {
    expect(splitAuthority('Example.COM:443', 0)).toEqual({ host: 'example.com', port: 443 });
    expect(splitAuthority('example.com', 80)).toEqual({ host: 'example.com', port: 80 });
    expect(splitAuthority('[::1]:22', 0)).toEqual({ host: '::1', port: 22 });
    for (const bad of ['', ':443', 'a:b:c', 'x.com:0', 'x.com:65536', 'x.com:44a', '[::1', '[::1]x'])
      expect(splitAuthority(bad, 443)).toBeNull();
  });
});

describe('buildEgressPlan', () => {
  it('egress none: the sandbox reaches nothing, whatever is listed', () => {
    const p = plan({ egress: 'none', allowHosts: ['api.github.com'] });
    expect(p.sandbox).toEqual({ mirrors: [], tunnels: [], open: false, inject: [] });
  });

  it('package-mirrors: mirrors are read hosts, allowHosts are tunnels; sorted, deduplicated, lowercased', () => {
    const p = plan({ allowHosts: ['API.github.com', 'api.github.com.', 'codeload.github.com'] });
    expect(p.sandbox.mirrors).toEqual(['pypi.org', 'registry.npmjs.org']);
    expect(p.sandbox.tunnels).toEqual(['api.github.com', 'codeload.github.com']);
    expect(p.sandbox.open).toBe(false);
    expect(p.seat).toBeNull();
  });

  it('a host that is both a mirror and in allowHosts is a mirror (the narrower class wins)', () => {
    const p = plan({ allowHosts: ['registry.npmjs.org', 'api.github.com'] });
    expect(p.sandbox.tunnels).toEqual(['api.github.com']);
    expect(p.sandbox.mirrors).toContain('registry.npmjs.org');
  });

  it('open sets the flag and keeps the lists', () => {
    const p = plan({ egress: 'open', allowHosts: ['api.github.com'] });
    expect(p.sandbox.open).toBe(true);
    expect(p.sandbox.tunnels).toEqual(['api.github.com']);
  });

  it('the seat block carries only the pass-through hosts', () => {
    const p = plan({ seat: { passThroughHosts: ['api.anthropic.com', 'console.anthropic.com'] } });
    expect(p.seat).toEqual({ passThrough: ['api.anthropic.com', 'console.anthropic.com'] });
    expect(JSON.stringify(p.sandbox)).not.toContain('anthropic');
  });

  it('type: the sandbox block has no pass-through field (inv-51)', () => {
    const p = plan({});
    // @ts-expect-error the sandbox block never carries seat hosts
    expect(p.sandbox.passThrough).toBeUndefined();
  });

  it.each([
    [{ allowHosts: ['*.github.com'] }, EGRESS_PLAN_RULES.badHost],
    [{ allowHosts: ['github.com:22'] }, EGRESS_PLAN_RULES.badHost],
    [{ allowHosts: ['github.com/x'] }, EGRESS_PLAN_RULES.badHost],
    [{ allowHosts: ['140.82.112.3'] }, EGRESS_PLAN_RULES.badHost],
    [{ allowHosts: ['localhost'] }, EGRESS_PLAN_RULES.badHost],
    [{ mirrors: ['10.0.0.1'] }, EGRESS_PLAN_RULES.badHost],
    [{ seat: { passThroughHosts: ['*'] } }, EGRESS_PLAN_RULES.badHost],
    [{ runId: 'bad id' }, EGRESS_PLAN_RULES.badRunId],
    [{ runId: '' }, EGRESS_PLAN_RULES.badRunId],
  ])('refuses %j', (over, rule) => expect(rules(over)).toContain(rule));

  it('refuses a seat host the sandbox could also reach (decision 47)', () => {
    expect(rules({ allowHosts: ['api.anthropic.com'], seat: { passThroughHosts: ['api.anthropic.com'] } })).toEqual([
      EGRESS_PLAN_RULES.seatHostInSandbox,
    ]);
    expect(rules({ mirrors: ['api.anthropic.com'], seat: { passThroughHosts: ['api.anthropic.com'] } })).toEqual([
      EGRESS_PLAN_RULES.seatHostInSandbox,
    ]);
    // Under none the sandbox reaches nothing, so there is no overlap.
    expect(
      rules({ egress: 'none', allowHosts: ['api.anthropic.com'], seat: { passThroughHosts: ['api.anthropic.com'] } }),
    ).toEqual([]);
  });

  it('reports every refusal at once, with no host text in the messages', () => {
    const p = buildEgressPlan({ ...base, runId: '../x', allowHosts: ['*.evil.example', 'ok.example', '1.2.3.4'] });
    expect(isEgressPlan(p)).toBe(false);
    if (isEgressPlan(p)) return;
    expect(p.map((r) => r.rule)).toEqual(['bad-run-id', 'bad-host', 'bad-host']);
    expect(JSON.stringify(p)).not.toContain('evil');
  });
});

describe('injection is off (inv-54)', () => {
  const rule: InjectRule = {
    host: 'api.github.com',
    methods: ['GET'],
    pathPrefix: '/repos/',
    header: 'authorization',
    secretRef: 'gh',
  };

  it('INJECTION_MODE is the constant off', () => {
    expect(INJECTION_MODE).toBe('off');
  });

  it('every inject rule is refused while off, even a well-formed one on an allowed host', () => {
    expect(rules({ allowHosts: ['api.github.com'], inject: [rule] })).toEqual([EGRESS_PLAN_RULES.injectionOff]);
  });

  it('an inject host outside allowHosts is refused too (identity 5)', () => {
    expect(rules({ allowHosts: ['other.example'], inject: [rule] })).toEqual([
      EGRESS_PLAN_RULES.injectHostNotAllowed,
      EGRESS_PLAN_RULES.injectionOff,
    ]);
    expect(rules({ egress: 'none', allowHosts: ['api.github.com'], inject: [rule] })).toContain(
      EGRESS_PLAN_RULES.injectHostNotAllowed,
    );
    expect(rules({ allowHosts: ['registry.npmjs.org'], inject: [{ ...rule, host: 'registry.npmjs.org' }] })).toContain(
      EGRESS_PLAN_RULES.injectHostNotAllowed,
    );
  });

  it.each([
    [{ methods: [] }],
    [{ methods: ['CONNECT'] }],
    [{ pathPrefix: 'repos/' }],
    [{ pathPrefix: '/repos/../admin' }],
    [{ pathPrefix: '/repos/%2e%2e/' }],
    [{ pathPrefix: '/repos//x' }],
    [{ header: 'Host' }],
    [{ header: 'host' }],
    [{ header: 'transfer-encoding' }],
    [{ header: 'x key' }],
    [{ secretRef: '../etc/passwd' }],
    [{ host: '*.github.com' }],
  ])('a malformed rule is refused: %j', (over) => {
    const r = rules({ allowHosts: ['api.github.com'], inject: [{ ...rule, ...over } as InjectRule] });
    expect(r.some((x) => x === EGRESS_PLAN_RULES.badInjectRule || x === EGRESS_PLAN_RULES.badHost)).toBe(true);
  });
});

describe('v0.7: the model rule in the plan (plan-v0.7 3.1; inv-62, inv-64)', () => {
  const model: ModelRule = {
    host: 'api.anthropic.com',
    methods: ['POST'],
    paths: ['/v1/messages'],
    unmeteredPaths: [],
    header: 'x-api-key',
    valuePrefix: '',
    secretRef: 'model-key',
    strip: ['x-api-key', 'authorization', 'proxy-authorization', 'cookie'],
    stripValues: [],
    keepValues: [],
    models: ['claude-x-1'],
    mode: 'count',
    maxOpenCalls: 4,
  };

  it('is accepted while INJECTION_MODE is off: the model key is the plan exception, inject rules stay refused', () => {
    expect(INJECTION_MODE).toBe('off');
    const p = plan({ model });
    expect(p.model).toEqual(model);
    expect(p.sandbox.inject).toEqual([]);
    const inject: InjectRule = {
      host: 'api.github.com',
      methods: ['GET'],
      pathPrefix: '/',
      header: 'authorization',
      secretRef: 'gh',
    };
    expect(rules({ model, allowHosts: ['api.github.com'], inject: [inject] })).toEqual([
      EGRESS_PLAN_RULES.injectionOff,
    ]);
  });

  it('is a copy: changing the input later changes no plan', () => {
    const input = { ...model, paths: ['/v1/messages'] };
    const p = plan({ model: input });
    input.paths.push('/v1/messages/batches');
    expect(p.model?.paths).toEqual(['/v1/messages']);
  });

  it('stays under egress none (the model host is the route, not the lane)', () => {
    const p = plan({ egress: 'none', allowHosts: ['api.github.com'], model });
    expect(p.sandbox).toEqual({ mirrors: [], tunnels: [], open: false, inject: [] });
    expect(p.model?.host).toBe('api.anthropic.com');
  });

  it('never beside a seat listener (inv-64)', () => {
    expect(rules({ model, seat: { passThroughHosts: ['console.anthropic.com'] } })).toEqual([
      EGRESS_PLAN_RULES.modelWithSeat,
    ]);
  });

  it('refuses a model host that is also a lane host: an unread tunnel would bypass the meter', () => {
    expect(rules({ model, allowHosts: ['api.anthropic.com'] })).toEqual([EGRESS_PLAN_RULES.badModelRule]);
    expect(rules({ model, mirrors: ['api.anthropic.com'] })).toEqual([EGRESS_PLAN_RULES.badModelRule]);
  });

  it('refuses a malformed rule: a prefix path, another method, a kept credential header', () => {
    expect(rules({ model: { ...model, paths: ['/v1/'] } })).toEqual([EGRESS_PLAN_RULES.badModelRule]);
    expect(rules({ model: { ...model, methods: ['GET'] as unknown as ['POST'] } })).toEqual([
      EGRESS_PLAN_RULES.badModelRule,
    ]);
    expect(rules({ model: { ...model, strip: ['x-api-key'] } })).toEqual([EGRESS_PLAN_RULES.badModelRule]);
    expect(rules({ model: { ...model, host: 'localhost' } })).toEqual([EGRESS_PLAN_RULES.badHost]);
  });

  it('carries the MCP door, a port and one path (inv-69)', () => {
    expect(plan({ model, mcp: { port: 7462, path: '/mcp' } }).mcp).toEqual({ port: 7462, path: '/mcp' });
    expect(rules({ mcp: { port: 7462, path: '/' } })).toEqual([EGRESS_PLAN_RULES.badMcpRule]);
  });

  it('planProblems re-checks a hand-made plan', () => {
    const p = plan({ model });
    expect(planProblems(p)).toEqual([]);
    expect(planProblems({ ...p, seat: { passThrough: ['console.anthropic.com'] } })).toContain(
      'a model rule with a seat listener',
    );
    expect(planProblems({ ...p, sandbox: { ...p.sandbox, tunnels: ['api.anthropic.com'] } })).toContain(
      'the model host is in another class',
    );
    expect(planProblems({ ...p, model: { ...model, paths: ['/v1/messages/'] } })).toContain('model');
    expect(planProblems({ ...p, mcp: { port: 0, path: '/mcp' } })).toContain('mcp');
  });
});
