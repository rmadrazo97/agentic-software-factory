// plan-ofs WP2b, layer A4: the guardrails over OFS trees, named by the §10 rows they prove.
// S5 (ceilings checked, never clamped: a fixture per ceiling), S6 (an unset grant grants nothing),
// S14 (one governance source), S15 (agent-reviewed needs the review agent), S27 (the code-only
// cross-field rules of the service config). Ported in meaning from the legacy guardrail tests
// (S/layers.test.ts, S/autonomy.test.ts, S/secret-fixtures.test.ts, S/ci-runners.test.ts,
// S/decision-doors.test.ts); the sandbox rows are in sandbox.test.ts.
import { SCHEDULES_MAX } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { checkXAsf } from './schemas.js';
import { appOf, codes, configOf, edited, policy, run, type TreeSpec, wd, xa } from './testing/tree.js';

type Obj = Record<string, unknown>;
const ceilings = (c: Obj) => (s: TreeSpec) => {
  policy(s).ceilings = { ...(policy(s).ceilings as Obj | undefined), ...c };
};
const limits = (l: Obj) => (s: TreeSpec) => {
  Object.assign((wd(s)['x-asf'] as Obj).limits as Obj, l);
};
const all = (...edits: ((s: TreeSpec) => void)[]) =>
  edited((s) => {
    for (const e of edits) e(s);
  });
const scan = (name: string, cron: string, enabled = true): Obj => ({
  ...(enabled ? {} : { enabled: false }),
  triggers: [{ provider: 'schedule', event: 'cron_fired', schedule: { name, cron } }],
  stage: 'scan-scanner',
  'x-asf': { lane: 'scan', maxOpenPRs: 1 },
});
const webhook = (caps: Obj): Obj => ({
  authMode: 'signature',
  signatureScheme: 'asf-alert-hmac-sha256',
  secretName: 'ALERT_SIGNING_KEY',
  'x-asf': { kind: 'alert', app: 'web', lane: 'alerts', caps },
});

describe('the base tree', () => {
  it('passes every guardrail', () => {
    expect(codes(run(edited(() => {})))).toEqual([]);
  });
});

describe('S5: ceilings are checked, never clamped (one fixture per ceiling)', () => {
  it.each([
    ['ceilings.models', ceilings({ models: ['tier/other'] }), 'guardrail.ceiling-models'],
    ['ceilings.maxTurns', ceilings({ maxTurns: 79 }), 'guardrail.ceiling-max-turns'],
    ['ceilings.timeoutMinutes', ceilings({ timeoutMinutes: 59 }), 'guardrail.ceiling-timeout'],
    [
      'ceilings.maxBudgetUsd',
      (s: TreeSpec) => {
        ceilings({ maxBudgetUsd: 1 })(s);
        limits({ maxBudgetUsd: 2 })(s);
      },
      'guardrail.ceiling-budget',
    ],
    ['ceilings.maxOpenPRs', ceilings({ maxOpenPRs: 2 }), 'guardrail.ceiling-max-open-prs'],
    [
      'ceilings.isolation',
      (s: TreeSpec) => {
        (s.runners.sandbox?.['x-asf'] as Obj).isolation = 'gvisor';
      },
      'guardrail.ceiling-isolation',
    ],
    ['ceilings.egress', ceilings({ egress: 'none' }), 'guardrail.ceiling-egress'],
    [
      'ceilings.allowHosts',
      (s: TreeSpec) => {
        s.factory.networkPolicy = { allowedHosts: ['registry.example.com'] };
      },
      'guardrail.ceiling-allow-hosts',
    ],
    [
      'ceilings.alerts',
      (s: TreeSpec) => {
        ceilings({ alerts: { perHour: 3 } })(s);
        s.webhooks.alerts = webhook({ perRuleHour: 2, perHour: 4, perDay: 24 });
      },
      'guardrail.alert-caps',
    ],
  ])('%s: a setting above it is refused, not lowered', (_, edit, code) => {
    const r = run(all(edit));
    expect(codes(r)).toEqual([code]);
    expect(r.ok ? null : r.problems[0]?.line).toBeGreaterThan(0);
  });

  it('a setting at its ceiling is accepted unchanged', () => {
    const c = configOf(run(all(ceilings({ maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3 }))));
    expect([c.runner.maxTurns, c.runner.timeoutMinutes, c.lane.maxOpenPRs]).toEqual([80, 60, 3]);
    expect(c.policy.ceilings).toMatchObject({ maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3 });
  });

  it('every automation maxOpenPRs is held to ceilings.maxOpenPRs (a scan lane too)', () => {
    const r = run(
      all(ceilings({ maxOpenPRs: 3 }), (s) => {
        s.automations['nightly-deps'] = {
          ...scan('nightly-deps', '0 3 * * *'),
          'x-asf': { lane: 'scan', maxOpenPRs: 4 },
        };
      }),
    );
    expect(r.ok ? null : r.problems.map((p) => [p.code, p.file])).toEqual([
      ['guardrail.ceiling-max-open-prs', 'automations/nightly-deps/automation.md'],
    ]);
  });

  it('alert caps: each at most its HOOK_ALERT_CAPS default (decision 78), with or without a ceiling', () => {
    expect(
      codes(
        run(
          all((s) => {
            s.webhooks.alerts = webhook({ perRuleHour: 2, perHour: 6, perDay: 25 });
          }),
        ),
      ),
    ).toEqual(['guardrail.alert-caps']);
    expect(
      codes(
        run(
          all((s) => {
            s.webhooks.alerts = webhook({ perRuleHour: 1, perHour: 3, perDay: 10 });
          }),
        ),
      ),
    ).toEqual([]);
  });

  it('the next runner is held to the model and limit ceilings too', () => {
    const r = run(
      all(ceilings({ maxTurns: 80 }), (s) => {
        xa(s).nextRunner = {
          harness: { type: 'claude-code', version: '2.1.31' },
          model: 'tier/next',
          limits: { maxTurns: 90, timeoutMinutes: 10 },
        };
      }),
    );
    expect(codes(r).sort()).toEqual(['guardrail.ceiling-max-turns', 'guardrail.model-unmapped']);
  });
});

describe('S6: an unset grant grants nothing', () => {
  it('factory.yaml without networkPolicy is refused (network-policy-required)', () => {
    const r = run(all((s) => void delete s.factory.networkPolicy));
    expect(codes(r)).toEqual(['network-policy-required']);
    expect(r.ok ? null : r.problems[0]?.layer).toBe('resolve');
  });

  it('networkPolicy {} is no egress and no host', () => {
    expect(
      configOf(
        run(
          all((s) => {
            s.factory.networkPolicy = {};
          }),
        ),
      ).lane.sandbox,
    ).toEqual({
      isolation: 'vm',
      egress: 'none',
      allowHosts: [],
    });
  });

  it('the secrets catalogue grants nothing: no app gets a credential it does not list', () => {
    const c = configOf(
      run(
        all((s) => {
          s.factory.secrets = ['NPM_READ_TOKEN'];
          wd(s).secrets = ['NPM_READ_TOKEN'];
        }),
      ),
    );
    expect(c.policy.apps.web).toEqual({ triggers: ['request'] });
    expect(c.policy.apps.console).toEqual({ triggers: ['request'] });
  });

  it('unset ceilings.tools allows no tool; unset maxBudgetUsd is left out; unset readers and levels are none', () => {
    const c = configOf(run(edited(() => {})));
    expect(c.policy.ceilings.tools).toBeNull();
    expect(c.policy.ceilings).not.toHaveProperty('maxBudgetUsd');
    expect(c.policy).not.toHaveProperty('levels');
    expect(c.policy.apps.web).not.toHaveProperty('readers');
    expect(c.policy.apps.web).not.toHaveProperty('credentials');
    expect(c.lane).not.toHaveProperty('agentTools');
  });

  it('an app with no triggers gets only request (DEFAULT_APP_TRIGGERS); the event kinds need a person to list them', () => {
    const c = configOf(run(all((s) => void delete appOf(s, 'web').triggers)));
    expect(c.apps.web?.triggers).toEqual(['request']);
  });
});

describe('S14: one governance source', () => {
  it('x-asf.policy is the only policy: the schema refuses a second block or a policy list', () => {
    expect(
      checkXAsf('factory.x-asf.schema.json', { profile: 1, policies: ['local'] }, 'factory.yaml', 'x-asf'),
    ).not.toEqual([]);
  });

  it('secret-scan fixtures: one entry per repo (GitHub names compare case-insensitively)', () => {
    const entry = { fixtures: ['test/fixtures/**'], reason: 'test keys' };
    const r = run(
      all((s) => {
        policy(s).onboarding = {
          secretScan: { 'https://github.com/acme/web': entry, 'https://github.com/ACME/web': entry },
        };
      }),
    );
    expect(codes(r)).toEqual(['onboarding.secret-fixture']);
  });

  it('CI runners: one entry per repo (case-insensitive)', () => {
    const entry = { labels: ['asf-ci'], reason: 'our runner' };
    const r = run(
      all((s) => {
        policy(s).ciRunners = { 'https://github.com/acme/web': entry, 'https://github.com/acme/WEB': entry };
      }),
    );
    expect(codes(r)).toEqual(['ci-runners.label']);
  });

  it('standing accept rules come from the one policy, in its order', () => {
    const rule = (app: string) => ({ app, routes: ['direct'], requesters: ['owner'], expires: '2027-01-31' });
    const c = configOf(
      run(
        all((s) => {
          policy(s).autoAccept = [rule('web'), rule('console')];
        }),
      ),
    );
    expect(c.policy.autoAccept?.map((r) => r.app)).toEqual(['web', 'console']);
  });
});

describe('S15: agent-reviewed needs the review agent', () => {
  const agentReviewed = (s: TreeSpec) => {
    policy(s).mergeTiers = { autoMerge: { paths: ['docs/**'], maxLines: 40, mode: 'agent-reviewed' } };
  };

  it('refused without reviewAgent, at the mode line', () => {
    const r = run(all(agentReviewed));
    expect(codes(r)).toEqual(['guardrail.automerge-agent-reviewed']);
  });

  it('accepted with reviewAgent, or with autopilot (which switches it on)', () => {
    expect(
      codes(
        run(
          all(agentReviewed, (s) => {
            policy(s).reviewAgent = {};
          }),
        ),
      ),
    ).toEqual([]);
    expect(
      codes(
        run(
          all(agentReviewed, (s) => {
            policy(s).autopilot = true;
          }),
        ),
      ),
    ).toEqual([]);
  });
});

describe('S27: the cross-field rules of the service config that involve only code', () => {
  const deployment = (d: Obj) => (s: TreeSpec) => {
    xa(s).deployment = d;
  };
  const liveSteps = (n: number) => (s: TreeSpec) => {
    xa(s).operations = { liveSteps: n };
  };

  it('liveSteps 2 in cloud mode (or with no mode: cloud) is refused; in local mode it is accepted', () => {
    expect(codes(run(all(deployment({ mode: 'cloud' }), liveSteps(2))))).toEqual(['guardrail.live-steps-mode']);
    expect(codes(run(all(liveSteps(2))))).toEqual(['guardrail.live-steps-mode']);
    expect(codes(run(all(deployment({ mode: 'local', clientWork: false }), liveSteps(2))))).toEqual([]);
    expect(codes(run(all(liveSteps(1))))).toEqual([]);
  });

  it('local mode needs clientWork: false (true and unset are refused)', () => {
    expect(codes(run(all(deployment({ mode: 'local' }))))).toEqual(['guardrail.local-client-work']);
    expect(codes(run(all(deployment({ mode: 'local', clientWork: true }))))).toEqual(['guardrail.local-client-work']);
  });

  it.each([
    ['every 30 minutes', '*/30 * * * *'],
    ['a minute range', '0-59 3 * * *'],
    ['a descriptor', '@daily'],
    ['a month name', '0 3 * JAN *'],
  ])('a schedule firing more than once an hour, or not five cron fields, is refused: %s', (_, cron) => {
    const r = run(
      all((s) => {
        s.automations.nightly = scan('nightly', cron);
      }),
    );
    expect(codes(r)).toEqual(['guardrail.schedule-cron']);
    expect(r.ok ? null : r.problems[0]?.file).toBe('automations/nightly/automation.md');
  });

  it('a disabled schedule is not checked (it never fires); an hourly one is accepted', () => {
    expect(
      codes(
        run(
          all((s) => {
            s.automations.nightly = scan('nightly', '@daily', false);
          }),
        ),
      ),
    ).toEqual([]);
    expect(
      codes(
        run(
          all((s) => {
            s.automations.nightly = scan('nightly', '7 * * * *');
          }),
        ),
      ),
    ).toEqual([]);
  });

  it(`more than ${SCHEDULES_MAX} enabled schedules are refused; disabled ones do not count`, () => {
    const many =
      (n: number, enabled = true) =>
      (s: TreeSpec) => {
        for (let i = 0; i < n; i++) s.automations[`scan-${i}`] = scan(`scan-${i}`, `${i} 3 * * *`, enabled);
      };
    expect(codes(run(all(many(SCHEDULES_MAX + 1))))).toEqual(['guardrail.schedules-max']);
    expect(codes(run(all(many(SCHEDULES_MAX))))).toEqual([]);
    expect(
      codes(
        run(
          all(many(SCHEDULES_MAX), (s) => {
            s.automations['scan-extra'] = scan('scan-extra', '0 4 * * *', false);
          }),
        ),
      ),
    ).toEqual([]);
  });
});

describe('the app and model guardrails (ported)', () => {
  it('a policy naming an unlisted app is refused: areas, autoMerge.apps, readers', () => {
    const r = run(
      all(
        (s) => {
          policy(s).areas = [{ apps: ['ghost'], paths: ['db/**'], maxTier: 'full-review' }];
          policy(s).mergeTiers = { autoMerge: { apps: ['ghost2'], paths: ['docs/**'], maxLines: 10 } };
        },
        (s) => {
          appOf(s, 'web').readers = ['console', 'ghost3', '*'];
        },
      ),
    );
    expect(codes(r)).toEqual(['guardrail.app-unknown', 'guardrail.app-unknown', 'guardrail.app-unknown']);
  });

  it('a policy path written under an app root is refused', () => {
    const r = run(
      all(
        (s) => {
          appOf(s, 'web').path = 'apps/web';
        },
        (s) => {
          policy(s).areas = [{ apps: ['web'], paths: ['apps/web/db/**'], maxTier: 'full-review' }];
        },
      ),
    );
    expect(codes(r)).toEqual(['guardrail.policy-path-app-root']);
  });

  it('two apps on the same repository and path are refused; two roots of one monorepo are accepted', () => {
    const second = (path?: string) => (s: TreeSpec) => {
      const apps = (((s.factory.repositories as Obj[])[1] as Obj)['x-asf'] as Obj).apps as Obj;
      apps.web2 = { triggers: ['request'], ...(path ? { path } : {}) };
    };
    expect(codes(run(all(second())))).toEqual(['guardrail.app-repo-duplicate']);
    expect(
      codes(
        run(
          all((s) => {
            appOf(s, 'web').path = 'a';
          }, second('b')),
        ),
      ),
    ).toEqual([]);
  });

  it('a tier missing from x-asf.models.tiers is refused', () => {
    expect(
      codes(
        run(
          all((s) => {
            (wd(s).harness as Obj).model = 'tier/missing';
          }),
        ),
      ),
    ).toEqual(['guardrail.model-unmapped']);
  });

  it('decisionDoors must list distinct doors with cli (the legacy subset row)', () => {
    expect(
      codes(
        run(
          all((s) => {
            policy(s).decisionDoors = ['console'];
          }),
        ),
      ),
    ).toEqual(['policy.decision-doors']);
    expect(
      configOf(
        run(
          all((s) => {
            policy(s).decisionDoors = ['mcp', 'cli'];
          }),
        ),
      ).policy,
    ).toMatchObject({
      decisionDoors: ['cli', 'mcp'],
      decisionDoorsSet: true,
    });
  });
});

describe('review of #198: nothing fromOfs reads is dropped silently', () => {
  it('an app name listed under two repositories is refused (no silent last-wins)', () => {
    const r = run(
      all((s) => {
        const repo = (s.factory.repositories as Obj[])[1] as Obj;
        ((repo['x-asf'] as Obj).apps as Obj).console = { triggers: ['request'], path: 'console' };
      }),
    );
    expect(codes(r)).toEqual(['guardrail.app-name-duplicate']);
    expect(r.ok ? null : r.problems[0]?.line).toBeGreaterThan(1);
  });

  it('S5: ceilings.alerts bounds a webhook that writes no caps (the defaults count)', () => {
    const r = run(
      all(ceilings({ alerts: { perHour: 3 } }), (s) => {
        s.webhooks.alerts = { ...webhook({}), 'x-asf': { kind: 'alert', app: 'web', lane: 'alerts' } };
      }),
    );
    expect(codes(r)).toEqual(['guardrail.alert-caps']);
    expect(r.ok ? null : r.problems[0]?.message).toContain('takes the default 6');
  });

  it('S27: alert caps must nest, perRuleHour <= perHour <= perDay (SV/webhooks resolveCaps)', () => {
    const hook = (caps: Obj) => (s: TreeSpec) => {
      s.webhooks.alerts = webhook(caps);
    };
    expect(codes(run(all(hook({ perRuleHour: 2, perHour: 1, perDay: 24 }))))).toEqual(['guardrail.alert-caps']);
    expect(codes(run(all(hook({ perRuleHour: 2, perHour: 6, perDay: 4 }))))).toEqual(['guardrail.alert-caps']);
    expect(codes(run(all(hook({ perRuleHour: 1, perHour: 1, perDay: 1 }))))).toEqual([]);
  });

  it('a key route needs the run dollar cap on every runner and its ceiling (legacy keyRouteRequirements)', () => {
    const key = (s: TreeSpec) => {
      (wd(s).harness as Obj).auth = { source: 'secret', secretName: 'ANTHROPIC_API_KEY' };
      xa(s).models = { provider: 'anthropic', tiers: { 'tier/standard': 'claude-test-1' } };
    };
    const r = run(all(key));
    expect(codes(r)).toEqual(['required-in-v0.1', 'required-in-v0.1']);
    expect(r.ok ? [] : r.problems.map((p) => p.message).join('\n')).toMatch(
      /limits\.maxBudgetUsd[\s\S]*ceilings\.maxBudgetUsd/,
    );
    expect(codes(run(all(key, limits({ maxBudgetUsd: 2 }), ceilings({ maxBudgetUsd: 2 }))))).toEqual([]);
    const next = (s: TreeSpec) => {
      xa(s).nextRunner = {
        harness: { type: 'claude-code', version: '2.2.0' },
        model: 'tier/standard',
        limits: { maxTurns: 10, timeoutMinutes: 10 },
      };
    };
    expect(codes(run(all(key, limits({ maxBudgetUsd: 2 }), ceilings({ maxBudgetUsd: 2 }), next)))).toEqual([
      'required-in-v0.1',
    ]);
    // The seat route needs neither (decision 59).
    expect(codes(run(edited(() => {})))).toEqual([]);
  });

  describe('§6.6: the webhook auth table', () => {
    const hook = (h: Obj) => (s: TreeSpec) => {
      s.webhooks.h = { secretName: 'HOOK_SECRET', ...h };
    };
    it.each([
      [
        'asf alert signature, kind alert',
        { authMode: 'signature', signatureScheme: 'asf-alert-hmac-sha256', 'x-asf': { kind: 'alert' } },
      ],
      [
        'github signature, kind github',
        { authMode: 'signature', signatureScheme: 'github-hmac-sha256', 'x-asf': { kind: 'github' } },
      ],
      ['token, kind alert', { authMode: 'token', 'x-asf': { kind: 'alert' } }],
    ])('accepted: %s', (_, h) => {
      expect(codes(run(all(hook(h))))).toEqual([]);
    });
    it.each([
      [
        'github scheme on an alert',
        { authMode: 'signature', signatureScheme: 'github-hmac-sha256', 'x-asf': { kind: 'alert' } },
      ],
      [
        'alert scheme on a github',
        { authMode: 'signature', signatureScheme: 'asf-alert-hmac-sha256', 'x-asf': { kind: 'github' } },
      ],
      ['token on github (a forge always signs)', { authMode: 'token', 'x-asf': { kind: 'github' } }],
      ['url-token', { authMode: 'url-token', 'x-asf': { kind: 'alert' } }],
    ])('refused (webhook-auth-unsupported): %s', (_, h) => {
      const r = run(all(hook(h)));
      expect(codes(r)).toEqual(['webhook-auth-unsupported']);
      expect(r.ok ? null : r.problems[0]?.layer).toBe('resolve');
    });
  });

  it('§6.2: enabled: false on the development or session automation is refused', () => {
    expect(
      codes(
        run(
          all((s) => {
            (s.automations.development as Obj).enabled = false;
          }),
        ),
      ),
    ).toEqual(['automation-enabled-unsupported']);
    expect(
      codes(
        run(
          all((s) => {
            s.automations.session = {
              enabled: false,
              triggers: [{ provider: 'asf', event: 'session_started' }],
              stage: 'session',
              'x-asf': { lane: 'session', maxOpenPRs: 1 },
            };
          }),
        ),
      ),
    ).toEqual(['automation-enabled-unsupported']);
  });

  it('a scan automation whose stage worker has no x-asf.agentRef is refused (not dropped from scanLanes)', () => {
    const r = run(
      all((s) => {
        delete ((s.workers.scanner as { frontmatter: Obj }).frontmatter['x-asf'] as Obj).agentRef;
        s.automations.nightly = scan('nightly', '0 3 * * *');
      }),
    );
    expect(codes(r)).toEqual(['guardrail.automation-lane']);
  });

  it('a schedule with a non-scan lane is refused, and still cron-checked and counted', () => {
    const r = run(
      all((s) => {
        s.automations.nightly = { ...scan('nightly', '*/5 * * * *'), 'x-asf': { lane: 'ask' } };
      }),
    );
    expect(codes(r).sort()).toEqual(['guardrail.automation-lane', 'guardrail.schedule-cron']);
  });

  it('a second request lane, or a second session or ask automation, is refused', () => {
    const request = {
      triggers: [{ provider: 'asf', event: 'request_received' }],
      stage: 'triage',
      'x-asf': { lane: 'request', maxOpenPRs: 1 },
    };
    expect(codes(run(all((s) => void Object.assign(s.automations, { 'dev-two': request }))))).toEqual([
      'guardrail.automation-lane',
    ]);
    const ask = { triggers: [{ provider: 'asf', event: 'question_asked' }], stage: 'ask', 'x-asf': { lane: 'ask' } };
    expect(codes(run(all((s) => void Object.assign(s.automations, { 'ask-a': ask, 'ask-b': ask }))))).toEqual([
      'guardrail.automation-lane',
    ]);
  });

  it('S27: a cron over 100 characters is refused (CronSchema)', () => {
    const r = run(
      all((s) => {
        s.automations.nightly = scan('nightly', `0 3 * * ${'1,'.repeat(48)}1`);
      }),
    );
    expect(codes(r)).toEqual(['guardrail.schedule-cron']);
  });
});
