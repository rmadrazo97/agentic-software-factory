// WP-2 acceptance: each spec example is accepted or refused exactly as plan §9 says. The v0.1
// files of §9 are accepted; the four examples in docs/factory-as-code/examples are valid under
// the full spec (schema layer) and refused by v0.1 for the reasons listed per line here.
// v0.3 (V3-2): the lock is read, packs.core and packs.allow are enforced, core pack policies are
// listed (checked when the pack loads), and a pack repo named core is accepted.
import { join } from 'node:path';
import type { SpecProblem } from '@asf/api';
import { FACTORY_FILES, formatSpecProblem } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { spec, validateFactory } from './loader.js';
import { EXAMPLES_DIR, readDirFiles, V01_FIXTURE_DIR } from './testing/tree-files.js';

const target = { commit: 'c'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };

const brief = (p: SpecProblem) => `${p.file}:${p.line ?? 0} ${p.rule}`;

describe('the v0.1 files of plan §9', () => {
  it('are accepted, with the missing lock noted', () => {
    const report = validateFactory(readDirFiles(V01_FIXTURE_DIR), target);
    expect(report.problems).toEqual([]);
    expect(report.notices.map((n) => `${n.file}:${n.line} ${n.rule}`)).toEqual([
      // v0.3: packs.core is enforced; with no lock the config applies with no pack (start check lock).
      '.factory/factory.lock:null lock-missing',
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
        // v0.6: the default runner states no sandbox block: the spec's defaults.
        sandbox: { isolation: 'vm', egress: 'package-mirrors', allowHosts: [] },
      },
      attended: { maxOpenPRs: 2 },
      apps: { 'my-app': { repo: { owner: 'octocat', name: 'control' }, triggers: ['request'] } },
      policy: {
        name: 'local',
        apps: { 'my-app': { triggers: ['request'] } },
        areas: [],
        approveMerge: { maxLines: 200, require: ['factory/verify'] },
        // v0.5: no auto-merge tier; the built-in raise caps; no ceilings.tools, so no raise tool.
        autoMerge: null,
        ceilings: {
          maxTurns: 80,
          timeoutMinutes: 60,
          maxOpenPRs: 3,
          models: ['tier/coding-mid'],
          maxRaisedPerDay: 2,
          maxOpenRaised: 3,
          tools: null,
          // v0.6: the built-in floor and egress; no policy lists a host.
          isolation: 'vm',
          egress: 'package-mirrors',
          allowHosts: [],
        },
        // GH-115 part 1: the default decision doors (no policy sets them).
        decisionDoors: ['cli', 'console'],
        deny: ['.env*', 'secrets/**'],
        // v0.8: the built-in default history (no policy sets one).
        history: 'aggregates',
        packsAllow: ['https://github.com/asf-packs/'],
      },
      models: { provider: 'anthropic', plan: 'seat', tiers: { 'tier/coding-mid': 'model-id-from-setup' } },
      pack: null,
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
    // v0.3: acme's packs.allow (asf-packs/*) passes packs.core and is no longer refused.
    '.factory/factory.yaml:15 required-in-v0.1',
    '.factory/factory.yaml:15 required-in-v0.1',
    '.factory/factory.yaml:16 unsupported-in-v0.1', // harness opencode
    '.factory/factory.yaml:18 required-in-v0.1', // no request-only lane
    '.factory/factory.yaml:22 unsupported-in-v0.1', // maintenance: other triggers
    // v0.8: core:sre (line 23) is a core pack agent.
    '.factory/factory.yaml:26 unsupported-in-v0.1', // development: backlog
    // v1.x MAP (wave 2 wiring): apps.*.path (line 35) is enforced; apps.*.environment stays refused.
    '.factory/factory.yaml:38 unsupported-in-v0.1', // apps.*.environment
    '.factory/models.yaml:0 required-in-v0.1',
    // v0.8: levels (line 8) are enforced.
    '.factory/policies/acme.yaml:14 unsupported-in-v0.1', // policy apps triggers: backlog
    // v1.x MAP (wave 2 wiring): readers (lines 15 and 18) are enforced.
    '.factory/policies/acme.yaml:17 unsupported-in-v0.1',
    '.factory/policies/acme.yaml:20 unsupported-in-v0.1',
    '.factory/policies/acme.yaml:26 unsupported-in-v0.1', // areas[].ship
    '.factory/policies/acme.yaml:30 unsupported-in-v0.1',
    // v0.5: mergeTiers.autoMerge (line 32) is report-only, no longer refused.
    '.factory/policies/acme.yaml:41 unsupported-in-v0.1', // ceilings.tools: github is not raise
    // v0.6: ceilings.egress (line 43) is enforced, no longer refused.
    // v0.7: ceilings.maxBudgetUsd (line 45) is enforced, no longer refused.
  ],
  pack: [
    'pack.yaml:8 unsupported-in-v0.1', // v0.3 loads one pack, core (this one is review-kit)
    // v0.6: a pack policy's egress (line 8) is enforced (it can only narrow).
    // v0.7: a pack policy's maxBudgetUsd (line 9) is enforced (it can only lower the base's cap).
  ],
  startup: [
    '.factory/agents/architect.md:2 unsupported-in-v0.1', // local Agent files
    // v0.3: core:spec (architect.md:9) is a core pack skill now.
    '.factory/agents/implementer.md:2 unsupported-in-v0.1', // local Agent files (and extends)
    '.factory/agents/implementer.md:14 resolve.ref-dangling', // core:git-lifecycle
    '.factory/factory.lock:9 resolve.lock-pack-unsupported', // the lock pins stack-nextjs too
    '.factory/factory.yaml:5 required-in-v0.1', // no apps
    '.factory/factory.yaml:10 unsupported-in-v0.1', // pack stack-nextjs
    // v0.3: core:baseline is a core pack policy (a notice: checked when the pack loads).
    '.factory/factory.yaml:15 unsupported-in-v0.1', // policy acme: only local
    '.factory/factory.yaml:18 unsupported-in-v0.1', // harness opencode
    // v0.6: the sandbox block (line 20) is enforced; acme's ceilings.allowHosts lists api.stripe.com.
    // v0.7: limits.maxBudgetUsd (line 24) is enforced, no longer refused.
    '.factory/factory.yaml:25 unsupported-in-v0.1', // other runners
    '.factory/factory.yaml:30 required-in-v0.1', // no request-only lane
    '.factory/factory.yaml:34 unsupported-in-v0.1', // other triggers
    '.factory/factory.yaml:39 unsupported-in-v0.1',
    // v0.8: core:sre (line 40) is a core pack agent.
    '.factory/models.yaml:0 required-in-v0.1',
    // v0.8: levels (line 6) are enforced.
    '.factory/policies/acme.yaml:12 unsupported-in-v0.1', // areas[].ship
    '.factory/policies/acme.yaml:14 unsupported-in-v0.1',
    // v0.5: autoMerge (line 17) is report-only, no longer refused.
    '.factory/policies/acme.yaml:25 unsupported-in-v0.1', // ceilings.tools: github is not raise
    // v0.6: ceilings.egress and ceilings.allowHosts (lines 26, 27) are enforced.
    // v0.7: ceilings.maxBudgetUsd (line 29) is enforced, no longer refused.
    // AU-8 (issue 29): the local skill checkout-flow is accepted and noted as not loaded (no app lists it).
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

  it('startup: the lock is read (no inert notice) and core:baseline is noted as checked with the pack', () => {
    const report = validateFactory(readDirFiles(join(EXAMPLES_DIR, 'startup')), target);
    expect(report.notices.filter((n) => n.rule === 'inert-in-v0.1')).toEqual([]);
    expect(report.notices.map((n) => `${n.file}:${n.line} ${n.rule}`)).toEqual([
      '.factory/factory.yaml:14 pack-policy-unchecked',
      '.factory/policies/acme.yaml:17 report-only', // v0.5: mergeTiers.autoMerge
      '.factory/skills/checkout-flow/SKILL.md:1 skill-not-loaded', // AU-8 (issue 29)
    ]);
  });

  it('hello-world and multi-app declare packs.core with no lock: noted, not refused', () => {
    for (const name of ['hello-world', 'multi-app']) {
      const report = validateFactory(readDirFiles(join(EXAMPLES_DIR, name)), target);
      // v0.5: multi-app's mergeTiers.autoMerge is noted as report-only.
      expect(report.notices.map((n) => n.rule)).toEqual(
        name === 'multi-app' ? ['lock-missing', 'report-only'] : ['lock-missing'],
      );
      expect(report.problems.filter((p) => p.rule.startsWith('resolve.lock') || p.rule.includes('pack'))).toEqual([]);
    }
  });
});
