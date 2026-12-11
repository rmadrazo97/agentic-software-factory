// O5: every resolution rule of §6.8, table-driven. Each row is an input tree and the expected resolved value.
import { describe, expect, it } from 'vitest';
import { resolveTree } from './resolve.js';
import { edited, parsedOf, specFiles, type TreeSpec } from './testing/tree.js';

type Obj = Record<string, unknown>;
const DEFAULT = 'default-harness';
const worker = (s: TreeSpec, n: string) => (s.workers[n] as { frontmatter: Obj }).frontmatter;
const auto = (s: TreeSpec) => (s.automations.nightly as { frontmatter: Obj }).frontmatter;
const workerTarget = (s: TreeSpec) => {
  delete auto(s).stage;
  auto(s).worker = 'dev';
};
const withHarnessDefaults = (s: TreeSpec) => {
  s.factory.workerDefaults = {
    harness: { type: 'claude-code', model: 'm1', reasoningLevel: 'high', auth: { source: 'environment' }, 'x-k': 1 },
    runner: 'linux',
  };
};

interface Row {
  readonly rule: string;
  readonly tree: (s: TreeSpec) => void;
  /** Where to read: `workers.<n>`, `automations.<n>` or `scorers.<n>`, then a field. */
  readonly at: readonly [kind: 'workers' | 'automations' | 'scorers', name: string, field: string];
  readonly expected: unknown;
}

const ROWS: Row[] = [
  {
    rule: 'model shorthand: model: X → {type: defaultHarnessType, model: X}',
    tree: () => {},
    at: ['workers', 'dev', 'harness'],
    expected: { type: DEFAULT, model: 'model-default' },
  },
  {
    rule: 'an omitted field inherits (harness from workerDefaults)',
    tree: withHarnessDefaults,
    at: ['workers', 'dev', 'harness'],
    expected: { type: 'claude-code', model: 'm1', reasoningLevel: 'high', auth: { source: 'environment' }, 'x-k': 1 },
  },
  {
    rule: 'a model: over an inherited harness resets to the default harness and drops auth, reasoningLevel and x-*',
    tree: (s) => {
      withHarnessDefaults(s);
      worker(s, 'dev').model = 'm2';
    },
    at: ['workers', 'dev', 'harness'],
    expected: { type: DEFAULT, model: 'm2' },
  },
  {
    rule: 'model: null inherits',
    tree: (s) => {
      withHarnessDefaults(s);
      worker(s, 'dev').model = null;
    },
    at: ['workers', 'dev', 'harness'],
    expected: { type: 'claude-code', model: 'm1', reasoningLevel: 'high', auth: { source: 'environment' }, 'x-k': 1 },
  },
  {
    rule: 'a harness override that changes type drops the inherited auth and reasoningLevel',
    tree: (s) => {
      withHarnessDefaults(s);
      worker(s, 'dev').harness = { type: 'codex' };
    },
    at: ['workers', 'dev', 'harness'],
    expected: { type: 'codex', model: 'm1', 'x-k': 1 },
  },
  {
    rule: 'a harness override that changes type keeps auth and reasoningLevel it restates',
    tree: (s) => {
      withHarnessDefaults(s);
      worker(s, 'dev').harness = {
        type: 'codex',
        reasoningLevel: 'low',
        auth: { source: 'managedSecret', secretName: 'K' },
      };
    },
    at: ['workers', 'dev', 'harness'],
    expected: {
      type: 'codex',
      model: 'm1',
      reasoningLevel: 'low',
      auth: { source: 'managedSecret', secretName: 'K' },
      'x-k': 1,
    },
  },
  {
    rule: 'harness.type: null inherits (paired with another key: {type: null} alone is schema-invalid)',
    tree: (s) => {
      withHarnessDefaults(s);
      worker(s, 'dev').harness = { type: null, reasoningLevel: 'medium' };
    },
    at: ['workers', 'dev', 'harness'],
    expected: { type: 'claude-code', model: 'm1', reasoningLevel: 'medium', auth: { source: 'environment' }, 'x-k': 1 },
  },
  {
    rule: 'harness.model: null inherits',
    tree: (s) => {
      withHarnessDefaults(s);
      worker(s, 'dev').harness = { model: null, reasoningLevel: 'low' };
    },
    at: ['workers', 'dev', 'harness'],
    expected: { type: 'claude-code', model: 'm1', reasoningLevel: 'low', auth: { source: 'environment' }, 'x-k': 1 },
  },
  {
    rule: 'harness.model: "" means the harness default',
    tree: (s) => {
      withHarnessDefaults(s);
      worker(s, 'dev').harness = { model: '' };
    },
    at: ['workers', 'dev', 'harness'],
    expected: { type: 'claude-code', model: '', reasoningLevel: 'high', auth: { source: 'environment' }, 'x-k': 1 },
  },
  {
    rule: 'harness.reasoningLevel: null clears',
    tree: (s) => {
      withHarnessDefaults(s);
      worker(s, 'dev').harness = { reasoningLevel: null };
    },
    at: ['workers', 'dev', 'harness'],
    expected: { type: 'claude-code', model: 'm1', auth: { source: 'environment' }, 'x-k': 1 },
  },
  {
    rule: 'harness.auth: "" clears',
    tree: (s) => {
      withHarnessDefaults(s);
      worker(s, 'dev').harness = { auth: '' };
    },
    at: ['workers', 'dev', 'harness'],
    expected: { type: 'claude-code', model: 'm1', reasoningLevel: 'high', 'x-k': 1 },
  },
  {
    rule: 'the chain continues to the automation (workerDefaults → worker → automation)',
    tree: (s) => {
      withHarnessDefaults(s);
      worker(s, 'dev').harness = { reasoningLevel: 'low' };
      workerTarget(s);
      auto(s).harness = { model: 'm3' };
    },
    at: ['automations', 'nightly', 'harness'],
    expected: { type: 'claude-code', model: 'm3', reasoningLevel: 'low', auth: { source: 'environment' }, 'x-k': 1 },
  },
  {
    rule: 'runner: omitted or null inherits',
    tree: (s) => {
      worker(s, 'dev').runner = null;
    },
    at: ['workers', 'dev', 'runner'],
    expected: 'linux',
  },
  {
    rule: 'secrets replace the inherited value wholesale',
    tree: (s) => {
      (s.factory.workerDefaults as Obj).secrets = ['A', 'B'];
      worker(s, 'dev').secrets = ['C'];
    },
    at: ['workers', 'dev', 'secrets'],
    expected: ['C'],
  },
  {
    rule: 'secrets: [] clears',
    tree: (s) => {
      (s.factory.workerDefaults as Obj).secrets = ['A'];
      workerTarget(s);
      auto(s).secrets = [];
    },
    at: ['automations', 'nightly', 'secrets'],
    expected: [],
  },
  {
    rule: 'mcpServers replace the inherited value wholesale',
    tree: (s) => {
      (s.factory.workerDefaults as Obj).mcpServers = { a: { url: 'https://a.example' } };
      worker(s, 'dev').mcpServers = { b: { url: 'https://b.example' } };
    },
    at: ['workers', 'dev', 'mcpServers'],
    expected: { b: { url: 'https://b.example' } },
  },
  {
    rule: 'mcpServers: {} clears',
    tree: (s) => {
      (s.factory.workerDefaults as Obj).mcpServers = { a: { url: 'https://a.example' } };
      worker(s, 'dev').mcpServers = {};
    },
    at: ['workers', 'dev', 'mcpServers'],
    expected: {},
  },
  {
    rule: 'requiredRepos is the union on automations',
    tree: (s) => {
      s.factory.repositories = [
        { owner: 'acme', name: 'api' },
        { owner: 'acme', name: 'web' },
      ];
      worker(s, 'dev').requiredRepos = ['acme/api'];
      workerTarget(s);
      auto(s).requiredRepos = ['acme/web', 'acme/api'];
    },
    at: ['automations', 'nightly', 'requiredRepos'],
    expected: ['acme/api', 'acme/web'],
  },
  {
    rule: 'networkPolicy: a worker without one gets the factory one',
    tree: (s) => {
      s.factory.networkPolicy = { allow: ['a.example'] };
    },
    at: ['workers', 'dev', 'networkPolicy'],
    expected: { allow: ['a.example'] },
  },
  {
    rule: 'networkPolicy: a non-null worker value replaces the factory one',
    tree: (s) => {
      s.factory.networkPolicy = { allow: ['a.example'] };
      worker(s, 'dev').networkPolicy = { allow: ['b.example'] };
    },
    at: ['workers', 'dev', 'networkPolicy'],
    expected: { allow: ['b.example'] },
  },
  {
    rule: 'networkPolicy: null inherits',
    tree: (s) => {
      s.factory.networkPolicy = { allow: ['a.example'] };
      worker(s, 'dev').networkPolicy = null;
    },
    at: ['workers', 'dev', 'networkPolicy'],
    expected: { allow: ['a.example'] },
  },
  {
    rule: 'networkPolicy: automations have none of their own; they run with their worker’s',
    tree: (s) => {
      s.factory.networkPolicy = { allow: ['a.example'] };
      worker(s, 'dev').networkPolicy = { allow: ['b.example'] };
      workerTarget(s);
    },
    at: ['automations', 'nightly', 'networkPolicy'],
    expected: { allow: ['b.example'] },
  },
  {
    rule: 'a stage-targeted automation resolves from the stage’s worker',
    tree: (s) => {
      worker(s, 'dev').model = 'stage-model';
      worker(s, 'dev').secrets = ['S'];
    },
    at: ['automations', 'nightly', 'harness'],
    expected: { type: DEFAULT, model: 'stage-model' },
  },
  {
    rule: 'a stage-targeted automation names the stage’s worker',
    tree: () => {},
    at: ['automations', 'nightly', 'worker'],
    expected: 'dev',
  },
  {
    rule: 'an automation with neither worker nor stage targets the foreman (SPEC §5.4)',
    tree: (s) => {
      delete auto(s).stage;
    },
    at: ['automations', 'nightly', 'worker'],
    expected: 'lead',
  },
  {
    rule: 'an automation with no worker resolves from the foreman’s settings',
    tree: (s) => {
      delete auto(s).stage;
      worker(s, 'lead').model = 'foreman-model';
    },
    at: ['automations', 'nightly', 'harness'],
    expected: { type: DEFAULT, model: 'foreman-model' },
  },
  {
    rule: 'scorers resolve from scorerDefaults only (not workerDefaults)',
    tree: (s) => {
      s.factory.scorerDefaults = { model: 'judge' };
      s.files['scorers/quality/scorer.md'] = '---\ndescription: q\n---\nJudge.\n';
    },
    at: ['scorers', 'quality', 'model'],
    expected: 'judge',
  },
  {
    rule: 'a scorer without a model or scorerDefaults gets none (workerDefaults never applies)',
    tree: (s) => {
      s.files['scorers/quality/scorer.md'] = '---\ndescription: q\n---\nJudge.\n';
    },
    at: ['scorers', 'quality', 'model'],
    expected: null,
  },
  {
    rule: 'a scorer’s own model overrides scorerDefaults',
    tree: (s) => {
      s.factory.scorerDefaults = { model: 'judge', runner: 'linux' };
      s.files['scorers/quality/scorer.md'] = '---\nmodel: strict-judge\n---\nJudge.\n';
    },
    at: ['scorers', 'quality', 'model'],
    expected: 'strict-judge',
  },
];

describe('O5 OFS resolution (§6.8)', () => {
  it.each(ROWS)('$rule', ({ tree, at, expected }) => {
    const { tree: parsed, diagnostics } = parsedOf(specFiles(edited(tree)));
    expect(diagnostics).toEqual([]);
    const resolved = resolveTree(parsed, DEFAULT);
    const [kind, name, field] = at;
    const entity = (resolved[kind] as Record<string, Record<string, unknown>>)[name];
    expect(entity, `${kind}.${name}`).toBeDefined();
    expect(entity?.[field]).toEqual(expected);
  });

  it('the default harness type is a parameter, never hard-coded', () => {
    const { tree } = parsedOf(specFiles(edited(() => {})));
    expect(resolveTree(tree, 'oz').workers.dev?.harness).toEqual({ type: 'oz', model: 'model-default' });
  });
});
