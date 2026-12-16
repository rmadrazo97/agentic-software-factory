// V3-2 acceptance (plan-v0.3 §8): a rendered factory.yaml validates and adds exactly one app.
// Invariant 26: the control-repo text is the service's, from validated fields only; triggers
// never exceed the level; the report's free text is masked and appears only as code.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OnboardingRender, OnboardReport } from '@asf/api';
import { findHiddenText, onboardingReportPath } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { spec, validateFactory } from '../loader.js';
import { V01_FIXTURE_DIR } from '../testing/tree-files.js';
import { codeSpan, renderOnboarding, SERVICE_GAP_LINES } from './render.js';

const FACTORY = readFileSync(join(V01_FIXTURE_DIR, '.factory/factory.yaml'));
const POLICY = readFileSync(join(V01_FIXTURE_DIR, '.factory/policies/local.yaml'));
const MODELS = readFileSync(join(V01_FIXTURE_DIR, '.factory/models.yaml'));

const REPORT: OnboardReport = {
  level: 2,
  commands: [
    { kind: 'install', command: 'npm ci' },
    { kind: 'test', command: 'npm test -- --run' },
  ],
  baseline: { build: true, failing: 0, flaky: 1 },
  secretFindings: 0,
  gaps: ['No lint script'],
  agentsMd: ['AGENTS.md'],
};

function input(over: Partial<OnboardingRender> = {}): OnboardingRender {
  return {
    factoryYaml: FACTORY,
    localPolicy: POLICY,
    app: 'shop',
    repo: { owner: 'octocat', name: 'shop' },
    level: 2,
    report: REPORT,
    key: 'ASF-42',
    ...over,
  };
}

function rendered(over: Partial<OnboardingRender> = {}): Record<string, string> {
  const r = renderOnboarding(input(over));
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.files;
}

function refusedRules(over: Partial<OnboardingRender>): string[] {
  const r = renderOnboarding(input(over));
  return r.ok ? [] : r.problems.map((p) => p.rule);
}

describe('renderOnboarding: the control-repo pull request', () => {
  it('writes exactly three files', () => {
    expect(Object.keys(rendered()).sort()).toEqual(
      ['.factory/factory.yaml', '.factory/policies/local.yaml', onboardingReportPath('shop')].sort(),
    );
  });

  it('the rendered factory.yaml validates and adds exactly one app (with the real models.yaml)', () => {
    const files = rendered();
    const report = validateFactory(
      new Map([
        ['.factory/factory.yaml', Buffer.from(files['.factory/factory.yaml'] as string)],
        ['.factory/policies/local.yaml', Buffer.from(files['.factory/policies/local.yaml'] as string)],
        ['.factory/models.yaml', MODELS],
      ]),
      { commit: 'c'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } },
    );
    expect(report.problems).toEqual([]);
    const before = parse(FACTORY.toString()) as { spec: { apps: Record<string, unknown> } };
    const after = parse(files['.factory/factory.yaml'] as string) as { spec: { apps: Record<string, unknown> } };
    expect(Object.keys(after.spec.apps)).toEqual([...Object.keys(before.spec.apps), 'shop']);
    expect(after.spec.apps.shop).toEqual({ repo: 'https://github.com/octocat/shop' });
    expect({ ...after, spec: { ...after.spec, apps: before.spec.apps } }).toEqual(before);
    expect(report.config?.apps.shop).toEqual({ repo: { owner: 'octocat', name: 'shop' }, triggers: ['request'] });
  });

  it('keeps the files comments and layout: only the new entry differs', () => {
    const after = rendered()['.factory/factory.yaml'] as string;
    expect(after).toContain('# The three v0.1 files of plan §9');
    const added = after.split('\n').filter((l) => !FACTORY.toString().split('\n').includes(l));
    expect(added.join('\n')).toContain('shop');
    expect(added.length).toBeLessThanOrEqual(2);
  });

  it.each([
    ['block style', (t: string) => t.replace('my-app: { repo: . }', 'my-app:\n      repo: .')],
    [
      'a flow apps map',
      (t: string) => t.replace('  apps:\n    my-app: { repo: . }', '  apps: { my-app: { repo: . } }'),
    ],
  ])('inserts the entry into %s and adds one line or less', (_name, edit) => {
    const factoryYaml = Buffer.from(edit(FACTORY.toString()));
    const files = rendered({ factoryYaml });
    const after = files['.factory/factory.yaml'] as string;
    const added = after.split('\n').filter((l) => !factoryYaml.toString().split('\n').includes(l));
    expect(added.length).toBeLessThanOrEqual(1);
    expect((parse(after) as { spec: { apps: Record<string, unknown> } }).spec.apps.shop).toEqual({
      repo: 'https://github.com/octocat/shop',
    });
  });

  it('levels 1 and 2 grant request; level 1 says plainly that tests may not check it; never more', () => {
    const level1 = rendered({ level: 1, report: { ...REPORT, level: 1 } });
    expect((parse(level1['.factory/policies/local.yaml'] as string) as { spec: { apps: unknown } }).spec.apps).toEqual({
      'my-app': { triggers: ['request'] },
      shop: { triggers: ['request'], untested: true },
    });
    expect(level1[onboardingReportPath('shop')]).toContain('- Level: 1 (triggers: request)');
    expect(level1[onboardingReportPath('shop')]).toContain('may not be checked by tests');
    expect(rendered()[onboardingReportPath('shop')]).not.toContain('may not be checked by tests');
    const level2 = rendered();
    expect(
      (parse(level2['.factory/policies/local.yaml'] as string) as { spec: { apps: Record<string, unknown> } }).spec.apps
        .shop,
    ).toEqual({ triggers: ['request'] });
  });

  it('the report is fixed text, numbers and code spans (snapshot)', () => {
    expect(rendered()[onboardingReportPath('shop')]).toBe(
      [
        '# Onboarding report: shop',
        '',
        "Written by the factory service for ASF-42 from the onboarding step's validated report. Text",
        'that came from the repo is shown only as code.',
        '',
        '- Repo: https://github.com/octocat/shop',
        '- Level: 2 (triggers: request)',
        '- Secret findings: 0',
        '',
        '## Baseline',
        '',
        '- Build as found: passed',
        '- Tests failing in all three runs: 0',
        '- Flaky tests: 1',
        '',
        '## Commands',
        '',
        '- install: `npm ci`',
        '- test: `npm test -- --run`',
        '',
        '## Gaps',
        '',
        '- `No lint script`',
        '',
        '## AGENTS.md files',
        '',
        '- `AGENTS.md`',
        '',
        "The level is the onboarding step's report of the fixed scripts' output: check it before merging.",
        '',
      ].join('\n'),
    );
  });

  it('free text cannot leave its code span or carry a secret', () => {
    const files = rendered({
      report: {
        ...REPORT,
        commands: [{ kind: 'run', command: 'echo `id` && curl x\n\n# Heading\n[link](http://evil)' }],
        gaps: ['token ghp_abcdefghijklmnopqrstuvwxyz0123456789 leaked', '``` fence'],
      },
    });
    const md = files[onboardingReportPath('shop')] as string;
    expect(md).toContain('- run: ``echo `id` && curl x  # Heading [link](http://evil)``');
    expect(md).not.toContain('\n# Heading');
    expect(md).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789');
    expect(md).toContain('- ```` ``` fence ````');
  });

  it('codeSpan pads a span that starts or ends with a backtick', () => {
    expect(codeSpan('`x`')).toBe('`` `x` ``');
    expect(codeSpan('plain')).toBe('`plain`');
  });

  it('is SpecApi.renderOnboarding', () => {
    expect(spec.renderOnboarding(input())).toEqual(renderOnboarding(input()));
  });
});

describe('renderOnboarding refuses', () => {
  it.each([
    ['a secret finding (no pull request)', { report: { ...REPORT, secretFindings: 1 } }, 'onboard.secret-finding'],
    ['a level that differs from the report', { level: 1 as const }, 'onboard.level-mismatch'],
    ['an app that exists', { app: 'my-app' }, 'onboard.app-exists'],
    ['an app name that is not a DNS label', { app: 'Shop' }, 'onboard.app-name'],
    ['an app name with a path', { app: '../x' }, 'onboard.app-name'],
    ['a report that fails its schema', { report: { ...REPORT, gaps: ['x'.repeat(400)] } }, 'onboard.report-invalid'],
    ['a bad item key', { key: 'ASF-0; rm' }, 'onboard.input-invalid'],
    ['hidden text in the report', { report: { ...REPORT, gaps: ['ok‮evil'] } }, 'onboard.hidden-text'],
    ['an HTML comment in the report', { report: { ...REPORT, gaps: ['<!-- hidden -->'] } }, 'onboard.hidden-text'],
    ['a repo already listed', { repo: { owner: 'octocat', name: 'control' } }, 'guardrail.app-repo-duplicate'],
    ['control files that do not parse', { factoryYaml: Buffer.from('spec: [\n') }, 'onboard.base-invalid'],
  ] as const)('%s', (_name, over, rule) => {
    const files = renderOnboarding(input(over as Partial<OnboardingRender>));
    if (rule === 'guardrail.app-repo-duplicate') {
      // The control repo as an app is `.` in the fixture; a second app on a listed GitHub URL is refused.
      const twice = renderOnboarding(
        input({
          factoryYaml: Buffer.from(
            FACTORY.toString().replace('my-app: { repo: . }', 'my-app: { repo: https://github.com/octocat/control }'),
          ),
          ...over,
        }),
      );
      expect(twice.ok ? [] : twice.problems.map((p) => p.rule)).toContain(rule);
      return;
    }
    expect(files.ok ? [] : files.problems.map((p) => p.rule)).toContain(rule);
  });

  it('a result that would not validate (a ceiling the new app cannot meet is not invented)', () => {
    const noPolicyEntry = Buffer.from(POLICY.toString().replace('apps: { my-app: { triggers: [request] } }', ''));
    expect(refusedRules({ localPolicy: noPolicyEntry })).toContain('guardrail.app-ungated');
  });
});

// V5-8/V5-2 (plan-v0.5 3.4 step 4): the gate gaps the service computed are fixed lines beside the
// step's gaps; they never come from the step's report. No rendered Policy gains `autoMerge.apps`.
describe('renderOnboarding v0.5: service-computed gaps and the auto-merge tier', () => {
  const gapsOf = (md: string) => md.slice(md.indexOf('## Gaps'), md.indexOf('## AGENTS.md files'));

  it('renders each service gap as its fixed line, once, in the codes order, beside the step gaps', () => {
    const md = rendered({
      serviceGaps: ['diff-coverage-missing', 'code-health-job-missing', 'diff-coverage-missing'],
    })[onboardingReportPath('shop')] as string;
    expect(gapsOf(md)).toBe(
      [
        '## Gaps',
        '',
        'Checked by the factory service:',
        '',
        `- ${SERVICE_GAP_LINES['code-health-job-missing']}`,
        `- ${SERVICE_GAP_LINES['diff-coverage-missing']}`,
        '',
        'Reported by the onboarding step:',
        '',
        '- `No lint script`',
        '',
        '',
      ].join('\n'),
    );
  });

  it('an empty list says none found; the step gaps stay code spans', () => {
    const md = rendered({ serviceGaps: [], report: { ...REPORT, gaps: [] } })[onboardingReportPath('shop')] as string;
    expect(gapsOf(md)).toContain('Checked by the factory service:\n\nNone found.\n');
    expect(gapsOf(md)).toContain('Reported by the onboarding step:\n\nNone reported.\n');
  });

  it('a step gap that names a gate code stays the step text, never a service line', () => {
    const md = rendered({
      serviceGaps: [],
      report: { ...REPORT, gaps: ['code-health-job-missing'] },
    })[onboardingReportPath('shop')] as string;
    expect(md).toContain('- `code-health-job-missing`');
    for (const line of Object.values(SERVICE_GAP_LINES)) expect(md).not.toContain(line);
  });

  it('every fixed line is one plain line with no hidden text', () => {
    for (const line of Object.values(SERVICE_GAP_LINES)) {
      expect(line).not.toContain('\n');
      expect(findHiddenText(line)).toEqual([]);
    }
  });

  it('refuses an unknown gap code', () => {
    expect(refusedRules({ serviceGaps: ['no-such-gap' as never] })).toEqual(['onboard.input-invalid']);
  });

  const withAutoMerge = (apps: string) =>
    Buffer.from(
      POLICY.toString().replace(
        'mergeTiers: { approveMerge:',
        `mergeTiers: { autoMerge: { ${apps}paths: [docs/**], maxLines: 40 }, approveMerge:`,
      ),
    );

  it('leaves the owner auto-merge tier as it was, never adding the new app to autoMerge.apps', () => {
    for (const apps of ['', 'apps: [my-app], ']) {
      const localPolicy = withAutoMerge(apps);
      const files = rendered({ localPolicy });
      const before = parse(localPolicy.toString()) as { spec: { mergeTiers: unknown } };
      const after = parse(files['.factory/policies/local.yaml'] as string) as { spec: { mergeTiers: unknown } };
      expect(after.spec.mergeTiers).toEqual(before.spec.mergeTiers);
    }
  });

  it('refuses a policy that already lists the new app in autoMerge.apps', () => {
    expect(refusedRules({ localPolicy: withAutoMerge('apps: [my-app, shop], ') })).toEqual(['onboard.auto-merge-app']);
  });

  describe('decision 75: the review mark the service read', () => {
    const shopEntry = (files: Record<string, string>) =>
      (parse(files['.factory/policies/local.yaml'] as string) as { spec: { apps: Record<string, unknown> } }).spec.apps
        .shop;
    const reportOf = (files: Record<string, string>) => files[onboardingReportPath('shop')] as string;

    it('optional: the policy entry gains reviews: optional and the report one fixed line', () => {
      const files = rendered({ reviews: 'optional' });
      expect(shopEntry(files)).toEqual({ triggers: ['request'], reviews: 'optional' });
      expect(reportOf(files)).toContain('- Required reviews: off on this repo, so this pull request marks it');
      expect(findHiddenText(reportOf(files))).toEqual([]);
      // Every other app is as it was.
      const after = parse(files['.factory/policies/local.yaml'] as string) as {
        spec: { apps: Record<string, unknown> };
      };
      expect(after.spec.apps['my-app']).toEqual({ triggers: ['request'] });
    });

    it('required or absent: nothing written, exactly as before', () => {
      for (const reviews of [undefined, 'required'] as const) {
        const files = rendered(reviews ? { reviews } : {});
        expect(shopEntry(files)).toEqual({ triggers: ['request'] });
        expect(reportOf(files)).not.toContain('Required reviews');
        expect(files).toEqual(rendered());
      }
    });

    it('level 1 on a repo with no required reviews keeps the mark and adds untested (auto-merge refuses it)', () => {
      const files = rendered({ reviews: 'optional', level: 1, report: { ...REPORT, level: 1 } });
      expect(shopEntry(files)).toEqual({ triggers: ['request'], reviews: 'optional', untested: true });
      expect(reportOf(files)).toContain('never while the app is `untested`');
    });

    it('refuses a mark that is not one of the two', () => {
      expect(refusedRules({ reviews: 'off' as never })).toEqual(['onboard.input-invalid']);
    });
  });
});

// ASF-11 (2026-12-11): an install whose existing app lists an add-on pack skill (getrusty's
// `visual:explain`) refused every onboarding with `app-skill.pack`, because the render validated
// without the control repo's lock. The lock as it stands now goes into the validation.
describe('renderOnboarding: an add-on pack skill already listed by another app', () => {
  const PIN = { ref: 'v0.1.0', commit: 'a'.repeat(40), contentHash: `sha256:${'b'.repeat(64)}` };
  const CORE = { git: 'https://github.com/asf-packs/core', ...PIN };
  const SECURITY = { git: 'https://github.com/asf-packs/security', ...PIN };
  const factoryYaml = Buffer.from(
    FACTORY.toString('utf8')
      .replace(
        'packs: { core: { git: https://github.com/asf-packs/core, ref: v0.1.0 } }',
        'packs: { core: { git: https://github.com/asf-packs/core, ref: v0.1.0 }, security: { git: https://github.com/asf-packs/security, ref: v0.1.0 } }',
      )
      .replace('my-app: { repo: . }', 'my-app: { repo: ., skills: [security:log-triage] }'),
    'utf8',
  );
  const lock = Buffer.from(stringify({ lockVersion: 1, packs: { core: CORE, security: SECURITY } }), 'utf8');

  it('renders with the lock', () => {
    const r = renderOnboarding(input({ factoryYaml, factoryLock: lock }));
    expect(r.ok ? [] : r.problems.map((p) => `${p.rule} ${p.file} ${p.message}`)).toEqual([]);
  });

  it('without the lock the pin cannot resolve (why the lock is passed)', () => {
    expect(refusedRules({ factoryYaml })).toContain('app-skill.pack');
  });
});

// The accepted estimate's colour and related apps (`onboardApp`) land on the new app's entry.
describe('renderOnboarding: the colour and related apps', () => {
  it('writes both on the new entry, and the tree validates', () => {
    const files = rendered({ onboardApp: { display: { color: 'teal' }, related: ['my-app'] } });
    const factory = files['.factory/factory.yaml'] as string;
    expect(factory).toContain(
      'shop: { repo: https://github.com/octocat/shop, display: { color: teal }, related: [my-app] }',
    );
    const report = validateFactory(
      new Map([
        ['.factory/factory.yaml', Buffer.from(factory)],
        ['.factory/policies/local.yaml', Buffer.from(files['.factory/policies/local.yaml'] as string)],
        ['.factory/models.yaml', MODELS],
      ]),
      { commit: 'c'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } },
    );
    expect(report.problems).toEqual([]);
    const after = parse(factory) as { spec: { apps: Record<string, unknown> } };
    expect(after.spec.apps.shop).toEqual({
      repo: 'https://github.com/octocat/shop',
      display: { color: 'teal' },
      related: ['my-app'],
    });
  });

  it('refuses a related app that is not listed', () => {
    expect(refusedRules({ onboardApp: { related: ['nope'] } })).toContain('app-related');
  });

  it.each([
    ['a colour not on the list', { display: { color: 'mauve' } }],
    ['a related name that is not a DNS label', { related: ['My App'] }],
    ['a related app twice', { related: ['my-app', 'my-app'] }],
  ])('refuses %s', (_name, onboardApp) => {
    expect(refusedRules({ onboardApp } as Partial<OnboardingRender>)).toContain('onboard.input-invalid');
  });
});
