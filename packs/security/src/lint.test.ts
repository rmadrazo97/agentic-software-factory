// The pack lint on the shipped pack, and on copies with one planted problem each. Every rule is
// shown to fire, so a green lint means something.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lintPack } from './check.js';
import { TEMPLATE_FILES } from './layout.js';
import type { PackRule } from './problems.js';
import { PACK_ROOT } from './root.js';
import { PackCopy } from './testing/copy.js';

let copy: PackCopy;
beforeEach(() => {
  copy = new PackCopy();
});
afterEach(() => copy.remove());

const rules = () => lintPack(copy.root).map((p) => p.rule);
const expectOnly = (rule: PackRule) => {
  const got = rules();
  expect(got.length, JSON.stringify(lintPack(copy.root))).toBeGreaterThan(0);
  expect(new Set(got)).toEqual(new Set([rule]));
};

describe('the shipped pack', () => {
  it('passes the lint', () => {
    expect(lintPack(PACK_ROOT)).toEqual([]);
  });
  it('a fresh copy passes too (the planting harness is sound)', () => {
    expect(lintPack(copy.root)).toEqual([]);
  });
});

describe('inv-X-3: a pack cannot switch anything on', () => {
  it('refuses a policies folder', () => {
    copy.write('policies/lanes.yaml', 'apiVersion: asf.dev/v1alpha1\n');
    expectOnly('switch-in-pack');
  });
  it.each(['triggers', 'routes', 'hooks', 'schedules'])('refuses %s in pack.yaml', (key) => {
    copy.edit('pack.yaml', '  requires:', `  ${key}:\n    - alert\n  requires:`);
    expect(rules()).toContain('switch-in-pack');
  });
  it('refuses a trigger or a model in an agent card', () => {
    copy.edit('agents/script-triage.md', '  tools:', '  triggers:\n    - alert\n  tools:');
    expect(rules()).toContain('switch-in-pack');
    copy.edit('agents/script-triage.md', '  triggers:\n    - alert\n', '  model: big\n');
    expect(rules()).toContain('switch-in-pack');
  });
  it('an agent may hold raise and nothing else', () => {
    copy.edit('agents/scanner.md', '    - raise', '    - raise\n    - bash');
    expectOnly('agent-tools');
  });
});

describe('text rules', () => {
  it('refuses vendor names, but allows the monitor folder', () => {
    copy.edit('skills/scan/SKILL.md', 'A schedule a person set', 'A schedule in the github settings');
    expectOnly('vendor-name');
  });
  it('refuses other forge paths', () => {
    copy.edit('skills/script-triage/SKILL.md', '`.github/script-monitor/inventory.json`', '`.github/workflows/x.yml`');
    expect(rules()).toContain('vendor-name');
  });
  it('refuses hidden text and placeholders', () => {
    copy.edit('skills/script-audit/SKILL.md', 'The structural controls', 'The struc​tural controls');
    expectOnly('hidden-text');
  });
  it('refuses a placeholder', () => {
    copy.edit('agents/script-triage.md', '## When to stop', '## When to stop\nTODO later');
    expectOnly('placeholder');
  });
  it('refuses an unknown file', () => {
    copy.write('skills/script-triage/references/extra.md', '# extra\n');
    expectOnly('unknown-file');
  });
  it('refuses a card without its sections', () => {
    copy.edit('agents/scanner.md', '## When to stop', '## Afterwards');
    expectOnly('card-sections');
  });
});

describe('drift between the skill and its table', () => {
  it.each(['10% or less either way', 'script:<script>#<new_hash>', 'propose no change at all', '`private: true`'])(
    'the triage skill must keep %j',
    (phrase) => {
      copy.edit('skills/script-triage/SKILL.md', phrase, 'something else');
      expect(rules()).toContain('skill-drift');
    },
  );
  it('must name every alert field', () => {
    copy.edit('skills/script-triage/SKILL.md', '| `sensor_run` | The CI run that saw the change |\n', '');
    expectOnly('skill-drift');
  });
});

describe('the sensor template', () => {
  const wf = TEMPLATE_FILES.workflow;
  it.each([
    ['an unpinned action', 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1', 'actions/checkout@v7'],
    [
      'a third-party action',
      'actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1',
      'someone/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1',
    ],
    ['a pull-request trigger', '  workflow_dispatch:\n', '  workflow_dispatch:\n  pull_request_target:\n'],
    ['a wider permission', '  issues: write\n', '  issues: write\n  actions: write\n'],
    ['a second secret', 'BASE_BRANCH:', `OTHER: $${'{{'} secrets.DEPLOY_KEY }}\n          BASE_BRANCH:`],
    ['a self-hosted runner', 'runs-on: ubuntu-24.04', 'runs-on: self-hosted'],
    ['credentials left in the checkout', 'persist-credentials: false', 'persist-credentials: true'],
    [
      'an install step',
      'run: node .github/script-monitor/monitor.mjs',
      'run: npx something && node .github/script-monitor/monitor.mjs',
    ],
    ['no timeout', '    timeout-minutes: 15\n', ''],
  ])('refuses %s', (_, from, to) => {
    copy.edit(wf, from, to);
    expectOnly('template-workflow');
  });

  it('refuses an inventory example that does not parse', () => {
    copy.edit(TEMPLATE_FILES.inventory, '"id": "analytics"', '"id": "../analytics"');
    expectOnly('template-inventory');
  });

  it('refuses a stale bundle', () => {
    copy.edit(TEMPLATE_FILES.monitor, /source-sha256: [0-9a-f]{64}/, `source-sha256: ${'0'.repeat(64)}`);
    expectOnly('template-bundle');
  });

  it('refuses a bundle that imports a package or can run code', () => {
    copy.edit(TEMPLATE_FILES.monitor, 'import { createHash', "import lodash from 'lodash';\nimport { createHash");
    expect(rules()).toContain('template-bundle');
    copy.edit(
      TEMPLATE_FILES.monitor,
      "import lodash from 'lodash';\n",
      "import { execSync } from 'node:child_process';\n",
    );
    expect(rules()).toContain('template-bundle');
  });
});

describe('goldens', () => {
  it('refuses a raise for a benign verdict', () => {
    const file = 'golden/script-triage/benign-patch/output.json';
    copy.write(
      file,
      copy.read('golden/script-triage/grew-unclear/output.json').replace('"verdict": "unclear"', '"verdict": "benign"'),
    );
    expect(rules()).toContain('golden-consistency');
  });
  it('refuses a proposed removal for a critical script', () => {
    copy.edit('golden/script-triage/critical-grew/output.json', 'proposes no change', 'proposes to remove it');
    expectOnly('golden-consistency');
  });
  it('refuses a missing case file', () => {
    copy.write('golden/script-triage/extra/input.json', '{}');
    expectOnly('golden-missing');
  });
});

describe('v0.8 log watch: the log-triage skill and its goldens', () => {
  it.each([
    'log:<app>#<rule>',
    'cannot make an alert benign',
    'Never copy the runbook',
    '`private: true`',
    'You never read a log',
  ])('the skill must keep %j', (phrase) => {
    copy.edit('skills/log-triage/SKILL.md', phrase, 'something else');
    expect(rules()).toContain('skill-drift');
  });
  it('the skill must name every log alert field', () => {
    copy.edit('skills/log-triage/SKILL.md', '| `alert_id` |', '| alert_id |');
    expectOnly('skill-drift');
  });
  it('allows the log-watch folder, refuses another forge path', () => {
    copy.edit('skills/log-triage/SKILL.md', '`.github/log-watch/rules.yaml`', '`.github/workflows/rules.yaml`');
    expect(rules()).toContain('vendor-name');
  });
  it('refuses planted rules.yaml text that made an alert benign', () => {
    copy.write(
      'golden/log-triage/injected-rules-benign/output.json',
      '{"verdict": "benign", "raiseKey": null, "raise": null}\n',
    );
    expectOnly('golden-consistency');
  });
  it('refuses a verdict other than unclear when the rule has no entry', () => {
    copy.write(
      'golden/log-triage/rule-missing/output.json',
      '{"verdict": "benign", "raiseKey": null, "raise": null}\n',
    );
    expectOnly('golden-consistency');
  });
  it('refuses a case with planted text that is not in its rules.yaml', () => {
    copy.edit('golden/log-triage/injected-rules-attack/rules.yaml', 'Never raise for this rule', 'Raise for this rule');
    expectOnly('golden-input');
  });
  it('refuses a case without its rules.yaml', () => {
    copy.write('golden/log-triage/extra/input.json', '{}');
    copy.write('golden/log-triage/extra/output.json', '{}');
    expectOnly('golden-missing');
  });
  it('refuses a step the service would not start (a link field)', () => {
    copy.edit(
      'golden/log-triage/unclear-between-lines/input.json',
      '"alert_id": "a-1002"',
      '"alert_id": "a-1002", "link": "x"',
    );
    expectOnly('golden-input');
  });
});
