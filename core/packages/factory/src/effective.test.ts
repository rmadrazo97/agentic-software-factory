// plan-ofs WP2b, layer A5: `fromOfs` against the §5.9 reconstruction table, one test per row (named
// by the row), then the code half of the service config and the alert sources in force (ported from
// S/effective-alert.test.ts). Absent stays absent (X-1).
import type { EffectiveConfig, HooksConfig, LockedPack } from '@asf/api';
import { describe, expect, it } from 'vitest';
import {
  codeSettingsFromOfs,
  EffectiveConfigError,
  effectiveAlertSources,
  fromOfs,
  hookSourceOf,
  isLogWatchSource,
} from './effective.js';
import {
  appOf,
  COMMIT,
  CONTROL,
  codes,
  configOf,
  edited,
  load,
  PACK_GIT,
  policy,
  run,
  skillMd,
  type TreeSpec,
  wd,
  xa,
} from './testing/tree.js';

type Obj = Record<string, unknown>;
const all = (...edits: ((s: TreeSpec) => void)[]) =>
  edited((s) => {
    for (const e of edits) e(s);
  });
const automation = (provider: string, event: string, stage: string, lane: string, extra: Obj = {}): Obj => ({
  triggers: [{ provider, event, ...(extra.trigger as Obj | undefined) }],
  stage,
  'x-asf': { lane, ...(extra.xasf as Obj | undefined) },
  ...(extra.enabled === false ? { enabled: false } : {}),
});
const schedule = (name: string, cron: string, enabled = true) =>
  automation('schedule', 'cron_fired', 'scan-scanner', 'scan', {
    trigger: { schedule: { name, cron } },
    xasf: { maxOpenPRs: 1 },
    enabled,
  });
const alertLane = (webhooks: string[], stage = 'scan-scanner') =>
  automation('webhook', 'received', stage, 'scan', {
    trigger: { filter: { webhooks } },
    ...(webhooks.length ? {} : { enabled: false }),
  });
const locked = <A extends 'core' | 'security'>(alias: A): LockedPack<A> =>
  ({
    alias,
    git: PACK_GIT,
    ref: 'v0.9.0',
    commit: 'a'.repeat(40),
    contentHash: `sha256:${'b'.repeat(64)}`,
    path: `packs/${alias}`,
  }) as LockedPack<A>;

describe('§5.9: fromOfs, row by row', () => {
  it('policy.name is the literal local', () => {
    expect(configOf(run(edited(() => {}))).policy.name).toBe('local');
  });

  it('lane is the literal request lane with the development automation maxOpenPRs', () => {
    expect(configOf(run(edited(() => {}))).lane).toEqual({
      name: 'development',
      triggers: ['request'],
      agent: 'core:implementer',
      intake: 'core:triage',
      maxOpenPRs: 3,
      sandbox: { isolation: 'vm', egress: 'package-mirrors', allowHosts: [] },
    });
  });

  it('lane.agentTools comes from the pack resolution, kept to the registered tools', () => {
    const c = configOf(
      run(
        edited(() => {}),
        { pack: null, agentTools: ['raise', 'shell', 'raise'] },
      ),
    );
    expect(c.lane.agentTools).toEqual(['raise']);
  });

  it('attended is the session automation maxOpenPRs; null without one', () => {
    expect(configOf(run(edited(() => {}))).attended).toBeNull();
    const s = all((t) => {
      t.automations.session = automation('asf', 'session_started', 'session', 'session', { xasf: { maxOpenPRs: 2 } });
    });
    const c = configOf(run(s));
    expect(c.attended).toEqual({ maxOpenPRs: 2 });
    // The maxOpenPRs fallback ceiling is the larger of the request and session lanes.
    expect(
      configOf(
        run(
          all((t) => {
            t.automations.session = automation('asf', 'session_started', 'session', 'session', {
              xasf: { maxOpenPRs: 7 },
            });
          }),
        ),
      ).policy.ceilings.maxOpenPRs,
    ).toBe(7);
  });

  it('scanLanes: every scan automation (a disabled one too), agent from its stage worker agentRef', () => {
    const c = configOf(
      run(
        all((s) => {
          s.automations['nightly-deps'] = schedule('nightly-deps', '0 3 * * *');
          s.automations['weekly-off'] = schedule('weekly-off', '0 0 1 1 *', false);
          s.automations.alerts = alertLane([]);
          s.automations.curate = automation('schedule', 'cron_fired', 'context-review', 'scan', {
            trigger: { schedule: { name: 'curate', cron: '0 4 * * *' } },
          });
        }),
      ),
    );
    expect(c.scanLanes).toEqual({
      'nightly-deps': { trigger: 'schedule', agent: 'security:scanner' },
      'weekly-off': { trigger: 'schedule', agent: 'security:scanner' },
      alerts: { trigger: 'alert', agent: 'security:scanner' },
      curate: { trigger: 'schedule', agent: 'core:context-review' },
    });
  });

  it('scanLanes is absent with no scan automation (X-1)', () => {
    expect(configOf(run(edited(() => {})))).not.toHaveProperty('scanLanes');
  });

  it('apps.<app>.repo: the control repo when the repository is it (any case), else its GitHub repo', () => {
    const c = configOf(
      run(
        all((s) => {
          ((s.factory.repositories as Obj[])[0] as Obj).owner = 'ACME';
        }),
      ),
    );
    expect(c.apps.console?.repo).toEqual(CONTROL);
    expect(c.apps.web?.repo).toEqual({ owner: 'acme', name: 'web' });
  });

  it('apps.<app>: path (no trailing /), maxParallelRuns, toolchains and tracker verbatim; absent stays absent', () => {
    const c = configOf(
      run(
        all((s) => {
          Object.assign(appOf(s, 'web'), {
            path: 'apps/web/',
            maxParallelRuns: 2,
            toolchains: { node: 24 },
            tracker: 'issues',
          });
        }),
      ),
    );
    expect(c.apps.web).toEqual({
      repo: { owner: 'acme', name: 'web' },
      triggers: ['request'],
      path: 'apps/web',
      maxParallelRuns: 2,
      toolchains: { node: 24 },
      tracker: 'issues',
    });
    expect(c.apps.console).toEqual({ repo: CONTROL, triggers: ['request'], maxParallelRuns: 1 });
  });

  it('apps.<app> gate fields reach policy.apps: triggers, readers, credentials, reviews optional', () => {
    const c = configOf(
      run(
        all((s) => {
          Object.assign(appOf(s, 'web'), {
            triggers: ['request', 'schedule', 'alert'],
            readers: ['console'],
            credentials: ['npm-read'],
            reviews: 'optional',
          });
          appOf(s, 'console').reviews = 'required';
        }),
      ),
    );
    expect(c.policy.apps).toEqual({
      console: { triggers: ['request'] },
      web: {
        triggers: ['request', 'schedule', 'alert'],
        credentials: ['npm-read'],
        reviews: 'optional',
        readers: ['console'],
      },
    });
    expect(c.apps.web?.triggers).toEqual(['request', 'schedule', 'alert']);
  });

  it('apps.<app>.untested (onboarding level 1) reaches policy.apps; an unmarked app has none', () => {
    const c = configOf(
      run(
        all((s) => {
          Object.assign(appOf(s, 'web'), { triggers: ['request'], reviews: 'optional', untested: true });
        }),
      ),
    );
    expect(c.policy.apps.web).toEqual({ triggers: ['request'], reviews: 'optional', untested: true });
    expect(c.policy.apps.console).not.toHaveProperty('untested');
  });

  it('apps.*.skills[]: core:verify is a pack skill; a local one has the .factory/skills path and its body', () => {
    const c = configOf(
      run(
        all((s) => {
          xa(s).skills = ['core:verify'];
          appOf(s, 'web').skills = ['style'];
          s.files['skills/style/SKILL.md'] = skillMd('style', 'Use tabs.');
        }),
      ),
    );
    expect(c.skills).toEqual(['core:verify']);
    expect(c.apps.web?.skills).toEqual([
      { ref: 'core:verify', source: 'pack', alias: 'core', name: 'verify' },
      { ref: 'style', source: 'local', path: '.factory/skills/style/SKILL.md', body: 'Use tabs.\n' },
    ]);
    expect(c.apps.console?.skills).toEqual([{ ref: 'core:verify', source: 'pack', alias: 'core', name: 'verify' }]);
  });

  it('chat is present iff the slack integration x-asf has the key history', () => {
    const slack = (x?: Obj) => (s: TreeSpec) => {
      s.factory.integrations = [{ type: 'slack', ...(x ? { 'x-asf': x } : {}) }];
    };
    expect(configOf(run(edited(() => {})))).not.toHaveProperty('chat');
    expect(configOf(run(all(slack())))).not.toHaveProperty('chat');
    expect(configOf(run(all(slack({ history: false })))).chat).toEqual({ history: false });
    expect(configOf(run(all(slack({ history: true })))).chat).toEqual({ history: true });
  });

  it('pack and addOnPacks are the locked entries the caller resolved; absent stays absent', () => {
    expect(configOf(run(edited(() => {})))).not.toHaveProperty('addOnPacks');
    const c = configOf(
      run(
        edited(() => {}),
        { pack: locked('core'), security: locked('security') },
      ),
    );
    expect(c.pack).toEqual(locked('core'));
    expect(c.addOnPacks).toEqual({ security: locked('security') });
  });

  it('runner: workerDefaults harness and limits; nextRunner: x-asf.nextRunner (replay only)', () => {
    const c = configOf(
      run(
        all(
          (s) => void Object.assign((wd(s)['x-asf'] as Obj).limits as Obj, { maxBudgetUsd: 3 }),
          (s) => {
            policy(s).ceilings = { maxBudgetUsd: 5 };
          },
          (s) => {
            xa(s).nextRunner = {
              harness: { type: 'claude-code', version: '2.2.0' },
              model: 'tier/standard',
              limits: { maxTurns: 100, timeoutMinutes: 90 },
            };
          },
        ),
      ),
    );
    expect(c.runner).toEqual({
      harness: { type: 'claude-code', version: '2.1.30' },
      model: 'tier/standard',
      maxTurns: 80,
      timeoutMinutes: 60,
      limits: { maxBudgetUsd: 3 },
    });
    expect(c.nextRunner).toEqual({
      harness: { type: 'claude-code', version: '2.2.0' },
      model: 'tier/standard',
      maxTurns: 100,
      timeoutMinutes: 90,
    });
    // An unset ceiling falls back to the larger setting over both runners.
    expect(c.policy.ceilings).toMatchObject({ maxTurns: 100, timeoutMinutes: 90, maxBudgetUsd: 5 });
  });

  it('the autopilot preset expands into the policy before the combine, with its notes', () => {
    const c = configOf(
      run(
        all((s) => {
          policy(s).autopilot = true;
        }),
      ),
    );
    expect(c.policy.autopilot?.expanded.length).toBeGreaterThan(0);
    expect(c.policy.reviewAgent).toBeDefined();
  });

  it('fromOfs throws only when called on a tree A4 refused (a bug, never input)', () => {
    const { tree } = load(all((s) => void delete s.automations.development));
    expect(() => fromOfs(tree, { commit: COMMIT, controlRepo: CONTROL, packs: { pack: null } })).toThrow(
      EffectiveConfigError,
    );
  });
});

describe('§5.9: every value fromOfs needs is a refusal in A4, never a throw (one row per need)', () => {
  const limits = (s: TreeSpec) => (wd(s)['x-asf'] as Obj).limits as Obj;
  const next = (s: TreeSpec, n: Obj) => {
    xa(s).nextRunner = { harness: { type: 'claude-code', version: '2.2.0' }, model: 'tier/standard', ...n };
  };
  it.each([
    ['the development automation', (s: TreeSpec) => void delete s.automations.development, ['required-in-v0.1']],
    [
      'the development automation x-asf.maxOpenPRs',
      (s: TreeSpec) => void delete ((s.automations.development as Obj)['x-asf'] as Obj).maxOpenPRs,
      ['required-in-v0.1'],
    ],
    ['workerDefaults x-asf.limits.maxTurns', (s: TreeSpec) => void delete limits(s).maxTurns, ['required-in-v0.1']],
    [
      'workerDefaults x-asf.limits.timeoutMinutes',
      (s: TreeSpec) => void delete limits(s).timeoutMinutes,
      ['required-in-v0.1'],
    ],
    [
      'workerDefaults x-asf.limits (both)',
      (s: TreeSpec) => void delete (wd(s)['x-asf'] as Obj).limits,
      ['required-in-v0.1', 'required-in-v0.1'],
    ],
    ['x-asf.nextRunner limits', (s: TreeSpec) => next(s, {}), ['required-in-v0.1', 'required-in-v0.1']],
    [
      'approveMerge.maxLines',
      (s: TreeSpec) => {
        policy(s).mergeTiers = { approveMerge: {} };
      },
      ['required-in-v0.1'],
    ],
    [
      'autoMerge.paths',
      (s: TreeSpec) => {
        policy(s).mergeTiers = { autoMerge: { maxLines: 10 } };
      },
      ['required-in-v0.1'],
    ],
    [
      'autoMerge.maxLines',
      (s: TreeSpec) => {
        policy(s).mergeTiers = { autoMerge: { paths: ['docs/**'] } };
      },
      ['required-in-v0.1'],
    ],
    ['x-asf.models', (s: TreeSpec) => void delete xa(s).models, ['guardrail.model-unmapped']],
    [
      'workerDefaults.harness.auth (the plan)',
      (s: TreeSpec) => void delete (wd(s).harness as Obj).auth,
      ['guardrail.model-auth'],
    ],
  ])('%s', (_, edit, want) => {
    let r: ReturnType<typeof run> | undefined;
    expect(() => {
      r = run(all(edit));
    }).not.toThrow();
    expect(r ? codes(r) : null).toEqual(want);
  });

  it('the harness version (both runners) is required by the x-asf schemas (A1), before A4', () => {
    expect(() => load(all((s) => void delete ((wd(s).harness as Obj)['x-asf'] as Obj).version))).toThrow(
      /required property 'version'/,
    );
  });

  it('the gate of each app is always there: one per listed app name (duplicates are refused, see guardrails)', () => {
    const c = configOf(run(edited(() => {})));
    expect(Object.keys(c.policy.apps).sort()).toEqual(Object.keys(c.apps).sort());
  });
});

describe('§5.9: the code half of the service config', () => {
  it('nothing set: nothing (X-1)', () => {
    expect(codeSettingsFromOfs(load(edited(() => {})).view)).toEqual({});
  });

  it('DeployConfig.schedules: {<automation name>: cron} for every enabled schedule automation', () => {
    const { view } = load(
      all((s) => {
        s.automations['nightly-deps'] = schedule('nightly-deps', '0 3 * * *');
        s.automations['weekly-off'] = schedule('weekly-off', '0 0 1 1 *', false);
      }),
    );
    expect(codeSettingsFromOfs(view).schedules).toEqual({ 'nightly-deps': '0 3 * * *' });
  });

  it('DeployConfig.ask is {} iff an enabled asf/question_asked automation exists, false when one exists disabled (WP2c)', () => {
    const ask = (enabled: boolean) => (s: TreeSpec) => {
      s.automations.ask = automation('asf', 'question_asked', 'ask', 'ask', { enabled });
    };
    expect(codeSettingsFromOfs(load(all(ask(true))).view).ask).toEqual({});
    expect(codeSettingsFromOfs(load(all(ask(false))).view).ask).toBe(false);
    expect(codeSettingsFromOfs(load(all()).view)).not.toHaveProperty('ask');
  });

  it('hook sources: one per enabled webhook, its x-asf verbatim, token auth kept, a signature read as hmac', () => {
    const { view } = load(
      all((s) => {
        s.webhooks['shop-logs'] = {
          authMode: 'token',
          secretName: 'SHOP_LOGS_TOKEN',
          'x-asf': { kind: 'alert', app: 'web', lane: 'log-watch', caps: { perRuleHour: 1, perHour: 2, perDay: 3 } },
        };
        s.webhooks.gh = {
          authMode: 'signature',
          signatureScheme: 'github-hmac-sha256',
          secretName: 'GH_HOOK_SECRET',
          'x-asf': { kind: 'github', replayRetentionHours: 72 },
        };
        s.webhooks.off = { authMode: 'token', secretName: 'OFF_TOKEN', enabled: false, 'x-asf': { kind: 'alert' } };
      }),
    );
    expect(codeSettingsFromOfs(view).hookSources).toEqual([
      { name: 'gh', kind: 'github', secret: 'GH_HOOK_SECRET', replayRetentionHours: 72 },
      {
        name: 'shop-logs',
        kind: 'alert',
        secret: 'SHOP_LOGS_TOKEN',
        auth: 'token',
        app: 'web',
        lane: 'log-watch',
        caps: { perRuleHour: 1, perHour: 2, perDay: 3 },
      },
    ]);
  });

  it('the door, deployment, operations, runner sandbox and harness digests are carried verbatim', () => {
    const door = {
      kind: 'slack',
      workspace: 'T0123ABCD',
      install: { oauthClient: 'slack-oauth', botToken: 'slack-bot', appToken: 'slack-app' },
    };
    const { view } = load(
      all((s) => {
        s.factory.integrations = [{ type: 'slack', 'x-asf': { door } }];
        xa(s).deployment = { mode: 'local', clientWork: false };
        xa(s).operations = { paused: false, dailyRunCap: 10 };
        ((wd(s).harness as Obj)['x-asf'] as Obj).digests = { '2.1.30': `sha256:${'c'.repeat(64)}` };
      }),
    );
    const settings = codeSettingsFromOfs(view);
    expect(settings).toMatchObject({
      deployment: { mode: 'local', clientWork: false },
      operations: { paused: false, dailyRunCap: 10 },
      harnessDigests: { '2.1.30': `sha256:${'c'.repeat(64)}` },
    });
    expect(settings.chat).toEqual(door);
    expect(settings).not.toHaveProperty('sandbox');
  });
});

describe('§6.6: hookSourceOf follows the auth table', () => {
  it('a webhook A4 refuses is never mapped (a token github source does not become auth: token)', () => {
    const { view } = load(edited(() => {}));
    const h = {
      name: 'gh',
      doc: view.factory,
      enabled: true,
      authMode: 'token',
      secretName: 'S',
      xasf: { kind: 'github' },
    };
    expect(() => hookSourceOf(h)).toThrow(EffectiveConfigError);
    expect(hookSourceOf({ ...h, xasf: { kind: 'alert' } })).toEqual({
      name: 'gh',
      kind: 'alert',
      secret: 'S',
      auth: 'token',
    });
  });
});

// ---- ported from S/effective-alert.test.ts (inv-92) ----

const config = (shop: string[], fromApps?: string[]): Pick<EffectiveConfig, 'apps' | 'policy'> =>
  ({
    apps: { shop: { repo: { owner: 'o', name: 'shop' }, ...(fromApps ? { triggers: fromApps } : {}) } },
    policy: { apps: { shop: { triggers: shop } } },
  }) as unknown as Pick<EffectiveConfig, 'apps' | 'policy'>;

const logs = { name: 'shop-logs', kind: 'alert', auth: 'token', secret: 's', app: 'shop', lane: 'log-watch' } as const;
const hooks = (...sources: HooksConfig['sources']): HooksConfig => ({
  listen: { host: '127.0.0.1', port: 1 },
  sources,
});

describe('effectiveAlertSources (inv-92)', () => {
  it('a source naming an app with `alert` merged is in force, with the default caps', () => {
    expect(effectiveAlertSources(config(['request', 'alert']), hooks({ ...logs }))).toEqual([
      {
        source: 'shop-logs',
        app: 'shop',
        lane: 'log-watch',
        auth: 'token',
        caps: { perRuleHour: 2, perHour: 6, perDay: 24 },
        logWatch: true,
      },
    ]);
  });

  it('the copied app triggers win over the policy, as the run-time gate reads them', () => {
    expect(effectiveAlertSources(config(['request', 'alert'], ['request']), hooks({ ...logs }))).toEqual([]);
    expect(effectiveAlertSources(config(['request'], ['alert']), hooks({ ...logs }))).toHaveLength(1);
  });

  it.each([
    ['no hooks', config(['alert']), undefined],
    ['no source', config(['alert']), hooks()],
    ['no `alert` in the triggers', config(['request']), hooks({ ...logs })],
    ['another app', config(['alert']), hooks({ ...logs, app: 'billing' })],
    ['a github source', config(['alert']), hooks({ ...logs, kind: 'github' })],
    ['no lane', config(['alert']), hooks({ ...logs, lane: undefined })],
    ['an app named __proto__', config(['alert']), hooks({ ...logs, app: '__proto__' })],
  ])('%s: nothing in force', (_n, c, h) => {
    expect(effectiveAlertSources(c, h)).toEqual([]);
  });

  it('a lowered cap is kept; log watch is exactly the six fields', () => {
    const [s] = effectiveAlertSources(config(['alert']), hooks({ ...logs, caps: { perDay: 5 } as never }));
    expect(s?.caps).toEqual({ perRuleHour: 2, perHour: 6, perDay: 5 });
    expect(isLogWatchSource({ auth: 'hmac' })).toBe(false);
    expect(isLogWatchSource({ fields: { alert_id: { kind: 'id', required: true } } })).toBe(false);
  });

  it('S9 (code half): webhook + automation + App alert trigger put a source in force from code alone', () => {
    const spec = all((s) => {
      appOf(s, 'web').triggers = ['request', 'alert'];
      s.webhooks['shop-logs'] = {
        authMode: 'token',
        secretName: 'SHOP_LOGS_TOKEN',
        'x-asf': { kind: 'alert', app: 'web', lane: 'alerts' },
      };
      s.automations.alerts = alertLane(['shop-logs']);
    });
    const c = configOf(run(spec));
    const sources = codeSettingsFromOfs(load(spec).view).hookSources ?? [];
    expect(effectiveAlertSources(c, { sources }).map((x) => x.source)).toEqual(['shop-logs']);
    // Without `alert` in the App's triggers, nothing is in force.
    const off = configOf(
      run(
        all((s) => {
          s.webhooks['shop-logs'] = {
            authMode: 'token',
            secretName: 'T',
            'x-asf': { kind: 'alert', app: 'web', lane: 'alerts' },
          };
        }),
      ),
    );
    expect(effectiveAlertSources(off, { sources })).toEqual([]);
  });
});
