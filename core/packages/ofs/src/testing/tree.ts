// Test trees: a small valid OFS 0.1 tree as data, edited per test and written out as an in-memory tree.
import { stringify } from 'yaml';
import type { Diagnostic } from '../diagnostics.js';
import { checkInvariants } from '../invariants.js';
import { type OfsTree, parseTree } from '../parse.js';
import { DEFAULT_LIMITS, type MemoryEntry, memoryTreeFs, readTree } from '../read.js';

type Obj = Record<string, unknown>;

export interface TreeSpec {
  factory: Obj;
  workers: Record<string, { frontmatter: Obj; body?: string }>;
  automations: Record<string, { frontmatter: Obj; body?: string }>;
  runners: Record<string, Obj>;
  webhooks: Record<string, Obj>;
  /** Extra raw files (stage prompts, skills, folders without their resource file). */
  files: Record<string, MemoryEntry>;
}

/** A valid tree: a foreman, one worker, a one-stage blueprint, a runner, a scheduled automation, a webhook. */
export function baseSpec(): TreeSpec {
  return {
    factory: {
      schemaVersion: '0.1',
      name: 'demo',
      workerDefaults: { model: 'model-default', runner: 'linux' },
      repositories: [{ owner: 'acme', name: 'api' }],
      blueprint: {
        worker: 'lead',
        start: { to: 'build' },
        stages: { build: { worker: 'dev', prompt: { file: 'stages/build.md' }, to: 'end' } },
      },
    },
    workers: {
      lead: { frontmatter: { workerRole: 'foreman', description: 'Drives the root scope.' }, body: 'Lead.\n' },
      dev: { frontmatter: { description: 'Builds.' }, body: 'Build things.\n' },
    },
    automations: {
      nightly: {
        frontmatter: {
          stage: 'build',
          triggers: [{ provider: 'schedule', event: 'cron_fired', schedule: { name: 'nightly', cron: '0 3 * * *' } }],
        },
      },
    },
    runners: { linux: { platform: { os: 'linux', arch: 'x86_64', linux: { dockerImage: 'node:24' } } } },
    webhooks: {
      alerts: {
        authMode: 'signature',
        signatureScheme: 'hmac-sha256',
        secretName: 'ALERTS_SECRET',
        deliveryIdHeader: 'X-Delivery-Id',
      },
    },
    files: { 'stages/build.md': 'Build the change.\n' },
  };
}

const md = (frontmatter: Obj, body = '') =>
  `---\n${Object.keys(frontmatter).length > 0 ? stringify(frontmatter) : ''}---\n${body}`;

export function specFiles(spec: TreeSpec): Record<string, MemoryEntry> {
  const files: Record<string, MemoryEntry> = { 'factory.yaml': stringify(spec.factory) };
  for (const [n, w] of Object.entries(spec.workers)) files[`workers/${n}/worker.md`] = md(w.frontmatter, w.body);
  for (const [n, a] of Object.entries(spec.automations)) {
    files[`automations/${n}/automation.md`] = md(a.frontmatter, a.body);
  }
  for (const [n, r] of Object.entries(spec.runners)) files[`runners/${n}.yaml`] = stringify(r);
  for (const [n, h] of Object.entries(spec.webhooks)) files[`webhooks/${n}.yaml`] = stringify(h);
  return { ...files, ...spec.files };
}

export function parsedOf(files: Record<string, MemoryEntry>): { tree: OfsTree; diagnostics: Diagnostic[] } {
  const read = readTree(memoryTreeFs(files), 'ofs', DEFAULT_LIMITS);
  const parsed = parseTree(read, 'ofs');
  return { tree: parsed.tree, diagnostics: [...read.diagnostics, ...parsed.diagnostics] };
}

/** O1 + O2 + O4 over a spec (the schema layer is tested apart). */
export function invariantsOf(spec: TreeSpec): Diagnostic[] {
  const { tree, diagnostics } = parsedOf(specFiles(spec));
  if (diagnostics.some((d) => d.severity === 'error')) {
    throw new Error(`test tree does not parse: ${JSON.stringify(diagnostics)}`);
  }
  return checkInvariants(tree);
}

/** Applies an edit to a fresh base spec. */
export function edited(edit: (s: TreeSpec) => void): TreeSpec {
  const s = baseSpec();
  edit(s);
  return s;
}
