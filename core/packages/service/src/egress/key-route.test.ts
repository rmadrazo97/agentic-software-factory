// V7-6: the egress plan on a key route (plan-v0.7 3.1, 3.5; inv-62's "the key only on the bound
// host", inv-64's "never with seat", inv-69's egress side: the MCP door and nothing else of the
// service). The plan is pure: these run with no database.
import {
  DEFAULT_EFFECTIVE_SANDBOX,
  type DeployConfig,
  type EffectiveLane,
  type EffectiveSandbox,
  MCP_PATH,
  SEAT_PASS_THROUGH_HOSTS,
} from '@asf/api';
import { EGRESS_PLAN_RULES, type EgressPlan, type KeyRoutePrep, type Refusal, type RoutePrep } from '@asf/seams';
import { FAKE_MODEL_HOST, fakeKeyRoute } from '@asf/seams/fakes';
import { beforeAll, describe, expect, it } from 'vitest';
import type { RepoFacts } from '../context.js';
import { EGRESS_SERVICE_RULES, type KeyEgressPlanRequest, planEgress } from './index.js';

const RUN = '0b9f5a52-6a4e-4b8e-9a51-0d9d3e0e0a01';
const DEPLOY: DeployConfig = {
  sandbox: {
    adapter: 'e2b',
    e2bUrl: 'http://e2b.example.net:3000',
    templateId: 'asf-runner',
    templateDigest: `sha256:${'a'.repeat(64)}`,
    maxConcurrent: 1,
    mirrors: ['registry.npmjs.org'],
  },
  proxy: {
    envoyBin: '/opt/envoy',
    envoyDigest: `sha256:${'b'.repeat(64)}`,
    listenHost: 'proxy.example.net',
    seatPort: 15001,
    envoyUser: { uid: 990, gid: 990 },
    runRoot: '/var/lib/asf/envoy',
  },
};
const PUBLIC: RepoFacts = { repo: { owner: 'owner', name: 'app' }, private: false };
const DOOR = { port: 7462, path: MCP_PATH };
let KEY: KeyRoutePrep;

beforeAll(async () => {
  KEY = await fakeKeyRoute().prepare({ runId: RUN, modelId: 'fake-model-1' });
});

function lane(sandbox?: Partial<EffectiveSandbox>): EffectiveLane {
  return {
    name: 'development',
    triggers: ['request'],
    agent: 'core:implementer',
    intake: 'core:triage',
    maxOpenPRs: 2,
    ...(sandbox ? { sandbox: { ...DEFAULT_EFFECTIVE_SANDBOX, ...sandbox } } : {}),
  };
}

function req(over: Partial<KeyEgressPlanRequest> = {}): KeyEgressPlanRequest {
  return { runId: RUN, lane: lane(), route: KEY, repos: [PUBLIC], appCredentials: [], deploy: DEPLOY, ...over };
}

function plan(over: Partial<KeyEgressPlanRequest> = {}): EgressPlan {
  const p = planEgress(req(over));
  if (Array.isArray(p)) throw new Error(`refused: ${p.map((r) => r.rule).join(',')}`);
  return p;
}

function rules(over: Partial<KeyEgressPlanRequest>): string[] {
  const p = planEgress(req(over));
  if (!Array.isArray(p)) throw new Error('planned');
  return p.map((r: Refusal) => r.rule);
}

describe('the model rule (3.1)', () => {
  it('a key route: the rule rides on the plan, no seat listener, the model host in no sandbox list', () => {
    const p = plan({ lane: lane({ egress: 'package-mirrors', allowHosts: ['api.example.com'] }), mcp: DOOR });
    expect(p.model).toEqual(KEY.model);
    expect(p.seat).toBeNull();
    expect(p.sandbox.inject).toEqual([]);
    expect([...p.sandbox.mirrors, ...p.sandbox.tunnels]).not.toContain(FAKE_MODEL_HOST);
    // Names only: the plan holds the secret's SDS name, never a value.
    expect(p.model?.secretRef).toBe('model-key');
  });

  it('the model host only through the rule: listed as a mirror or an allowHosts tunnel, the plan is refused', () => {
    expect(rules({ lane: lane({ egress: 'package-mirrors', allowHosts: [FAKE_MODEL_HOST] }) })).toContain(
      EGRESS_SERVICE_RULES.modelHostInSandbox,
    );
    expect(
      rules({
        deploy: { ...DEPLOY, sandbox: DEPLOY.sandbox ? { ...DEPLOY.sandbox, mirrors: [FAKE_MODEL_HOST] } : null },
      }),
    ).toContain(EGRESS_SERVICE_RULES.modelHostInSandbox);
  });

  it('inv-64: a model rule with the seat box, or with a pass-through host, is refused', () => {
    const onSeatBox: RoutePrep = { ...KEY, harnessHost: 'seat-box' };
    expect(rules({ route: onSeatBox })).toContain(EGRESS_PLAN_RULES.modelWithSeat);
    const withPassThrough: RoutePrep = { ...KEY, passThroughHosts: [...SEAT_PASS_THROUGH_HOSTS] };
    expect(rules({ route: withPassThrough })).toContain(EGRESS_PLAN_RULES.modelWithSeat);
  });

  it('a malformed rule is refused: prefix paths, other methods, a bad host, a wrong open-call bound', () => {
    const bad = (m: Partial<KeyRoutePrep['model']>) => rules({ route: { ...KEY, model: { ...KEY.model, ...m } } });
    for (const m of [
      { paths: ['/v1/*'] },
      { paths: ['/v1/messages?x=1'] },
      { paths: [] },
      { paths: ['/v1/../messages'] },
      { methods: ['GET'] as unknown as ['POST'] },
      { host: '127.0.0.1' },
      { host: 'Model.Fake.Example' },
      { host: 'model.fake.example:443' },
      { maxOpenCalls: 8 as 4 },
      { secretRef: 'Model Key' },
      { models: [] },
      { header: 'authorization' as const },
    ]) {
      expect(bad(m)).toContain(EGRESS_PLAN_RULES.badModelRule);
    }
  });

  it('seat (v0.6) is unchanged: no model rule, the pass-through on the seat listener', () => {
    const p = plan({
      route: { env: {}, passThroughHosts: [...SEAT_PASS_THROUGH_HOSTS], harnessHost: 'seat-box' },
    });
    expect(p.model).toBeUndefined();
    expect(p.mcp).toBeUndefined();
    expect(p.seat?.passThrough).toEqual([...SEAT_PASS_THROUGH_HOSTS].sort());
  });
});

describe('the MCP door from the microVM (3.5, inv-69)', () => {
  it('one port and the MCP path only; nothing injected for it', () => {
    const p = plan({ mcp: DOOR });
    expect(p.mcp).toEqual({ port: 7462, path: MCP_PATH });
    expect(p.sandbox.inject).toEqual([]);
    expect(p.sandbox.tunnels).toEqual([]);
  });

  it('no token, no door: a plan without `mcp` reaches no service port', () => {
    expect(plan().mcp).toBeUndefined();
  });

  it('any other path or a bad port is refused, and the door is never offered to the seat box', () => {
    for (const mcp of [
      { port: 7462, path: '/' },
      { port: 7462, path: '/mcp/session' },
      { port: 7462, path: '/api' },
      { port: 0, path: MCP_PATH },
      { port: 70_000, path: MCP_PATH },
    ]) {
      expect(rules({ mcp })).toContain(EGRESS_PLAN_RULES.badMcpRule);
    }
    const seat: RoutePrep = { env: {}, passThroughHosts: [...SEAT_PASS_THROUGH_HOSTS], harnessHost: 'seat-box' };
    expect(rules({ route: seat, mcp: DOOR })).toContain(EGRESS_PLAN_RULES.badMcpRule);
  });
});

// v0.8 (3.1): the registry's `model` entry is v0.7's `modelKey.file`; it must be bound like the rule.
describe('the registry `model` entry (v0.8 3.1)', () => {
  const model = (host: string, methods: ('GET' | 'POST')[] = ['POST']) => ({
    name: 'model',
    file: '/run/secrets/model',
    host,
    methods,
    pathPrefixes: ['/v1/'],
    header: 'x-api-key',
    owner: 'platform-team',
    rotatesOn: 'on-departure',
    production: false as const,
  });

  it('bound to the rule’s host and POST: the plan is as before; elsewhere: refused', () => {
    expect(plan({ deploy: { ...DEPLOY, credentials: [model(FAKE_MODEL_HOST)] } }).model).toEqual(KEY.model);
    for (const bad of [model('api.other.example'), model(FAKE_MODEL_HOST, ['GET'])]) {
      const p = planEgress(req({ deploy: { ...DEPLOY, credentials: [bad] } }));
      expect(Array.isArray(p) && p.map((r) => r.message.split(':')[0])).toEqual([
        EGRESS_SERVICE_RULES.modelCredentialBinding,
      ]);
    }
  });
});
