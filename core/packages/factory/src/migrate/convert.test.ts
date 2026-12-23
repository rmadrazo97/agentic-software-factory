// plan-ofs WP2c: unit tests of the legacy → OFS converter (§5, §7.1, §11.1) and of the parity
// helpers. The corpus (corpus.test.ts) holds the whole-tree goldens; these pin one rule each.
import { HostConfigSchema } from '@asf/api';
import { describe, expect, it } from 'vitest';
import {
  ConvertError,
  convertLegacy,
  type LegacyHost,
  type LegacyTree,
  LOCAL_VM_IMAGE,
  NEVER_CRON,
  SCAN_AGENT_STAGES,
  urlSecretProblem,
} from './convert.js';
import {
  applyParityIgnores,
  foldMcpAuthMode,
  normaliseForParity,
  normaliseLegacyServiceConfig,
  PARITY_COMMIT,
  PARITY_IGNORED_PATHS,
  type ParityIgnore,
  parityDiff,
} from './parity.js';
import {
  FIXED_SECRET_NAMES,
  hookSecretName,
  runCredentialSecretName,
  SECRET_NAME_RE,
  SECRET_USES,
  serviceSecretName,
  upperName,
} from './secret-names.js';

type Obj = Record<string, unknown>;
const CONTROL = { owner: 'octo-owner', name: 'my-app' };

/** The v0.1 fixture's three documents (packages/spec/src/testing/fixtures/v0.1), as objects. */
function tree(edit: (t: { factory: Obj; policy: Obj; models: Obj }) => void = () => {}): LegacyTree {
  const t = {
    factory: {
      apiVersion: 'asf.dev/v1alpha1',
      kind: 'Factory',
      metadata: { name: 'owner' },
      spec: {
        packs: { core: { git: 'https://github.com/asf-packs/core', ref: 'v0.1.0' } },
        policies: ['local'],
        runners: {
          default: {
            harness: { type: 'claude-code', version: '2.1.7' },
            model: 'tier/coding-mid',
            limits: { maxTurns: 60, timeoutMinutes: 45 },
          },
        },
        lanes: {
          development: { triggers: ['request'], agent: 'core:implementer', intake: 'core:triage', maxOpenPRs: 2 },
          attended: { triggers: ['session'], maxOpenPRs: 2 },
        },
        apps: { 'my-app': { repo: '.' } },
      },
    } as Obj,
    policy: {
      apiVersion: 'asf.dev/v1alpha1',
      kind: 'Policy',
      metadata: { name: 'local' },
      spec: {
        apps: { 'my-app': { triggers: ['request'] } },
        ceilings: { maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3, models: ['tier/coding-mid'] },
      },
    } as Obj,
    models: { provider: 'anthropic', plan: 'seat', tiers: { 'tier/coding-mid': 'model-a' } } as Obj,
  };
  edit(t);
  return t;
}

const spec = (t: { factory: Obj }): Obj => t.factory.spec as Obj;
const pspec = (t: { policy: Obj }): Obj => t.policy.spec as Obj;

function service(extra: Obj = {}): Obj {
  return {
    controlRepo: 'octo-owner/my-app',
    owner: { login: 'octo-owner', id: 1001 },
    githubApp: { appId: 1, clientId: 'Iv1.a', privateKeyPath: '/home/fake/app.pem' },
    postgres: { url: 'postgres:///asf?host=/tmp' },
    vm: { sshTarget: 'asf-ctl@vm', sshKeyPath: '/home/fake/vm-key' },
    harnessBinaryPath: '/opt/asf/claude',
    ...extra,
  };
}

const convert = (t: LegacyTree, h: LegacyHost = { service: service() }) =>
  convertLegacy(t, h, { controlRepo: CONTROL });

function problemsOf(f: () => unknown): string[] {
  try {
    f();
  } catch (e) {
    if (e instanceof ConvertError) return e.problems.map((p) => `${p.at}: ${p.message}`);
    throw e;
  }
  return [];
}

function deepFreeze<T>(v: T): T {
  if (v !== null && typeof v === 'object') {
    for (const x of Object.values(v)) deepFreeze(x);
    Object.freeze(v);
  }
  return v;
}

describe('convertLegacy: factory.yaml (§5.1, §5.2, §5.5)', () => {
  it('writes schemaVersion "0.1", profile 1 and the factory name', () => {
    const f = convert(tree()).tree.factory;
    expect(f.schemaVersion).toBe('0.1');
    expect(f.name).toBe('owner');
    expect((f['x-asf'] as Obj).profile).toBe(1);
  });

  it('puts an app of repo "." under the control repo, with its policy gate beside it', () => {
    const r = (convert(tree()).tree.factory.repositories as Obj[])[0] as Obj;
    expect(r).toEqual({
      owner: 'octo-owner',
      name: 'my-app',
      'x-asf': { apps: { 'my-app': { triggers: ['request'] } } },
    });
  });

  it('a level-1 app keeps untested beside reviews: optional (no auto-accept or auto-merge after migrate)', () => {
    const t = tree((d) => {
      (pspec(d).apps as Obj)['my-app'] = { triggers: ['request'], reviews: 'optional', untested: true };
    });
    const r = (convert(t).tree.factory.repositories as Obj[])[0] as Obj;
    expect((r['x-asf'] as Obj).apps).toEqual({
      'my-app': { triggers: ['request'], reviews: 'optional', untested: true },
    });
  });

  it('keeps an app colour and its related apps', () => {
    const t = tree((d) => {
      spec(d).apps = {
        'my-app': { repo: '.', display: { color: 'teal' }, related: ['web'] },
        web: { repo: 'https://github.com/octo-owner/web' },
      };
      pspec(d).apps = { 'my-app': { triggers: ['request'] }, web: {} };
    });
    const repos = convert(t).tree.factory.repositories as Obj[];
    const mine = repos.find((r) => r.name === 'my-app') as Obj;
    expect(((mine['x-asf'] as Obj).apps as Obj)['my-app']).toEqual({
      display: { color: 'teal' },
      related: ['web'],
      triggers: ['request'],
    });
  });

  it('groups apps by repository, case-insensitively, in factory.yaml order', () => {
    const t = tree((d) => {
      spec(d).apps = {
        b: { repo: 'https://github.com/Octo-Owner/Web.git' },
        a: { repo: '.' },
        c: { repo: 'https://github.com/octo-owner/web' },
      };
      pspec(d).apps = { a: {}, b: {}, c: {} };
    });
    const repos = convert(t).tree.factory.repositories as Obj[];
    expect(repos.map((r) => [r.owner, r.name, Object.keys((r['x-asf'] as Obj).apps as Obj)])).toEqual([
      ['Octo-Owner', 'Web', ['b', 'c']],
      ['octo-owner', 'my-app', ['a']],
    ]);
  });

  it('moves the policy verbatim under x-asf.policy, minus apps', () => {
    const t = tree((d) => {
      pspec(d).learn = true;
      pspec(d).decisionDoors = ['cli', 'console'];
    });
    expect((convert(t).tree.factory['x-asf'] as Obj).policy).toEqual({
      ceilings: { maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3, models: ['tier/coding-mid'] },
      learn: true,
      decisionDoors: ['cli', 'console'],
    });
  });

  it('derives harness auth from models.plan (§5.5)', () => {
    const auth = (m: Obj) =>
      ((convert(tree((d) => Object.assign(d.models, m))).tree.factory.workerDefaults as Obj).harness as Obj).auth;
    expect(auth({ plan: 'seat' })).toEqual({ source: 'environment' });
    expect(auth({ plan: 'api' })).toEqual({ source: 'secret', secretName: 'ANTHROPIC_API_KEY' });
    expect(auth({ plan: 'api', provider: 'openrouter' })).toEqual({
      source: 'secret',
      secretName: 'OPENROUTER_API_KEY',
    });
    expect(problemsOf(() => convert(tree((d) => Object.assign(d.models, { plan: 'team' })))).join()).toMatch(
      /models\.yaml:plan/,
    );
  });

  it('keeps the runner limits, the harness version and the replay runner verbatim', () => {
    const t = tree((d) => {
      (spec(d).runners as Obj).next = { harness: { type: 'claude-code', version: '2.1.8' }, model: 'tier/coding-mid' };
    });
    const f = convert(t).tree.factory;
    const wd = f.workerDefaults as Obj;
    expect(wd['x-asf']).toEqual({ limits: { maxTurns: 60, timeoutMinutes: 45 } });
    expect(((wd.harness as Obj)['x-asf'] as Obj).version).toBe('2.1.7');
    expect((f['x-asf'] as Obj).nextRunner).toEqual({
      harness: { type: 'claude-code', version: '2.1.8' },
      model: 'tier/coding-mid',
    });
  });

  it('refuses a listed pack policy (§8.5: pack policies are abolished)', () => {
    const t = tree((d) => {
      spec(d).policies = ['local', 'core:strict'];
    });
    expect(problemsOf(() => convert(t))).toEqual([
      'factory.yaml:spec.policies: pack policy core:strict: pack policies are abolished (§8.5)',
    ]);
  });

  it('refuses a policy app that factory.yaml does not declare', () => {
    const t = tree((d) => {
      pspec(d).apps = { 'my-app': {}, ghost: { triggers: ['request'] } };
    });
    expect(problemsOf(() => convert(t))).toEqual([
      'policies/local.yaml:spec.apps.ghost: an app factory.yaml does not declare',
    ]);
  });
});

describe('convertLegacy: networkPolicy (§5.6)', () => {
  const np = (sandbox: Obj | undefined) =>
    convert(
      tree((d) => {
        const r = (spec(d).runners as Obj).default as Obj;
        if (sandbox) r.sandbox = sandbox;
      }),
    ).tree.factory.networkPolicy;

  it.each([
    ['no sandbox block (default package-mirrors)', undefined, { allowedHosts: [], 'x-asf': { packageMirrors: true } }],
    ['none, no hosts', { egress: 'none' }, {}],
    ['none, hosts', { egress: 'none', allowHosts: ['pypi.org'] }, { allowedHosts: ['pypi.org'] }],
    [
      'package-mirrors, hosts',
      { egress: 'package-mirrors', allowHosts: ['pypi.org'] },
      { allowedHosts: ['pypi.org'], 'x-asf': { packageMirrors: true } },
    ],
    ['open', { egress: 'open' }, null],
  ])('%s', (_name, sandbox, want) => {
    expect(np(sandbox)).toEqual(want);
  });

  it('writes networkPolicy explicitly, even when null', () => {
    const f = convert(tree((d) => (((spec(d).runners as Obj).default as Obj).sandbox = { egress: 'open' }))).tree
      .factory;
    expect(Object.hasOwn(f, 'networkPolicy')).toBe(true);
  });
});

describe('convertLegacy: automations (§5.1, §6.6)', () => {
  it('turns the request lane into automations/development and a session lane into its own automation', () => {
    const a = convert(tree()).tree.automations;
    expect(a.development?.frontmatter).toEqual({
      triggers: [{ provider: 'asf', event: 'request_received' }],
      stage: 'triage',
      'x-asf': { lane: 'request', maxOpenPRs: 2 },
    });
    expect(a.attended?.frontmatter).toEqual({
      triggers: [{ provider: 'asf', event: 'session_started' }],
      stage: 'session',
      'x-asf': { lane: 'session', maxOpenPRs: 2 },
    });
    expect(a.development?.body).toBe('');
  });

  it('a schedule lane takes its cron from deploy.schedules; without one it is disabled and never fires', () => {
    const t = tree((d) => {
      spec(d).lanes = {
        ...(spec(d).lanes as Obj),
        nightly: { triggers: ['schedule'], agent: 'security:scanner' },
        weekly: { triggers: ['schedule'], agent: 'security:scanner' },
      };
    });
    const a = convert(t, { service: service({ deploy: { schedules: { nightly: '0 3 * * *' } } }) }).tree.automations;
    expect(a.nightly?.frontmatter).toEqual({
      triggers: [{ provider: 'schedule', event: 'cron_fired', schedule: { name: 'nightly', cron: '0 3 * * *' } }],
      stage: SCAN_AGENT_STAGES['security:scanner'],
      'x-asf': { lane: 'scan' },
    });
    expect(a.weekly?.frontmatter.enabled).toBe(false);
    const weekly = a.weekly as { frontmatter: Obj };
    expect(((weekly.frontmatter.triggers as Obj[])[0] as Obj).schedule).toEqual({ name: 'weekly', cron: NEVER_CRON });
  });

  it('an alert lane filters on its sources; with none it is disabled', () => {
    const t = tree((d) => {
      spec(d).lanes = {
        ...(spec(d).lanes as Obj),
        quiet: { triggers: ['alert'], agent: 'security:log-triage' },
        loud: { triggers: ['alert'], agent: 'security:log-triage' },
      };
    });
    const hooks = {
      listen: { host: '127.0.0.1', port: 7464 },
      sources: [
        { name: 'a', kind: 'alert', secret: 'a-secret', app: 'my-app', lane: 'loud' },
        { name: 'b', kind: 'alert', secret: 'b-secret', app: 'my-app', lane: 'loud' },
      ],
    };
    const credentials = ['a-secret', 'b-secret'].map((name) => ({
      name,
      kind: 'hook-secret',
      file: `/k/${name}`,
      owner: 'ops',
      rotatesOn: 'on-departure',
      production: false,
    }));
    const a = convert(t, { service: service({ deploy: { hooks, credentials } }) }).tree.automations;
    const trigger = (n: string): Obj =>
      (((a[n] as { frontmatter: Obj }).frontmatter.triggers as Obj[])[0] ?? {}) as Obj;
    expect(a.quiet?.frontmatter.enabled).toBe(false);
    expect(trigger('quiet').filter).toEqual({ webhooks: [] });
    expect(a.loud?.frontmatter.enabled).toBeUndefined();
    expect(trigger('loud').filter).toEqual({ webhooks: ['a', 'b'] });
  });

  it.each([
    [
      'absent',
      undefined,
      { triggers: [{ provider: 'asf', event: 'question_asked' }], stage: 'ask', 'x-asf': { lane: 'ask' } },
    ],
    ['{}', {}, { triggers: [{ provider: 'asf', event: 'question_asked' }], stage: 'ask', 'x-asf': { lane: 'ask' } }],
    [
      'false',
      false,
      {
        enabled: false,
        triggers: [{ provider: 'asf', event: 'question_asked' }],
        stage: 'ask',
        'x-asf': { lane: 'ask' },
      },
    ],
  ])('deploy.ask %s', (_n, ask, want) => {
    const deploy = ask === undefined ? {} : { ask };
    expect(convert(tree(), { service: service({ deploy }) }).tree.automations.ask?.frontmatter).toEqual(want);
  });

  it('refuses deploy.ask.model, a schedule for no lane, and a scan agent with no entry stage', () => {
    const t = tree((d) => {
      spec(d).lanes = { ...(spec(d).lanes as Obj), odd: { triggers: ['schedule'], agent: 'acme:bot' } };
    });
    const h = { service: service({ deploy: { ask: { model: 'm' }, schedules: { gone: '0 1 * * *' } } }) };
    expect(problemsOf(() => convert(t, h))).toEqual([
      'factory.yaml:spec.lanes.odd.agent: no entry stage for agent acme:bot',
      'service.yaml:deploy.schedules.gone: names no schedule lane: the OFS tree cannot keep it',
      'service.yaml:deploy.ask.model: not read since v1.x; remove it before migrating',
    ]);
  });
});

describe('convertLegacy: the host split (§7.1, §7.2, §7.3)', () => {
  it('refuses a service.yaml key without a §7.1 row, and telemetry', () => {
    const p = problemsOf(() =>
      convert(tree(), { service: service({ mystery: 1, telemetry: { enabled: true }, deploy: { odd: 1 } }) }),
    );
    expect(p).toEqual([
      'service.yaml:mystery: no §7.1 row for this key',
      'service.yaml:telemetry: no §7.1 row for this key',
      'service.yaml:telemetry: refused in the file today (env only, row 38)',
      'service.yaml:deploy.odd: no §7.1 row for this key',
    ]);
  });

  it('moves operations into code and bindings into host.yaml', () => {
    const r = convert(tree(), {
      service: service({ dailyRunCap: 7, run: { maxLiveSteps: 2 }, sessionPollSeconds: 90, workerId: 'w-1' }),
    });
    expect((r.tree.factory['x-asf'] as Obj).operations).toEqual({
      dailyRunCap: 7,
      liveSteps: 2,
      sessionPollSeconds: 90,
    });
    expect(r.host.workerId).toBe('w-1');
    expect(r.host).not.toHaveProperty('dailyRunCap');
  });

  it('carries reviewApp and identityApp.slug to host.yaml as they are (SA/RV H-2)', () => {
    const identityApp = { clientId: 'Iv23liSIGNIN', slug: 'octo-signin' };
    const reviewApp = { clientId: 'Iv23liREVIEW', slug: 'octo-review' };
    const r = convert(tree(), { service: service({ identityApp, reviewApp }) });
    expect(r.host.reviewApp).toEqual(reviewApp);
    expect(r.host.identityApp).toEqual(identityApp);
    const parsed = HostConfigSchema.safeParse(r.host);
    expect(parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)).toEqual([]);
    expect(convert(tree()).host).not.toHaveProperty('reviewApp');
  });

  it('keeps absent keys absent (no default is baked in)', () => {
    const r = convert(tree());
    expect(r.tree.factory['x-asf']).not.toHaveProperty('operations');
    expect(r.tree.factory['x-asf']).not.toHaveProperty('deployment');
    expect(r.host).not.toHaveProperty('ports');
  });

  it('replaces every secret file path by a typed binding', () => {
    const r = convert(tree(), {
      service: service({
        apiTokenPath: '/k/cli',
        slackApiTokenPath: '/k/slack',
        slackTeamApiTokenPath: '/k/slack-team',
        deploy: {
          modelKey: { file: '/k/anthropic', secretRef: 'anthropic-key' },
          openrouterKey: { file: '/k/openrouter', secretRef: 'openrouter-key' },
          sandbox: { e2bUrl: 'https://e2b.example', apiKeyPath: '/k/e2b' },
          hooks: {
            sources: [{ name: 'pager', kind: 'alert', secret: 'pager-hs', app: 'my-app', lane: 'development' }],
          },
          credentials: [
            {
              name: 'pager-hs',
              kind: 'hook-secret',
              file: '/k/pager',
              owner: 'ops',
              rotatesOn: 'on-departure',
              production: false,
            },
          ],
        },
      }),
    });
    // Each binding holds its own key's file: a swap between two keys of one use fails here.
    expect(r.host.secrets).toEqual({
      ANTHROPIC_API_KEY: { file: '/k/anthropic', use: 'model' },
      OPENROUTER_API_KEY: { file: '/k/openrouter', use: 'model' },
      ASF_DOOR_CLI_TOKEN: { file: '/k/cli', use: 'door-cli' },
      ASF_DOOR_SLACK_TOKEN: { file: '/k/slack', use: 'door-slack' },
      ASF_DOOR_SLACK_TEAM_TOKEN: { file: '/k/slack-team', use: 'door-slack-team' },
      E2B_API_KEY: { file: '/k/e2b', use: 'sandbox' },
      PAGER_HOOK_SECRET: { file: '/k/pager', use: 'hook' },
      GITHUB_APP_PRIVATE_KEY: { file: '/home/fake/app.pem', use: 'github-app' },
    });
    // A model key's secretRef is a name the key route matches on, not a value: it stays in code.
    const dep = (r.tree.factory['x-asf'] as Obj).deployment as Obj;
    expect(dep.modelKey).toEqual({ secretRef: 'anthropic-key' });
    expect(dep.openrouterKey).toEqual({ secretRef: 'openrouter-key' });
    expect(r.host.githubApp).toEqual({ appId: 1, clientId: 'Iv1.a' });
    expect(JSON.stringify(r.tree)).not.toContain('/k/');
  });

  it('a run credential stays in code with secret: <NAME>_TOKEN; its binding allows only its host', () => {
    const t = tree((d) => {
      pspec(d).apps = { 'my-app': { triggers: ['request'], credentials: ['npm-read'] } };
    });
    const cred = {
      name: 'npm-read',
      file: '/k/npm',
      owner: 'ops',
      rotatesOn: 'on-departure',
      production: false,
      host: 'registry.npmjs.org',
      methods: ['GET'],
      pathPrefixes: ['/'],
      header: 'authorization',
    };
    const r = convert(t, { service: service({ deploy: { credentials: [cred] } }) });
    const xa = r.tree.factory['x-asf'] as Obj;
    expect(((xa.deployment as Obj).credentials as Obj[])[0]).toEqual({
      ...cred,
      file: undefined,
      secret: 'NPM_READ_TOKEN',
    });
    expect(((xa.deployment as Obj).credentials as Obj[])[0]).not.toHaveProperty('file');
    expect((r.host.secrets as Obj).NPM_READ_TOKEN).toEqual({
      file: '/k/npm',
      use: 'run',
      hosts: ['registry.npmjs.org'],
    });
    expect((r.tree.factory.workerDefaults as Obj).secrets).toEqual(['NPM_READ_TOKEN']);
    expect(r.tree.factory.secrets).toEqual(['NPM_READ_TOKEN']);
  });

  it('a service secret is a host binding (file, use, client ID) and never reaches code (row 18)', () => {
    const entry = {
      name: 'accept-client',
      kind: 'oauth-app',
      clientId: 'Iv1.x',
      file: '/k/accept',
      owner: 'ops',
      rotatesOn: 'on-departure',
      production: false,
    };
    const r = convert(tree(), { service: service({ deploy: { credentials: [entry] } }) });
    expect((r.host.secrets as Obj).ACCEPT_CLIENT).toEqual({
      file: '/k/accept',
      use: 'oauth-app',
      clientId: 'Iv1.x',
    });
    expect(((r.tree.factory['x-asf'] as Obj).deployment as Obj).credentials).toEqual([]);
    expect(r.notes.join()).toMatch(/owner, rotatesOn and production are not kept/);
  });

  it('Remote MCP door: carries mcp.public to host.yaml as it is (a host binding)', () => {
    const mcp = { public: { url: 'https://factory.example.com', clientId: 'Iv23liREMOTE', port: 7465, origins: [] } };
    const r = convert(tree(), { service: service({ mcp }) });
    expect(r.host.mcp).toEqual(mcp);
    expect(convert(tree(), { service: service({}) }).host).not.toHaveProperty('mcp');
  });

  it('folds spikeS3.mcpAuthMode into host oauth.mode, unless oauth.mode is set (§7.1 row 34)', () => {
    const oauth = { issuer: 'https://github.com/login/oauth', clientId: 'Iv1.b' };
    const mode = (o: Obj) => (convert(tree(), { service: service(o) }).host.oauth as Obj | undefined)?.mode;
    expect(mode({ oauth, spikeS3: { mcpAuthMode: 'proxy' } })).toBe('proxy');
    expect(mode({ oauth: { ...oauth, mode: 'direct' }, spikeS3: { mcpAuthMode: 'proxy' } })).toBe('direct');
    const r = convert(tree(), { service: service({ spikeS3: { mcpAuthMode: 'proxy', settingsMayLoadMidRun: true } }) });
    expect(r.host).not.toHaveProperty('oauth');
    expect(r.notes.join()).toMatch(/mcpAuthMode without oauth/);
    expect(((r.tree.factory['x-asf'] as Obj).deployment as Obj).spikeS3).toEqual({ settingsMayLoadMidRun: true });
  });

  it('keeps pages and accept verbatim in code, and consoleApiTokenPath as a host key (as WP6a landed them)', () => {
    const deploy = {
      pages: { ours: { url: 'https://a.example/x', file: '/k/p1' }, client: { url: 'https://b.example/y' } },
      accept: {
        url: 'https://accept.example',
        oauthClient: 'accept-client',
        listen: { host: '127.0.0.1', port: 7463 },
      },
    };
    const r = convert(tree(), { service: service({ consoleApiTokenPath: '/k/console', deploy }) });
    const dep = (r.tree.factory['x-asf'] as Obj).deployment as Obj;
    expect(dep.pages).toEqual(deploy.pages);
    expect(dep.accept).toEqual(deploy.accept);
    expect(r.host.consoleApiTokenPath).toBe('/k/console');
    expect(r.host).not.toHaveProperty('accept');
    // Both are keys the profile refuses today, so convert says so (asked, Q2).
    expect(r.notes).toContain(
      'x-asf.deployment.pages.ours.file is written to code: the profile refuses it until a page binding exists',
    );
    expect(r.notes.join()).not.toMatch(/pages\.client\.file/);
    expect(r.notes).toContain(
      'x-asf.deployment.accept.listen is written to code: the profile refuses it until host.yaml has an accept key',
    );
    const quiet = convert(tree(), { service: service({ deploy: { accept: { url: 'https://accept.example' } } }) });
    expect(quiet.notes.join()).not.toMatch(/accept\.listen|pages\./);
  });

  it.each([
    ['userinfo', { accept: { url: 'https://user:pw@accept.example' } }, 'x-asf.deployment.accept.url', 'has userinfo'],
    [
      'a query token',
      { accept: { url: 'https://accept.example/cb?token=abc' } },
      'x-asf.deployment.accept.url',
      'has a query',
    ],
    [
      'a long opaque path segment',
      { pages: { ours: { url: 'https://pages.example/AbCdEfGhIjKlMnOpQrStUv' } } },
      'x-asf.deployment.pages.ours.url',
      'has a path segment with a long opaque run (≥20 token characters)',
    ],
    [
      'a dump endpoint with userinfo',
      { dump: { bucket: 'b', endpoint: 'https://k:s@s3.example', recipients: ['age1x'] } },
      'x-asf.deployment.dump.endpoint',
      'has userinfo',
    ],
  ])('refuses a URL moved into code that has %s (§7.3), naming the path only', (_, deploy, at, why) => {
    let err: unknown;
    try {
      convert(tree(), { service: service({ deploy }) });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConvertError);
    const p = (err as ConvertError).problems.filter((x) => x.code === 'url-secret');
    expect(p).toEqual([
      {
        at,
        message: `a URL moved into code ${why} (§7.3), so it may carry a secret; if it does, keep it on the host, else drop the userinfo, query or fragment, or shorten the path`,
        code: 'url-secret',
      },
    ]);
    expect(JSON.stringify((err as ConvertError).problems)).not.toMatch(/pw@|token=abc|AbCdEf|k:s@/);
  });

  it('the URL rule passes plain URLs, short paths and paths of words', () => {
    expect(urlSecretProblem('https://accept.example/callback')).toBeNull();
    expect(urlSecretProblem('https://pages.example/v1/short-seg')).toBeNull();
    expect(urlSecretProblem('not a url')).toBeNull();
    // WP6c review: per segment, as §7.3 says; a path of words is no token.
    expect(urlSecretProblem('https://pages.example/v1/short-seg_19chars0')).toBeNull();
    expect(urlSecretProblem('https://github.com/acme-tools/agentic-factory')).toBeNull();
    expect(urlSecretProblem('https://docs.example/report.final.version.pdf')).toBeNull();
    expect(urlSecretProblem('https://docs.example/guides/getting-started/install')).toBeNull();
  });

  // §7.3: a segment with a run of ≥20 token characters.
  it.each([
    ['a long segment', 'https://pages.example/a/ABCDEFGHIJKLMNOPQRST'],
    ['a run before a dot', 'https://pages.example/a/ABCDEFGHIJKLMNOPQRSTUV.json'],
    ['a long word segment', 'https://pages.example/a/abcdefghijklmnopqrstuv'],
  ])('the URL rule refuses %s', (_n, url) => {
    expect(urlSecretProblem(url)).toBe('has a path segment with a long opaque run (≥20 token characters)');
  });

  // WP2c #199 Q16: a token split by separators, caught when the joined run looks random.
  it.each([
    ['a run split by a dot', 'https://pages.example/Ab3DeFgH9j.KlMn0pQrStUv'],
    ['a run split across segments', 'https://pages.example/Ab3DeFgH9j/KlMn0pQrStUv'],
    ['a run split by a percent-escape', 'https://pages.example/Ab3DeFgH9j%2FKlMn0pQrStUv'],
  ])('the URL rule refuses %s', (_n, url) => {
    expect(urlSecretProblem(url)).toBe(
      'has a path that joins into a long mixed-case token (≥20 characters across separators)',
    );
  });

  it('pack pins: the path is a repository, and ssh://git@ is allowed as git@host:owner/repo is', () => {
    expect(urlSecretProblem('https://github.com/acme/AbCdEfGhIjKlMnOpQrStUv', { repository: true })).toBeNull();
    expect(urlSecretProblem('ssh://git@github.com/acme/tools', { repository: true })).toBeNull();
    expect(urlSecretProblem('ssh://git@github.com/acme/tools')).toBe('has userinfo');
    expect(urlSecretProblem('ssh://git:pw@github.com/acme/tools', { repository: true })).toBe('has userinfo');
    expect(urlSecretProblem('https://u@github.com/acme/tools', { repository: true })).toBe('has userinfo');
    expect(urlSecretProblem('https://github.com/acme/tools?ref=x', { repository: true })).toBe('has a query');
  });

  it('the URL rule refuses a fragment, an empty query and userinfo', () => {
    expect(urlSecretProblem('https://pages.example/x#tok')).toBe('has a fragment');
    expect(urlSecretProblem('https://pages.example/x#')).toBe('has a fragment');
    expect(urlSecretProblem('https://pages.example/x?')).toBe('has a query');
    expect(urlSecretProblem('https://u:p@pages.example/x')).toBe('has userinfo');
  });

  it('refuses a github-app registry entry: its clientId has no home in a binding (Q1)', () => {
    const entry = {
      name: 'second-app',
      kind: 'github-app',
      clientId: 'Iv1.y',
      file: '/k/second',
      owner: 'ops',
      rotatesOn: 'on-departure',
      production: false,
    };
    expect(problemsOf(() => convert(tree(), { service: service({ deploy: { credentials: [entry] } }) }))).toEqual([
      'service.yaml:deploy.credentials.second-app: a github-app registry entry: its clientId has no home in a WP6a binding (asked)',
    ]);
  });

  it('notes an absent deploy.mode and keeps it absent (legacy reads cloud; asked)', () => {
    const r = convert(tree(), { service: service({ deploy: { clientWork: false } }) });
    expect((r.tree.factory['x-asf'] as Obj).deployment).not.toHaveProperty('mode');
    expect(r.notes.join()).toMatch(/deploy\.mode is absent: legacy reads it as cloud/);
    const local = convert(tree(), { service: service({ deploy: { mode: 'local' } }) });
    expect(local.notes.join()).not.toMatch(/deploy\.mode is absent/);
  });

  it('writes no host hooks block for hooks without listen, and refuses a hook kind with no signature scheme', () => {
    const t = tree((d) => {
      spec(d).lanes = { ...(spec(d).lanes as Obj), loud: { triggers: ['alert'], agent: 'security:log-triage' } };
    });
    const cred = {
      name: 'a-secret',
      kind: 'hook-secret',
      file: '/k/a',
      owner: 'ops',
      rotatesOn: 'on-departure',
      production: false,
    };
    const src = { name: 'a', kind: 'alert', secret: 'a-secret', app: 'my-app', lane: 'loud' };
    const r = convert(t, { service: service({ deploy: { hooks: { sources: [src] }, credentials: [cred] } }) });
    expect(r.host).not.toHaveProperty('hooks');
    const odd = { ...src, kind: 'pager' };
    expect(
      problemsOf(() =>
        convert(t, { service: service({ deploy: { hooks: { sources: [odd] }, credentials: [cred] } }) }),
      ),
    ).toContain('service.yaml:deploy.hooks.sources.a.kind: no signature scheme for kind pager');
  });

  it('writes a null proxy or sandbox as absent in host.yaml', () => {
    const r = convert(tree(), { service: service({ deploy: { sandbox: null, proxy: null } }) });
    expect(r.host).not.toHaveProperty('proxy');
    expect(r.host).not.toHaveProperty('sandbox');
  });

  it('refuses two legacy secrets that derive the same binding name', () => {
    const t = tree((d) => {
      pspec(d).apps = { 'my-app': { triggers: ['request'], credentials: ['npm'] } };
    });
    const credentials = [
      { name: 'npm', file: '/k/a', owner: 'o', rotatesOn: 'on-departure', production: false, host: 'h.example' },
      {
        name: 'npm-token',
        kind: 'slack-bot-token',
        file: '/k/b',
        owner: 'o',
        rotatesOn: 'on-departure',
        production: false,
      },
      {
        name: 'e2b-api-key',
        kind: 'slack-app-token',
        file: '/k/c',
        owner: 'o',
        rotatesOn: 'on-departure',
        production: false,
      },
    ];
    const sandbox = {
      adapter: 'e2b',
      e2bUrl: 'http://10.0.0.5:3000',
      apiKeyPath: '/k/e2b',
      templateId: 't',
      templateDigest: 'd',
      maxConcurrent: 1,
      mirrors: [],
    };
    expect(problemsOf(() => convert(t, { service: service({ deploy: { credentials, sandbox } }) }))).toEqual([
      'host.yaml:secrets.NPM_TOKEN: two legacy secrets derive the same binding name; rename one',
      'host.yaml:secrets.E2B_API_KEY: two legacy secrets derive the same binding name; rename one',
    ]);
  });

  it('both E2B URLs go to host.yaml and neither stays in the runner', () => {
    const urls = { e2bUrl: 'http://10.0.0.5:3000', envdUrl: 'http://10.0.0.5:3002' };
    const code = { adapter: 'e2b', templateId: 'tpl', templateDigest: 'b1', maxConcurrent: 1, mirrors: [] };
    const r = convert(tree(), { service: service({ deploy: { sandbox: { ...code, ...urls }, proxy: null } }) });
    expect(r.host.sandbox).toEqual(urls);
    expect(((r.tree.runners.sandbox as Obj)['x-asf'] as Obj).sandbox).toEqual(code);
  });

  it('the runner names the local VM in local mode and the E2B template in cloud mode', () => {
    const img = (deploy: Obj) => {
      const runner = convert(tree(), { service: service({ deploy }) }).tree.runners.sandbox as Obj;
      return ((runner.platform as Obj).linux as Obj).dockerImage;
    };
    expect(img({ mode: 'local', clientWork: false })).toBe(LOCAL_VM_IMAGE);
    const sandbox = {
      adapter: 'e2b',
      e2bUrl: 'http://10.0.0.5:3000',
      templateId: 'tpl',
      templateDigest: 'b1',
      maxConcurrent: 1,
      mirrors: [],
    };
    expect(img({ sandbox, proxy: null })).toBe('tpl@b1');
  });

  it('seeds trust.* from the values the host has now (§11.1 step 4)', () => {
    const deploy = {
      image: { repository: 'registry.example.com/asf/service', digest: `sha256:${'e'.repeat(64)}` },
      pages: { ours: { url: 'https://a.example/x' }, client: { url: 'https://a.example/y' } },
    };
    expect(convert(tree(), { service: service({ deploy }) }).host.trust).toEqual({
      pageOrigins: ['https://a.example'],
      imageRepositories: ['registry.example.com/asf/service'],
    });
  });

  it('classifies setup state keys (§7.1 row 39)', () => {
    const r = convert(tree(), { service: service(), setupState: { 'daily-run-cap': '5', 'app-id': '1' } });
    expect(r.setupState).toEqual([
      { key: 'app-id', becomes: 'binding', destination: 'kept: a binding answer' },
      { key: 'daily-run-cap', becomes: 'code', destination: 'x-asf.operations.dailyRunCap' },
    ]);
  });
});

describe('convertLegacy: other .factory files', () => {
  it('moves local skills verbatim and onboarding reports to x-asf/onboarding; drops lock v1', () => {
    const t = {
      ...tree(),
      files: {
        'skills/style/SKILL.md': 'style text\n',
        'onboarding/my-app/onboarding-report.md': 'report\n',
        'factory.lock': 'lockVersion: 1\n',
      },
    };
    const r = convert(t);
    expect(r.tree.files).toEqual({
      'skills/style/SKILL.md': 'style text\n',
      'x-asf/onboarding/my-app/report.md': 'report\n',
    });
    expect(r.removed).toEqual([
      'factory.lock',
      'factory.yaml',
      'models.yaml',
      'onboarding/my-app/onboarding-report.md',
      'policies/local.yaml',
    ]);
  });

  it('refuses a local skill with a pack prefix and a file with no OFS place', () => {
    const t = { ...tree(), files: { 'skills/core-extra/SKILL.md': 'x', 'agents/mine.md': 'y' } };
    expect(problemsOf(() => convert(t))).toEqual([
      '.factory/skills/core-extra/SKILL.md: reserved-skill-prefix: a local skill may not start with core-',
      '.factory/agents/mine.md: a file the OFS tree has no place for',
    ]);
  });
});

describe('convertLegacy: purity', () => {
  it('does not change its input and gives the same output twice', () => {
    const t = deepFreeze(tree());
    const h = deepFreeze({ service: service({ deploy: { mode: 'local', clientWork: false } }) });
    expect(convert(t, h)).toEqual(convert(t, h));
  });
});

describe('secret names (§11.1 step 4)', () => {
  it('derives the binding names of the table', () => {
    expect(upperName('npm-read')).toBe('NPM_READ');
    expect(runCredentialSecretName('npm-read')).toBe('NPM_READ_TOKEN');
    expect(hookSecretName('alerts')).toBe('ALERTS_HOOK_SECRET');
    expect(serviceSecretName('slack-bot')).toBe('SLACK_BOT');
  });

  it('every fixed name is a valid binding name with a known use', () => {
    for (const { name, use } of Object.values(FIXED_SECRET_NAMES)) {
      expect(name).toMatch(SECRET_NAME_RE);
      expect(SECRET_USES).toContain(use);
    }
  });
});

describe('parity helpers (§1.4 item 2)', () => {
  it('every PARITY_IGNORED_PATHS line names its owner question; both sides load at the fake commit', () => {
    for (const ig of PARITY_IGNORED_PATHS) expect(ig.question).toMatch(/^Q\d+: /);
    expect(PARITY_COMMIT).toBe('c'.repeat(40));
  });

  it('normalises the legacy side: mcpAuthMode folded, secret paths → binding names', () => {
    const legacy = {
      githubApp: { appId: 1, clientId: 'c', privateKeyPath: '/k/app.pem' },
      apiTokenPath: '/k/cli',
      oauth: { issuer: 'https://x.example', clientId: 'c2' },
      spikeS3: { mcpAuthMode: 'proxy' },
      deploy: {
        modelKey: { file: '/k/m', secretRef: 'r' },
        credentials: [
          { name: 'npm-read', file: '/k/n' },
          { name: 'hs', kind: 'hook-secret', file: '/k/h' },
          { name: 'slack-bot', kind: 'slack-bot-token', file: '/k/s' },
        ],
        hooks: { sources: [{ name: 'alerts', secret: 'hs' }] },
      },
    };
    expect(normaliseLegacyServiceConfig(legacy)).toEqual({
      githubApp: { appId: 1, clientId: 'c', privateKeyPath: 'GITHUB_APP_PRIVATE_KEY' },
      apiTokenPath: 'ASF_DOOR_CLI_TOKEN',
      oauth: { issuer: 'https://x.example', clientId: 'c2', mode: 'proxy' },
      deploy: {
        modelKey: { file: 'ANTHROPIC_API_KEY', secretRef: 'r' },
        credentials: [
          { name: 'npm-read', file: 'NPM_READ_TOKEN' },
          { name: 'hs', kind: 'hook-secret', file: 'ALERTS_HOOK_SECRET' },
          { name: 'slack-bot', kind: 'slack-bot-token', file: 'SLACK_BOT' },
        ],
        hooks: { sources: [{ name: 'alerts', secret: 'ALERTS_HOOK_SECRET' }] },
      },
    });
    expect(legacy.apiTokenPath).toBe('/k/cli');
    expect(foldMcpAuthMode({ spikeS3: { mcpAuthMode: 'direct', settingsMayLoadMidRun: true } })).toEqual({
      spikeS3: { settingsMayLoadMidRun: true },
    });
  });

  it('parityDiff names the differing paths, never the values', () => {
    const a = { x: 1, y: { z: [1, 2] }, k: 'secret-a' };
    const b = { x: 1, y: { z: [1, 3] }, k: 'secret-b', extra: true };
    expect(parityDiff(a, b)).toEqual(['extra', 'k', 'y.z.1']);
  });

  it('normaliseForParity keeps secret file paths and gives a hook source its binding name, on either side', () => {
    const c = {
      githubApp: { privateKeyPath: '/k/app.pem' },
      deploy: { hooks: { sources: [{ name: 'alerts', secret: 'hs' }] }, modelKey: { file: '/k/m', secretRef: 'm' } },
    };
    const n = normaliseForParity(c) as typeof c;
    expect(n.githubApp.privateKeyPath).toBe('/k/app.pem');
    expect(n.deploy.modelKey.file).toBe('/k/m');
    expect(n.deploy.hooks.sources[0]?.secret).toBe('ALERTS_HOOK_SECRET');
    expect(c.deploy.hooks.sources[0]?.secret).toBe('hs');
  });

  it('applyParityIgnores drops listed fields of matching elements and regroups only matching elements', () => {
    const svc = (e: unknown) => (e as Obj).kind !== 'run';
    const ignores: ParityIgnore[] = [
      { path: 'c', kind: 'fields', what: 'svc', fields: ['name'], where: svc, question: 'Q0: test' },
      { path: 'c', kind: 'order', by: 'file', where: svc, question: 'Q0: test' },
    ];
    const v = {
      c: [
        { kind: 'hook-secret', name: 'x', file: 'Z' },
        { kind: 'run', name: 'r2', file: 'R2' },
        { kind: 'oauth-app', name: 'y', file: 'A', clientId: 'c' },
        { kind: 'run', name: 'r1', file: 'R1' },
      ],
    };
    expect(applyParityIgnores(v, 'any', ignores)).toEqual({
      c: [
        { kind: 'run', name: 'r2', file: 'R2' },
        { kind: 'run', name: 'r1', file: 'R1' },
        { kind: 'oauth-app', file: 'A', clientId: 'c' },
        { kind: 'hook-secret', file: 'Z' },
      ],
    });
  });

  it('PARITY_IGNORED_PATHS sets aside only the registry facts with no home: file, kind and clientId are compared', () => {
    const lines = PARITY_IGNORED_PATHS.filter((l) => l.path === 'service.deploy.credentials');
    expect(lines.flatMap((l) => (l.kind === 'fields' ? l.fields : []))).toEqual([
      'name',
      'owner',
      'rotatesOn',
      'production',
    ]);
    expect(PARITY_IGNORED_PATHS.some((l) => l.kind === 'elements' || l.path.includes('secretRef'))).toBe(false);
  });

  it('applyParityIgnores removes a value, sorts an array, or drops matching elements, per entry', () => {
    const ignores: ParityIgnore[] = [
      { path: 'a.*.secretRef', kind: 'value', question: 'Q0: test' },
      { path: 'list', kind: 'order', by: 'name', entries: ['one'], question: 'Q0: test' },
      { path: 'creds', kind: 'elements', what: 'kind b', where: (e) => (e as Obj).kind === 'b', question: 'Q0: test' },
    ];
    const v = {
      a: { k: { file: 'F', secretRef: 'r' } },
      list: [{ name: 'z' }, { name: 'a' }],
      creds: [{ kind: 'a' }, { kind: 'b' }],
    };
    expect(applyParityIgnores(v, 'one', ignores)).toEqual({
      a: { k: { file: 'F' } },
      list: [{ name: 'a' }, { name: 'z' }],
      creds: [{ kind: 'a' }],
    });
    expect((applyParityIgnores(v, 'two', ignores) as typeof v).list).toEqual(v.list);
    expect(v.a.k.secretRef).toBe('r');
  });
});
