// O4: every §6.8 invariant has a passing tree and a failing tree; the failing one asserts its diagnostic.
import { describe, expect, it } from 'vitest';
import type { OfsCode } from './diagnostics.js';
import { baseSpec, edited, invariantsOf, type TreeSpec } from './testing/tree.js';

type Obj = Record<string, unknown>;
const bp = (s: TreeSpec) => s.factory.blueprint as Obj;
const stages = (s: TreeSpec) => bp(s).stages as Record<string, Obj>;
const auto = (s: TreeSpec, n = 'nightly') => (s.automations[n] as { frontmatter: Obj }).frontmatter;
const worker = (s: TreeSpec, n: string) => (s.workers[n] as { frontmatter: Obj }).frontmatter;
const noBlueprint = (s: TreeSpec) => {
  delete s.factory.blueprint;
  auto(s).stage = undefined;
  delete auto(s).stage;
  auto(s).worker = 'dev';
};
/** A blueprint whose `build` stage is a nested scope staffed by `dev`, with one leaf `compile`. */
const nested = (s: TreeSpec, leafWorker = 'helper') => {
  s.workers.helper = { frontmatter: {}, body: 'Helps.\n' };
  stages(s).build = {
    worker: 'dev',
    start: { to: 'compile' },
    stages: { compile: { worker: leafWorker, prompt: 'Compile it.', to: 'end' } },
    to: 'end',
  };
};

interface Row {
  readonly code: OfsCode;
  readonly rule: string;
  readonly pass: (s: TreeSpec) => void;
  readonly fail: (s: TreeSpec) => void;
}

const ROWS: Row[] = [
  // Workers
  {
    code: 'foreman-count',
    rule: 'exactly one worker has workerRole: foreman (case-sensitive)',
    pass: () => {},
    fail: (s) => {
      worker(s, 'lead').workerRole = 'FOREMAN';
    },
  },
  {
    code: 'foreman-count',
    rule: 'two foremen are refused',
    pass: (s) => {
      worker(s, 'dev').workerRole = null; // null is `custom`
    },
    fail: (s) => {
      worker(s, 'dev').workerRole = 'foreman';
    },
  },
  {
    code: 'spawnable-by-unknown',
    rule: 'spawnableBy names existing workers',
    pass: (s) => {
      noBlueprint(s);
      worker(s, 'dev').spawnableBy = ['lead'];
    },
    fail: (s) => {
      noBlueprint(s);
      worker(s, 'dev').spawnableBy = ['nobody'];
    },
  },
  {
    code: 'spawnable-by-with-blueprint',
    rule: 'spawnableBy is absent when a blueprint exists',
    pass: (s) => {
      noBlueprint(s);
      worker(s, 'dev').spawnableBy = ['lead'];
    },
    fail: (s) => {
      worker(s, 'dev').spawnableBy = ['lead'];
    },
  },
  {
    code: 'missing-resource-file',
    rule: 'workers/<n>/ has a worker.md',
    pass: (s) => {
      s.files['workers/dev/skills/fmt/SKILL.md'] = '---\nname: fmt\n---\n';
    },
    fail: (s) => {
      s.files['workers/ghost/notes.txt'] = 'no worker.md here\n';
    },
  },
  // Automations
  {
    code: 'missing-resource-file',
    rule: 'automations/<n>/ has an automation.md',
    pass: () => {},
    fail: (s) => {
      s.files['automations/ghost/README.md'] = 'no automation.md here\n';
    },
  },
  {
    code: 'triggers-required',
    rule: 'an automation has at least one trigger',
    pass: () => {},
    fail: (s) => {
      auto(s).triggers = [];
    },
  },
  {
    code: 'automation-target',
    rule: 'worker and stage are mutually exclusive',
    pass: (s) => {
      delete auto(s).stage;
      auto(s).worker = 'dev';
    },
    fail: (s) => {
      auto(s).worker = 'dev';
    },
  },
  {
    code: 'automation-target',
    rule: 'neither worker nor stage is valid: the foreman is the target (SPEC §5.4)',
    pass: (s) => {
      delete auto(s).stage;
    },
    fail: (s) => {
      auto(s).worker = 'dev';
    },
  },
  {
    code: 'automation-target',
    rule: 'a worker target exists',
    pass: (s) => {
      delete auto(s).stage;
      auto(s).worker = 'lead';
    },
    fail: (s) => {
      delete auto(s).stage;
      auto(s).worker = 'nobody';
    },
  },
  {
    code: 'automation-target',
    rule: 'a stage target exists',
    pass: () => {},
    fail: (s) => {
      auto(s).stage = 'deploy';
    },
  },
  {
    code: 'automation-target',
    rule: 'a stage target needs a blueprint',
    pass: () => {},
    fail: (s) => {
      delete s.factory.blueprint;
    },
  },
  {
    code: 'automation-stage-overrides',
    rule: 'a stage target forbids model, harness, runner, secrets, mcpServers and requiredRepos',
    pass: (s) => {
      delete auto(s).stage;
      auto(s).worker = 'dev';
      auto(s).runner = 'linux';
      auto(s).secrets = [];
    },
    fail: (s) => {
      auto(s).secrets = ['TOKEN'];
    },
  },
  {
    code: 'schedule-misuse',
    rule: 'schedule only with schedule/cron_fired',
    pass: () => {},
    fail: (s) => {
      auto(s).triggers = [{ provider: 'github', event: 'issue_opened', schedule: { cron: '0 3 * * *' } }];
    },
  },
  {
    code: 'schedule-misuse',
    rule: 'schedule/cron_fired requires schedule.cron',
    pass: () => {},
    fail: (s) => {
      auto(s).triggers = [{ provider: 'schedule', event: 'cron_fired', schedule: { name: 'x' } }];
    },
  },
  {
    code: 'schedule-name-duplicate',
    rule: 'schedule names are unique within an automation',
    pass: (s) => {
      auto(s).triggers = [
        { provider: 'schedule', event: 'cron_fired', schedule: { name: 'a', cron: '0 3 * * *' } },
        { provider: 'schedule', event: 'cron_fired', schedule: { name: 'b', cron: '0 4 * * *' } },
      ];
    },
    fail: (s) => {
      auto(s).triggers = [
        { provider: 'schedule', event: 'cron_fired', schedule: { name: 'a', cron: '0 3 * * *' } },
        { provider: 'schedule', event: 'cron_fired', schedule: { name: 'a', cron: '0 4 * * *' } },
      ];
    },
  },
  {
    code: 'unnamed-schedules',
    rule: 'at most one unnamed schedule (null, "" and whitespace are unnamed)',
    pass: (s) => {
      auto(s).triggers = [
        { provider: 'schedule', event: 'cron_fired', schedule: { cron: '0 3 * * *' } },
        { provider: 'schedule', event: 'cron_fired', schedule: { name: 'b', cron: '0 4 * * *' } },
      ];
    },
    fail: (s) => {
      auto(s).triggers = [
        { provider: 'schedule', event: 'cron_fired', schedule: { name: null, cron: '0 3 * * *' } },
        { provider: 'schedule', event: 'cron_fired', schedule: { name: '  ', cron: '0 4 * * *' } },
      ];
    },
  },
  // Runner references
  {
    code: 'runner-missing',
    rule: 'workerDefaults.runner names runners/<n>.yaml',
    pass: () => {},
    fail: (s) => {
      (s.factory.workerDefaults as Obj).runner = 'mac';
    },
  },
  {
    code: 'runner-missing',
    rule: 'a worker runner names runners/<n>.yaml',
    pass: (s) => {
      worker(s, 'dev').runner = 'linux';
    },
    fail: (s) => {
      worker(s, 'dev').runner = 'gpu';
    },
  },
  {
    code: 'runner-missing',
    rule: 'an automation runner names runners/<n>.yaml',
    pass: (s) => {
      delete auto(s).stage;
      auto(s).worker = 'dev';
      auto(s).runner = 'linux';
    },
    fail: (s) => {
      delete auto(s).stage;
      auto(s).worker = 'dev';
      auto(s).runner = 'gpu';
    },
  },
  {
    code: 'runner-missing',
    rule: 'scorerDefaults.runner names runners/<n>.yaml',
    pass: (s) => {
      s.factory.scorerDefaults = { model: 'judge', runner: 'linux' };
    },
    fail: (s) => {
      s.factory.scorerDefaults = { model: 'judge', runner: 'gpu' };
    },
  },
  {
    code: 'runner-missing',
    rule: 'a scorer runner names runners/<n>.yaml',
    pass: (s) => {
      s.files['scorers/quality/scorer.md'] = '---\nrunner: linux\n---\nJudge.\n';
    },
    fail: (s) => {
      s.files['scorers/quality/scorer.md'] = '---\nrunner: gpu\n---\nJudge.\n';
    },
  },
  {
    code: 'runner-missing',
    rule: 'a benchmark correctnessScorer.runner names runners/<n>.yaml',
    pass: (s) => {
      s.files['benchmarks/core/suite.yaml'] = 'correctnessScorer:\n  runner: linux\n';
    },
    fail: (s) => {
      s.files['benchmarks/core/suite.yaml'] = 'correctnessScorer:\n  runner: gpu\n';
    },
  },
  // Repositories
  {
    code: 'forge-required',
    rule: 'more than one codeForge means every repository declares codeForge',
    pass: (s) => {
      s.factory.codeForges = ['github', 'gitlab'];
      s.factory.repositories = [{ owner: 'acme', name: 'api', codeForge: 'github' }];
    },
    fail: (s) => {
      s.factory.codeForges = ['github', 'gitlab'];
    },
  },
  {
    code: 'duplicate-repository',
    rule: 'no duplicate (owner, name, forge), even when entries differ only in x- keys',
    pass: (s) => {
      s.factory.codeForges = ['github', 'gitlab'];
      s.factory.repositories = [
        { owner: 'acme', name: 'api', codeForge: 'github' },
        { owner: 'acme', name: 'api', codeForge: 'gitlab' },
      ];
    },
    fail: (s) => {
      s.factory.repositories = [
        { owner: 'acme', name: 'api' },
        { owner: 'acme', name: 'api', 'x-note': 'again' },
      ];
    },
  },
  {
    code: 'forge-unknown',
    rule: "a repository's codeForge not in codeForges is a warning",
    pass: (s) => {
      s.factory.codeForges = ['github'];
      s.factory.repositories = [{ owner: 'acme', name: 'api', codeForge: 'github' }];
    },
    fail: (s) => {
      s.factory.codeForges = ['github'];
      s.factory.repositories = [{ owner: 'acme', name: 'api', codeForge: 'gitea' }];
    },
  },
  {
    code: 'required-repo-unknown',
    rule: 'requiredRepos entries match a declared repository',
    pass: (s) => {
      delete auto(s).stage;
      auto(s).worker = 'dev';
      auto(s).requiredRepos = ['acme/api'];
    },
    fail: (s) => {
      delete auto(s).stage;
      auto(s).worker = 'dev';
      auto(s).requiredRepos = ['acme/web'];
    },
  },
  {
    code: 'required-repo-unknown',
    rule: 'requiredRepos entries are disambiguated by forge',
    pass: (s) => {
      s.factory.codeForges = ['github', 'gitlab'];
      s.factory.repositories = [
        { owner: 'acme', name: 'api', codeForge: 'github' },
        { owner: 'acme', name: 'api', codeForge: 'gitlab' },
      ];
      delete auto(s).stage;
      auto(s).worker = 'dev';
      auto(s).requiredRepos = [{ owner: 'acme', name: 'api', codeForge: 'gitlab' }];
    },
    fail: (s) => {
      s.factory.codeForges = ['github', 'gitlab'];
      s.factory.repositories = [
        { owner: 'acme', name: 'api', codeForge: 'github' },
        { owner: 'acme', name: 'api', codeForge: 'gitlab' },
      ];
      delete auto(s).stage;
      auto(s).worker = 'dev';
      auto(s).requiredRepos = ['acme/api'];
    },
  },
  // Blueprint
  {
    code: 'blueprint-root-worker',
    rule: 'blueprint.worker is the foreman',
    pass: () => {},
    fail: (s) => {
      bp(s).worker = 'dev';
    },
  },
  {
    code: 'stage-name',
    rule: 'stage names are globally unique',
    pass: (s) => nested(s),
    fail: (s) => {
      nested(s);
      const build = stages(s).build as Obj;
      build.stages = { build: { worker: 'helper', prompt: 'Again.', to: 'end' } };
      build.start = { to: 'build' };
    },
  },
  {
    code: 'stage-name',
    rule: 'stage names are not start, end or foreman',
    pass: () => {},
    fail: (s) => {
      stages(s).foreman = { worker: 'dev', prompt: 'x', to: 'end' };
    },
  },
  {
    code: 'stage-name',
    rule: 'stage names contain no /',
    pass: () => {},
    fail: (s) => {
      stages(s)['a/b'] = { worker: 'dev', prompt: 'x', to: 'end' };
    },
  },
  {
    code: 'stage-shape',
    rule: 'a stage is a leaf XOR a nested scope',
    pass: (s) => nested(s),
    fail: (s) => {
      nested(s);
      (stages(s).build as Obj).prompt = 'Both a prompt and a scope.';
    },
  },
  {
    code: 'edge-target',
    rule: 'start.to targets siblings and never end',
    pass: () => {},
    fail: (s) => {
      bp(s).start = { to: 'end' };
    },
  },
  {
    code: 'edge-target',
    rule: 'edges target siblings or end',
    pass: (s) => {
      stages(s).review = { worker: 'dev', prompt: 'Review.', to: 'end' };
      (stages(s).build as Obj).to = [{ stage: 'review', when: 'built' }, { stage: 'end' }];
    },
    fail: (s) => {
      nested(s);
      // `compile` lives in build's scope, so it is not a sibling of the root stages.
      stages(s).review = { worker: 'dev', prompt: 'Review.', to: 'compile' };
      (stages(s).build as Obj).to = 'review';
    },
  },
  {
    code: 'end-unreachable',
    rule: 'end is reachable from start in every scope',
    pass: (s) => nested(s),
    fail: (s) => {
      nested(s);
      const compile = ((stages(s).build as Obj).stages as Record<string, Obj>).compile as Obj;
      compile.to = 'compile';
    },
  },
  {
    code: 'containment-cycle',
    rule: "a nested scope's worker differs from every enclosing scope's driver",
    pass: (s) => nested(s),
    fail: (s) => {
      nested(s);
      // build (driven by dev) nests a scope also staffed by dev.
      const build = stages(s).build as Obj;
      build.stages = {
        inner: {
          worker: 'dev',
          start: { to: 'compile' },
          stages: { compile: { worker: 'helper', prompt: 'x', to: 'end' } },
          to: 'end',
        },
      };
      build.start = { to: 'inner' };
    },
  },
  {
    code: 'foreman-nested',
    rule: 'the foreman is not staffed at depth 1 or more',
    pass: (s) => nested(s),
    fail: (s) => nested(s, 'lead'),
  },
  {
    code: 'stage-worker-missing',
    rule: 'stage workers exist',
    pass: () => {},
    fail: (s) => {
      (stages(s).build as Obj).worker = 'nobody';
    },
  },
  {
    code: 'prompt-file-missing',
    rule: 'prompt.file exists, with exact case',
    pass: () => {},
    fail: (s) => {
      (stages(s).build as Obj).prompt = { file: 'stages/Build.md' };
    },
  },
  {
    code: 'prompt-file-outside-root',
    rule: 'prompt.file has no ..',
    pass: () => {},
    fail: (s) => {
      (stages(s).build as Obj).prompt = { file: '../outside.md' };
    },
  },
  {
    code: 'prompt-file-outside-root',
    rule: 'prompt.file is not absolute',
    pass: () => {},
    fail: (s) => {
      (stages(s).build as Obj).prompt = { file: '/etc/passwd' };
    },
  },
  {
    code: 'prompt-file-outside-root',
    rule: 'prompt.file is not a symlink',
    pass: () => {},
    fail: (s) => {
      delete s.files['stages/build.md'];
      s.files['stages/build.md'] = { symlink: '/etc/passwd' };
    },
  },
  {
    code: 'prompt-file-missing',
    rule: 'prompt.file may name any file inside the root, outside stages/ too (SPEC §5.3)',
    pass: (s) => {
      s.files['prompts/build.md'] = 'Build the change.\n';
      (stages(s).build as Obj).prompt = { file: 'prompts/build.md' };
    },
    fail: (s) => {
      (stages(s).build as Obj).prompt = { file: 'prompts/build.md' };
    },
  },
  {
    code: 'prompt-file-outside-root',
    rule: 'a prompt.file outside stages/ is not a symlink, nor below one',
    pass: (s) => {
      s.files['prompts/build.md'] = 'Build the change.\n';
      (stages(s).build as Obj).prompt = { file: './prompts/build.md' };
    },
    fail: (s) => {
      s.files.prompts = { symlink: '/etc' };
      (stages(s).build as Obj).prompt = { file: 'prompts/passwd' };
    },
  },
  {
    code: 'prompt-file-outside-root',
    rule: 'a prompt.file outside stages/ stays inside the root',
    pass: () => {},
    fail: (s) => {
      (stages(s).build as Obj).prompt = { file: 'prompts/../../outside.md' };
    },
  },
  {
    code: 'prompt-file-missing',
    rule: 'a prompt.file outside stages/ is UTF-8 text',
    pass: () => {},
    fail: (s) => {
      s.files['prompts/build.md'] = new Uint8Array([0xff, 0xfe, 0x00]);
      (stages(s).build as Obj).prompt = { file: 'prompts/build.md' };
    },
  },
  // Webhooks
  {
    code: 'signature-scheme',
    rule: 'signatureScheme is present with authMode: signature',
    pass: () => {},
    fail: (s) => {
      delete (s.webhooks.alerts as Obj).signatureScheme;
    },
  },
  {
    code: 'signature-scheme',
    rule: 'signatureScheme is absent without authMode: signature',
    pass: (s) => {
      s.webhooks.alerts = { authMode: 'token', secretName: 'ALERTS_SECRET' };
    },
    fail: (s) => {
      s.webhooks.alerts = { authMode: 'token', signatureScheme: 'hmac-sha256', secretName: 'ALERTS_SECRET' };
    },
  },
  {
    code: 'delivery-id-header',
    rule: 'deliveryIdHeader is a header token',
    pass: () => {},
    fail: (s) => {
      (s.webhooks.alerts as Obj).deliveryIdHeader = 'X Delivery';
    },
  },
  {
    code: 'delivery-id-header',
    rule: 'deliveryIdHeader carries no credential',
    pass: () => {},
    fail: (s) => {
      (s.webhooks.alerts as Obj).deliveryIdHeader = 'X-Hub-Signature-256';
    },
  },
  // Model and harness
  {
    code: 'model-xor-harness',
    rule: 'workerDefaults declares exactly one of model and harness',
    pass: (s) => {
      s.factory.workerDefaults = { harness: { type: 'claude-code' }, runner: 'linux' };
    },
    fail: (s) => {
      s.factory.workerDefaults = { runner: 'linux' };
    },
  },
  {
    code: 'model-xor-harness',
    rule: 'a worker sets at most one of model and harness',
    pass: (s) => {
      worker(s, 'dev').model = null;
      worker(s, 'dev').harness = { type: 'codex', model: 'x' };
    },
    fail: (s) => {
      worker(s, 'dev').model = 'x';
      worker(s, 'dev').harness = { type: 'codex', model: 'x' };
    },
  },
  {
    code: 'model-xor-harness',
    rule: 'an automation sets at most one of model and harness',
    pass: (s) => {
      delete auto(s).stage;
      auto(s).worker = 'dev';
      auto(s).model = 'x';
    },
    fail: (s) => {
      delete auto(s).stage;
      auto(s).worker = 'dev';
      auto(s).model = 'x';
      auto(s).harness = { type: 'codex', model: 'y' };
    },
  },
];

describe('O4 OFS invariants (§6.8)', () => {
  it('the base tree has no invariant diagnostics', () => {
    expect(invariantsOf(baseSpec())).toEqual([]);
  });

  describe.each(ROWS)('$code: $rule', ({ code, pass, fail }) => {
    it('passes', () => {
      const ds = invariantsOf(edited(pass));
      expect(ds.filter((d) => d.code === code)).toEqual([]);
      expect(ds.filter((d) => d.severity === 'error')).toEqual([]);
    });
    it('fails with the diagnostic', () => {
      const ds = invariantsOf(edited(fail));
      const hit = ds.find((d) => d.code === code);
      expect(hit, JSON.stringify(ds)).toBeDefined();
      expect(hit?.severity).toBe(code === 'forge-unknown' ? 'warning' : 'error');
      expect(hit?.layer).toBe('resolve');
      expect(hit?.message.length).toBeGreaterThan(0);
    });
  });

  it('points the diagnostic at the offending line', () => {
    const ds = invariantsOf(
      edited((s) => {
        (stages(s).build as Obj).worker = 'nobody';
      }),
    );
    const hit = ds.find((d) => d.code === 'stage-worker-missing');
    expect(hit?.file).toBe('factory.yaml');
    expect(hit?.path).toEqual(['blueprint', 'stages', 'build', 'worker']);
    expect(hit?.line).toBeGreaterThan(1);
  });
});
