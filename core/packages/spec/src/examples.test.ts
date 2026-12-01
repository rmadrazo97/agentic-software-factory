// WP-2 acceptance: each spec example is accepted or refused exactly as plan §9 says. The v0.1
// files of §9 are accepted; the four examples in docs/factory-as-code/examples are valid under
// the full spec (schema layer) and refused by v0.1 for the reasons listed per line here.
import { join } from 'node:path';
import type { SpecProblem } from '@asf/api';
import { FACTORY_FILES, formatSpecProblem } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { spec, validateFactory } from './loader.js';
import { EXAMPLES_DIR, readDirFiles, V01_FIXTURE_DIR } from './testing/tree-files.js';

const target = { commit: 'c'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };

const brief = (p: SpecProblem) => `${p.file}:${p.line ?? 0} ${p.rule}`;

describe('the v0.1 files of plan §9', () => {
  it('are accepted, with the inert leaves noted', () => {
    const report = validateFactory(readDirFiles(V01_FIXTURE_DIR), target);
    expect(report.problems).toEqual([]);
    expect(report.notices.map((n) => `${n.file}:${n.line} ${n.rule}`)).toEqual([
      '.factory/factory.yaml:6 inert-in-v0.1', // packs.core: the built-in pack
      // v0.2: the session lane's maxOpenPRs (line 15) is enforced, no longer an inert notice.
    ]);
  });

  it('load the same through the SpecApi with only FACTORY_FILES (the service path)', () => {
    const all = readDirFiles(V01_FIXTURE_DIR);
    const files = new Map(FACTORY_FILES.map((f) => [f, all.get(f) ?? null]));
    const result = spec.load({ files, ...target });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config).toEqual({
      commit: target.commit,
      runner: {
        harness: { type: 'claude-code', version: '2.1.7' },
        model: 'tier/coding-mid',
        maxTurns: 60,
        timeoutMinutes: 45,
      },
      lane: {
        name: 'development',
        triggers: ['request'],
        agent: 'core:implementer',
        intake: 'core:triage',
        maxOpenPRs: 2,
      },
      attended: { maxOpenPRs: 2 },
      apps: { 'my-app': { repo: { owner: 'octocat', name: 'control' } } },
      policy: {
        name: 'local',
        apps: { 'my-app': { triggers: ['request'] } },
        areas: [],
        approveMerge: { maxLines: 200, require: ['factory/verify'] },
        ceilings: { maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3, models: ['tier/coding-mid'] },
        deny: ['.env*', 'secrets/**'],
      },
      models: { provider: 'anthropic', plan: 'seat', tiers: { 'tier/coding-mid': 'model-id-from-setup' } },
    });
  });
});

// Each expected problem, with the §9 row that refuses it.
const EXPECTED: Record<string, string[]> = {
  'hello-world': [
    '.factory/factory.yaml:9 required-in-v0.1', // no policies: v0.1 reads the local policy
    '.factory/factory.yaml:9 required-in-v0.1', // no apps: v0.1 needs them listed
    '.factory/factory.yaml:15 required-in-v0.1', // limits.maxTurns
    '.factory/factory.yaml:15 required-in-v0.1', // limits.timeoutMinutes
    '.factory/factory.yaml:16 unsupported-in-v0.1', // harness opencode: runners.default.harness is claude-code
    '.factory/factory.yaml:18 required-in-v0.1', // no request-only lane
    '.factory/factory.yaml:22 unsupported-in-v0.1', // trigger backlog: other triggers
    '.factory/models.yaml:0 required-in-v0.1', // the model map
  ],
  'multi-app': [
    '.factory/factory.yaml:13 unsupported-in-v0.1', // policies [acme]: only local
    '.factory/factory.yaml:15 required-in-v0.1',
    '.factory/factory.yaml:15 required-in-v0.1',
    '.factory/factory.yaml:16 unsupported-in-v0.1', // harness opencode
    '.factory/factory.yaml:18 required-in-v0.1', // no request-only lane
    '.factory/factory.yaml:22 unsupported-in-v0.1', // maintenance: other triggers
    '.factory/factory.yaml:23 resolve.ref-dangling', // core:sre is not in the built-in pack
    '.factory/factory.yaml:26 unsupported-in-v0.1', // development: backlog
    '.factory/factory.yaml:35 unsupported-in-v0.1', // apps.*.path
    '.factory/factory.yaml:38 unsupported-in-v0.1', // apps.*.environment
    '.factory/models.yaml:0 required-in-v0.1',
    '.factory/policies/acme.yaml:8 unsupported-in-v0.1', // levels
    '.factory/policies/acme.yaml:14 unsupported-in-v0.1', // policy apps triggers: backlog
    '.factory/policies/acme.yaml:15 unsupported-in-v0.1', // readers
    '.factory/policies/acme.yaml:17 unsupported-in-v0.1',
    '.factory/policies/acme.yaml:18 unsupported-in-v0.1',
    '.factory/policies/acme.yaml:20 unsupported-in-v0.1',
    '.factory/policies/acme.yaml:26 unsupported-in-v0.1', // areas[].ship
    '.factory/policies/acme.yaml:30 unsupported-in-v0.1',
    '.factory/policies/acme.yaml:32 unsupported-in-v0.1', // mergeTiers.autoMerge
    '.factory/policies/acme.yaml:41 unsupported-in-v0.1', // ceilings.tools
    '.factory/policies/acme.yaml:43 unsupported-in-v0.1', // ceilings.egress
    '.factory/policies/acme.yaml:45 unsupported-in-v0.1', // ceilings.maxBudgetUsd
    '.factory/policies/acme.yaml:51 unsupported-in-v0.1', // packs.allow
  ],
  pack: [
    'pack.yaml:5 unsupported-in-v0.1', // v0.1 loads no pack (pack policies, agents and skills with it)
  ],
  startup: [
    '.factory/agents/architect.md:2 unsupported-in-v0.1', // local Agent files
    '.factory/agents/architect.md:9 resolve.ref-dangling', // core:spec is not in the built-in pack
    '.factory/agents/implementer.md:2 unsupported-in-v0.1', // local Agent files (and extends)
    '.factory/agents/implementer.md:14 resolve.ref-dangling', // core:git-lifecycle
    '.factory/factory.yaml:5 required-in-v0.1', // no apps
    '.factory/factory.yaml:10 unsupported-in-v0.1', // pack stack-nextjs
    '.factory/factory.yaml:14 unsupported-in-v0.1', // pack policy core:baseline
    '.factory/factory.yaml:18 unsupported-in-v0.1', // harness opencode
    '.factory/factory.yaml:20 unsupported-in-v0.1', // explicit sandbox block
    '.factory/factory.yaml:24 unsupported-in-v0.1', // limits.maxBudgetUsd
    '.factory/factory.yaml:25 unsupported-in-v0.1', // other runners
    '.factory/factory.yaml:30 required-in-v0.1', // no request-only lane
    '.factory/factory.yaml:34 unsupported-in-v0.1', // other triggers
    '.factory/factory.yaml:39 unsupported-in-v0.1',
    '.factory/factory.yaml:40 resolve.ref-dangling', // core:sre
    '.factory/models.yaml:0 required-in-v0.1',
    '.factory/policies/acme.yaml:6 unsupported-in-v0.1', // levels
    '.factory/policies/acme.yaml:12 unsupported-in-v0.1', // areas[].ship
    '.factory/policies/acme.yaml:14 unsupported-in-v0.1',
    '.factory/policies/acme.yaml:17 unsupported-in-v0.1', // autoMerge
    '.factory/policies/acme.yaml:25 unsupported-in-v0.1', // ceilings.tools
    '.factory/policies/acme.yaml:26 unsupported-in-v0.1', // ceilings.egress
    '.factory/policies/acme.yaml:27 unsupported-in-v0.1', // ceilings.allowHosts
    '.factory/policies/acme.yaml:29 unsupported-in-v0.1', // ceilings.maxBudgetUsd
    '.factory/policies/acme.yaml:32 unsupported-in-v0.1', // packs.allow
    '.factory/skills/checkout-flow/SKILL.md:1 unsupported-in-v0.1', // local skills
  ],
};

describe('docs/factory-as-code/examples', () => {
  it.each(Object.keys(EXPECTED))('%s is refused exactly as §9 says', (name) => {
    const report = validateFactory(readDirFiles(join(EXAMPLES_DIR, name)), target);
    // Valid under the full spec: nothing from parse or schema.
    expect(report.problems.filter((p) => p.layer === 'parse' || p.layer === 'schema')).toEqual([]);
    expect(report.problems.map(brief)).toEqual(EXPECTED[name]);
    expect(report.config).toBeNull();
    for (const p of report.problems) expect(formatSpecProblem(p)).toMatch(/^\S+:\d+ [a-z0-9.-]+ .+ .+$/);
  });

  it('startup notes that factory.lock is not read', () => {
    const report = validateFactory(readDirFiles(join(EXAMPLES_DIR, 'startup')), target);
    expect(report.notices.some((n) => n.file === '.factory/factory.lock' && n.rule === 'inert-in-v0.1')).toBe(true);
  });
});
