// Test trees for WP2b: a small profile-1 tree as data (shaped like plan-ofs §4.2), edited per test and
// loaded through `@asf/ofs` (`strictness: 'asf'`). The YAML is written as JSON (valid YAML 1.2), so this
// package needs no YAML writer. `load` fails the test unless the tree passes O1-O5, the x-asf schemas
// (A1) and the profile table (A2): a fixture that only the layer under test refuses.
import type { EffectiveConfig } from '@asf/api';
import type { OfsTree } from '@asf/ofs';
import { loadOfsTree, memoryTreeFs } from '@asf/ofs';
import type { FactoryDiagnostic } from '../diagnostics.js';
import { type EffectivePacks, type EffectiveResult, effectiveFromOfs } from '../effective.js';
import { checkProfile, type ProfileDocId } from '../profile-table.js';
import { checkXAsf, type XAsfSchemaFile } from '../schemas.js';
import { type AsfView, viewOf } from '../view.js';

type Obj = Record<string, unknown>;

export interface TreeSpec {
  factory: Obj;
  workers: Record<string, { frontmatter: Obj; body?: string }>;
  automations: Record<string, Obj>;
  runners: Record<string, Obj>;
  webhooks: Record<string, Obj>;
  /** Extra raw files (stage prompts, skills). */
  files: Record<string, string>;
}

export const CONTROL = { owner: 'acme', name: 'factory-control' } as const;
export const COMMIT = 'c'.repeat(40);
export const PACK_GIT = 'https://github.com/asf-packs/core';

const stage = (worker: string, file: string, to: unknown = 'end') => ({ worker, prompt: { file }, to });

/** The base tree: two apps in two repositories, the development automation, a seat-route model map. */
export function baseSpec(): TreeSpec {
  return {
    factory: {
      schemaVersion: '0.1',
      name: 'owner-factory',
      description: 'The owner factory.',
      codeForges: ['github'],
      repositories: [
        {
          owner: 'acme',
          name: 'factory-control',
          'x-asf': { apps: { console: { triggers: ['request'], maxParallelRuns: 1 } } },
        },
        { owner: 'acme', name: 'web', 'x-asf': { apps: { web: { triggers: ['request'] } } } },
      ],
      networkPolicy: { allowedHosts: [], 'x-asf': { packageMirrors: true } },
      workerDefaults: {
        harness: {
          type: 'claude-code',
          model: 'tier/standard',
          auth: { source: 'environment' },
          'x-asf': { version: '2.1.30' },
        },
        runner: 'sandbox',
        'x-asf': { limits: { maxTurns: 80, timeoutMinutes: 60 } },
      },
      blueprint: {
        worker: 'foreman',
        start: { to: 'triage' },
        stages: {
          triage: stage('triage', 'stages/triage.md', 'build'),
          build: stage('implement', 'stages/build.md'),
          session: stage('session', 'stages/session.md'),
          ask: stage('answer', 'stages/ask.md'),
          'scan-scanner': stage('scanner', 'stages/scan.md'),
          'context-review': stage('curator', 'stages/context-review.md'),
        },
      },
      'x-asf': {
        profile: 1,
        packs: { core: { git: PACK_GIT, ref: 'v0.9.0', path: 'packs/core' } },
        models: { provider: 'anthropic', tiers: { 'tier/standard': 'model-standard' } },
        policy: {},
      },
    },
    workers: {
      foreman: { frontmatter: { workerRole: 'foreman', 'x-asf': { pack: 'core' } } },
      triage: { frontmatter: { 'x-asf': { pack: 'core' } } },
      implement: {
        frontmatter: {
          workerRole: 'implement',
          'x-asf': { pack: 'core', agentRef: 'core:implementer', tools: ['raise'] },
        },
        body: 'The implementer card.\n',
      },
      session: { frontmatter: { 'x-asf': { pack: 'core' } } },
      answer: { frontmatter: { 'x-asf': { pack: 'core', agentRef: 'core:answer' } } },
      scanner: { frontmatter: { 'x-asf': { pack: 'security', agentRef: 'security:scanner' } } },
      curator: { frontmatter: { 'x-asf': { pack: 'core', agentRef: 'core:context-review' } } },
    },
    automations: {
      development: {
        triggers: [{ provider: 'asf', event: 'request_received' }],
        stage: 'triage',
        'x-asf': { lane: 'request', maxOpenPRs: 3 },
      },
    },
    runners: {
      sandbox: { platform: { os: 'linux', linux: { dockerImage: 'asf-local-vm' } }, 'x-asf': { isolation: 'vm' } },
    },
    webhooks: {},
    files: {
      'stages/triage.md': 'Triage.\n',
      'stages/build.md': 'Build.\n',
      'stages/session.md': 'Session.\n',
      'stages/ask.md': 'Ask.\n',
      'stages/scan.md': 'Scan.\n',
      'stages/context-review.md': 'Context review.\n',
    },
  };
}

/** Applies an edit to a fresh base spec. */
export function edited(edit: (s: TreeSpec) => void): TreeSpec {
  const s = baseSpec();
  edit(s);
  return s;
}

/** The factory's `x-asf` block of a spec, for edits. */
export function xa(s: TreeSpec): Obj {
  return s.factory['x-asf'] as Obj;
}
/** The factory's `x-asf.policy` block of a spec, for edits. */
export function policy(s: TreeSpec): Obj {
  return xa(s).policy as Obj;
}
/** One app's block (`repositories[i].x-asf.apps.<app>`), for edits. */
export function appOf(s: TreeSpec, app: string): Obj {
  for (const r of s.factory.repositories as Obj[]) {
    const apps = (r['x-asf'] as Obj).apps as Obj;
    if (Object.hasOwn(apps, app)) return apps[app] as Obj;
  }
  throw new Error(`no app ${app}`);
}
/** `workerDefaults` of a spec, for edits. */
export function wd(s: TreeSpec): Obj {
  return s.factory.workerDefaults as Obj;
}

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const md = (frontmatter: Obj, body = '') => `---\n${JSON.stringify(frontmatter, null, 2)}\n---\n${body}`;

/** A skill file: frontmatter `name` and `description`, then the body. */
export function skillMd(name: string, body = `Do ${name} things.`, description = `The ${name} skill.`): string {
  return `---\n${JSON.stringify({ name, description })}\n---\n${body}\n`;
}

export function specFiles(spec: TreeSpec): Record<string, string> {
  const files: Record<string, string> = { 'factory.yaml': json(spec.factory) };
  for (const [n, w] of Object.entries(spec.workers)) files[`workers/${n}/worker.md`] = md(w.frontmatter, w.body);
  for (const [n, a] of Object.entries(spec.automations)) files[`automations/${n}/automation.md`] = md(a);
  for (const [n, r] of Object.entries(spec.runners)) files[`runners/${n}.yaml`] = json(r);
  for (const [n, h] of Object.entries(spec.webhooks)) files[`webhooks/${n}.yaml`] = json(h);
  return { ...files, ...spec.files };
}

/** A1 + A2 over a spec's documents (what this package checks before A4). */
function profileProblems(spec: TreeSpec): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  const x = (schema: XAsfSchemaFile, value: unknown, file: string, at: string) => {
    if (value !== undefined) out.push(...checkXAsf(schema, value, file, at));
  };
  const p = (doc: ProfileDocId, value: unknown, file: string) => out.push(...checkProfile(doc, value, file));
  const f = spec.factory;
  p('factory.schema.json', f, 'factory.yaml');
  x('factory.x-asf.schema.json', f['x-asf'], 'factory.yaml', 'x-asf');
  (f.repositories as Obj[]).forEach((r, i) => {
    x('repository.x-asf.schema.json', r['x-asf'], 'factory.yaml', `repositories[${i}].x-asf`);
  });
  const w = f.workerDefaults as Obj;
  x('harness.x-asf.schema.json', (w.harness as Obj)['x-asf'], 'factory.yaml', 'workerDefaults.harness.x-asf');
  x('worker-defaults.x-asf.schema.json', w['x-asf'], 'factory.yaml', 'workerDefaults.x-asf');
  if (f.networkPolicy) x('network.x-asf.schema.json', (f.networkPolicy as Obj)['x-asf'], 'factory.yaml', 'np');
  for (const i of (f.integrations as Obj[] | undefined) ?? []) {
    x('integration.x-asf.schema.json', i['x-asf'], 'factory.yaml', 'integrations[].x-asf');
  }
  for (const [n, wk] of Object.entries(spec.workers)) {
    const file = `workers/${n}/worker.md`;
    p('worker.schema.json', wk.frontmatter, file);
    x('worker.x-asf.schema.json', wk.frontmatter['x-asf'], file, 'x-asf');
  }
  for (const [n, a] of Object.entries(spec.automations)) {
    const file = `automations/${n}/automation.md`;
    p('automation.schema.json', a, file);
    x('automation.x-asf.schema.json', a['x-asf'], file, 'x-asf');
  }
  for (const [n, r] of Object.entries(spec.runners)) {
    p('runner.schema.json', r, `runners/${n}.yaml`);
    x('runner.x-asf.schema.json', r['x-asf'], `runners/${n}.yaml`, 'x-asf');
  }
  for (const [n, h] of Object.entries(spec.webhooks)) {
    p('webhook.schema.json', h, `webhooks/${n}.yaml`);
    x('webhook.x-asf.schema.json', h['x-asf'], `webhooks/${n}.yaml`, 'x-asf');
  }
  return out;
}

/**
 * Loads a spec as the service would before A4: O1-O5 (`asf` strictness), A1 and A2 must pass, or the
 * test fails (the fixture would test the wrong layer).
 */
export function load(spec: TreeSpec): { tree: OfsTree; view: AsfView } {
  const r = loadOfsTree(memoryTreeFs(specFiles(spec)), { strictness: 'asf', defaultHarnessType: 'claude-code' });
  const errors = r.diagnostics.filter((d) => d.severity === 'error');
  if (errors.length > 0 || !r.tree) throw new Error(`test tree does not load: ${JSON.stringify(errors)}`);
  const profile = profileProblems(spec).filter((d) => d.severity === 'error');
  if (profile.length > 0) throw new Error(`test tree fails A1/A2: ${JSON.stringify(profile)}`);
  const view = viewOf(r.tree);
  if (!view) throw new Error('test tree has no factory.yaml');
  return { tree: r.tree, view };
}

/** A4 + A5 over a spec (`effectiveFromOfs`), with the base pack resolution (no lock). */
export function run(spec: TreeSpec, packs: EffectivePacks = { pack: null }): EffectiveResult {
  return effectiveFromOfs(load(spec).tree, { commit: COMMIT, controlRepo: CONTROL, packs });
}

/** The codes of a result's problems ([] when it was accepted). */
export function codes(r: EffectiveResult): string[] {
  return r.ok ? [] : r.problems.map((p) => p.code);
}

/** The accepted config of a result, or a thrown error naming the problems. */
export function configOf(r: EffectiveResult): EffectiveConfig {
  if (!r.ok) throw new Error(`refused: ${JSON.stringify(r.problems)}`);
  return r.config;
}

/** A key route (auth source secret) with the dollar caps it requires (v0.7 keyRouteRequirements). */
export function keyBudgets(s: TreeSpec, usd = 5): void {
  (wd(s).harness as Record<string, unknown>).auth = { source: 'secret', secretName: 'ANTHROPIC_API_KEY' };
  Object.assign((wd(s)['x-asf'] as { limits: Record<string, unknown> }).limits, { maxBudgetUsd: usd });
  const p = policy(s);
  p.ceilings = { ...(p.ceilings as Record<string, unknown> | undefined), maxBudgetUsd: usd };
}
