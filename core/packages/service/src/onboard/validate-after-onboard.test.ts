// AU-8 (issue 29): a control repo right after an onboarding validates clean. The control-repo pull
// request's files (the real `renderOnboarding` and step 5's drafts: `HANDOVER.md`, the
// `conventions` and `verify-<app>` skills) laid over a v0.1 control repo pass `factory validate`'s
// own code over the whole `.factory/` tree, which says each draft skill is not loaded until a
// person lists it in `apps.<app>.skills`; listed, they load. The service applies the same commit.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { HistoryAggregates } from '@asf/api';
import { spec, validateFactory } from '@asf/spec';
import { describe, expect, it } from 'vitest';
import { CONVENTIONS_SKILL_PATH, verifySkillPath } from './constants.js';
import { draftFiles } from './drafts.js';
import { assessLevel } from './levels.js';
import { report } from './testing/fixtures.js';

const FIXTURE = fileURLToPath(new URL('../../../spec/src/testing/fixtures/v0.1/', import.meta.url));
const target = { commit: 'c'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };

/** Every file under the fixture's `.factory/`, as `factory validate` reads the tree. */
function controlRepo(): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else out[relative(FIXTURE, full)] = readFileSync(full, 'utf8');
    }
  };
  walk(join(FIXTURE, '.factory'));
  return out;
}

const HISTORY: HistoryAggregates = {
  head: 'd'.repeat(40),
  window: { months: 12, commits: 240, truncated: false, botCommits: 3 },
  contributors: 4,
  conventions: {
    medianLines: 42,
    p90Lines: 310,
    medianFiles: 3,
    mergeShare: 0.1,
    revertShare: 0.01,
    hotfixShare: 0.02,
    conventionalShare: 0.8,
    commitsPerWeek: 5,
  },
  hotspots: [{ path: 'src/main.rs', changes: 40, bytes: 9000 }],
  coupling: [{ a: 'src/main.rs', b: 'src/lib.rs', together: 12 }],
  areas: [{ area: 'src', commits: 200, contributors: 4, topShare: 0.6, minor: 2, fullReview: true }],
  skippedPaths: 0,
  notComputed: ['review-wait'],
};

/** The control repo after onboarding `getrusty` at level 2: rendered files plus step 5's drafts. */
function afterOnboarding(): Record<string, string> {
  const base = controlRepo();
  const rendered = spec.renderOnboarding({
    factoryYaml: Buffer.from(base['.factory/factory.yaml'] as string),
    localPolicy: Buffer.from(base['.factory/policies/local.yaml'] as string),
    app: 'getrusty',
    repo: { owner: 'octocat', name: 'getrusty' },
    level: 2,
    report: report({
      commands: [
        { kind: 'build', command: 'cargo build' },
        { kind: 'test', command: 'cargo test' },
      ],
    }),
    key: 'ASF-3',
  });
  if (!rendered.ok) throw new Error(JSON.stringify(rendered.problems));
  const assessment = assessLevel({
    sandbox: { reportLevel: 2, build: true, failing: 0, smoke: null },
    secrets: { treeClean: true, history: 'clean' },
    repo: { ciOnEveryPr: true, codeowners: true, ciCredentialCheck: true, requiredContractCheck: false },
    denyCount: 0,
  });
  if (!assessment.ok) throw new Error('fixture');
  const drafts = draftFiles({
    app: 'getrusty',
    key: 'ASF-3',
    report: report(),
    assessment,
    facts: { app: 'getrusty', history: HISTORY },
    present: new Set(),
  });
  expect(Object.keys(drafts)).toEqual(expect.arrayContaining([CONVENTIONS_SKILL_PATH, verifySkillPath('getrusty')]));
  return { ...base, ...rendered.files, ...drafts };
}

const asMap = (files: Record<string, string>) =>
  new Map(Object.entries(files).map(([k, v]) => [k, Buffer.from(v)] as [string, Buffer]));

describe('AU-8 (issue 29): the control repo right after an onboarding', () => {
  it('validates clean, and says each draft skill is not loaded yet', () => {
    const r = validateFactory(asMap(afterOnboarding()), target);
    expect(r.problems).toEqual([]);
    expect(Object.keys(r.config?.apps ?? {})).toContain('getrusty');
    const skillNotes = r.notices.filter((n) => n.rule.startsWith('skill-')).map((n) => `${n.file} ${n.rule}`);
    expect(skillNotes).toEqual([
      `${CONVENTIONS_SKILL_PATH} skill-not-loaded`,
      `${verifySkillPath('getrusty')} skill-not-loaded`,
    ]);
    expect(r.notices.find((n) => n.rule === 'skill-not-loaded')?.message).not.toContain('would be refused');
  });

  it('once a person lists the drafts for the app, they load for it (and validate stays clean)', () => {
    const files = afterOnboarding();
    const yaml = files['.factory/factory.yaml'] as string;
    // The rendered entry is one flow line: `getrusty: { repo: <https URL of octocat/getrusty> }`.
    const listed = yaml.replace('octocat/getrusty }', 'octocat/getrusty, skills: [conventions, verify-getrusty] }');
    expect(listed).not.toBe(yaml);
    const r = validateFactory(asMap({ ...files, '.factory/factory.yaml': listed }), target);
    expect(r.problems).toEqual([]);
    expect(r.config?.apps.getrusty?.skills?.map((s) => s.ref)).toEqual(['conventions', 'verify-getrusty']);
    expect(r.notices.filter((n) => n.rule === 'skill-loaded')).toHaveLength(2);
  });
});
