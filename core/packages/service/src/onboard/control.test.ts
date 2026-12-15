// The control-repo pull request (plan-v0.3 §3.4 step 4; invariant 26): the service writes it from
// validated fields only, on `controlBranch`, exactly three files, merged by nobody here. A secret
// finding, a bad report, hidden text or a render outside the three files opens nothing.
// FakeForge (real git); the store and `renderOnboarding` (V3-2) are stubbed.
import {
  controlBranch,
  LEVEL_TRIGGERS,
  type OnboardingRender,
  type OnboardReport,
  onboardingReportPath,
  type Repo,
  type Run,
  type SpecApi,
  type WorkItem,
} from '@asf/api';
import { git } from '@asf/seams';
import { FakeForge, fakeRepo } from '@asf/seams/fakes';
import { renderOnboarding } from '@asf/spec';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ControlPublisher } from '../context.js';
import { type ControlPrPatch, controlFiles, createControlPublisher, OnboardRefused } from './control.js';
import { appliedConfig, OWNER, RUN_ID, recordingLog, report, run, workItem } from './testing/fixtures.js';

const FACTORY_YAML = 'apiVersion: factory/v1\nkind: Factory\nspec:\n  apps:\n    core: { repo: . }\n';
const LOCAL_POLICY = 'apiVersion: factory/v1\nkind: Policy\nspec:\n  apps:\n    core: { triggers: [request] }\n';
const REPORT_PATH = onboardingReportPath('shop');

/** A stand-in for V3-2's `renderOnboarding`: adds one app, renders free text as code spans. */
function fakeRender(i: OnboardingRender): ReturnType<SpecApi['renderOnboarding']> {
  const triggers = `[${LEVEL_TRIGGERS[i.level].join(', ')}]`;
  return {
    ok: true,
    files: {
      '.factory/factory.yaml': `${i.factoryYaml.toString()}    ${i.app}: { repo: https://github.com/${i.repo.owner}/${i.repo.name} }\n`,
      '.factory/policies/local.yaml': `${i.localPolicy.toString()}    ${i.app}: { triggers: ${triggers}${i.level === 1 ? ', untested: true' : ''} }\n`,
      [onboardingReportPath(i.app)]: [
        `# Onboarding report: ${i.app} (${i.key})`,
        '',
        `Level ${i.level}.`,
        ...i.report.commands.map((c) => `- ${c.kind}: \`${c.command}\``),
        ...i.report.gaps.map((g) => `- gap: \`${g}\``),
        '',
      ].join('\n'),
    },
  };
}

/** The real template's two files (V3-2), for the tests that render with `renderOnboarding`. */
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

describe('ControlPublisher', () => {
  let forge: FakeForge;
  let control: Repo;
  let shop: Repo;
  let current: Run;
  let item: WorkItem;
  /** The onboarding item's repository column (v0.8 inv-70: no request text). */
  let onboardRepo: Repo | null;
  let patches: ControlPrPatch[];
  let renders: OnboardingRender[];
  let render: SpecApi['renderOnboarding'];
  let runReads: number;
  let killAfterReads: number | null;
  let publisher: ControlPublisher;
  let log: ReturnType<typeof recordingLog>;
  let base: string;
  /** Issue 24: the applied policy's `onboarding.secretScan`; null: none declared. */
  let secretScan: Record<string, { fixtures: string[]; reason: string }> | null;

  beforeEach(async () => {
    forge = new FakeForge({ owner: OWNER });
    control = fakeRepo('owner');
    shop = { owner: 'owner', name: 'shop' };
    ({ sha: base } = await forge.addRepo(control, {
      '.factory/factory.yaml': FACTORY_YAML,
      '.factory/policies/local.yaml': LOCAL_POLICY,
      'README.md': '# control\n',
    }));
    const { sha: shopHead } = await forge.addRepo(shop, { 'package.json': '{}' });
    current = run({ appCommit: shopHead });
    item = workItem();
    onboardRepo = { owner: 'owner', name: 'shop' };
    patches = [];
    renders = [];
    render = fakeRender;
    runReads = 0;
    killAfterReads = null;
    secretScan = null;
    log = recordingLog();
    publisher = createControlPublisher({
      config: { controlRepo: control },
      store: {
        getRun: async (id) => {
          runReads += 1;
          if (killAfterReads !== null && runReads > killAfterReads) current = { ...current, state: 'cancelled' };
          return id === current.id ? current : null;
        },
        getWorkItem: async (id) => (id === item.id ? { ...item, onboardRepo } : null),
        updateRun: async (_id, patch) => {
          patches.push(patch);
          current = { ...current, controlPrNumber: patch.controlPrNumber ?? current.controlPrNumber };
          return current;
        },
      },
      forge,
      factory: {
        current: () => {
          const c = appliedConfig(control);
          return secretScan ? { ...c, policy: { ...c.policy, onboarding: { secretScan } } } : c;
        },
      },
      spec: {
        renderOnboarding: (i) => {
          renders.push(i);
          return render(i);
        },
      },
      log,
    });
  });
  afterEach(() => forge.cleanup());

  const branch = () => controlBranch(item.key, RUN_ID);
  const branches = async (r: Repo) => (await forge.listBranches(r)).map((b) => b.name).sort();

  async function refused(r: OnboardReport | unknown, check: string): Promise<void> {
    const err = await publisher.publishOnboarding(RUN_ID, r as OnboardReport).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(OnboardRefused);
    expect((err as OnboardRefused).check).toBe(check);
    // Nothing pushed, no pull request in either repo, nothing recorded.
    expect(await branches(control)).toEqual(['main']);
    expect(await forge.listOpenPRs(control)).toEqual([]);
    expect(await forge.listOpenPRs(shop)).toEqual([]);
    expect(patches).toEqual([]);
  }

  it('opens the control-repo pull request with exactly the three files, on the control branch', async () => {
    const { pr } = await publisher.publishOnboarding(RUN_ID, report());
    expect(pr.headRef).toBe(branch());
    expect(pr.state).toBe('open');
    expect(pr.authorId).toBe(forge.appId);
    expect([...pr.files].sort()).toEqual(['.factory/factory.yaml', '.factory/policies/local.yaml', REPORT_PATH].sort());

    const origin = forge.originDir(control);
    const head = (await git(['rev-parse', `refs/heads/${branch()}`], { gitDir: origin })).stdout.trim();
    expect((await git(['rev-parse', `${head}^`], { gitDir: origin })).stdout.trim()).toBe(base);
    const yaml = (await git(['show', `${head}:.factory/factory.yaml`], { gitDir: origin })).stdout;
    expect(yaml).toBe(`${FACTORY_YAML}    shop: { repo: https://github.com/owner/shop }\n`);
    const policy = (await git(['show', `${head}:.factory/policies/local.yaml`], { gitDir: origin })).stdout;
    expect(policy).toContain('shop: { triggers: [request] }');

    // The service records the number (the review poller finishes the run from it) and merges nothing.
    expect(patches).toEqual([{ controlPrNumber: pr.number }]);
    expect((await forge.getPR(control, pr.number)).state).toBe('open');
    // The app repo is untouched here: its AGENTS.md pull request is the run module's, second.
    expect(await branches(shop)).toEqual(['main']);
  });

  it('renders from the masked report only; the pull request body carries no agent text', async () => {
    const token = `ghp_${'a'.repeat(36)}`;
    const r = report({
      gaps: [`token ${token} found in docs`],
      commands: [{ kind: 'test', command: `npm test ${token}` }],
    });
    const { pr } = await publisher.publishOnboarding(RUN_ID, r);
    const seen = renders[0] as OnboardingRender;
    expect(seen.app).toBe('shop');
    expect(seen.repo).toEqual(shop);
    expect(seen.level).toBe(2);
    expect(seen.key).toBe('ASF-7');
    expect(seen.factoryYaml.toString()).toBe(FACTORY_YAML);
    expect(JSON.stringify(seen.report)).not.toContain(token);
    expect(seen.report.gaps[0]).toContain('[github-token]');
    const { title, body } = forge.prText(control, pr.number);
    expect(title).toBe('ASF-7: onboard app shop (control repo)');
    expect(body).not.toContain('token');
    expect(body).not.toContain('npm test');
    expect(body).toContain('Level: 2; proposed triggers: request');
    expect(body).toContain('merges neither');
  });

  it('level 1 proposes request, and says plainly that tests may not check it', async () => {
    const { pr } = await publisher.publishOnboarding(RUN_ID, report({ level: 1 }));
    expect(renders[0]?.level).toBe(1);
    expect(forge.prText(control, pr.number).body).toContain('Level: 1; proposed triggers: request');
    expect(forge.prText(control, pr.number).body).toContain('may not be checked by tests');
    expect(forge.prText(control, pr.number).body).toContain('auto-merge never merges it');
    const origin = forge.originDir(control);
    const policy = (await git(['show', `refs/heads/${branch()}:.factory/policies/local.yaml`], { gitDir: origin }))
      .stdout;
    expect(policy).toContain('shop: { triggers: [request], untested: true }');
  });

  it('a secret finding opens no pull request and reads nothing', async () => {
    await refused(report({ secretFindings: 1 }), 'secret-finding');
    expect(renders).toEqual([]);
    expect(runReads).toBe(0);
  });

  it('M1: the service scans the committed tree itself; .gitattributes cannot hide a secret the agent did not report', async () => {
    const key = ['AKIA', 'Z7Q2EXAMPLE0FAKE'].join('');
    const leaky: Repo = { owner: 'owner', name: 'leaky' };
    const { sha } = await forge.addRepo(leaky, {
      '.gitattributes': '* binary -diff\n',
      'config.py': `key = "${key}"\n`,
      'blob.dat': `\u0000\u0001${key}\n`,
    });
    onboardRepo = { owner: 'owner', name: 'leaky' };
    current = run({ appCommit: sha });
    // The agent says 0 (a fooled agent, or a scan the repo blinded).
    await refused(report({ secretFindings: 0 }), 'secret-finding');
    expect(renders).toEqual([]);
    expect(await forge.listOpenPRs(leaky)).toEqual([]);
    const warned = log.lines.find((l) => l.event === 'onboard.secret_findings');
    expect(warned?.fields).toEqual({ runId: RUN_ID, findings: 2, files: 2 });
    expect(JSON.stringify(log.lines)).not.toContain(key);
  });

  it('M1: a start commit the service cannot read is not known to be clean', async () => {
    current = run({ appCommit: 'c'.repeat(40) });
    await refused(report(), 'unreadable');
  });

  it('refuses a report outside its schema (level 3, an extra field, a non-AGENTS.md path)', async () => {
    await refused({ ...report(), level: 3 }, 'invalid-report');
    await refused({ ...report(), note: 'hi' }, 'invalid-report');
    await refused(report({ agentsMd: ['.github/workflows/ci.yml'] }), 'invalid-report');
  });

  it('refuses hidden text in a free-text field (bidi, an HTML comment)', async () => {
    await refused(report({ gaps: ['ok ‮evil'] }), 'hidden-text');
    await refused(report({ commands: [{ kind: 'build', command: 'make <!-- hidden -->' }] }), 'hidden-text');
  });

  it('refuses a render that writes anything but the three files, or reports problems', async () => {
    render = (i) => {
      const r = fakeRender(i);
      return r.ok ? { ok: true, files: { ...r.files, '.github/workflows/ci.yml': 'on: push\n' } } : r;
    };
    await refused(report(), 'render');
    render = () => ({
      ok: false,
      problems: [
        { file: '.factory/factory.yaml', line: 1, rule: 'app-exists', layer: 'schema', message: 'm', fix: 'f' },
      ],
    });
    await refused(report(), 'render');
    render = (i) => {
      const r = fakeRender(i);
      return r.ok ? { ok: true, files: { ...r.files, [REPORT_PATH]: 'text ​ hidden\n' } } : r;
    };
    await refused(report(), 'hidden-text');
  });

  it('v0.5: the gate gaps are the service’s own; a report that claims the jobs exist changes none', async () => {
    const claims = report({
      gaps: [],
      commands: [{ kind: 'lint', command: 'node .github/code-health/compare.mjs' }],
    });
    const { pr } = await publisher.publishOnboarding(RUN_ID, claims);
    expect(renders[0]?.serviceGaps).toEqual([
      'code-health-job-missing',
      'code-health-not-required',
      'diff-coverage-missing',
    ]);
    expect(forge.prText(control, pr.number).body).toContain(
      'Gate gaps the service found itself: code-health-job-missing, code-health-not-required, diff-coverage-missing',
    );
  });

  it('v0.5: the gaps are read from the new repo, not the control repo', async () => {
    const ready: Repo = { owner: 'owner', name: 'ready' };
    const { sha } = await forge.addRepo(ready, {
      '.github/workflows/code-health.yml': 'name: code-health\n',
      '.github/workflows/diff-coverage.yaml': 'name: diff-coverage\n',
    });
    forge.setBranchRules(ready, 'main', {
      ...(await forge.branchRules(ready, 'main')),
      requiredChecks: ['code-health'],
    });
    onboardRepo = { owner: 'owner', name: 'ready' };
    current = run({ appCommit: sha });
    const { pr } = await publisher.publishOnboarding(RUN_ID, report());
    expect(renders[0]?.serviceGaps).toEqual([]);
    expect(forge.prText(control, pr.number).body).toContain('Gate gaps the service found itself: none');
  });

  it('v0.5: a rendered Policy that adds or changes `autoMerge` (its `apps` above all) is refused', async () => {
    render = (i) => {
      const r = fakeRender(i);
      if (!r.ok) return r;
      const policy = `${r.files['.factory/policies/local.yaml']}  mergeTiers:\n    autoMerge: { apps: [${i.app}], paths: ['docs/**'], maxLines: 50, require: [] }\n`;
      return { ok: true, files: { ...r.files, '.factory/policies/local.yaml': policy } };
    };
    await refused(report(), 'render');
  });

  it('refuses a run that is not an onboarding run, not running, or whose repository is unreadable', async () => {
    item = workItem({ route: 'brief' });
    await refused(report(), 'not-onboarding');
    item = workItem();
    const live = current;
    current = { ...live, state: 'cancelled' };
    await refused(report(), 'run-ended');
    current = live;
    onboardRepo = { owner: '-owner', name: 'shop' };
    await refused(report(), 'unreadable');
    onboardRepo = null;
    await refused(report(), 'unreadable');
  });

  it('refuses an app the applied config already lists', async () => {
    publisher = createControlPublisher({
      config: { controlRepo: control },
      store: {
        getRun: async () => current,
        getWorkItem: async () => ({ ...item, onboardRepo }),
        updateRun: async () => current,
      },
      forge,
      factory: { current: () => appliedConfig(control, { shop }) },
      spec: { renderOnboarding: fakeRender },
    });
    await refused(report(), 'app-exists');
  });

  it('pushes nothing when the run is killed before the push', async () => {
    killAfterReads = 1;
    await refused(report(), 'run-ended');
  });

  it('publishes again idempotently (a requeued run), and never forces a moved branch', async () => {
    const first = await publisher.publishOnboarding(RUN_ID, report());
    const head = (await forge.listBranches(control)).find((b) => b.name === branch())?.sha;
    const again = await publisher.publishOnboarding(RUN_ID, report());
    expect(again.pr.number).toBe(first.pr.number);
    expect((await forge.listBranches(control)).find((b) => b.name === branch())?.sha).toBe(head);
    expect((await forge.listOpenPRs(control)).length).toBe(1);

    const err = await publisher.publishOnboarding(RUN_ID, report({ level: 1 })).then(
      () => null,
      (e: unknown) => e,
    );
    expect((err as OnboardRefused).check).toBe('branch-moved');
    expect((await forge.listBranches(control)).find((b) => b.name === branch())?.sha).toBe(head);
  });

  it('controlFiles keeps exactly the three paths', () => {
    const three = { '.factory/factory.yaml': 'a', '.factory/policies/local.yaml': 'b', [REPORT_PATH]: 'c' };
    expect(controlFiles(three, 'shop')).toEqual(three);
    expect(controlFiles({ ...three, 'AGENTS.md': 'x' }, 'shop')).toBeNull();
    expect(controlFiles({ '.factory/factory.yaml': 'a', '.factory/policies/local.yaml': 'b' }, 'shop')).toBeNull();
    expect(controlFiles({ ...three, [REPORT_PATH]: '' }, 'shop')).toBeNull();
    expect(controlFiles(three, 'web')).toBeNull();
  });

  it('suggests a run reason per refusal (a secret finding fails `checks`)', () => {
    expect(new OnboardRefused('secret-finding').reason).toBe('checks');
    expect(new OnboardRefused('hidden-text').reason).toBe('hidden-text');
    expect(log.lines).toEqual([]);
  });

  it('with the real template (V3-2): one app added, triggers by level, free text only as code', async () => {
    const factoryYaml = [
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
    const localPolicy = [
      'apiVersion: asf.dev/v1alpha1',
      'kind: Policy',
      'metadata: { name: local }',
      'spec:',
      '  apps:',
      '    my-app: { triggers: [request] }',
      '  ceilings: { maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3, models: [tier/coding-mid] }',
      '',
    ].join('\n');
    const real = fakeRepo('owner');
    await forge.addRepo(real, { '.factory/factory.yaml': factoryYaml, '.factory/policies/local.yaml': localPolicy });
    const p = createControlPublisher({
      config: { controlRepo: real },
      store: {
        getRun: async () => current,
        getWorkItem: async () => ({ ...item, onboardRepo }),
        updateRun: async () => current,
      },
      forge,
      factory: { current: () => appliedConfig(real) },
      spec: { renderOnboarding },
    });
    const { pr } = await p.publishOnboarding(RUN_ID, report({ level: 1, gaps: ['no `CODEOWNERS` file'] }));
    expect([...pr.files].sort()).toEqual(['.factory/factory.yaml', '.factory/policies/local.yaml', REPORT_PATH].sort());
    const origin = forge.originDir(real);
    const show = async (path: string) =>
      (await git(['show', `refs/heads/${branch()}:${path}`], { gitDir: origin })).stdout;
    const yaml = await show('.factory/factory.yaml');
    expect(yaml).toContain('shop');
    expect(yaml).toContain('https://github.com/owner/shop');
    expect(yaml).toContain("my-app: { repo: '.' }");
    const policy = await show('.factory/policies/local.yaml');
    expect(policy).toMatch(/shop:[\s\S]*triggers: \[request\]/);
    const md = await show(REPORT_PATH);
    expect(md).toContain('``no `CODEOWNERS` file``');
    expect(md).toContain('pnpm build');

    // Decision 75: the standard rules (reviews required) record no mark.
    expect(policy).not.toContain('reviews');
    expect(forge.prText(real, pr.number).body).not.toContain('Required reviews');
  });

  // Issue 24: the owner's declared fixtures, read from the applied config (never the agent).
  describe('secret-scan fixtures', () => {
    const TOKEN = ['ghp', '_', 'f'.repeat(36)].join('');
    const KEY = ['AKIA', 'Z7Q2EXAMPLE0FAKE'].join('');
    const PEM = ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' ');
    const DECLARED = { fixtures: ['test/**', '**/*.test.ts'], reason: 'fake tokens for the masking tests' };

    async function onboardTree(files: Record<string, string>, name = 'fx'): Promise<Repo> {
      const repo: Repo = { owner: 'owner', name };
      const { sha } = await forge.addRepo(repo, files);
      onboardRepo = repo;
      current = run({ appCommit: sha });
      secretScan = { [`https://github.com/owner/${name}`]: DECLARED };
      return repo;
    }

    it('hits in declared fixture paths do not block; the render and the body get the counts only', async () => {
      await onboardTree({
        'package.json': '{}',
        'test/auth.json': `{"t": "${TOKEN}"}\n`,
        'src/mask.test.ts': `const a = "${TOKEN}";\nconst b = "${KEY}";\n`,
      });
      const { pr } = await publisher.publishOnboarding(RUN_ID, report({ secretFindings: 0 }));
      expect(renders.at(-1)?.secretScan).toEqual({
        ...DECLARED,
        hits: [
          { rule: 'cloud-access-key', count: 1 },
          { rule: 'forge-token', count: 2 },
        ],
        paths: [
          { rule: 'cloud-access-key', path: 'src/mask.test.ts', count: 1 },
          { rule: 'forge-token', path: 'src/mask.test.ts', count: 1 },
          { rule: 'forge-token', path: 'test/auth.json', count: 1 },
        ],
      });
      const body = forge.prText(control, pr.number).body;
      expect(body).toContain('found nothing outside the fixture paths your policy declares');
      // Finding 3 of the review: the paths too (not secret), as code, never a value.
      expect(body).toContain('- Fixture hits by path:\n  - cloud-access-key `src/mask.test.ts` 1\n');
      expect(body).toContain('  - forge-token `test/auth.json` 1');
      expect(body).toContain('1 cloud-access-key, 2 forge-token');
      expect(log.lines.find((l) => l.event === 'onboard.secret_fixtures')?.fields).toEqual({ runId: RUN_ID, hits: 3 });
      expect(JSON.stringify([body, renders, log.lines])).not.toContain(TOKEN);
    });

    it('a real-looking key outside the fixture paths blocks, whatever the agent reported', async () => {
      await onboardTree({ 'test/auth.json': `{"t": "${TOKEN}"}\n`, 'src/config.py': `key = "${KEY}"\n` });
      await refused(report({ secretFindings: 0 }), 'secret-finding');
      expect(log.lines.find((l) => l.event === 'onboard.secret_findings')?.fields).toEqual({
        runId: RUN_ID,
        findings: 1,
        files: 1,
      });
    });

    it('a private key header, a .env file or a *.pem inside a fixture path still blocks', async () => {
      for (const [path, text] of [
        ['test/keys.json', `${PEM}\n`],
        ['test/.env.test', 'A=1\n'],
        ['test/cert.pem', `${TOKEN}\n`],
      ] as const) {
        await onboardTree({ 'package.json': '{}', [path]: text }, `fx-${path.replace(/[^a-z]/g, '')}`);
        await refused(report({ secretFindings: 0 }), 'secret-finding');
      }
    });

    it('fixtures declared for another repo change nothing', async () => {
      await onboardTree({ 'test/auth.json': `{"t": "${TOKEN}"}\n` });
      secretScan = { 'https://github.com/owner/other': DECLARED };
      await refused(report({ secretFindings: 0 }), 'secret-finding');
    });

    it('with the real template: the report lists the globs and the reason as code, and the hits', async () => {
      await onboardTree({ 'package.json': '{}', 'test/auth.json': `{"t": "${TOKEN}"}\n` });
      const r = renderOnboarding({
        factoryYaml: Buffer.from(REAL_FACTORY),
        localPolicy: Buffer.from(REAL_POLICY),
        app: 'shop',
        repo: { owner: 'owner', name: 'fx' },
        level: 1,
        report: report({ level: 1 }),
        key: item.key,
        secretScan: {
          ...DECLARED,
          hits: [{ rule: 'forge-token', count: 1 }],
          paths: [{ rule: 'forge-token', path: 'test/auth.json', count: 1 }],
        },
      });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const md = r.files[REPORT_PATH] ?? '';
      expect(md).toContain('## Secret-scan fixtures');
      expect(md).toContain('- Reason: `fake tokens for the masking tests`');
      expect(md).toContain('- Globs: `test/**`, `**/*.test.ts`');
      expect(md).toContain("- Fixture hits in the tree at the run's start commit: 1 forge-token");
      expect(md).toContain('- Secret-scan fixture hits: 1 (see below)');
      expect(md).toContain('- By path:\n  - forge-token `test/auth.json` 1');
      // A glob the policy would refuse never renders.
      const bad = renderOnboarding({
        factoryYaml: Buffer.from(REAL_FACTORY),
        localPolicy: Buffer.from(REAL_POLICY),
        app: 'shop',
        repo: { owner: 'owner', name: 'fx' },
        level: 1,
        report: report({ level: 1 }),
        key: item.key,
        secretScan: { fixtures: ['**'], reason: 'x', hits: [] },
      });
      expect(bad.ok).toBe(false);
    });
  });

  describe('decision 75: onboarding records the review mark', () => {
    const RELAXED = {
      requiresPR: true,
      approvals: 0,
      codeOwnerReview: false,
      appCanBypass: false,
      requiredChecks: ['ci'],
      blocksForcePush: true,
      blocksDeletion: true,
    };

    it('the standard rules: no mark passed to the render, no line in the body', async () => {
      const { pr } = await publisher.publishOnboarding(RUN_ID, report());
      expect(renders.at(-1)).not.toHaveProperty('reviews');
      expect(forge.prText(control, pr.number).body).not.toContain('Required reviews');
    });

    it('relaxed reviews on the new repo: the render gets optional; the body records it', async () => {
      forge.setBranchRules(shop, 'main', RELAXED);
      render = (i) => {
        const r = fakeRender(i);
        if (!r.ok) return r;
        const policy = r.files['.factory/policies/local.yaml'] as string;
        return {
          ok: true,
          files: {
            ...r.files,
            '.factory/policies/local.yaml': policy.replace(
              /(\s+shop: \{ triggers: \[[^\]]*\]) \}/,
              '$1, reviews: optional }',
            ),
          },
        };
      };
      const { pr } = await publisher.publishOnboarding(RUN_ID, report());
      expect(renders.at(-1)?.reviews).toBe('optional');
      expect(forge.prText(control, pr.number).body).toContain('marks it `reviews: optional` (decision 75)');
      const origin = forge.originDir(control);
      const policy = (await git(['show', `refs/heads/${branch()}:.factory/policies/local.yaml`], { gitDir: origin }))
        .stdout;
      expect(policy).toContain('shop: { triggers: [request], reviews: optional }');
    });

    it('a render that drops, adds or moves the mark is refused (defence in depth)', async () => {
      // Relaxed repo, render without the mark.
      forge.setBranchRules(shop, 'main', RELAXED);
      await refused(report(), 'render');
      // Standard repo, render that adds the mark.
      forge.setBranchRules(shop, 'main', { ...RELAXED, approvals: 1, codeOwnerReview: true });
      render = (i) => {
        const r = fakeRender(i);
        if (!r.ok) return r;
        const policy = r.files['.factory/policies/local.yaml'] as string;
        return {
          ok: true,
          files: {
            ...r.files,
            '.factory/policies/local.yaml': policy.replace(
              /(\s+shop: \{ triggers: \[[^\]]*\]) \}/,
              '$1, reviews: optional }',
            ),
          },
        };
      };
      await refused(report(), 'render');
    });

    it('rules the forge cannot read record nothing (reviews stay required)', async () => {
      const real = forge.branchRules.bind(forge);
      forge.branchRules = async (r, b) => {
        if (r.name === 'shop') throw new Error('unavailable');
        return real(r, b);
      };
      await publisher.publishOnboarding(RUN_ID, report());
      expect(renders.at(-1)).not.toHaveProperty('reviews');
    });
  });
});
