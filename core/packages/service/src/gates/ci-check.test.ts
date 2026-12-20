// The CI credential check (plan §11, invariant 14): one failing fixture per check rule, on
// FakeForge; then `Gates.ciCheck` with its per-tree cache and log row on the real store.
import { type Forge, ForgeError, type Repo } from '@asf/seams';
import { FakeForge, fakeRepo } from '@asf/seams/fakes';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeHarness } from '../review/testing/context.js';
import { baseUrl, freshDatabase, type TestDb } from '../review/testing/db.js';
import { EMPTY_TREE_SHA, formatCiFailure, runCiCheck } from './ci-check.js';
import { checkCodeowners, codeownersPatternMatches, touchesOwnerPath } from './codeowners.js';
import { CI_CHECK_TTL_MS, ciCheckKey } from './gates.js';

const WORKFLOW = `on: [push, pull_request]
permissions: { contents: read }
jobs:
  test:
    runs-on: ubuntu-latest
    steps: [{ run: make test }]
`;

describe('runCiCheck', () => {
  let forge: FakeForge;
  let repo: Repo;
  const owner = () => ({ ...forge.owner });
  const rules = async (f: Forge = forge) =>
    (await runCiCheck({ forge: f, repo, owner: owner() })).failures.map((x) => `${x.file}:${x.rule}`);

  beforeEach(async () => {
    forge = new FakeForge();
    repo = fakeRepo(forge.owner.login);
    await forge.addRepo(repo, { CODEOWNERS: `* @${forge.owner.login}\n`, '.github/workflows/ci.yml': WORKFLOW });
  });
  afterEach(async () => {
    await forge.cleanup();
  });

  it('passes a repo set up as §11 says, and reports the .github tree', async () => {
    const r = await runCiCheck({ forge, repo, owner: owner() });
    expect(r.failures).toEqual([]);
    expect(r.treeSha).toMatch(/^[0-9a-f]{40}$/);
    expect(r.treeSha).not.toBe(EMPTY_TREE_SHA);
  });

  it('rule 4, decision 94: a custom runner label passes only when declared for the repo', async () => {
    await forge.pushAs(repo, 'main', {
      authorId: forge.owner.id,
      files: { '.github/workflows/ci.yml': WORKFLOW.replace('ubuntu-latest', 'asf-ci') },
    });
    expect(await rules()).toEqual(['.github/workflows/ci.yml:workflow-self-hosted']);
    const declared = await runCiCheck({ forge, repo, owner: owner(), ciRunners: ['asf-ci'] });
    expect(declared.failures).toEqual([]);
    const other = await runCiCheck({ forge, repo, owner: owner(), ciRunners: ['other-box'] });
    expect(other.failures.map((x) => x.rule)).toEqual(['workflow-self-hosted']);
  });

  it('rule 1: an administration or workflows permission fails, at any level', async () => {
    forge.setInstallation(repo, { permissions: { contents: 'write', administration: 'read', workflows: 'write' } });
    expect(await rules()).toEqual([
      'github:installation:app-permission-administration',
      'github:installation:app-permission-workflows',
    ]);
  });

  it('rule 1: an actions or secrets permission fails: the App must not dispatch workflows (review m4)', async () => {
    forge.setInstallation(repo, { permissions: { contents: 'write', actions: 'write', secrets: 'read' } });
    expect(await rules()).toEqual([
      'github:installation:app-permission-actions',
      'github:installation:app-permission-secrets',
    ]);
  });

  it("rule 1: an installation on someone else's account fails", async () => {
    forge.setInstallation(repo, { ownerId: 555 });
    expect(await rules()).toEqual(['github:installation:installation-owner']);
  });

  it('rule 2: no pull request required fails', async () => {
    forge.setBranchRules(repo, 'main', {
      requiresPR: false,
      approvals: 1,
      codeOwnerReview: true,
      appCanBypass: false,
      requiredChecks: [],
    });
    expect(await rules()).toEqual(['github:rulesets:branch-requires-pr']);
  });

  it('rule 2: zero approvals fails', async () => {
    forge.setBranchRules(repo, 'main', {
      requiresPR: true,
      approvals: 0,
      codeOwnerReview: true,
      appCanBypass: false,
      requiredChecks: [],
    });
    expect(await rules()).toEqual(['github:rulesets:branch-approvals']);
  });

  // Issue #35: ruleset 1 at count 0 that keeps code-owner review and the last-push approval reads
  // as one approval (forge-github `mapping.test.ts`): it passes rule 2 where it failed
  // `branch-approvals` before. GitHub still asks for an approval from someone other than the last
  // pusher, and the code-owner rule with `CODEOWNERS` naming the owner asks for the owner's.
  it('rule 2 (issue #35): count 0 + code-owner review + last-push approval passes', async () => {
    forge.setBranchRules(repo, 'main', {
      requiresPR: true,
      approvals: 1,
      codeOwnerReview: true,
      appCanBypass: false,
      requiredChecks: [],
    });
    expect(await rules()).toEqual([]);
  });

  it('rule 2: no code-owner review fails', async () => {
    forge.setBranchRules(repo, 'main', {
      requiresPR: true,
      approvals: 1,
      codeOwnerReview: false,
      appCanBypass: false,
      requiredChecks: [],
    });
    expect(await rules()).toEqual(['github:rulesets:branch-code-owner-review']);
  });

  it('rule 2: an App bypass fails, and an unreadable bypass list fails closed', async () => {
    forge.setBranchRules(repo, 'main', {
      requiresPR: true,
      approvals: 1,
      codeOwnerReview: true,
      appCanBypass: true,
      requiredChecks: [],
    });
    expect(await rules()).toEqual(['github:rulesets:branch-app-bypass']);
    forge.setBranchRules(repo, 'main', {
      requiresPR: true,
      approvals: 1,
      codeOwnerReview: true,
      appCanBypass: null,
      requiredChecks: [],
    });
    expect(await rules()).toEqual(['github:rulesets:branch-app-bypass']);
  });

  describe('decision 75: rule 2 per the reviews mark', () => {
    /** Relaxed by the client: no review; a pull request, checks, force-push and deletion blocks kept. */
    const RELAXED = {
      requiresPR: true,
      approvals: 0,
      codeOwnerReview: false,
      appCanBypass: false,
      requiredChecks: ['ci'],
      blocksForcePush: true,
      blocksDeletion: true,
    };
    /** The control repo's relaxed form (decision 75): 0 approvals, code-owner review kept. */
    const CONFIG_ONLY = { ...RELAXED, codeOwnerReview: true };
    const marked = async (reviews?: 'required' | 'optional') =>
      (await runCiCheck({ forge, repo, owner: owner(), ...(reviews ? { reviews } : {}) })).failures.map(
        (x) => `${x.file}:${x.rule}`,
      );

    it('unmarked (or required): a repo without required reviews fails as before', async () => {
      forge.setBranchRules(repo, 'main', RELAXED);
      const want = ['github:rulesets:branch-approvals', 'github:rulesets:branch-code-owner-review'];
      expect(await marked()).toEqual(want);
      expect(await marked('required')).toEqual(want);
    });

    it('optional: no required review passes; the standard rules pass too', async () => {
      forge.setBranchRules(repo, 'main', RELAXED);
      expect(await marked('optional')).toEqual([]);
      // Reviews kept: the relaxed repo's guards are not asked (as for an unmarked repo).
      forge.setBranchRules(repo, 'main', {
        ...RELAXED,
        approvals: 1,
        codeOwnerReview: true,
        requiredChecks: [],
        blocksForcePush: null,
      });
      expect(await marked('optional')).toEqual([]);
    });

    it('optional: status checks, the force-push and deletion blocks, a pull request and no bypass stay required', async () => {
      forge.setBranchRules(repo, 'main', {
        ...RELAXED,
        requiresPR: false,
        requiredChecks: [],
        blocksForcePush: false,
        blocksDeletion: null,
        appCanBypass: true,
      });
      expect(await marked('optional')).toEqual([
        'github:rulesets:branch-requires-pr',
        'github:rulesets:branch-required-checks',
        'github:rulesets:branch-force-push',
        'github:rulesets:branch-deletion',
        'github:rulesets:branch-app-bypass',
      ]);
      // A forge that does not say (no fields, unreadable checks) fails closed.
      const { blocksForcePush: _f, blocksDeletion: _d, ...silent } = RELAXED;
      forge.setBranchRules(repo, 'main', { ...silent, requiredChecks: null });
      expect(await marked('optional')).toEqual([
        'github:rulesets:branch-required-checks',
        'github:rulesets:branch-force-push',
        'github:rulesets:branch-deletion',
      ]);
    });

    it('optional: CODEOWNERS must still name the owner', async () => {
      forge.setBranchRules(repo, 'main', RELAXED);
      await forge.pushAs(repo, 'main', { authorId: forge.owner.id, files: { '.github/CODEOWNERS': '* @someone\n' } });
      expect(await marked('optional')).toEqual([
        '.github/CODEOWNERS:codeowners-config',
        '.github/CODEOWNERS:codeowners-other-owner',
      ]);
    });

    it('optional: owner-only rules for .factory/, .github/ and CODEOWNERS pass without `* @owner`, with code-owner review', async () => {
      // The control repo's setup: 0 approvals, code-owner review kept.
      forge.setBranchRules(repo, 'main', CONFIG_ONLY);
      const o = `@${forge.owner.login}`;
      await forge.pushAs(repo, 'main', {
        authorId: forge.owner.id,
        files: { '.github/CODEOWNERS': `/.factory/ ${o}\n/.github/ ${o}\n/CODEOWNERS ${o}\n` },
      });
      expect(await marked('optional')).toEqual([]);
      // Without code-owner review nothing makes the owner review the config: refused.
      forge.setBranchRules(repo, 'main', RELAXED);
      expect(await marked('optional')).toEqual(['.github/CODEOWNERS:codeowners-config-review']);
      // `* @owner` with code-owner review off stays as it is (getrusty's setup).
      await forge.pushAs(repo, 'main', { authorId: forge.owner.id, files: { '.github/CODEOWNERS': `* ${o}\n` } });
      expect(await marked('optional')).toEqual([]);
      await forge.pushAs(repo, 'main', {
        authorId: forge.owner.id,
        files: { '.github/CODEOWNERS': `/.factory/ ${o}\n/.github/ ${o}\n/CODEOWNERS ${o}\n` },
      });
      // Unmarked, the same file still needs `* @owner` (and the reviews).
      expect(await marked()).toEqual([
        'github:rulesets:branch-approvals',
        'github:rulesets:branch-code-owner-review',
        '.github/CODEOWNERS:codeowners-owner',
      ]);
      forge.setBranchRules(repo, 'main', CONFIG_ONLY);
      await forge.pushAs(repo, 'main', {
        authorId: forge.owner.id,
        files: { '.github/CODEOWNERS': `/.factory/ ${o}\n` },
      });
      expect(await marked('optional')).toEqual(['.github/CODEOWNERS:codeowners-config']);
    });
  });

  it('rule 2: CODEOWNERS missing, or not `* @owner`', async () => {
    const none = fakeRepo(forge.owner.login);
    await forge.addRepo(none, { 'README.md': 'x\n' });
    const r = await runCiCheck({ forge, repo: none, owner: owner() });
    expect(r.failures.map((x) => `${x.file}:${x.rule}`)).toEqual(['CODEOWNERS:codeowners-missing']);
    await forge.pushAs(repo, 'main', { authorId: forge.owner.id, files: { '.github/CODEOWNERS': '* @someone\n' } });
    expect(await rules()).toEqual(['.github/CODEOWNERS:codeowners-owner', '.github/CODEOWNERS:codeowners-other-owner']);
  });

  it('rule 3: a ref created outside factory/** fails; a probe that cannot run fails closed', async () => {
    forge.setRefCreate(repo, 'created');
    expect(await rules()).toEqual(['github:probe:probe-ref-created']);
    forge.setRefCreate(repo, 'refused');
    const broken = new Proxy(forge, {
      get(t, p, r) {
        if (p === 'probeRefCreate') return async () => Promise.reject(new ForgeError('unavailable', 'down'));
        return Reflect.get(t, p, r);
      },
    });
    expect(await rules(broken)).toEqual(['github:probe:data-unavailable']);
  });

  it('rule 4: an in-scope workflow that breaks a rule fails with file:line', async () => {
    await forge.pushAs(repo, 'main', {
      authorId: forge.owner.id,
      files: { '.github/workflows/ci.yml': WORKFLOW.replace('contents: read', 'contents: write') },
    });
    const r = await runCiCheck({ forge, repo, owner: owner() });
    expect(r.failures.map(formatCiFailure)).toEqual([
      '.github/workflows/ci.yml:2 workflow-permissions-write set every permission to read or none (or use `read-all`)',
    ]);
  });

  it('rule 4: an unparsable workflow fails; a non-workflow file is ignored', async () => {
    await forge.pushAs(repo, 'main', {
      authorId: forge.owner.id,
      files: { '.github/workflows/bad.yaml': 'on: [push\n', '.github/workflows/notes.md': 'on: [push\n' },
    });
    expect(await rules()).toEqual(['.github/workflows/bad.yaml:workflow-unparsable']);
  });

  it('an unreadable repo fails closed with no tree', async () => {
    const r = await runCiCheck({ forge, repo: { owner: 'owner', name: 'missing' }, owner: owner() });
    expect(r.treeSha).toBeNull();
    expect(r.failures.map((f) => f.rule)).toEqual(['data-unavailable']);
  });

  it('a repo with no .github folder reads as the empty tree', async () => {
    await forge.pushAs(repo, 'main', { authorId: forge.owner.id, deletes: ['.github/workflows/ci.yml'] });
    const r = await runCiCheck({ forge, repo, owner: owner() });
    expect(r).toMatchObject({ treeSha: EMPTY_TREE_SHA, failures: [] });
  });
});

describe('checkCodeowners', () => {
  it('needs `* @owner` and no rule for anyone else or for no one', () => {
    const f = (text: string) => checkCodeowners({ path: 'CODEOWNERS', text }, 'Octo').map((x) => `${x.line}:${x.rule}`);
    expect(f('# owners\n* @octo # me\n/docs/ @Octo\n')).toEqual([]);
    expect(f('* @octo\n/src/ @other\n')).toEqual(['2:codeowners-other-owner']);
    expect(f('* @octo\n/vendor/\n')).toEqual(['2:codeowners-other-owner']);
    expect(f('* @octo @other\n')).toEqual(['null:codeowners-owner', '1:codeowners-other-owner']);
    expect(f('/src/ @octo\n')).toEqual(['null:codeowners-owner']);
    // Unmarked and `required` are the same check.
    const r = (text: string) =>
      checkCodeowners({ path: 'CODEOWNERS', text }, 'Octo', 'required').map((x) => `${x.line}:${x.rule}`);
    expect(r('/.factory/ @octo\n/.github/ @octo\n/CODEOWNERS @octo\n')).toEqual(['null:codeowners-owner']);
  });

  it('decision 75, reviews optional: owner-only rules must cover .factory/, .github/ and CODEOWNERS', () => {
    const f = (text: string, path = 'CODEOWNERS') =>
      checkCodeowners({ path, text }, 'Octo', 'optional', true).map((x) => `${x.line}:${x.rule}`);
    // The control repo's file, and every accepted spelling of each folder.
    expect(f('/.factory/ @Octo\n/.github/ @Octo\n/CODEOWNERS @Octo\n')).toEqual([]);
    for (const [fa, gh] of [
      ['/.factory/', '/.github/'],
      ['.factory/', '.github/'],
      ['/.factory/**', '/.github/**'],
      ['.factory/**', '.github/**'],
    ]) {
      expect(f(`${fa} @octo\n${gh} @octo\nCODEOWNERS @octo\n`)).toEqual([]);
    }
    // `*` alone covers all three.
    expect(f('* @octo\n')).toEqual([]);
    expect(f('/.factory/ @octo\n/.github/ @octo\n/CODEOWNERS @octo\n', '.github/CODEOWNERS')).toEqual([]);
    // The root CODEOWNERS is covered even when .github/CODEOWNERS is in use (adding it is config).
    expect(f('/.factory/ @octo\n/.github/ @octo\n', '.github/CODEOWNERS')).toEqual(['null:codeowners-config']);
    // docs/CODEOWNERS in use: it and the root CODEOWNERS (which would supersede it) are covered.
    expect(f('/.factory/ @octo\n/.github/ @octo\nCODEOWNERS @octo\n', 'docs/CODEOWNERS')).toEqual([]);
    expect(
      f('/.factory/ @octo\n/.github/ @octo\n/CODEOWNERS @octo\n/docs/CODEOWNERS @octo\n', 'docs/CODEOWNERS'),
    ).toEqual([]);
    expect(f('/.factory/ @octo\n/.github/ @octo\n/docs/CODEOWNERS @octo\n', 'docs/CODEOWNERS')).toEqual([
      'null:codeowners-config',
    ]);
    expect(f('/.factory/ @octo\n/.github/ @octo\n/CODEOWNERS @octo\n', 'docs/CODEOWNERS')).toEqual([
      'null:codeowners-config',
    ]);
    // Something missing: one `codeowners-config` failure.
    expect(f('/.factory/ @octo\n/.github/ @octo\n')).toEqual(['null:codeowners-config']);
    expect(f('/.factory/ @octo\n/CODEOWNERS @octo\n')).toEqual(['null:codeowners-config']);
    expect(f('/.github/ @octo\n/CODEOWNERS @octo\n')).toEqual(['null:codeowners-config']);
    expect(f('/.factory/** @octo\n/.github/* @octo\n/CODEOWNERS @octo\n')).toEqual(['null:codeowners-config']);
    // Every rule still lists only the owner; a later rule cannot hand a covered path to someone else.
    expect(f('/.factory/ @octo\n/.github/ @octo\n/CODEOWNERS @octo\n/.github/ @other\n')).toEqual([
      '4:codeowners-other-owner',
    ]);
    expect(f('/.factory/ @octo\n/.github/ @octo\n/CODEOWNERS @octo\n/.factory/\n')).toEqual([
      '4:codeowners-other-owner',
    ]);
    // A rule that names someone else does not count as cover.
    expect(f('/.factory/ @octo @other\n/.github/ @octo\n/CODEOWNERS @octo\n')).toEqual([
      'null:codeowners-config',
      '1:codeowners-other-owner',
    ]);
    expect(checkCodeowners(null, 'Octo', 'optional').map((x) => x.rule)).toEqual(['codeowners-missing']);
    expect(checkCodeowners({ path: 'CODEOWNERS', text: '' }, 'Octo', 'optional')[0]?.fix).toBe(
      'list .factory/, .github/ and CODEOWNERS as owned by @Octo in CODEOWNERS',
    );
  });
});

const d = baseUrl ? describe : describe.skip;

d('Gates.ciCheck', () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await freshDatabase('gates');
  });
  afterAll(async () => {
    await db?.drop();
  });

  it('stores the result per .github tree, logs it, and reuses it within the TTL', async () => {
    const h = await makeHarness(db.store);
    let probes = 0;
    const probe = h.forge.probeRefCreate.bind(h.forge);
    h.forge.probeRefCreate = async (r, ref) => {
      probes += 1;
      return probe(r, ref);
    };
    const first = await h.ctx.gates.ciCheck('my-app');
    expect(first).toMatchObject({ passed: true, failures: [] });
    expect(first.treeSha).toBe(EMPTY_TREE_SHA);
    expect(await db.store.getAppCheck('my-app', 'ci-credentials', EMPTY_TREE_SHA)).toBeNull();
    const head = (await h.forge.defaultBranch(h.repo)).sha;
    const { gitDir } = await h.forge.mirror(h.repo);
    const key = await ciCheckKey(gitDir, head, EMPTY_TREE_SHA);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(await db.store.getAppCheck('my-app', 'ci-credentials', key as string)).toMatchObject({ result: 'pass' });
    const logged = (await db.store.listLog({})).filter((e) => e.event === 'ci_check.result');
    expect(logged.at(-1)?.data).toEqual({ app: 'my-app', treeSha: EMPTY_TREE_SHA, passed: true, failures: 0 });

    await h.ctx.gates.ciCheck('my-app');
    expect(probes).toBe(1);
    h.clock.advance(CI_CHECK_TTL_MS.pass);
    await h.ctx.gates.ciCheck('my-app');
    expect(probes).toBe(2);

    // A new .github tree is a new key: checked at once, and a failure is stored as such.
    await h.forge.pushAs(h.repo, 'main', {
      authorId: h.forge.owner.id,
      files: { '.github/workflows/ci.yml': 'on: pull_request_target\npermissions: {}\njobs: {}\n' },
    });
    const bad = await h.ctx.gates.ciCheck('my-app');
    expect(bad.passed).toBe(false);
    expect(bad.failures.map((f) => f.rule)).toEqual(['workflow-trigger']);
    expect(probes).toBe(3);
    const cached = await h.ctx.gates.ciCheck('my-app');
    expect(cached).toEqual(bad);
    await h.forge.cleanup();
  });

  it('m5: a changed root CODEOWNERS is a new key, checked at once, not a cached pass', async () => {
    const h = await makeHarness(db.store);
    let probes = 0;
    const probe = h.forge.probeRefCreate.bind(h.forge);
    h.forge.probeRefCreate = async (r, ref) => {
      probes += 1;
      return probe(r, ref);
    };
    expect(await h.ctx.gates.ciCheck('my-app')).toMatchObject({ passed: true, treeSha: EMPTY_TREE_SHA });
    expect(probes).toBe(1);
    // The `.github` tree is unchanged; only the root CODEOWNERS loses the owner's `*` rule.
    await h.forge.pushAs(h.repo, 'main', {
      authorId: h.forge.owner.id,
      files: { CODEOWNERS: `docs/ @${h.forge.owner.login}\n` },
    });
    const after = await h.ctx.gates.ciCheck('my-app');
    expect(after).toMatchObject({ passed: false, treeSha: EMPTY_TREE_SHA });
    expect(after.failures.map((f) => f.rule)).toContain('codeowners-owner');
    expect(probes).toBe(2);
    await h.forge.cleanup();
  });

  it('decision 75: the mark is in the key; a repo relaxed but no longer marked fails at once', async () => {
    const h = await makeHarness(db.store);
    // Past any pass an earlier test stored under the same key.
    h.clock.advance(3 * CI_CHECK_TTL_MS.pass);
    const current = h.config.current;
    if (!current) throw new Error('no config');
    const mark = (reviews?: 'optional') => {
      h.config.current = {
        ...current,
        policy: { ...current.policy, apps: { 'my-app': { triggers: ['request'], ...(reviews ? { reviews } : {}) } } },
      };
    };
    h.forge.setBranchRules(h.repo, 'main', {
      requiresPR: true,
      approvals: 0,
      codeOwnerReview: false,
      appCanBypass: false,
      requiredChecks: ['ci'],
      blocksForcePush: true,
      blocksDeletion: true,
    });
    expect((await h.ctx.gates.ciCheck('my-app')).failures.map((f) => f.rule)).toEqual([
      'branch-approvals',
      'branch-code-owner-review',
    ]);
    mark('optional');
    expect(await h.ctx.gates.ciCheck('my-app')).toMatchObject({ passed: true, failures: [] });
    const head = (await h.forge.defaultBranch(h.repo)).sha;
    const { gitDir } = await h.forge.mirror(h.repo);
    const plain = await ciCheckKey(gitDir, head, EMPTY_TREE_SHA);
    const optional = await ciCheckKey(gitDir, head, EMPTY_TREE_SHA, 'optional');
    expect(optional).not.toBe(plain);
    expect(await ciCheckKey(gitDir, head, EMPTY_TREE_SHA, 'required')).toBe(plain);
    // The mark removed within the pass TTL: the cached pass is not reused.
    mark();
    expect(await h.ctx.gates.ciCheck('my-app')).toMatchObject({ passed: false });
    await h.forge.cleanup();
  });

  it("decision 94: the repo's declared runner labels are in the key; removing them fails at once", async () => {
    const h = await makeHarness(db.store);
    h.clock.advance(5 * CI_CHECK_TTL_MS.pass);
    const current = h.config.current;
    if (!current) throw new Error('no config');
    const declare = (labels?: string[], url = `https://github.com/${h.repo.owner}/${h.repo.name}`) => {
      const { ciRunners: _drop, ...policy } = current.policy;
      h.config.current = {
        ...current,
        policy: { ...policy, ...(labels ? { ciRunners: { [url]: { labels, reason: 'one VM per job' } } } : {}) },
      };
    };
    await h.forge.pushAs(h.repo, 'main', {
      authorId: h.forge.owner.id,
      files: {
        '.github/workflows/ci.yml':
          'on: [push, pull_request]\npermissions: { contents: read }\njobs:\n  t:\n    runs-on: [self-hosted, asf-ci]\n    steps: [{ run: make }]\n',
      },
    });
    expect((await h.ctx.gates.ciCheck('my-app')).failures.map((f) => f.rule)).toEqual(['workflow-self-hosted']);
    // Declared for another repo: still refused.
    declare(['asf-ci'], 'https://github.com/someone/else');
    expect((await h.ctx.gates.ciCheck('my-app')).passed).toBe(false);
    // Declared for this repo, the URL in another case: passes.
    declare(['ASF-CI'], `https://github.com/${h.repo.owner.toUpperCase()}/${h.repo.name}`);
    const pass = await h.ctx.gates.ciCheck('my-app');
    expect(pass).toMatchObject({ passed: true, failures: [] });
    const head = (await h.forge.defaultBranch(h.repo)).sha;
    const { gitDir } = await h.forge.mirror(h.repo);
    const treeSha = pass.treeSha as string;
    const plain = await ciCheckKey(gitDir, head, treeSha);
    expect(await ciCheckKey(gitDir, head, treeSha, 'required', [])).toBe(plain);
    const withRunners = await ciCheckKey(gitDir, head, treeSha, 'required', ['b', 'A']);
    expect(withRunners).not.toBe(plain);
    expect(await ciCheckKey(gitDir, head, treeSha, 'required', ['a', 'B'])).toBe(withRunners);
    expect(await ciCheckKey(gitDir, head, treeSha, 'required', ['a'])).not.toBe(withRunners);
    // The declaration removed within the pass TTL: the cached pass is not reused.
    declare();
    expect(await h.ctx.gates.ciCheck('my-app')).toMatchObject({ passed: false });
    await h.forge.cleanup();
  });

  it('fails closed without an applied config or for an unknown app', async () => {
    const h = await makeHarness(db.store);
    expect((await h.ctx.gates.ciCheck('other')).failures.map((f) => f.rule)).toEqual(['unknown-app']);
    h.config.current = null;
    expect(await h.ctx.gates.ciCheck('my-app')).toMatchObject({ passed: false, treeSha: null });
    await h.forge.cleanup();
  });

  it('§3.4 step 2: an onboarding app not yet listed is checked on the repo the caller names', async () => {
    const h = await makeHarness(db.store);
    // The harness repo stands for the new repo; app `shop` is not in the applied config.
    expect(await h.ctx.gates.ciCheck('shop', h.repo)).toMatchObject({ passed: true, treeSha: EMPTY_TREE_SHA });
    expect((await h.ctx.gates.ciCheck('shop')).failures.map((f) => f.rule)).toEqual(['unknown-app']);
    // A listed app keeps its configured repo: another repo named for it fails closed.
    const other = { owner: h.repo.owner, name: 'elsewhere' };
    expect((await h.ctx.gates.ciCheck('my-app', other)).failures.map((f) => f.rule)).toEqual(['repo-mismatch']);
    expect(await h.ctx.gates.ciCheck('my-app', h.repo)).toMatchObject({ passed: true });
    await h.forge.cleanup();
  });
});

describe('checkCodeowners: strict parsing and the config-only form (decision 75, review of #250)', () => {
  const f = (text: string, reviews: 'required' | 'optional' = 'optional', review: boolean | null = true) =>
    checkCodeowners({ path: 'CODEOWNERS', text }, 'Octo', reviews, review).map((x) => `${x.line}:${x.rule}`);
  const CONFIG = '/.factory/ @octo\n/.github/ @octo\n/CODEOWNERS @octo\n';

  it('the config-only form needs code-owner review; `* @owner` does not', () => {
    expect(f(CONFIG)).toEqual([]);
    expect(f(CONFIG, 'optional', false)).toEqual(['null:codeowners-config-review']);
    expect(f(CONFIG, 'optional', null)).toEqual(['null:codeowners-config-review']);
    expect(f('* @octo\n', 'optional', false)).toEqual([]);
    expect(f('* @octo\n', 'required', false)).toEqual([]);
  });

  it('case: the login is case-insensitive, paths are not', () => {
    expect(f('/.factory/ @OCTO\n/.github/ @oCtO\n/CODEOWNERS @Octo\n')).toEqual([]);
    expect(f('/.Factory/ @octo\n/.github/ @octo\n/CODEOWNERS @octo\n')).toEqual(['null:codeowners-config']);
    expect(f('/.factory/ @octo\n/.GITHUB/ @octo\n/CODEOWNERS @octo\n')).toEqual(['null:codeowners-config']);
    expect(f('/.factory/ @octo\n/.github/ @octo\n/codeowners @octo\n')).toEqual(['null:codeowners-config']);
  });

  it('only ASCII spaces and tabs separate: a BOM or a no-break space is never `*` or the owner', () => {
    expect(f('\ufeff* @octo\n', 'required')).toEqual(['null:codeowners-owner']);
    expect(f('* @octo\u00a0\n', 'required')).toEqual(['null:codeowners-owner', '1:codeowners-other-owner']);
    expect(f('*\u00a0@octo\n', 'required')).toEqual(['null:codeowners-owner', '1:codeowners-other-owner']);
    expect(f(`\ufeff${CONFIG}`)).toEqual(['null:codeowners-config']);
    expect(f('/.factory/\u00a0@octo\n/.github/ @octo\n/CODEOWNERS @octo\n')).toEqual([
      'null:codeowners-config',
      '1:codeowners-other-owner',
    ]);
    expect(f('*\t@octo\t# me\r\n', 'required')).toEqual([]);
  });

  it('a `!` pattern is refused', () => {
    expect(f(`${CONFIG}!/.factory/x @octo\n`)).toEqual(['4:codeowners-pattern']);
    expect(f('* @octo\n!/src/ @octo\n', 'required')).toEqual(['2:codeowners-pattern']);
  });
});

describe('codeownersPatternMatches and touchesOwnerPath (decision 75 auto-merge)', () => {
  it('reads patterns as GitHub does', () => {
    const m = codeownersPatternMatches;
    expect(m('*', 'src/x.ts')).toBe(true);
    expect(m('/.factory/', '.factory/x')).toBe(true);
    expect(m('/.factory/', '.factory/a/b.yaml')).toBe(true);
    expect(m('/.factory/', 'src/.factory/x')).toBe(false);
    expect(m('.factory/', 'src/.factory/x')).toBe(true);
    expect(m('/.factory/**', '.factory/a/b')).toBe(true);
    expect(m('/CODEOWNERS', 'CODEOWNERS')).toBe(true);
    expect(m('/CODEOWNERS', 'docs/CODEOWNERS')).toBe(false);
    expect(m('CODEOWNERS', 'docs/CODEOWNERS')).toBe(true);
    expect(m('*.md', 'docs/a.md')).toBe(true);
    expect(m('/docs/*.md', 'docs/a/b.md')).toBe(false);
    expect(m('/.github/', '.github')).toBe(false);
    expect(m('/src', 'src/a.ts')).toBe(true);
  });

  it('a pull request touching .factory/x needs the owner; one touching src/x does not', () => {
    const text = '/.factory/ @octo\n/.github/ @octo\n/CODEOWNERS @octo\n';
    expect(touchesOwnerPath(text, 'Octo', ['.factory/x'])).toBe(true);
    expect(touchesOwnerPath(text, 'Octo', ['src/x'])).toBe(false);
    expect(touchesOwnerPath(text, 'Octo', ['src/x', 'CODEOWNERS'])).toBe(true);
    expect(touchesOwnerPath('* @octo\n', 'Octo', ['src/x'])).toBe(true);
    // The last matching rule wins.
    expect(touchesOwnerPath('* @octo\n/src/ @other\n', 'Octo', ['src/x'])).toBe(false);
    expect(touchesOwnerPath(text, 'Octo', [])).toBe(false);
  });
});
