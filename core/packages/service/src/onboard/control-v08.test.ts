// The v0.8 control-repo pull request (plan-v0.8 3.5, V8-7; inv-77; scenario (bu)): a secret in
// history blocks it until the accepted estimate acknowledges the same fingerprint; the level is the
// service's own (1 to 4) and the Policy grants exactly its triggers; a red baseline still
// onboards; denied paths reach neither the checkout tar nor the aggregates; step 5's drafts sit
// beside the three files. FakeForge (real git); the store and `renderOnboarding` are stubbed.
import {
  type Brief,
  type BriefOnboardApp,
  controlBranch,
  LEVEL_1_UNTESTED,
  LEVEL_TRIGGERS,
  type OnboardingRender,
  type OnboardReport,
  onboardingReportPath,
  type Repo,
  type Run,
  type SpecApi,
  type WorkItem,
} from '@asf/api';
import { git, readTar } from '@asf/seams';
import { FAKE_DEFAULT_RULES, FakeForge, fakeRepo } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ControlPublisher } from '../context.js';
import { checkoutTar } from '../publish/checkout.js';
import { ofsControlFiles } from '../settings/testing/ofs-tree.js';
import { CONVENTIONS_SKILL_PATH, HANDOVER_PATH, verifySkillPath } from './constants.js';
import { createControlPublisher, OnboardRefused } from './control.js';
import { onboardStepFacts } from './gate.js';
import { ackLine, scanHistory } from './history-secrets.js';
import { triggerAllowed } from './levels.js';
import { appliedConfig, OWNER, RUN_ID, report, run, workItem } from './testing/fixtures.js';
import { ALICE, BOB, commitAs } from './testing/history.js';

const FACTORY_YAML = 'apiVersion: factory/v1\nkind: Factory\nspec:\n  apps:\n    core: { repo: . }\n';
const LOCAL_POLICY = 'apiVersion: factory/v1\nkind: Policy\nspec:\n  apps:\n    core: { triggers: [request] }\n';
const REPORT_PATH = onboardingReportPath('shop');
const KEY = ['AKIA', 'Z7Q2EXAMPLE0FAKE'].join('');
const GOOD_WORKFLOW = `name: ci
on: [push, pull_request]
permissions: { contents: read }
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: echo ok
`;

/** A stand-in for V8-2's `renderOnboarding`: one app, `LEVEL_TRIGGERS[level]`. */
function fakeRender(i: OnboardingRender): ReturnType<SpecApi['renderOnboarding']> {
  return {
    ok: true,
    files: {
      '.factory/factory.yaml': `${i.factoryYaml.toString()}    ${i.app}: { repo: https://github.com/${i.repo.owner}/${i.repo.name} }\n`,
      '.factory/policies/local.yaml': `${i.localPolicy.toString()}    ${i.app}: { triggers: [${LEVEL_TRIGGERS[i.level].join(', ')}]${i.level === 1 ? ', untested: true' : ''} }\n`,
      [onboardingReportPath(i.app)]: `# Onboarding report: ${i.app} (${i.key})\n\nLevel ${i.level}.\n`,
    },
  };
}

describe('ControlPublisher, v0.8', () => {
  let forge: FakeForge;
  let control: Repo;
  let shop: Repo;
  let current: Run;
  let item: WorkItem;
  let acceptance: string[] | null;
  let onboardApp: BriefOnboardApp | undefined;
  let renders: OnboardingRender[];
  let render: (i: OnboardingRender) => ReturnType<SpecApi['renderOnboarding']>;
  let publisher: ControlPublisher;
  let deny: string[];

  async function shopRepo(files: Record<string, string>): Promise<string> {
    const { sha } = await forge.addRepo(shop, files);
    return sha;
  }

  function make(): ControlPublisher {
    const config = () => {
      const c = appliedConfig(control);
      c.policy.deny = deny;
      return c;
    };
    return createControlPublisher({
      config: { controlRepo: control },
      store: {
        getRun: async (id) => (id === current.id ? current : null),
        getWorkItem: async (id) => (id === item.id ? item : null),
        updateRun: async (_id, patch) => {
          current = { ...current, controlPrNumber: patch.controlPrNumber ?? current.controlPrNumber };
          return current;
        },
      },
      forge,
      factory: { current: config },
      spec: {
        renderOnboarding: (i: OnboardingRender) => {
          const v = i as unknown as OnboardingRender;
          renders.push(v);
          return render(v);
        },
      },
      v08: {
        store: {
          getAcceptedBrief: async () =>
            acceptance === null
              ? null
              : ({ body: { acceptance, ...(onboardApp ? { onboardApp } : {}) } } as unknown as Brief),
        },
        forge,
        owner: OWNER,
        now: () => new Date('2026-12-01T00:00:00Z'),
      },
    });
  }

  beforeEach(async () => {
    forge = new FakeForge({ owner: OWNER });
    control = fakeRepo('owner');
    shop = { owner: 'owner', name: 'shop' };
    await forge.addRepo(control, {
      '.factory/factory.yaml': FACTORY_YAML,
      '.factory/policies/local.yaml': LOCAL_POLICY,
    });
    item = workItem();
    acceptance = ['A secret finding opens no pull request'];
    onboardApp = undefined;
    renders = [];
    render = fakeRender;
    deny = [];
    publisher = make();
  });
  afterEach(() => forge.cleanup());

  const branch = () => controlBranch(item.key, RUN_ID);
  const show = async (r: Repo, path: string) =>
    (await git(['show', `refs/heads/${branch()}:${path}`], { gitDir: forge.originDir(r) })).stdout;

  async function refusedWith(r: OnboardReport, check: string): Promise<void> {
    const err = await publisher.publishOnboarding(RUN_ID, r).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(OnboardRefused);
    expect((err as OnboardRefused).check).toBe(check);
    expect((await forge.listBranches(control)).map((b) => b.name)).toEqual(['main']);
    expect(await forge.listOpenPRs(control)).toEqual([]);
  }

  /** Scenario (bu)'s repo: CI, CODEOWNERS, a key added then removed. Returns the head. */
  async function redWithHistorySecret(): Promise<string> {
    await shopRepo({ 'package.json': '{}', CODEOWNERS: '* @owner\n', '.github/workflows/ci.yml': GOOD_WORKFLOW });
    await commitAs(forge, shop, [
      { author: ALICE, files: { 'src/config.js': `const k = "${KEY}";\n` }, message: 'wip' },
    ]);
    return commitAs(forge, shop, [{ author: BOB, files: { 'src/config.js': 'const k = process.env.K;\n' } }]);
  }

  // A red baseline: the build passes, two tests fail in every run.
  const RED = report({ level: 2, baseline: { build: true, failing: 2, flaky: 0 } });

  it('(bu) a secret in history: the pull request waits for the acknowledgement, then opens at level 2', async () => {
    const head = await redWithHistorySecret();
    current = run({ appCommit: head });

    // Not acknowledged: nothing pushed, nothing rendered.
    await refusedWith(RED, 'history-unacknowledged');
    expect(renders).toEqual([]);
    expect(new OnboardRefused('history-unacknowledged').reason).toBe('checks');

    // The run module's pre-step gate says the same, before any model call.
    const store = {
      getAcceptedBrief: async () => (acceptance ? ({ body: { acceptance } } as unknown as Brief) : null),
    };
    const now = () => new Date('2026-12-01T00:00:00Z');
    const config = appliedConfig(control);
    expect(await onboardStepFacts({ forge, store, now }, { run: current, repo: shop, config })).toEqual({
      ok: false,
      why: 'unacknowledged',
    });

    // The accepted estimate holds the scan's fixed line: acknowledged.
    const { gitDir } = await forge.mirror(shop);
    const scan = await scanHistory(gitDir, head);
    if (!scan.ok) throw new Error('scan');
    acceptance = ['A secret finding opens no pull request', ackLine(scan)];
    const facts = await onboardStepFacts({ forge, store, now }, { run: current, repo: shop, config });
    expect(facts).toMatchObject({ ok: true, gate: 'acknowledged' });

    const { pr } = await publisher.publishOnboarding(RUN_ID, RED);
    // A red baseline still onboards: level 2 (failing tests keep it below 3).
    expect(renders[0]?.level).toBe(2);
    const body = forge.prText(control, pr.number).body;
    expect(body).toContain('Level: 2; proposed triggers: request');
    expect(body).toContain('no-failing-tests');
    expect(body).toContain('acknowledged by the accepted estimate');
    expect(body).not.toContain(KEY);
    const policy = await show(control, '.factory/policies/local.yaml');
    expect(policy).toContain('shop: { triggers: [request] }');

    // Once a person merges it: a `ci-failure` event starts nothing; `request` does.
    const merged = appliedConfig(control, { shop });
    merged.policy.apps.shop = { triggers: ['request'] };
    expect(triggerAllowed(merged, 'shop', 'ci-failure')).toBe(false);
    expect(triggerAllowed(merged, 'shop', 'request')).toBe(true);
  });

  it('a fingerprint for other findings does not acknowledge these', async () => {
    const head = await redWithHistorySecret();
    current = run({ appCommit: head });
    acceptance = [
      `History secret scan: 1 likely secret(s) in 1 commit(s); fingerprint ${'0'.repeat(64)}. Accepting acknowledges them: rotate them first.`,
    ];
    await refusedWith(RED, 'history-unacknowledged');
  });

  it('the accepted estimate’s colour and related apps reach the render', async () => {
    current = run({ appCommit: await shopRepo({ 'package.json': '{}' }) });
    onboardApp = { display: { color: 'orange' }, related: ['core'] };
    await publisher.publishOnboarding(RUN_ID, report());
    expect(renders[0]?.onboardApp).toEqual(onboardApp);
  });

  it('on an OFS control repo (the wiring: v08 and ofs both), the entry gets them', async () => {
    const ofsControl: Repo = { owner: 'owner', name: 'ofs-control' };
    await forge.addRepo(ofsControl, { ...ofsControlFiles(), 'README.md': '# control\n' });
    current = run({ appCommit: await shopRepo({ 'package.json': '{}' }) });
    onboardApp = { display: { color: 'orange' }, related: ['web'] };
    const both = createControlPublisher({
      config: { controlRepo: ofsControl },
      store: {
        getRun: async (id) => (id === current.id ? current : null),
        getWorkItem: async (id) => (id === item.id ? item : null),
        updateRun: async () => current,
      },
      forge,
      factory: { current: () => appliedConfig(ofsControl) },
      spec: { renderOnboarding: fakeRender },
      v08: {
        store: { getAcceptedBrief: async () => ({ body: { acceptance, onboardApp } }) as unknown as Brief },
        forge,
        owner: OWNER,
        now: () => new Date('2026-12-01T00:00:00Z'),
      },
      ofs: { format: () => 'ofs', forge },
    });
    const { pr } = await both.publishOnboarding(RUN_ID, report());
    const yaml = (
      await git(['show', `refs/heads/${pr.headRef}:.factory/factory.yaml`], { gitDir: forge.originDir(ofsControl) })
    ).stdout;
    expect(yaml).toContain('          display:\n            color: orange\n          related: [web]\n');
  });

  it('without them in the accepted estimate the render gets none', async () => {
    current = run({ appCommit: await shopRepo({ 'package.json': '{}' }) });
    await publisher.publishOnboarding(RUN_ID, report());
    expect(Object.hasOwn(renders[0] ?? {}, 'onboardApp')).toBe(false);
  });

  it('a red build still onboards, at level 1, taking requests, marked untested', async () => {
    const sha = await shopRepo({ 'package.json': '{}' });
    current = run({ appCommit: sha });
    const { pr } = await publisher.publishOnboarding(
      RUN_ID,
      report({ level: 1, baseline: { build: false, failing: 0, flaky: 0 } }),
    );
    expect(renders[0]?.level).toBe(1);
    expect(forge.prText(control, pr.number).body).toContain('Level: 1; proposed triggers: request');
    expect(forge.prText(control, pr.number).body).toContain(LEVEL_1_UNTESTED);
    expect(await show(control, '.factory/policies/local.yaml')).toContain(
      'shop: { triggers: [request], untested: true }',
    );
  });

  it('level 3 from the service’s own checks: the three event kinds, never backlog, schedule or alert', async () => {
    const sha = await shopRepo({
      'package.json': '{}',
      CODEOWNERS: '* @owner\n',
      '.github/workflows/ci.yml': GOOD_WORKFLOW,
    });
    forge.setBranchRules(shop, 'main', { ...FAKE_DEFAULT_RULES, requiredChecks: [] });
    current = run({ appCommit: sha });
    const smoke = { ...report({ baseline: { build: true, failing: 0, flaky: 1 } }), smoke: 'passed' };
    const { pr } = await publisher.publishOnboarding(RUN_ID, smoke as OnboardReport);
    expect(renders[0]?.level).toBe(3);
    const policy = await show(control, '.factory/policies/local.yaml');
    expect(policy).toContain('shop: { triggers: [request, ci-failure, dependency-update, security-update] }');
    for (const t of ['backlog', 'schedule', 'alert']) expect(policy).not.toContain(t);
    expect(forge.prText(control, pr.number).body).toContain('failed: required-contract-check');
    // No licence check of the repo's own: the kit's is proposed (request ahead-v08-kit 5).
    expect(forge.prText(control, pr.number).body).toContain(
      '- Licence check: none found; proposed: commit the kit’s `licence-check` workflow',
    );
  });

  it('level 4 with a required e2e check; the Policy still lists no auto-merge app', async () => {
    const sha = await shopRepo({ CODEOWNERS: '* @owner\n', '.github/workflows/ci.yml': GOOD_WORKFLOW });
    forge.setBranchRules(shop, 'main', { ...FAKE_DEFAULT_RULES, requiredChecks: ['e2e'] });
    current = run({ appCommit: sha });
    const r = { ...report({ baseline: { build: true, failing: 0, flaky: 0 } }), smoke: 'passed' };
    const { pr } = await publisher.publishOnboarding(RUN_ID, r as OnboardReport);
    expect(renders[0]?.level).toBe(4);
    expect(forge.prText(control, pr.number).body).toContain('may be listed in `mergeTiers.autoMerge.apps`, by you');
    expect(await show(control, '.factory/policies/local.yaml')).not.toContain('autoMerge');
  });

  it('without a smoke result (a v0.3 report) the level stays at 2 however ready the repo is', async () => {
    const sha = await shopRepo({ CODEOWNERS: '* @owner\n', '.github/workflows/ci.yml': GOOD_WORKFLOW });
    current = run({ appCommit: sha });
    await publisher.publishOnboarding(RUN_ID, report({ baseline: { build: true, failing: 0, flaky: 0 } }));
    expect(renders[0]?.level).toBe(2);
  });

  it('inv-77: a render that grants more than the level, or touches another app, is refused', async () => {
    const sha = await shopRepo({ 'package.json': '{}' });
    current = run({ appCommit: sha });
    render = (i) => fakeRender({ ...i, level: 3 });
    await refusedWith(report(), 'render');
    render = (i) => {
      const r = fakeRender(i);
      if (!r.ok) return r;
      const policy = r.files['.factory/policies/local.yaml']?.replace(
        'core: { triggers: [request] }',
        'core: { triggers: [request, ci-failure] }',
      );
      return { ok: true, files: { ...r.files, '.factory/policies/local.yaml': policy ?? '' } };
    };
    await refusedWith(report(), 'render');
  });

  it('step 5: HANDOVER.md with the four exit checks, the conventions and verify skills; none rewritten', async () => {
    await shopRepo({ 'package.json': '{}' });
    const head = await commitAs(forge, shop, [
      { author: ALICE, files: { 'src/a.js': '1\n', 'src/b.js': '1\n' }, message: 'feat: a' },
      { author: BOB, files: { 'src/a.js': '2\n', 'src/b.js': '2\n' }, message: 'fix: b' },
      { author: ALICE, files: { 'src/a.js': '3\n', 'src/b.js': '3\n' }, message: 'chore: c' },
    ]);
    current = run({ appCommit: head });
    const { pr } = await publisher.publishOnboarding(RUN_ID, report());
    expect([...pr.files].sort()).toEqual(
      [
        '.factory/factory.yaml',
        '.factory/policies/local.yaml',
        REPORT_PATH,
        HANDOVER_PATH,
        CONVENTIONS_SKILL_PATH,
        verifySkillPath('shop'),
      ].sort(),
    );
    const handover = await show(control, HANDOVER_PATH);
    for (const check of ['Client-led change', 'Teach-back', 'Client primary', 'Two owners'])
      expect(handover).toContain(check);
    const conventions = await show(control, CONVENTIONS_SKILL_PATH);
    expect(conventions).toContain('`src/a.js` and `src/b.js` (3 times)');
    expect(conventions).not.toMatch(/Alice|Bob|example\.com/);
    const verify = await show(control, verifySkillPath('shop'));
    expect(verify).toContain('name: verify-shop');
    expect(verify).toContain('test: `pnpm test`');
    expect(forge.prText(control, pr.number).body).toContain('aggregates are not committed');
  });

  it('step 5 leaves a control repo’s own HANDOVER.md and conventions skill alone', async () => {
    control = { owner: 'owner', name: 'control2' };
    await forge.addRepo(control, {
      '.factory/factory.yaml': FACTORY_YAML,
      '.factory/policies/local.yaml': LOCAL_POLICY,
      [HANDOVER_PATH]: '# ours\n',
      [CONVENTIONS_SKILL_PATH]: '---\nname: conventions\ndescription: ours\n---\n',
    });
    publisher = make();
    const sha = await shopRepo({ 'package.json': '{}' });
    current = run({ appCommit: sha });
    const { pr } = await publisher.publishOnboarding(RUN_ID, report());
    expect(pr.files).not.toContain(HANDOVER_PATH);
    expect(pr.files).not.toContain(CONVENTIONS_SKILL_PATH);
    expect(pr.files).toContain(verifySkillPath('shop'));
  });

  it('inv-77: denied paths are in no checkout tar and no aggregate given to the step', async () => {
    deny = ['secrets/**', '.env'];
    await shopRepo({ 'package.json': '{}', 'secrets/prod.key': 'never\n', '.env': 'X=1\n', 'src/a.js': '1\n' });
    const head = await commitAs(forge, shop, [
      { author: ALICE, files: { 'secrets/prod.key': 'still never\n', 'src/a.js': '2\n' } },
    ]);
    const { gitDir } = await forge.mirror(shop);
    const entries = await readTar(await checkoutTar(gitDir, head, deny));
    const paths = entries.map((e) => e.path);
    expect(paths).toContain('src/a.js');
    expect(paths.filter((p) => p.startsWith('secrets/') || p === '.env')).toEqual([]);

    current = run({ appCommit: head });
    const config = appliedConfig(control);
    config.policy.deny = deny;
    const facts = await onboardStepFacts(
      { forge, store: { getAcceptedBrief: async () => null }, now: () => new Date('2026-12-01T00:00:00Z') },
      { run: current, repo: shop, config },
    );
    // `.env` is a history finding (a key file by name): unacknowledged with no accepted line.
    expect(facts).toEqual({ ok: false, why: 'unacknowledged' });
    const scan = await scanHistory(gitDir, head);
    if (!scan.ok) throw new Error('scan');
    const ok = await onboardStepFacts(
      {
        forge,
        store: { getAcceptedBrief: async () => ({ body: { acceptance: [ackLine(scan)] } }) as unknown as Brief },
        now: () => new Date('2026-12-01T00:00:00Z'),
      },
      { run: current, repo: shop, config },
    );
    expect(ok.ok).toBe(true);
    const text = JSON.stringify(ok);
    expect(text).toContain('src/a.js');
    expect(text).not.toContain('secrets');
    expect(text).not.toContain('.env');
  });

  it('a secret in the tree is still refused outright (v0.3 M1), acknowledged or not', async () => {
    const sha = await shopRepo({ 'src/config.js': `const k = "${KEY}";\n` });
    current = run({ appCommit: sha });
    const { gitDir } = await forge.mirror(shop);
    const scan = await scanHistory(gitDir, sha);
    if (!scan.ok) throw new Error('scan');
    acceptance = [ackLine(scan)];
    await refusedWith(report(), 'secret-finding');
  });

  it('an unreadable start commit is not clean', async () => {
    await shopRepo({ 'package.json': '{}' });
    current = run({ appCommit: 'c'.repeat(40) });
    await refusedWith(report(), 'unreadable');
  });
});
