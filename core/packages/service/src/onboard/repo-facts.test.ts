// Levels 3 and 4's service-read facts (onboarding §4; plan-v0.8 3.5; inv-77): CI on every pull
// request, `CODEOWNERS` coverage, identity's CI credential check and a required contract check.
// Read from the mirror and the forge, never the report. FakeForge (real git).
import type { Repo } from '@asf/api';
import { FAKE_DEFAULT_RULES, FakeForge } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assessLevel } from './levels.js';
import {
  ciOnEveryPr,
  codeownersCovers,
  contractCheckRequired,
  licenceCheckFound,
  readRepoFacts,
  readReviewsMark,
} from './repo-facts.js';
import { OWNER } from './testing/fixtures.js';

const GOOD_WORKFLOW = `name: ci
on: [push, pull_request]
permissions: { contents: read }
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: echo ok
`;

const wf = (text: string) => [{ path: '.github/workflows/ci.yml', text }];

describe('ciOnEveryPr', () => {
  it('accepts pull_request with no filter, or only types that keep new and updated pull requests', () => {
    expect(ciOnEveryPr(wf(GOOD_WORKFLOW))).toBe(true);
    expect(ciOnEveryPr(wf('on: pull_request\njobs: {}\n'))).toBe(true);
    expect(ciOnEveryPr(wf('on:\n  pull_request:\njobs: {}\n'))).toBe(true);
    expect(ciOnEveryPr(wf('on:\n  pull_request:\n    types: [opened, synchronize, reopened, labeled]\n'))).toBe(true);
  });

  it('refuses a filter that skips some pull requests, no pull_request trigger, unreadable or bad YAML', () => {
    expect(ciOnEveryPr(wf('on:\n  pull_request:\n    branches: [main]\n'))).toBe(false);
    expect(ciOnEveryPr(wf('on:\n  pull_request:\n    paths: [src/**]\n'))).toBe(false);
    expect(ciOnEveryPr(wf('on:\n  pull_request:\n    types: [opened]\n'))).toBe(false);
    expect(ciOnEveryPr(wf('on: [push]\n'))).toBe(false);
    expect(ciOnEveryPr(wf('on: pull_request_target\n'))).toBe(false);
    expect(ciOnEveryPr([{ path: '.github/workflows/ci.yml', text: null }])).toBe(false);
    expect(ciOnEveryPr(wf('on: [pull_request\n'))).toBe(false);
    expect(ciOnEveryPr([])).toBe(false);
  });
});

describe('codeownersCovers', () => {
  it('one root line satisfies it (onboarding §4), any owner or team', () => {
    expect(codeownersCovers('* @owner\n')).toBe(true);
    expect(codeownersCovers('# owners\n/** @acme/platform dev@example.com\n')).toBe(true);
    expect(codeownersCovers('* @owner\ndocs/ @acme/docs # docs team\n')).toBe(true);
  });

  it('refuses no file, no catch-all, an owner-less catch-all, or a later owner-less line', () => {
    expect(codeownersCovers(null)).toBe(false);
    expect(codeownersCovers('')).toBe(false);
    expect(codeownersCovers('src/ @owner\n')).toBe(false);
    expect(codeownersCovers('*\n')).toBe(false);
    expect(codeownersCovers('* @owner\nvendor/\n')).toBe(false);
    expect(codeownersCovers('* @owner\n*\n')).toBe(false);
    expect(codeownersCovers('* # @owner\n')).toBe(false);
  });
});

describe('contractCheckRequired (level 4)', () => {
  it('matches contract and end-to-end check names; null when the forge does not say', () => {
    expect(contractCheckRequired(['e2e'])).toBe(true);
    expect(contractCheckRequired(['ci / end-to-end'])).toBe(true);
    expect(contractCheckRequired(['pact-verify'])).toBe(true);
    expect(contractCheckRequired(['api-contracts'])).toBe(true);
    expect(contractCheckRequired(['code-health', 'unit'])).toBe(false);
    expect(contractCheckRequired(['ae2e', 'contractor'])).toBe(false);
    expect(contractCheckRequired([])).toBe(false);
    expect(contractCheckRequired(null)).toBeNull();
  });
});

describe('licenceCheckFound (v0.8 3.7, no level depends on it)', () => {
  const wf = (path: string, text: string | null = 'on: pull_request\n') => ({ path, text });
  it('finds a workflow or a required check of its own; false only when both were read', () => {
    expect(licenceCheckFound([wf('.github/workflows/licence-check.yml')], [])).toBe(true);
    expect(licenceCheckFound([wf('.github/workflows/ci.yml', 'uses: actions/dependency-review-action@x')], [])).toBe(
      true,
    );
    expect(licenceCheckFound([wf('.github/workflows/ci.yml')], ['fossa/license'])).toBe(true);
    expect(licenceCheckFound([wf('.github/workflows/ci.yml')], ['ci'])).toBe(false);
    expect(licenceCheckFound(null, ['ci'])).toBeNull();
    expect(licenceCheckFound([wf('.github/workflows/ci.yml')], null)).toBeNull();
    expect(licenceCheckFound([wf('.github/workflows/big.yml', null)], ['ci'])).toBeNull();
  });
});

// Issue #35: forge-github reads `require_last_push_approval: true` as one required approval whatever
// the count (its `mapping.test.ts` and the emulator's `forge.test.ts` pin that), so the rules below
// are what a ruleset at count 0 with the last-push approval kept reads as.
describe('readReviewsMark (decision 75; issue #35)', () => {
  let forge: FakeForge;
  const shop: Repo = { owner: 'owner', name: 'shop' };
  beforeEach(async () => {
    forge = new FakeForge({ owner: OWNER });
    await forge.addRepo(shop, { CODEOWNERS: '* @owner\n' });
  });
  afterEach(() => forge.cleanup());
  const mark = async (approvals: number, codeOwnerReview: boolean) => {
    forge.setBranchRules(shop, 'main', { ...FAKE_DEFAULT_RULES, approvals, codeOwnerReview });
    return readReviewsMark(forge, shop);
  };

  it('count 0 + code-owner review + last-push approval (one approval): required, where it read optional before', async () => {
    expect(await mark(1, true)).toBe('required');
  });

  it('count 0 + last-push approval without code-owner review (one approval): still optional', async () => {
    expect(await mark(1, false)).toBe('optional');
  });

  it('count 0 with neither: optional, as before', async () => {
    expect(await mark(0, true)).toBe('optional');
    expect(await mark(0, false)).toBe('optional');
  });
});

describe('readRepoFacts', () => {
  let forge: FakeForge;
  const shop: Repo = { owner: 'owner', name: 'shop' };
  beforeEach(() => {
    forge = new FakeForge({ owner: OWNER });
  });
  afterEach(() => forge.cleanup());

  const sandbox3 = { reportLevel: 2 as const, build: true, failing: 0, smoke: 'passed' as const };
  const secrets = { treeClean: true, history: 'clean' as const };

  it('a ready repo: every fact true; level 4 once an e2e check is required', async () => {
    const { sha } = await forge.addRepo(shop, {
      'package.json': '{}',
      CODEOWNERS: '* @owner\n',
      '.github/workflows/ci.yml': GOOD_WORKFLOW,
    });
    const deps = { forge, owner: OWNER };
    const facts = await readRepoFacts(deps, shop, sha);
    expect(facts).toEqual({
      ciOnEveryPr: true,
      codeowners: true,
      ciCredentialCheck: true,
      requiredContractCheck: false,
      licenceCheck: false,
    });
    expect(assessLevel({ sandbox: sandbox3, secrets, repo: facts, denyCount: 0 })).toMatchObject({ level: 3 });

    forge.setBranchRules(shop, 'main', { ...FAKE_DEFAULT_RULES, requiredChecks: ['e2e'] });
    const four = await readRepoFacts(deps, shop, sha);
    expect(assessLevel({ sandbox: sandbox3, secrets, repo: four, denyCount: 0 })).toMatchObject({ level: 4 });
  });

  it('decision 94: a self-hosted label passes the CI credential check only when declared for the repo', async () => {
    const { sha } = await forge.addRepo(shop, {
      CODEOWNERS: '* @owner\n',
      '.github/workflows/ci.yml': GOOD_WORKFLOW.replace('ubuntu-latest', 'asf-ci'),
    });
    expect((await readRepoFacts({ forge, owner: OWNER }, shop, sha)).ciCredentialCheck).toBe(false);
    expect((await readRepoFacts({ forge, owner: OWNER, ciRunners: ['asf-ci'] }, shop, sha)).ciCredentialCheck).toBe(
      true,
    );
  });

  it('a workflow reading a secret on pull requests fails the CI credential check: level 2', async () => {
    const { sha } = await forge.addRepo(shop, {
      CODEOWNERS: '* @owner\n',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not JS.
      '.github/workflows/ci.yml': GOOD_WORKFLOW.replace('echo ok', 'echo ${{ secrets.NPM_TOKEN }}'),
    });
    const facts = await readRepoFacts({ forge, owner: OWNER }, shop, sha);
    expect(facts.ciCredentialCheck).toBe(false);
    expect(facts.ciOnEveryPr).toBe(true);
    const a = assessLevel({ sandbox: sandbox3, secrets, repo: facts, denyCount: 0 });
    expect(a).toMatchObject({ ok: true, level: 2 });
    expect(a.ok && a.failed).toContain('ci-credential-check');
  });

  it('no CI and no CODEOWNERS: both facts false; a mirror without the commit: unknown (null)', async () => {
    const { sha } = await forge.addRepo(shop, { 'package.json': '{}' });
    const facts = await readRepoFacts({ forge, owner: OWNER }, shop, sha);
    expect(facts).toMatchObject({ ciOnEveryPr: false, codeowners: false, ciCredentialCheck: false });
    const gone = await readRepoFacts({ forge, owner: OWNER }, shop, 'c'.repeat(40));
    expect(gone).toMatchObject({ ciOnEveryPr: null, codeowners: null });
  });

  it('a refused rules read: the contract fact is unknown, never "required"', async () => {
    const { sha } = await forge.addRepo(shop, { CODEOWNERS: '* @owner\n' });
    forge.setBranchRules(shop, 'main', { ...FAKE_DEFAULT_RULES, requiredChecks: null });
    expect((await readRepoFacts({ forge, owner: OWNER }, shop, sha)).requiredContractCheck).toBeNull();
  });
});
