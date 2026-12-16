// plan-ofs WP7c (§7.6, §10 S24): onboarding on the settings writer.
// - The goldens: for levels 1 to 4 (with and without the review mark, the gate gaps and the declared
//   fixtures), the writer's report is byte-equal to the legacy `renderOnboarding`'s for the same
//   validated fields, and the app gets the same triggers and review mark in the effective config.
// - The publisher on an OFS control repo (FakeForge, real git): the same branch, title and body as
//   the legacy path, only the allowed files, merged by nobody.
// - The legacy path is unchanged: with the OFS deps wired and a legacy tree applied, the forge calls
//   and the pull request are exactly those of the publisher without them.
import {
  controlBranch,
  type OnboardingRender,
  type OnboardLevelV08,
  onboardingReportPath,
  type Repo,
  type Run,
  type WorkItem,
} from '@asf/api';
import { changedLinesOf, proposeEdit } from '@asf/factory';
import { git } from '@asf/seams';
import { FakeForge } from '@asf/seams/fakes';
import { renderOnboarding, spec } from '@asf/spec';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ControlPublisher } from '../context.js';
import { OFS_CONTROL, ofsControlFiles, ofsTreeFiles } from '../settings/testing/ofs-tree.js';
import { createControlPublisher, OnboardRefused } from './control.js';
import {
  ofsControlFiles as allowed,
  ofsAutoMergeKept,
  ofsOnboardAppKept,
  ofsReviewsKept,
  ofsTriggersKept,
  ofsUntestedKept,
  publishOnboardingOfs,
} from './control-ofs.js';
import { appliedConfig, OWNER, RUN_ID, report, run, workItem } from './testing/fixtures.js';

/** The legacy template's two files (as `control.test.ts` renders with). */
const REAL_FACTORY = [
  'apiVersion: asf.dev/v1alpha1',
  'kind: Factory',
  'metadata: { name: owner }',
  'spec:',
  '  packs:',
  '    core: { git: https://github.com/asf-packs/core, ref: v0.1.0 }',
  '  policies: [local]',
  '  runners:',
  '    default:',
  '      harness: { type: claude-code, version: 2.1.7 }',
  '      model: tier/coding-mid',
  '      limits: { maxTurns: 60, timeoutMinutes: 45 }',
  '  lanes:',
  '    development: { triggers: [request], agent: core:implementer, intake: core:triage, maxOpenPRs: 2 }',
  '  apps:',
  "    my-app: { repo: '.' }",
  '',
].join('\n');
const REAL_POLICY = [
  'apiVersion: asf.dev/v1alpha1',
  'kind: Policy',
  'metadata: { name: local }',
  'spec:',
  '  apps:',
  '    my-app: { triggers: [request] }',
  '  ceilings: { maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3, models: [tier/coding-mid] }',
  '',
].join('\n');

const tree = () => new Map(Object.entries(ofsTreeFiles()).map(([k, v]) => [k, new TextEncoder().encode(v)]));
const SHOP: Repo = { owner: 'owner', name: 'shop' };

type Fields = Omit<OnboardingRender, 'factoryYaml' | 'localPolicy' | 'factoryLock'>;
const CASES: [string, Fields][] = [1, 2, 3, 4].flatMap((level) => {
  const base: Fields = {
    app: 'shop',
    repo: SHOP,
    level: level as OnboardLevelV08,
    report: report({ level: Math.min(level, 2) as 1 | 2 }),
    key: 'ASF-7',
  };
  return [
    [`level ${level}`, base],
    [
      `level ${level}, reviews optional, gate gaps and declared fixtures`,
      {
        ...base,
        serviceGaps: ['diff-coverage-missing', 'code-health-job-missing'],
        reviews: 'optional',
        secretScan: {
          fixtures: ['test/fixtures/**'],
          reason: 'fake keys for the parser tests',
          hits: [{ rule: 'aws-access-key', count: 2 }],
          paths: [{ rule: 'aws-access-key', path: 'test/fixtures/keys.txt', count: 2 }],
        },
      },
    ],
  ] as [string, Fields][];
});

describe('S24: the onboarding goldens, legacy render against the writer (§7.6)', () => {
  it.each(CASES)('%s: the same report bytes and the same validated fields', (_, f) => {
    const legacy = renderOnboarding({
      ...f,
      factoryYaml: Buffer.from(REAL_FACTORY),
      localPolicy: Buffer.from(REAL_POLICY),
    });
    if (!legacy.ok) throw new Error(JSON.stringify(legacy.problems));
    const ofs = proposeEdit({ files: tree(), commit: 'c'.repeat(40), controlRepo: OFS_CONTROL }, [
      { kind: 'addApp', ...f },
    ]);
    if (!ofs.ok) throw new Error(JSON.stringify(ofs.diagnostics));
    const reportOfs = ofs.files.find((x) => x.path === 'x-asf/onboarding/shop/report.md')?.after;
    expect(reportOfs).toBe(legacy.files[onboardingReportPath('shop')]);

    // The same validated fields: the legacy pair, validated, against the writer's effective config.
    const files = new Map<string, Buffer | null>([
      ['.factory/factory.yaml', Buffer.from(legacy.files['.factory/factory.yaml'] as string)],
      ['.factory/policies/local.yaml', Buffer.from(legacy.files['.factory/policies/local.yaml'] as string)],
      ['.factory/models.yaml', Buffer.from('provider: anthropic\nplan: seat\ntiers:\n  "tier/coding-mid": m\n')],
    ]);
    const loaded = spec.load({ files, commit: '0'.repeat(40), controlRepo: { owner: 'c', name: 'c' } });
    const legacyConfig = loaded.ok ? loaded.config : null;
    expect(loaded.ok ? [] : loaded.problems).toEqual([]);
    expect(legacyConfig?.apps.shop?.repo).toEqual(SHOP);
    expect(ofs.loaded.config.apps.shop?.repo).toEqual(SHOP);
    expect([...(ofs.loaded.config.apps.shop?.triggers ?? [])].sort()).toEqual(
      [...(legacyConfig?.apps.shop?.triggers ?? [])].sort(),
    );
    expect(ofs.loaded.config.policy.apps.shop?.reviews).toBe(legacyConfig?.policy.apps.shop?.reviews);
    expect(ofs.loaded.config.policy.autoMerge?.apps ?? []).not.toContain('shop');
  });
});

describe('the colour and related apps (the accepted estimate’s onboardApp)', () => {
  const onboardApp = { display: { color: 'green' as const }, related: ['my-app'] };

  it('legacy render and the writer both write them into the new entry', () => {
    const f: Fields = { app: 'shop', repo: SHOP, level: 2, report: report(), key: 'ASF-7', onboardApp };
    const legacy = renderOnboarding({
      ...f,
      factoryYaml: Buffer.from(REAL_FACTORY),
      localPolicy: Buffer.from(REAL_POLICY),
    });
    if (!legacy.ok) throw new Error(JSON.stringify(legacy.problems));
    expect(legacy.files['.factory/factory.yaml']).toContain(
      'shop: { repo: https://github.com/owner/shop, display: { color: green }, related: [my-app] }',
    );
    const ofs = proposeEdit({ files: tree(), commit: 'c'.repeat(40), controlRepo: OFS_CONTROL }, [
      { kind: 'addApp', ...f, display: onboardApp.display, related: ['core'] },
    ]);
    if (!ofs.ok) throw new Error(JSON.stringify(ofs.diagnostics));
    expect(ofs.loaded.config.apps.shop?.display).toEqual({ color: 'green' });
    expect(ofs.loaded.config.apps.shop?.related).toEqual(['core']);
  });

  it('legacy render refuses a related app the factory does not list', () => {
    const r = renderOnboarding({
      app: 'shop',
      repo: SHOP,
      level: 2,
      report: report(),
      key: 'ASF-7',
      onboardApp: { related: ['ghost'] },
      factoryYaml: Buffer.from(REAL_FACTORY),
      localPolicy: Buffer.from(REAL_POLICY),
    });
    expect(r.ok).toBe(false);
  });

  it('onboardAppKept: exactly the accepted colour and related apps, or neither', () => {
    const before = ofsTreeFiles()['factory.yaml'] as string;
    const withShop = (entry: string) =>
      before.replace(
        'networkPolicy:',
        `  - owner: owner\n    name: shop\n    x-asf:\n      apps:\n        shop: ${entry}\nnetworkPolicy:`,
      );
    const both = withShop('{triggers: [request], display: {color: green}, related: [core]}');
    const want = { display: { color: 'green' as const }, related: ['core'] };
    expect(ofsOnboardAppKept(both, 'shop', want)).toBe(true);
    expect(ofsOnboardAppKept(both, 'shop', undefined)).toBe(false);
    expect(ofsOnboardAppKept(both, 'shop', { related: ['core'] })).toBe(false);
    expect(ofsOnboardAppKept(withShop('{triggers: [request]}'), 'shop', undefined)).toBe(true);
    expect(ofsOnboardAppKept(withShop('{triggers: [request]}'), 'shop', want)).toBe(false);
  });
});

describe('the ported checks on OFS shapes (autoMergeKept, triggersKept, reviewsKept, the allowlist)', () => {
  const before = ofsTreeFiles()['factory.yaml'] as string;
  const withShop = (entry: string) =>
    before.replace(
      'networkPolicy:',
      `  - owner: owner\n    name: shop\n    x-asf:\n      apps:\n        shop: ${entry}\nnetworkPolicy:`,
    );

  it('triggersKept: exactly the level’s triggers, the app added once, no other app moved', () => {
    expect(ofsTriggersKept(before, withShop('{triggers: [request]}'), 'shop', 2)).toBe(true);
    expect(ofsTriggersKept(before, withShop('{triggers: [request, alert]}'), 'shop', 2)).toBe(false);
    expect(ofsTriggersKept(before, withShop('{triggers: []}'), 'shop', 2)).toBe(false);
    expect(
      ofsTriggersKept(
        before,
        withShop('{triggers: []}').replace('web: {triggers: [request]}', 'web: {triggers: []}'),
        'shop',
        1,
      ),
    ).toBe(false);
    expect(ofsTriggersKept(withShop('{triggers: []}'), withShop('{triggers: []}'), 'shop', 1)).toBe(false);
  });

  it('autoMergeKept: the auto-merge tier unchanged and never listing the app', () => {
    const tiers = (apps: string) =>
      before.replace(
        '  policy: {}',
        `  policy:\n    mergeTiers:\n      autoMerge: {paths: ["docs/**"], apps: [${apps}]}`,
      );
    expect(ofsAutoMergeKept(tiers('web'), tiers('web'), 'shop')).toBe(true);
    expect(ofsAutoMergeKept(tiers('web'), tiers('web, shop'), 'shop')).toBe(false);
    expect(ofsAutoMergeKept(tiers('web, shop'), tiers('web, shop'), 'shop')).toBe(false);
  });

  it('reviewsKept: reviews optional exactly when the service read it so', () => {
    expect(ofsReviewsKept(withShop('{triggers: [request], reviews: optional}'), 'shop', 'optional')).toBe(true);
    expect(ofsReviewsKept(withShop('{triggers: [request]}'), 'shop', 'optional')).toBe(false);
    expect(ofsReviewsKept(withShop('{triggers: [request], reviews: optional}'), 'shop', 'required')).toBe(false);
  });

  it('untestedKept: untested: true exactly at level 1', () => {
    expect(ofsUntestedKept(withShop('{triggers: [request], untested: true}'), 'shop', true)).toBe(true);
    expect(ofsUntestedKept(withShop('{triggers: [request]}'), 'shop', true)).toBe(false);
    expect(ofsUntestedKept(withShop('{triggers: [request]}'), 'shop', false)).toBe(true);
    expect(ofsUntestedKept(withShop('{triggers: [request], untested: true}'), 'shop', false)).toBe(false);
  });

  it('the allowlist: factory.yaml and the report, at most the two skill drafts, nothing else', () => {
    const f = (path: string) => ({ path, before: null, after: 'x' });
    const base = [f('factory.yaml'), f('x-asf/onboarding/shop/report.md')];
    expect(allowed(base, 'shop')).not.toBeNull();
    expect(
      allowed([...base, f('skills/conventions/SKILL.md'), f('skills/verify-shop/SKILL.md')], 'shop'),
    ).not.toBeNull();
    expect(allowed([...base, f('skills/verify-web/SKILL.md')], 'shop')).toBeNull();
    expect(allowed([...base, f('x-asf/policy.yaml')], 'shop')).toBeNull();
    expect(allowed([f('factory.yaml')], 'shop')).toBeNull();
  });
});

describe('publishOnboarding on an OFS control repo (§7.6)', () => {
  let forge: FakeForge;
  let control: Repo;
  let current: Run;
  let item: WorkItem;
  let format: 'ofs' | 'legacy';
  let calls: string[];
  let patches: unknown[];

  const recorded = (f: FakeForge): FakeForge =>
    new Proxy(f, {
      get(target, prop, receiver) {
        const v = Reflect.get(target, prop, receiver);
        if (typeof v !== 'function') return v;
        return (...args: unknown[]) => {
          const repo = args[0] as { name?: unknown } | undefined;
          calls.push(`${String(prop)}${repo?.name === OFS_CONTROL.name ? ' control' : ''}`);
          return (v as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });

  function publisher(withOfs: boolean): ControlPublisher {
    const f = recorded(forge);
    return createControlPublisher({
      config: { controlRepo: control },
      store: {
        getRun: async (id) => (id === current.id ? current : null),
        getWorkItem: async (id) => (id === item.id ? item : null),
        updateRun: async (_id, patch) => {
          patches.push(patch);
          current = { ...current, controlPrNumber: patch.controlPrNumber ?? current.controlPrNumber };
          return current;
        },
      },
      forge: f,
      factory: { current: () => appliedConfig(control) },
      spec: { renderOnboarding },
      ...(withOfs ? { ofs: { format: () => format, forge: f } } : {}),
    });
  }

  async function setUp(files: Record<string, string>): Promise<void> {
    forge = new FakeForge({ owner: OWNER });
    control = OFS_CONTROL;
    await forge.addRepo(control, { ...files, 'README.md': '# control\n' });
    const { sha } = await forge.addRepo(SHOP, { 'package.json': '{}' });
    current = run({ appCommit: sha });
    item = workItem();
    calls = [];
    patches = [];
  }
  afterEach(() => forge.cleanup());

  describe('an OFS tree', () => {
    beforeEach(async () => {
      await setUp(ofsControlFiles());
      format = 'ofs';
    });

    it('opens the pull request with the writer’s files on the onboarding branch, merged by nobody', async () => {
      const { pr } = await publisher(true).publishOnboarding(RUN_ID, report());
      expect(pr.headRef).toBe(controlBranch(item.key, RUN_ID));
      expect([...pr.files].sort()).toEqual(['.factory/factory.yaml', '.factory/x-asf/onboarding/shop/report.md']);
      expect(patches).toEqual([{ controlPrNumber: pr.number }]);
      const { title, body } = forge.prText(control, pr.number);
      expect(title).toBe('ASF-7: onboard app shop (control repo)');
      expect(body).toContain('Level: 2; proposed triggers: request');
      expect(body).toContain('`.factory/factory.yaml`, `.factory/x-asf/onboarding/shop/report.md`');
      expect(body).toContain('merges neither');
      const yaml = (
        await git(['show', `refs/heads/${pr.headRef}:.factory/factory.yaml`], { gitDir: forge.originDir(control) })
      ).stdout;
      expect(yaml).toContain("# The owner's factory (hand-written).");
      // Only the new repository entry's lines; every other line keeps its bytes.
      const lines = yaml.split('\n');
      expect(changedLinesOf(ofsTreeFiles()['factory.yaml'] as string, yaml).map((n) => lines[n - 1])).toEqual([
        '  - owner: owner',
        '    name: shop',
        '    x-asf:',
        '      apps:',
        '        shop:',
        '          triggers: [request]',
      ]);
      expect(calls.filter((c) => /merge|approve|review/i.test(c))).toEqual([]);
      expect(calls).toContain('readProtectedTree control');
      expect(calls).not.toContain('readProtected control');
    });

    it('writes the accepted colour and related apps into the new entry', async () => {
      const { pr } = await publishOnboardingOfs(
        { format: () => 'ofs', forge },
        {
          controlRepo: control,
          run: { id: RUN_ID, app: 'shop' },
          itemKey: item.key,
          repo: SHOP,
          level: 2,
          report: report(),
          reviews: 'required',
          serviceGaps: [],
          v08: null,
          onboardApp: { display: { color: 'slate' }, related: ['core'] },
          commitMessage: 'onboard shop',
          title: 'ASF-7: onboard app shop (control repo)',
          bodyOf: () => 'body',
          refuse: (check) => new Error(check),
          ensureRunning: async () => {},
        },
      );
      const yaml = (
        await git(['show', `refs/heads/${pr.headRef}:.factory/factory.yaml`], { gitDir: forge.originDir(control) })
      ).stdout;
      expect(yaml).toContain(
        '          triggers: [request]\n          display:\n            color: slate\n          related: [core]\n',
      );
    });

    it('a tree the writer refuses opens nothing (render)', async () => {
      await forge.pushAs(control, 'main', {
        authorId: OWNER.id,
        files: { '.factory/x-asf/onboarding/shop/report.md': '# by hand\n' },
      });
      const err = await publisher(true)
        .publishOnboarding(RUN_ID, report())
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(OnboardRefused);
      expect((err as OnboardRefused).check).toBe('render');
      expect((await forge.listBranches(control)).map((b) => b.name)).toEqual(['main']);
      expect(patches).toEqual([]);
    });
  });

  describe('a legacy tree: unchanged with the OFS deps wired (hard rule)', () => {
    it('the same forge calls, files and pull request as the publisher without them', async () => {
      const legacy = { '.factory/factory.yaml': REAL_FACTORY, '.factory/policies/local.yaml': REAL_POLICY };
      format = 'legacy';
      await setUp(legacy);
      const without = await publisher(false).publishOnboarding(RUN_ID, report());
      const callsWithout = [...calls];
      const textWithout = forge.prText(control, without.pr.number);
      await forge.cleanup();

      await setUp(legacy);
      const withOfs = await publisher(true).publishOnboarding(RUN_ID, report());
      expect(calls).toEqual(callsWithout);
      expect(calls.filter((c) => c.startsWith('readProtectedTree'))).toEqual([]);
      expect([...withOfs.pr.files].sort()).toEqual([...without.pr.files].sort());
      expect(forge.prText(control, withOfs.pr.number)).toEqual(textWithout);
      // Pinned, so the comparison is not only new code against itself.
      expect(callsWithout).toEqual([
        'mirror',
        'defaultBranch',
        'branchRules',
        'readProtected control',
        'readProtected',
        'defaultBranch',
        'branchRules',
        'mirror control',
        'listBranches control',
        'push control',
        'openOrUpdatePR control',
      ]);
    });
  });
});
