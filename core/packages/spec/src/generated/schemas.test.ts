// WP-0c acceptance: the spec examples validate against the five v1alpha1 schemas (plus the
// deployment model map), the schemas compile under ajv strict mode, they refuse what the spec
// refuses, and the generated types are up to date. Hand-written; lives here because vitest only
// collects src/**/*.test.ts and src/generated/ is WP-0c's path. Not overwritten by `generate`.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import { compile } from 'json-schema-to-typescript';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { Agent } from './agent.js';
import type { Factory } from './factory.js';
import type { FactoryLock } from './lock.js';
import type { ModelMap } from './models.js';
import type { Pack } from './pack.js';
import type { Policy } from './policy.js';

const specDir = fileURLToPath(new URL('../..', import.meta.url));
const schemasDir = join(specDir, 'schemas');
// The legacy examples, frozen here when docs/factory-as-code/examples became OFS trees (plan-ofs WP8c).
const examplesDir = join(specDir, 'src', 'testing', 'fixtures', 'examples-legacy');

type SchemaName = 'factory' | 'agent' | 'policy' | 'pack' | 'lock' | 'models';

const schemaFiles: Record<SchemaName, string> = {
  factory: 'asf.dev/v1alpha1/factory.schema.json',
  agent: 'asf.dev/v1alpha1/agent.schema.json',
  policy: 'asf.dev/v1alpha1/policy.schema.json',
  pack: 'asf.dev/v1alpha1/pack.schema.json',
  lock: 'asf.dev/v1alpha1/lock.schema.json',
  models: 'deployment/models.schema.json',
};

const ajv = new Ajv2020({ strict: true, allErrors: true });
const validators = Object.fromEntries(
  Object.entries(schemaFiles).map(([name, file]) => [
    name,
    ajv.compile(JSON.parse(readFileSync(join(schemasDir, file), 'utf8')) as object),
  ]),
) as Record<SchemaName, ValidateFunction>;

function errorsOf(name: SchemaName, doc: unknown): string[] {
  const validate = validators[name];
  if (validate(doc)) return [];
  return (validate.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? e.keyword}`);
}

function frontmatter(text: string): string {
  const match = /^---\n([\s\S]*?)\n---(\n|$)/.exec(text);
  if (!match?.[1]) throw new Error('no YAML frontmatter');
  return match[1];
}

// Which schema a file in an example tree is validated against. Skills are plain Agent Skills
// folders (no schema); anything else unexpected fails the test so a new example is not skipped.
function schemaFor(rel: string): SchemaName | 'skill' {
  const parts = rel.split('/');
  const file = parts.at(-1) ?? '';
  if (parts.includes('skills') && file === 'SKILL.md') return 'skill';
  if (file === 'factory.yaml') return 'factory';
  if (file === 'factory.lock') return 'lock';
  if (file === 'pack.yaml') return 'pack';
  if (file === 'models.yaml') return 'models';
  if (parts.at(-2) === 'policies' && file.endsWith('.yaml')) return 'policy';
  if (parts.at(-2) === 'agents' && file.endsWith('.md')) return 'agent';
  throw new Error(`no schema for example file ${rel}`);
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const exampleNames = readdirSync(examplesDir).filter((d) => statSync(join(examplesDir, d)).isDirectory());

describe('spec examples (docs/factory-as-code/examples)', () => {
  it('has the four examples', () => {
    expect(exampleNames.sort()).toEqual(['hello-world', 'multi-app', 'pack', 'startup']);
  });

  for (const example of exampleNames) {
    describe(example, () => {
      const files = walk(join(examplesDir, example)).map((f) => relative(join(examplesDir, example), f));
      it('has files to validate', () => {
        expect(files.filter((f) => schemaFor(f) !== 'skill').length).toBeGreaterThan(0);
      });
      for (const rel of files) {
        const schema = schemaFor(rel);
        if (schema === 'skill') continue;
        it(`${rel} validates as ${schema}`, () => {
          const text = readFileSync(join(examplesDir, example, rel), 'utf8');
          const doc: unknown = parse(schema === 'agent' ? frontmatter(text) : text, { uniqueKeys: true });
          expect(errorsOf(schema, doc)).toEqual([]);
          if (schema === 'policy' || schema === 'agent') {
            const name = basename(rel).replace(/\.(yaml|md)$/, '');
            expect((doc as { metadata: { name: string } }).metadata.name).toBe(name);
          }
        });
      }
    });
  }
});

// The three files v0.1 reads (plan §9). Typed with the generated types, so tsc checks them too.
const v01Factory: Factory = {
  apiVersion: 'asf.dev/v1alpha1',
  kind: 'Factory',
  metadata: { name: 'owner' },
  spec: {
    packs: { core: { git: 'https://github.com/asf-packs/core', ref: 'v0.1.0' } },
    policies: ['local'],
    runners: {
      default: {
        harness: { type: 'claude-code', version: '2.1.3' },
        model: 'tier/coding-mid',
        limits: { maxTurns: 60, timeoutMinutes: 45 },
      },
    },
    lanes: {
      development: { triggers: ['request'], agent: 'core:implementer', intake: 'core:triage', maxOpenPRs: 2 },
      attended: { triggers: ['session'], maxOpenPRs: 2 },
    },
    apps: { 'my-app': { repo: '.' } },
  },
};
const v01Policy: Policy = {
  apiVersion: 'asf.dev/v1alpha1',
  kind: 'Policy',
  metadata: { name: 'local' },
  spec: {
    apps: { 'my-app': { triggers: ['request'] } },
    mergeTiers: { approveMerge: { maxLines: 200, require: ['factory/verify'] } },
    ceilings: { maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3, models: ['tier/coding-mid'] },
    dataBoundaries: { deny: ['.env*', 'secrets/**'] },
  },
};
const v01Models: ModelMap = { provider: 'anthropic', plan: 'seat', tiers: { 'tier/coding-mid': 'claude-sonnet-4-5' } };
const pack: Pack = {
  apiVersion: 'asf.dev/v1alpha1',
  kind: 'Pack',
  metadata: { name: 'core' },
  spec: { requires: { api: 'asf.dev/v1alpha1' } },
};
const agent: Agent = {
  apiVersion: 'asf.dev/v1alpha1',
  kind: 'Agent',
  metadata: { name: 'implementer' },
  spec: { extends: 'core:implementer', skills: ['core:verify'] },
};
const lock: FactoryLock = {
  lockVersion: 1,
  packs: {
    core: {
      git: 'https://github.com/asf-packs/core',
      ref: 'v0.1.0',
      commit: '4b1e0a7c9d2f3a5b6c7d8e9f0a1b2c3d4e5f6a7b',
      contentHash: `sha256:${'a'.repeat(64)}`,
    },
  },
};

describe('the v0.1 subset files of plan §9', () => {
  it('validate under the full schemas', () => {
    expect(errorsOf('factory', v01Factory)).toEqual([]);
    expect(errorsOf('policy', v01Policy)).toEqual([]);
    expect(errorsOf('models', v01Models)).toEqual([]);
    expect(errorsOf('pack', pack)).toEqual([]);
    expect(errorsOf('agent', agent)).toEqual([]);
    expect(errorsOf('lock', lock)).toEqual([]);
  });
});

// Each case: a deep-cloned valid document with the value at one path replaced (or removed when
// the value is REMOVE), which the spec refuses.
const REMOVE = Symbol('remove');
type Refusal = [label: string, schema: SchemaName, base: unknown, path: string, value: unknown];

function setAt(doc: unknown, path: string, value: unknown): void {
  const keys = path.split('.');
  const last = keys.pop() ?? '';
  let node = doc as Record<string, unknown>;
  for (const key of keys) node = node[key] as Record<string, unknown>;
  if (value === REMOVE) delete node[last];
  else node[last] = value;
}

const runner = v01Factory.spec.runners.default;
const refusals: Refusal[] = [
  ['unknown top-level key', 'factory', v01Factory, 'status', {}],
  ['unknown spec key', 'factory', v01Factory, 'spec.extensions', {}],
  ['x- extension key', 'policy', v01Policy, 'spec.x-note', 'hi'],
  ['labels in metadata', 'factory', v01Factory, 'metadata.labels', {}],
  ['unknown apiVersion', 'factory', v01Factory, 'apiVersion', 'asf.dev/v1beta1'],
  ['wrong kind', 'factory', v01Factory, 'kind', 'Policy'],
  ['name not a DNS label', 'factory', v01Factory, 'metadata.name', 'My_App'],
  ['runners without default', 'factory', v01Factory, 'spec.runners', { main: runner }],
  ['no lanes', 'factory', v01Factory, 'spec.lanes', {}],
  ['non-session lane without agent', 'factory', v01Factory, 'spec.lanes.development.agent', REMOVE],
  ['mixed session lane without agent', 'factory', v01Factory, 'spec.lanes.attended.triggers', ['session', 'request']],
  ['unknown trigger', 'factory', v01Factory, 'spec.lanes.development.triggers', ['on-push']],
  ['empty triggers', 'factory', v01Factory, 'spec.lanes.development.triggers', []],
  ['pack ref is a branch', 'factory', v01Factory, 'spec.packs.core.ref', 'main'],
  ['pack git URL over http', 'factory', v01Factory, 'spec.packs.core.git', 'http://github.com/asf-packs/core'],
  ['pack git URL with credentials', 'factory', v01Factory, 'spec.packs.core.git', 'https://u:t@github.com/a/b'],
  ['harness version range', 'factory', v01Factory, 'spec.runners.default.harness.version', '^2.1.0'],
  ['model not a tier', 'factory', v01Factory, 'spec.runners.default.model', 'claude-sonnet-4-5'],
  ['zero maxTurns', 'factory', v01Factory, 'spec.runners.default.limits.maxTurns', 0],
  ['unknown isolation', 'factory', v01Factory, 'spec.runners.default.sandbox', { isolation: 'user' }],
  ['app path escapes the repo', 'factory', v01Factory, 'spec.apps.my-app.path', '../other'],
  ['absolute app path', 'factory', v01Factory, 'spec.apps.my-app.path', '/srv/app'],
  ['app without repo', 'factory', v01Factory, 'spec.apps.my-app', { path: 'web' }],
  ['session listed in a policy app gate', 'policy', v01Policy, 'spec.apps.my-app.triggers', ['request', 'session']],
  ['deny path escapes the app root', 'policy', v01Policy, 'spec.dataBoundaries.deny', ['a/../../b']],
  ['unknown history value', 'policy', v01Policy, 'spec.dataBoundaries.history', 'everything'],
  ['unknown maxTier', 'policy', v01Policy, 'spec.areas', [{ paths: ['db/**'], maxTier: 'auto-merge' }]],
  ['area without paths', 'policy', v01Policy, 'spec.areas', [{ maxTier: 'full-review' }]],
  ['unknown ceiling', 'policy', v01Policy, 'spec.ceilings.maxCostEur', 3],
  ['autoMerge field on approveMerge', 'policy', v01Policy, 'spec.mergeTiers.approveMerge.paths', ['docs/**']],
  ['bad host team', 'policy', v01Policy, 'spec.levels', { ship: ['engineering'] }],
  ['models.yaml unknown key', 'models', v01Models, 'apiKey', 'x'],
  ['models.yaml tier key not a tier', 'models', v01Models, 'tiers', { 'coding-mid': 'claude-sonnet-4-5' }],
  ['models.yaml no tiers', 'models', v01Models, 'tiers', {}],
  ['pack without requires', 'pack', pack, 'spec.requires', REMOVE],
  ['agent extends a local agent', 'agent', agent, 'spec.extends', 'implementer'],
  ['agent prompt in frontmatter', 'agent', agent, 'spec.prompt', 'Do things.'],
  ['lock version 2', 'lock', lock, 'lockVersion', 2],
  ['lock short commit', 'lock', lock, 'packs.core.commit', '4b1e0a7'],
  ['lock hash without algorithm', 'lock', lock, 'packs.core.contentHash', 'a'.repeat(64)],
];

describe('the schemas refuse what the spec refuses', () => {
  it.each(refusals)('%s', (_label, schema, base, path, value) => {
    const doc = structuredClone(base);
    expect(errorsOf(schema, doc)).toEqual([]);
    setAt(doc, path, value);
    expect(errorsOf(schema, doc)).not.toEqual([]);
  });

  it('accepts a session-only lane without an agent', () => {
    const doc = structuredClone(v01Factory);
    doc.spec.lanes = { attended: { triggers: ['session'] } };
    expect(errorsOf('factory', doc)).toEqual([]);
  });
});

describe('generated types', () => {
  it.each(Object.entries(schemaFiles))('src/generated for %s is up to date', async (_name, file) => {
    const schema = JSON.parse(readFileSync(join(schemasDir, file), 'utf8')) as Parameters<typeof compile>[0];
    const out = basename(file, '.schema.json');
    const expected = await compile(schema, out, {
      cwd: schemasDir,
      bannerComment: `/* Generated from schemas/${file} by json-schema-to-typescript (pnpm --filter @asf/spec generate). Do not edit. */`,
    });
    const actual = readFileSync(join(specDir, 'src', 'generated', `${out}.ts`), 'utf8');
    expect(actual, 'run: pnpm --filter @asf/spec generate').toBe(expected);
  });
});
