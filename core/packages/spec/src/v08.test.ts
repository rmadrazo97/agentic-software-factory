// V8-2 acceptance (plan-v0.8 §4, §8): the subset moves of v0.8. `levels`, `apps.*.credentials`, the
// three event kinds in `apps.*.triggers`, `dataBoundaries.history` and `runners.next` are enforced
// and reach the effective configuration; `backlog`, `schedule`, `alert` and `history: full` stay
// refused. A pack cannot widen `levels`, `triggers` or `credentials` (the floor rule, inv-25), nor
// `history`. The onboarding render writes levels 3 and 4; `loadPack` reads `agents/sre.md`.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { OnboardingRender, OnboardReport, PolicySpec } from '@asf/api';
import { EVENT_KINDS, LEVEL_TRIGGERS, onboardingReportPath } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { BUILT_IN_POLICY, combine } from './combine/table.js';
import { effectiveHistory, nextRunnerOf } from './effective.js';
import { explain } from './explain/index.js';
import { loadWithPack, spec, validateFactory } from './loader.js';
import { renderOnboarding } from './onboard/render.js';
import { loadPack } from './pack/load.js';
import { SPEC_DIR, V01_FIXTURE_DIR } from './testing/tree-files.js';
import type { V01Docs } from './testing/v01.js';
import { v01Files } from './testing/v01.js';

const target = { commit: 'e'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };
type Edit = (d: V01Docs) => void;
const then =
  (...edits: Edit[]): Edit =>
  (d) => {
    for (const e of edits) e(d);
  };
const run = (edit: Edit) => validateFactory(v01Files(edit), target);
const rules = (edit: Edit) => run(edit).problems.map((p) => p.rule);
const messages = (edit: Edit) => run(edit).problems.map((p) => p.message);
const ALL_TRIGGERS = ['request', ...EVENT_KINDS] as const;

describe('v0.8 fields reach the effective configuration', () => {
  it('levels, credentials, the event kinds and history', () => {
    const r = run((d) => {
      d.policy.spec.levels = { ship: ['@acme/leads'], build: ['@acme/dev'], propose: ['*'] };
      d.policy.spec.apps = { 'my-app': { triggers: [...ALL_TRIGGERS], credentials: ['npm-read', 'stripe-test'] } };
      d.policy.spec.dataBoundaries = { deny: ['.env*'], history: 'none' };
    });
    expect(r.problems).toEqual([]);
    const policy = r.config?.policy;
    expect(policy?.levels).toEqual({ ship: ['@acme/leads'], build: ['@acme/dev'], propose: ['*'] });
    expect(policy?.apps).toEqual({ 'my-app': { triggers: ALL_TRIGGERS, credentials: ['npm-read', 'stripe-test'] } });
    expect(r.config?.apps['my-app']?.triggers).toEqual(ALL_TRIGGERS);
    expect(policy?.history).toBe('none');
    expect(policy?.deny).toEqual(['.env*']);
  });

  it('decision 60: `writers` (the control repository writers) is a level entry; an unknown word is refused', () => {
    const r = run((d) => {
      d.policy.spec.levels = { ship: ['@acme/leads'], build: ['writers'], propose: ['*'] };
    });
    expect(r.problems).toEqual([]);
    expect(r.config?.policy.levels).toEqual({ ship: ['@acme/leads'], build: ['writers'], propose: ['*'] });
    expect(
      rules((d) => {
        d.policy.spec.levels = { build: ['readers'] };
      }).length,
    ).toBeGreaterThan(0);
  });

  it('defaults: no levels (decision 60: owner, writers Build, readers Propose), no credentials, request only, history aggregates', () => {
    const r = run((d) => {
      d.policy.spec.apps = { 'my-app': {} };
    });
    expect(r.problems).toEqual([]);
    expect(r.config?.policy.levels).toBeUndefined();
    expect(r.config?.policy.apps['my-app']).toEqual({ triggers: ['request'] });
    expect(r.config?.policy.history).toBe('aggregates');
  });

  it('a level no policy sets holds nobody once any level is set', () => {
    const r = run((d) => {
      d.policy.spec.levels = { ship: ['@acme/leads'] };
    });
    expect(r.config?.policy.levels).toEqual({ ship: ['@acme/leads'], build: [], propose: [] });
  });

  it('history fails closed: anything but none or aggregates reads none', () => {
    expect(effectiveHistory(null)).toBe('aggregates');
    expect(effectiveHistory('none')).toBe('none');
    expect(effectiveHistory('full')).toBe('none');
    expect(effectiveHistory('everything')).toBe('none');
  });

  it('explain shows each new value equal to the effective configuration', () => {
    const files = v01Files((d) => {
      d.policy.spec.levels = { ship: ['@acme/leads'] };
      d.policy.spec.apps = { 'my-app': { triggers: ['request', 'ci-failure'], credentials: ['npm-read'] } };
      d.factory.spec.runners.next = {
        harness: { type: 'claude-code', version: '2.2.0' },
        model: 'tier/coding-mid',
        limits: { maxTurns: 70, timeoutMinutes: 50 },
      };
    });
    const r = explain(files, undefined, { controlRepo: target.controlRepo });
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    const row = (p: string) => r.rows.find((x) => x.path === p)?.value;
    expect(row('policy.levels.ship')).toEqual(['@acme/leads']);
    expect(row('policy.levels.build')).toEqual([]);
    expect(row('policy.apps.my-app.credentials')).toEqual(['npm-read']);
    expect(row('apps.my-app.triggers')).toEqual(['request', 'ci-failure']);
    expect(row('policy.history')).toBe('aggregates');
    expect(row('nextRunner.harness.version')).toBe('2.2.0');
    expect(row('nextRunner.maxTurns')).toBe(70);
  });
});

describe('what stays refused', () => {
  it.each(['backlog'] as const)('apps.*.triggers: %s', (t) => {
    const edit: Edit = (d) => {
      d.policy.spec.apps = { 'my-app': { triggers: ['request', t] } };
    };
    expect(rules(edit)).toEqual(['unsupported-in-v0.1']);
    expect(messages(edit).join()).toContain(`trigger ${t}`);
  });

  it('history: full', () => {
    expect(
      rules((d) => {
        d.policy.spec.dataBoundaries = { history: 'full' };
      }),
    ).toEqual(['unsupported-in-v0.1']);
  });

  it('an event kind on a factory lane: the service runs the maintenance lane, the policy lists the kinds', () => {
    const edit: Edit = (d) => {
      d.factory.spec.lanes.maintenance = { triggers: ['ci-failure'], agent: 'core:sre' };
    };
    expect(rules(edit)).toEqual(['unsupported-in-v0.1']);
    expect(messages(edit).join()).toContain('maintenance lane');
    expect(run(edit).problems[0]?.fix).toContain('apps.<name>.triggers');
  });

  it('credentials on an unlisted app, readers and an area level', () => {
    // v1.x MAP (wave 2 wiring): readers are enforced; an app reading itself is still refused.
    expect(
      rules((d) => {
        d.policy.spec.apps = { 'my-app': { triggers: ['request'], readers: ['my-app'] } };
      }),
    ).toEqual(['unsupported-in-v0.1']);
    expect(
      rules((d) => {
        d.policy.spec.apps = { 'my-app': { triggers: ['request'], readers: ['*'] } };
      }),
    ).toEqual([]);
    expect(
      rules((d) => {
        d.policy.spec.areas = [{ paths: ['db/**'], ship: ['@acme/leads'] }];
      }),
    ).toEqual(['unsupported-in-v0.1']);
  });
});

describe('a pack cannot widen levels, triggers or credentials (inv-25, plan-v0.8 §8)', () => {
  const withPack = (pack: PolicySpec, edit: Edit = () => {}) => {
    const r = loadWithPack({
      files: v01Files(
        then(edit, (d) => {
          d.factory.spec.policies = ['local', 'core:baseline'];
        }),
      ),
      ...target,
      packPolicies: new Map([['baseline', pack]]),
    });
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    return r.config;
  };

  it('levels: a pack adds no level and no team; it can narrow a list', () => {
    expect(withPack({ levels: { ship: ['*'], build: ['*'], propose: ['*'] } }).policy.levels).toBeUndefined();
    const local: Edit = (d) => {
      d.policy.spec.levels = { ship: ['@acme/leads'], build: ['@acme/dev', '@acme/ops'] };
    };
    const c = withPack({ levels: { ship: ['@acme/leads', '*'], build: ['@acme/dev'], propose: ['*'] } }, local);
    expect(c.policy.levels).toEqual({ ship: ['@acme/leads'], build: ['@acme/dev'], propose: [] });
  });

  it('triggers: a pack adds no event kind, over a listed gate or a gate with no triggers', () => {
    const pack: PolicySpec = { apps: { 'my-app': { triggers: [...ALL_TRIGGERS] } } };
    expect(withPack(pack).apps['my-app']?.triggers).toEqual(['request']);
    const unset = withPack(pack, (d) => {
      d.policy.spec.apps = { 'my-app': {} };
    });
    expect(unset.apps['my-app']?.triggers).toEqual(['request']);
    expect(unset.policy.apps['my-app']?.triggers).toEqual(['request']);
    // A pack's app the local policy does not gate allows no more than the default either.
    expect(
      withPack({ apps: { other: { triggers: ['security-update'] }, 'my-app': {} } }).policy.apps.other?.triggers,
    ).toEqual([]);
  });

  it('triggers: a pack can narrow the local list', () => {
    const c = withPack({ apps: { 'my-app': { triggers: ['ci-failure'] } } }, (d) => {
      d.policy.spec.apps = { 'my-app': { triggers: ['request', 'ci-failure'] } };
    });
    expect(c.apps['my-app']?.triggers).toEqual(['ci-failure']);
  });

  it('credentials: a pack adds none; it can narrow the local list', () => {
    expect(withPack({ apps: { 'my-app': { credentials: ['prod-db'] } } }).policy.apps['my-app']).toEqual({
      triggers: ['request'],
    });
    const c = withPack({ apps: { 'my-app': { credentials: ['npm-read', 'prod-db'] } } }, (d) => {
      d.policy.spec.apps = { 'my-app': { triggers: ['request'], credentials: ['npm-read', 'stripe-test'] } };
    });
    expect(c.policy.apps['my-app']?.credentials).toEqual(['npm-read']);
  });

  it('history: a pack can lower it to none, never raise it', () => {
    expect(withPack({ dataBoundaries: { history: 'none' } }).policy.history).toBe('none');
    const none: Edit = (d) => {
      d.policy.spec.dataBoundaries = { history: 'none' };
    };
    expect(withPack({ dataBoundaries: { history: 'aggregates' } }, none).policy.history).toBe('none');
  });

  it('SpecApi.combine agrees (the same table)', () => {
    const out = combine({
      builtIn: BUILT_IN_POLICY,
      local: [{ apps: { web: {} } }],
      packs: [
        {
          levels: { ship: ['*'] },
          apps: { web: { triggers: ['request', 'ci-failure'], credentials: ['prod-db'] } },
        },
      ],
    });
    expect(out.levels).toBeUndefined();
    expect(out.apps?.web).toEqual({ triggers: ['request'] });
  });

  it('a pack policy holding levels, credentials and event kinds loads; one with backlog is refused', () => {
    const pack = (policySpec: PolicySpec) =>
      loadPack({ files: packFiles({ 'policies/baseline.yaml': policyDoc('baseline', policySpec) }), lock: null });
    const ok = pack({
      levels: { ship: ['@acme/leads'] },
      apps: { web: { triggers: ['request', 'ci-failure'], credentials: ['npm-read'] } },
      dataBoundaries: { history: 'none' },
    });
    expect(ok.ok).toBe(true);
    const bad = pack({ apps: { web: { triggers: ['request', 'backlog'] } } });
    expect(bad.ok ? [] : bad.problems.map((p) => p.rule)).toEqual(['unsupported-in-v0.1']);
  });
});

describe('runners.next: the candidate runner replay measures', () => {
  const NEXT = {
    harness: { type: 'claude-code' as const, version: '2.2.0' },
    model: 'tier/coding-mid',
    limits: { maxTurns: 70, timeoutMinutes: 50 },
  };
  const withNext =
    (next: object = NEXT): Edit =>
    (d) => {
      d.factory.spec.runners.next = structuredClone(next) as typeof NEXT;
    };

  it('is accepted and reaches the configuration beside the default runner', () => {
    const r = run(withNext());
    expect(r.problems).toEqual([]);
    expect(r.config && nextRunnerOf(r.config)).toEqual({
      harness: { type: 'claude-code', version: '2.2.0' },
      model: 'tier/coding-mid',
      maxTurns: 70,
      timeoutMinutes: 50,
    });
    expect(r.config?.runner.harness.version).toBe('2.1.7');
    // The service's own load returns it too.
    const loaded = spec.load({ files: v01Files(withNext()), ...target });
    expect(loaded.ok && nextRunnerOf(loaded.config)?.maxTurns).toBe(70);
    expect(nextRunnerOf(run(() => {}).config ?? ({} as never))).toBeNull();
  });

  it('is bounded by the ceilings and the model map like default', () => {
    expect(rules(withNext({ ...NEXT, model: 'tier/deep' }))).toEqual([
      'guardrail.ceiling-models',
      'guardrail.model-unmapped',
    ]);
    expect(rules(withNext({ ...NEXT, limits: { maxTurns: 500, timeoutMinutes: 50 } }))).toEqual([
      'guardrail.ceiling-max-turns',
    ]);
    expect(rules(withNext({ ...NEXT, sandbox: { egress: 'open' } })).filter((x) => x.startsWith('guardrail.'))).toEqual(
      ['guardrail.ceiling-egress'],
    );
  });

  it('needs its limits, and its own dollar cap on a key route', () => {
    expect(rules(withNext({ harness: NEXT.harness, model: NEXT.model }))).toEqual([
      'required-in-v0.1',
      'required-in-v0.1',
    ]);
    const MODEL = 'claude-sonnet-4-5';
    const keyRoute: Edit = (d) => {
      d.models = {
        provider: 'anthropic',
        plan: 'api',
        tiers: { 'tier/coding-mid': MODEL },
        prices: { [MODEL]: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, maxCallUsd: 2.5 } },
        monthlyBudgetUsd: 300,
      };
      d.factory.spec.runners.default.limits = { maxTurns: 60, timeoutMinutes: 45, maxBudgetUsd: 6 };
      d.policy.spec.ceilings = { ...d.policy.spec.ceilings, maxBudgetUsd: 10 };
    };
    const r = run(then(keyRoute, withNext()));
    expect(r.problems.map((p) => `${p.rule} ${p.message}`)).toEqual([
      expect.stringMatching(/^required-in-v0\.1 runners\.next\.limits\.maxBudgetUsd is required/),
    ]);
    const capped = run(then(keyRoute, withNext({ ...NEXT, limits: { ...NEXT.limits, maxBudgetUsd: 4 } })));
    expect(capped.problems).toEqual([]);
    expect(capped.config && nextRunnerOf(capped.config)?.limits).toEqual({ maxBudgetUsd: 4 });
  });

  it('an unset ceiling falls back over both runners', () => {
    const r = run(
      then(withNext({ ...NEXT, limits: { maxTurns: 90, timeoutMinutes: 50 } }), (d) => {
        d.policy.spec.ceilings = {};
      }),
    );
    expect(r.problems).toEqual([]);
    expect(r.config?.policy.ceilings.maxTurns).toBe(90);
    expect(r.config?.policy.ceilings.timeoutMinutes).toBe(50);
  });

  it('any other runner name stays refused', () => {
    expect(messages(withNext()).length).toBe(0);
    const other: Edit = (d) => {
      d.factory.spec.runners.fast = structuredClone(NEXT);
    };
    expect(rules(other)).toEqual(['unsupported-in-v0.1']);
    expect(messages(other).join()).toContain('default and next only');
  });
});

// ---- onboarding levels 3 and 4 ----

const FACTORY = readFileSync(join(V01_FIXTURE_DIR, '.factory/factory.yaml'));
const POLICY = readFileSync(join(V01_FIXTURE_DIR, '.factory/policies/local.yaml'));
const REPORT: OnboardReport = {
  level: 2,
  commands: [{ kind: 'test', command: 'npm test' }],
  baseline: { build: true, failing: 0, flaky: 0 },
  secretFindings: 0,
  gaps: [],
  agentsMd: ['AGENTS.md'],
};
const render = (over: Partial<OnboardingRender>) =>
  renderOnboarding({
    factoryYaml: FACTORY,
    localPolicy: POLICY,
    app: 'shop',
    repo: { owner: 'octocat', name: 'shop' },
    level: 2,
    report: REPORT,
    key: 'ASF-42',
    ...over,
  });

describe('renderOnboarding: levels 3 and 4', () => {
  it.each([3, 4] as const)('level %i grants request and the three event kinds, and validates', (level) => {
    const r = render({ level });
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    const apps = (
      parse(r.files['.factory/policies/local.yaml'] as string) as { spec: { apps: Record<string, unknown> } }
    ).spec.apps;
    expect(apps.shop).toEqual({ triggers: [...LEVEL_TRIGGERS[level]] });
    expect(LEVEL_TRIGGERS[level]).toEqual(ALL_TRIGGERS);
    const report = r.files[onboardingReportPath('shop')] as string;
    expect(report).toContain(`- Level: ${level} (triggers: ${ALL_TRIGGERS.join(', ')})`);
    expect(report.includes('mergeTiers.autoMerge.apps')).toBe(level === 4);
    // The rendered pair loads, and the app gets exactly the level's triggers.
    const v = validateFactory(
      new Map([
        ['.factory/factory.yaml', Buffer.from(r.files['.factory/factory.yaml'] as string)],
        ['.factory/policies/local.yaml', Buffer.from(r.files['.factory/policies/local.yaml'] as string)],
        ['.factory/models.yaml', readFileSync(join(V01_FIXTURE_DIR, '.factory/models.yaml'))],
      ]),
      target,
    );
    expect(v.problems).toEqual([]);
    expect(v.config?.apps.shop?.triggers).toEqual(ALL_TRIGGERS);
    // Level 4 never puts the app in the auto-merge tier.
    expect(v.config?.policy.autoMerge?.apps ?? []).not.toContain('shop');
  });

  it("the report's level is the sandbox's part: min(level, 2)", () => {
    const rule = (over: Partial<OnboardingRender>) => {
      const r = render(over);
      return r.ok ? 'ok' : r.problems.map((p) => p.rule).join();
    };
    expect(rule({ level: 3, report: { ...REPORT, level: 1 } })).toBe('onboard.level-mismatch');
    expect(rule({ level: 4, report: { ...REPORT, level: 1 } })).toBe('onboard.level-mismatch');
    expect(rule({ level: 1, report: { ...REPORT, level: 2 } })).toBe('onboard.level-mismatch');
    expect(rule({ level: 2 })).toBe('ok');
    expect(rule({ level: 5 as never })).toBe('onboard.level-mismatch');
    expect(rule({ level: 0 as never })).toBe('onboard.level-mismatch');
  });
});

// ---- loadPack: agents/sre.md ----

const skill = (name: string) => `---\nname: ${name}\ndescription: The ${name} skill.\n---\n# ${name}\n\nBody.\n`;
const agentDoc = (name: string, extra: Record<string, unknown> = {}, body = `# ${name}\n\nThe card.\n`) =>
  `---\n${stringify({ apiVersion: 'asf.dev/v1alpha1', kind: 'Agent', metadata: { name }, spec: { description: name, ...extra } })}---\n\n${body}`;
const policyDoc = (name: string, s: PolicySpec) =>
  stringify({ apiVersion: 'asf.dev/v1alpha1', kind: 'Policy', metadata: { name }, spec: s });

function packFiles(edit: Record<string, string | null> = {}): Map<string, Buffer | null> {
  const text: Record<string, string | null> = {
    'pack.yaml': stringify({
      apiVersion: 'asf.dev/v1alpha1',
      kind: 'Pack',
      metadata: { name: 'core' },
      spec: { description: 'The core pack.', requires: { api: 'asf.dev/v1alpha1' } },
    }),
    'agents/implementer.md': agentDoc('implementer'),
    ...Object.fromEntries(
      ['triage', 'verify', 'interview', 'spec', 'onboard'].map((n) => [`skills/${n}/SKILL.md`, skill(n)]),
    ),
    'skills/onboard/scripts/detect': '#!/usr/bin/env bash\necho detect\n',
    ...Object.fromEntries(
      ['triage', 'run', 'change', 'fix', 'session', 'spec', 'onboard'].map((k) => [`kit/${k}.md`, `${k} kit.\n`]),
    ),
    'kit/stdin.yaml': stringify({ build: 'B.', fix: 'F.', verify: 'V.', spec: 'S.', onboard: 'O.' }),
    'kit/triage-stdin.txt': 'Draft a brief.\n----- REQUEST -----\n{{request}}',
    ...edit,
  };
  return new Map(Object.entries(text).map(([k, v]) => [k, v === null ? null : Buffer.from(v, 'utf8')]));
}

describe('loadPack: the sre agent (plan-v0.8 3.6)', () => {
  it('reads agents/sre.md into CorePack.agents.sre', () => {
    const r = loadPack({
      files: packFiles({ 'agents/sre.md': agentDoc('sre', {}, '# SRE\n\nKeeps one app healthy.\n') }),
    });
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    expect(r.pack.agents.sre).toEqual({ name: 'core:sre', card: '# SRE\n\nKeeps one app healthy.\n' });
    expect(r.pack.agents.implementer.name).toBe('core:implementer');
  });

  it('is optional: a pack without it has no sre', () => {
    const r = loadPack({ files: packFiles() });
    expect(r.ok && r.pack.agents.sre).toBeUndefined();
    expect(r.ok && Object.keys(r.pack.agents)).toEqual(['implementer']);
  });

  it('is held to the same rules as the implementer: tools raise only, a non-empty card', () => {
    const rulesOfPack = (sre: string) => {
      const r = loadPack({ files: packFiles({ 'agents/sre.md': sre }) });
      return r.ok ? [] : r.problems.map((p) => `${p.file} ${p.rule}`);
    };
    expect(rulesOfPack(agentDoc('sre', { tools: ['github'] }))).toEqual(['agents/sre.md pack.agent-tools']);
    expect(rulesOfPack(agentDoc('sre', {}, '\n\n'))).toEqual(['agents/sre.md resolve.agent-body']);
    const raise = loadPack({ files: packFiles({ 'agents/sre.md': agentDoc('sre', { tools: ['raise'] }) }) });
    expect(raise.ok && raise.pack.agents.sre?.tools).toEqual(['raise']);
  });

  it('the packs/core folder ships it', () => {
    const dir = join(SPEC_DIR, '..', '..', '..', 'packs', 'core');
    const files = new Map<string, Buffer | null>();
    const walk = (d: string) => {
      for (const entry of readdirSync(d)) {
        if (['node_modules', 'dist', '.git'].includes(entry)) continue;
        const p = join(d, entry);
        if (statSync(p).isDirectory()) walk(p);
        else files.set(relative(dir, p).split(sep).join('/'), readFileSync(p));
      }
    };
    walk(dir);
    const r = loadPack({ files });
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    expect(r.pack.agents.sre?.name).toBe('core:sre');
    expect(r.pack.agents.sre?.card).toContain('maintenance');
    expect(r.pack.agents.sre?.tools).toBeUndefined();
  });
});
