// v1.x wave 1 contracts (plan-v1.x §3, §5; V1x contracts design D2 to D4, §3): every addition is
// absent by default and fails closed when malformed. ACC, TRG, ASK, CMP (seams) and the shared
// registry; the served catalogue does not grow (inv-X-1).
import { describe, expect, it, vi } from 'vitest';
import { AcceptBriefViewSchema } from './accept.js';
import { ACTION_NAMES, ACTIONS, AcceptHandoverSchema, OPTIONAL_ACTION_NAMES, OPTIONAL_ACTIONS } from './actions.js';
import { ASK_LIMITS, AskReplySchema } from './ask.js';
import { createApiClient, createConsoleApiClient } from './client.js';
import {
  AcceptDeployConfigSchema,
  CredentialNameSchema,
  DEFAULT_ACCEPT_LISTEN,
  type DeployCredential,
  DeployCredentialSchema,
  isRunCredential,
} from './deploy.js';
import { USER_TOKEN_HEADER } from './door.js';
import { LOG_EVENTS } from './events.js';
import { EXPORT_MAP } from './export.js';
import { RAISE_STEP_KINDS, SANDBOX_TOOLS_BY_KIND, STEP_TOOLS } from './harness.js';
import { DEFAULT_PORTS } from './local.js';
import { outsideWriteScope } from './paths.js';
import { RUN_TRIGGERS } from './states.js';
import {
  isV08StepKind,
  STEP_KINDS,
  STEP_OUTPUT_SCHEMAS,
  StepInputSchema,
  stepOutputJsonSchema,
  V08_STEP_KINDS,
} from './steps.js';
import { alertSignedPrefix, DeploySchedulesSchema, LANE_TRIGGERS } from './triggers.js';

const SHA = 'a'.repeat(40);
const base = {
  name: 'payments',
  file: '/run/secrets/payments',
  owner: 'platform',
  rotatesOn: '2027-01-01',
  production: false,
};
const run = {
  ...base,
  host: 'api.payments.example',
  methods: ['GET'],
  pathPrefixes: ['/v1/'],
  header: 'authorization',
};

describe('D2: one credential registry, discriminated by kind', () => {
  it('a v0.8 entry (no kind) still parses as a run credential', () => {
    const c = DeployCredentialSchema.parse(run) as DeployCredential;
    expect(isRunCredential(c)).toBe(true);
    expect(isRunCredential(DeployCredentialSchema.parse({ ...run, kind: 'run' }))).toBe(true);
  });

  it('service secrets carry no injection field, and a run entry no client ID', () => {
    const client = DeployCredentialSchema.parse({
      ...base,
      name: 'accept-client',
      kind: 'github-app',
      clientId: 'Iv1.abc',
    });
    expect(isRunCredential(client)).toBe(false);
    expect(isRunCredential(DeployCredentialSchema.parse({ ...base, name: 'hook-ci', kind: 'hook-secret' }))).toBe(
      false,
    );
    expect(DeployCredentialSchema.safeParse({ ...base, kind: 'hook-secret', host: 'x.example' }).success).toBe(false);
    expect(DeployCredentialSchema.safeParse({ ...run, kind: 'github-app', clientId: 'x' }).success).toBe(false);
    expect(DeployCredentialSchema.safeParse({ ...base, kind: 'oauth-app' }).success).toBe(false);
    expect(DeployCredentialSchema.safeParse({ ...base, kind: 'webhook' }).success).toBe(false);
    expect(DeployCredentialSchema.safeParse({ ...run, production: true }).success).toBe(false);
  });

  it('a name is v0.8’s pattern and never a pasted token', () => {
    for (const ok of ['model', 'npm-read', 'slack-bot'])
      expect(CredentialNameSchema.safeParse(ok).success, ok).toBe(true);
    for (const bad of ['xoxb-123', 'xapp-1', 'sk-ant-x', 'sk-or-v1', 'Upper', 'a.b', '9lives']) {
      expect(CredentialNameSchema.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe('ACC', () => {
  it('DeployConfig.accept is strict; its listener is loopback only; the port is 7463', () => {
    expect(
      AcceptDeployConfigSchema.safeParse({ url: 'https://accept.example', oauthClient: 'accept-client' }).success,
    ).toBe(true);
    expect(
      AcceptDeployConfigSchema.safeParse({
        url: 'https://accept.example',
        oauthClient: 'accept-client',
        listen: { host: '0.0.0.0', port: 7463 },
      }).success,
    ).toBe(false);
    expect(
      AcceptDeployConfigSchema.safeParse({ url: 'https://accept.example', oauthClient: 'accept-client', secret: 'x' })
        .success,
    ).toBe(false);
    expect(DEFAULT_ACCEPT_LISTEN).toEqual({ host: '127.0.0.1', port: DEFAULT_PORTS.accept });
  });

  it('the hand-over link is optional; the brief view lists at most 32 credential names', () => {
    const h = { key: 'ASF-1', title: 't', route: 'brief', criteria: 1, questions: 0, command: 'factory accept ASF-1' };
    expect(AcceptHandoverSchema.safeParse(h).success).toBe(true);
    expect(AcceptHandoverSchema.safeParse({ ...h, url: 'https://accept.example/i/ASF-1' }).success).toBe(true);
    const view = { key: 'ASF-1', app: 'my-app', brief: null, credentials: [] as string[] };
    expect(AcceptBriefViewSchema.safeParse(view).success).toBe(true);
    expect(
      AcceptBriefViewSchema.safeParse({ ...view, credentials: Array.from({ length: 33 }, (_, i) => `c${i}`) }).success,
    ).toBe(false);
  });

  it('brief.accepted takes `via: page` and nothing else', () => {
    const d = { briefId: '00000000-0000-4000-8000-000000000001', version: 1, sha256: 'b'.repeat(64), acceptorId: 7 };
    expect(LOG_EVENTS['brief.accepted'].safeParse(d).success).toBe(true);
    expect(LOG_EVENTS['brief.accepted'].safeParse({ ...d, via: 'page' }).success).toBe(true);
    expect(LOG_EVENTS['brief.accepted'].safeParse({ ...d, via: 'slack' }).success).toBe(false);
  });
});

describe('TRG', () => {
  it('schedule and alert are run and lane triggers; ask is a run trigger', () => {
    expect(RUN_TRIGGERS).toEqual(expect.arrayContaining(['schedule', 'alert', 'ask']));
    expect(LANE_TRIGGERS).toEqual(['request', 'session', 'schedule', 'alert']);
  });

  it('DeployConfig.schedules: lane name → cron, at most 16', () => {
    expect(DeploySchedulesSchema.safeParse({ 'dead-code': '17 3 * * 1' }).success).toBe(true);
    expect(DeploySchedulesSchema.safeParse({ 'Dead Code': '17 3 * * 1' }).success).toBe(false);
    const many = Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`l${i}`, '0 * * * *']));
    expect(DeploySchedulesSchema.safeParse(many).success).toBe(false);
  });

  it('the alert signing base binds the scheme, source, time and delivery', () => {
    expect(alertSignedPrefix('ci', '1700000000', 'd-1')).toBe('asf-hook-v1\nci\n1700000000\nd-1\n');
  });

  it('a scan input carries alert fields only on an alert lane, fixed-shape only', () => {
    const scan = {
      kind: 'scan',
      app: 'my-app',
      lane: 'dead-code',
      agent: 'core:sre',
      commit: SHA,
      trigger: 'schedule',
    };
    expect(StepInputSchema.safeParse({ ...scan, alert: null }).success).toBe(true);
    const alert = { source: 'ci-alerts', alertId: 'd-1', fields: { count: 3, ok: false, run: 'abc123' } };
    expect(StepInputSchema.safeParse({ ...scan, trigger: 'alert', alert }).success).toBe(true);
    expect(StepInputSchema.safeParse({ ...scan, alert }).success).toBe(false);
    expect(StepInputSchema.safeParse({ ...scan, trigger: 'alert', alert: null }).success).toBe(false);
    expect(
      StepInputSchema.safeParse({ ...scan, trigger: 'alert', alert: { ...alert, fields: { note: 'two words' } } })
        .success,
    ).toBe(false);
    expect(STEP_OUTPUT_SCHEMAS.scan.safeParse({ verdict: 'benign', raiseKey: null }).success).toBe(true);
  });

  it('alert.received counts fields; never a value', () => {
    expect(LOG_EVENTS['alert.received'].safeParse({ source: 'ci-alerts', fields: 3 }).success).toBe(true);
    expect(LOG_EVENTS['alert.received'].safeParse({ source: 'ci-alerts', fields: 33 }).success).toBe(false);
    expect(LOG_EVENTS['alert.received'].safeParse({ source: 'ci-alerts', fields: 1, body: 'x' }).success).toBe(false);
  });
});

describe('ASK', () => {
  it('ask is an optional action: in the static catalogue, never in the served one (inv-X-1)', () => {
    // AU-7 adds `vmToolchains` (the list stays exact).
    expect(OPTIONAL_ACTION_NAMES).toEqual([
      'ask',
      'chatWhoami',
      'chatLinkCode',
      'chatUnlink',
      'externalStatus',
      // AU-17
      'learnSuggestions',
      'vmToolchains',
      // Decision 93
      'slots',
      // plan-ofs WP7c (§7.5)
      'settingsPropose',
      // plan-ofs WP7b
      'operations',
      // The context browser
      'contextFiles',
      'contextFile',
      // The pipeline screen
      'pipeline',
      // The Skills & tools screen
      'skills',
      // The machines screen
      'machines',
      // The Agents screen
      'agents',
      // The Security & access screen
      'accessPeople',
      'accessChecks',
      'accessDecisions',
      // Reviews from the console
      'reviewCard',
      'approve',
      'requestChanges',
    ]);
    expect(ACTION_NAMES).not.toContain('ask');
    expect(Object.values(ACTIONS).map((a) => a.path)).not.toContain('/v1/ask');
    expect(OPTIONAL_ACTIONS.ask).toMatchObject({ path: '/v1/ask', mcpTool: 'ask', mutates: true });
    expect([...OPTIONAL_ACTIONS.ask.doors].sort()).toEqual(['cli', 'console', 'mcp', 'slack']);
  });

  it('the console client asks as the person: their token rides that call, and no other', async () => {
    const sent: { url: string; headers: Headers; body: unknown }[] = [];
    const client = createConsoleApiClient({
      baseUrl: 'http://127.0.0.1:7461',
      apiToken: 'console-token',
      fetch: (async (url: URL, init: RequestInit) => {
        sent.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(String(init.body)) });
        return Response.json({ claims: [], notFound: true });
      }) as unknown as typeof fetch,
    });
    expect(await client.ask({ question: 'When do deploys go out?' }, 'ghu_ana')).toEqual({
      claims: [],
      notFound: true,
    });
    expect(sent[0]).toMatchObject({
      url: 'http://127.0.0.1:7461/v1/ask',
      body: { question: 'When do deploys go out?' },
    });
    expect(sent[0]?.headers.get(USER_TOKEN_HEADER)).toBe('ghu_ana');
    await client.needsYou({}).catch(() => undefined);
    expect(sent[1]?.headers.get(USER_TOKEN_HEADER)).toBeNull();
  });

  it('a client waits longer for an answer than the answer step may run', async () => {
    expect(ASK_LIMITS.clientTimeoutSeconds).toBeGreaterThan(ASK_LIMITS.answerTimeoutSeconds);
    const waits = vi.spyOn(AbortSignal, 'timeout');
    try {
      const client = createApiClient({
        baseUrl: 'http://127.0.0.1:7461',
        apiToken: 't',
        door: { kind: 'cli' },
        fetch: (async () => Response.json({ claims: [], notFound: true })) as unknown as typeof fetch,
      });
      await client.ask({ question: 'q' });
      await client.pause({}).catch(() => undefined);
      expect(waits.mock.calls.map(([ms]) => ms)).toEqual([ASK_LIMITS.clientTimeoutSeconds * 1000, 30_000]);
    } finally {
      waits.mockRestore();
    }
  });

  it('a reply is checked quotes or not found, never both', () => {
    const claim = {
      quote: 'the export runs nightly',
      scope: 'control',
      path: 'AGENTS.md',
      commit: SHA,
      behind: 0,
      overdue: false,
    };
    expect(AskReplySchema.safeParse({ claims: [claim], notFound: false }).success).toBe(true);
    expect(AskReplySchema.safeParse({ claims: [], notFound: true }).success).toBe(true);
    expect(AskReplySchema.safeParse({ claims: [claim], notFound: true }).success).toBe(false);
    expect(AskReplySchema.safeParse({ claims: [{ ...claim, scope: 'secrets' }], notFound: false }).success).toBe(false);
  });

  it('ask.refused names one of the rules', () => {
    expect(LOG_EVENTS['ask.refused'].safeParse({ rule: 'factory-busy' }).success).toBe(true);
    expect(LOG_EVENTS['ask.refused'].safeParse({ rule: 'cap-per-day' }).success).toBe(true);
    expect(LOG_EVENTS['ask.refused'].safeParse({ rule: 'other' }).success).toBe(false);
    expect(LOG_EVENTS['ask.answered'].safeParse({ claims: 2, dropped: 1, repos: 1, question: 'q' }).success).toBe(
      false,
    );
  });
});

describe('D3: the new step kinds read, may raise and write nothing', () => {
  it('appended after v0.8’s six, which keep the core pack’s kit text', () => {
    expect(STEP_KINDS.slice(0, V08_STEP_KINDS.length)).toEqual([...V08_STEP_KINDS]);
    expect(STEP_KINDS.slice(V08_STEP_KINDS.length)).toEqual(['ask', 'scan', 'context-review']);
    expect(isV08StepKind('ask')).toBe(false);
    expect(isV08StepKind('verify')).toBe(true);
  });

  it.each(['ask', 'scan'] as const)('%s: read tools only, no raise in the fixed list, an empty write scope', (k) => {
    expect(STEP_TOOLS[k].tools).toEqual(['Read', 'Grep', 'Glob']);
    expect(STEP_TOOLS[k].allowedTools).not.toContain('mcp__factory__raise');
    expect(SANDBOX_TOOLS_BY_KIND[k]).toEqual(['read']);
    expect(RAISE_STEP_KINDS).toContain(k);
    for (const p of ['AGENTS.md', 'context/a.md', 'src/x.ts']) expect(outsideWriteScope(k, p), p).toBe(true);
    expect(stepOutputJsonSchema(k).type).toBe('object');
  });
});

describe('every new event is classified and none is exported', () => {
  it.each(['alert.received', 'ask.answered', 'ask.refused'] as const)('%s', (e) => {
    expect(EXPORT_MAP[e]).toBeNull();
  });
});
