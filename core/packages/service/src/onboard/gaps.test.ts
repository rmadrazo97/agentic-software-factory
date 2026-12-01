// The onboarding gate gaps (plan-v0.5 3.4 step 4; V5-8 acceptance): computed by the service from
// the new repo's protected head and its default branch's required checks, never from the agent's
// report. Anything the forge does not say is a gap (fail closed): a refused rules request is
// `requiredChecks: null`, never `[]` (V5-4).
import { ONBOARD_GAP_CODES, type Repo } from '@asf/api';
import { ForgeError } from '@asf/seams';
import { FakeForge } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { autoMergeKept } from './control.js';
import { type GapForge, gateGaps, onboardGateGaps, readGateFacts } from './gaps.js';
import { OWNER } from './testing/fixtures.js';

const ALL = [...ONBOARD_GAP_CODES];
const CH = '.github/workflows/code-health.yml';
const DC = '.github/workflows/diff-coverage.yml';

describe('gateGaps (pure)', () => {
  it('reports each gap in code order; unknown is a gap', () => {
    const table: [Parameters<typeof gateGaps>[0], string[]][] = [
      [{ present: null, requiredChecks: null }, ALL],
      [{ present: new Set(), requiredChecks: [] }, ALL],
      [{ present: new Set([CH, DC]), requiredChecks: ['code-health'] }, []],
      [{ present: new Set([CH, DC]), requiredChecks: null }, ['code-health-not-required']],
      [
        { present: new Set([CH, DC]), requiredChecks: ['diff-coverage', 'factory/verify'] },
        ['code-health-not-required'],
      ],
      [{ present: new Set([CH]), requiredChecks: ['code-health'] }, ['diff-coverage-missing']],
      [
        { present: new Set(['.github/workflows/code-health.yaml']), requiredChecks: ['Code-Health'] },
        ['code-health-not-required', 'diff-coverage-missing'],
      ],
      [
        { present: new Set(['.github/workflows/ci.yml']), requiredChecks: ['code-health'] },
        ['code-health-job-missing', 'diff-coverage-missing'],
      ],
    ];
    for (const [facts, want] of table) expect(gateGaps(facts)).toEqual(want);
  });
});

describe('readGateFacts (FakeForge)', () => {
  let forge: FakeForge;
  const repo: Repo = { owner: 'owner', name: 'shop' };
  beforeEach(() => {
    forge = new FakeForge({ owner: OWNER });
  });
  afterEach(() => forge.cleanup());

  it('a repo with neither job and no required check has all three gaps', async () => {
    await forge.addRepo(repo, { 'package.json': '{}' });
    expect(await onboardGateGaps(forge, repo)).toEqual(ALL);
  });

  it('both jobs at the protected head and code-health required: no gap', async () => {
    await forge.addRepo(repo, { [CH]: 'name: code-health\n', [DC]: 'name: diff-coverage\n' });
    forge.setBranchRules(repo, 'main', { ...(await forge.branchRules(repo, 'main')), requiredChecks: ['code-health'] });
    expect(await onboardGateGaps(forge, repo)).toEqual([]);
  });

  it('an empty workflow file is not a job', async () => {
    await forge.addRepo(repo, { [CH]: '  \n', [DC]: 'name: diff-coverage\n' });
    expect(await readGateFacts(forge, repo)).toEqual({ present: new Set([DC]), requiredChecks: [] });
  });

  it('a refused rules request is null (unknown), never [] — and still a gap', async () => {
    await forge.addRepo(repo, { [CH]: 'name: code-health\n', [DC]: 'name: diff-coverage\n' });
    forge.setBranchRules(repo, 'main', { ...(await forge.branchRules(repo, 'main')), requiredChecks: ['code-health'] });
    const refusing: GapForge = {
      readProtected: (r, p) => forge.readProtected(r, p),
      defaultBranch: (r) => forge.defaultBranch(r),
      branchRules: () => Promise.reject(new ForgeError('unavailable', 'rules: 403')),
    };
    expect(await readGateFacts(refusing, repo)).toMatchObject({ requiredChecks: null });
    expect(await onboardGateGaps(refusing, repo)).toEqual(['code-health-not-required']);
  });

  it('an unreadable head reports both jobs missing', async () => {
    const down: GapForge = {
      readProtected: () => Promise.reject(new Error('down')),
      defaultBranch: () => Promise.reject(new Error('down')),
      branchRules: () => Promise.reject(new Error('down')),
    };
    expect(await readGateFacts(down, repo)).toEqual({ present: null, requiredChecks: null });
    expect(await onboardGateGaps(down, repo)).toEqual(ALL);
  });
});

describe('autoMergeKept: the service-written Policy never holds autoMerge.apps it did not find', () => {
  const base = 'apiVersion: factory/v1\nkind: Policy\nspec:\n  apps:\n    core: { triggers: [request] }\n';
  const withApp = (yaml: string, app: string) => `${yaml}    ${app}: { triggers: [request] }\n`;

  it('accepts a render that only adds the app', () => {
    expect(autoMergeKept(Buffer.from(base), withApp(base, 'shop'), 'shop')).toBe(true);
  });

  it('refuses a render that adds an autoMerge block, or the new app to an existing one', () => {
    const added = `${withApp(base, 'shop')}  mergeTiers:\n    autoMerge: { apps: [shop], paths: ['docs/**'], maxLines: 50, require: [] }\n`;
    expect(autoMergeKept(base, added, 'shop')).toBe(false);
    const owned = `${base}  mergeTiers:\n    autoMerge: { apps: [core], paths: ['docs/**'], maxLines: 50, require: [] }\n`;
    const grown = owned.replace('apps: [core]', 'apps: [core, shop]');
    expect(autoMergeKept(owned, grown, 'shop')).toBe(false);
  });

  it('keeps the owner’s own block unchanged; refuses one that lists the new app even if the base did', () => {
    const owned = `apiVersion: factory/v1\nkind: Policy\nspec:\n  mergeTiers:\n    autoMerge: { apps: [core], paths: ['docs/**'], maxLines: 50, require: [] }\n  apps:\n    core: { triggers: [request] }\n`;
    expect(autoMergeKept(owned, withApp(owned, 'shop'), 'shop')).toBe(true);
    const listed = owned.replace('apps: [core]', 'apps: [shop]');
    expect(autoMergeKept(listed, withApp(listed, 'shop'), 'shop')).toBe(false);
  });

  it('refuses unparsable YAML', () => {
    expect(autoMergeKept(base, 'spec: [unclosed', 'shop')).toBe(false);
  });
});
