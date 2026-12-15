// Test code (plan-ofs §14.1, WP2c): reads the parity corpus and renders `convert`'s documents as the
// files `factory migrate --write` would write. Fake values only. The parity suite itself is in
// `core/e2e/src/ofs-parity.test.ts`: it needs the legacy side (@asf/spec, @asf/service), which this
// package never imports.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';
import type { ConvertResult, LegacyHost, LegacyTree, OfsMarkdown, OfsTreeDocs } from '../convert.js';

/** `core/packages/factory/test/corpus`. */
export const CORPUS_DIR = fileURLToPath(new URL('../../../test/corpus/', import.meta.url));

export interface CorpusMeta {
  description: string;
  /** The control repo, `owner/name` (the CLI's `--control-repo`). */
  controlRepo: string;
  /** Where the legacy tree comes from (a fixture, an e2e call, or a named feature tree). */
  source: string;
  /** §7.1 rows this entry covers. */
  rows: number[];
  /**
   * The rules the legacy loader refuses this tree with (an e2e call that tests a refusal). Absent:
   * the tree is valid. `factory migrate` refuses such a tree (§11.1 step 1); `convert` still runs.
   */
  legacyProblems?: string[];
}

export interface CorpusEntry {
  name: string;
  dir: string;
  meta: CorpusMeta;
  /** The legacy `.factory/` files by path relative to `.factory/`. */
  legacyFiles: Map<string, string>;
  tree: LegacyTree;
  host: LegacyHost;
  /** The raw `service.yaml` text. */
  serviceText: string;
}

/** Every file under `dir`, by POSIX path relative to it, sorted. */
export function readDir(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.set(relative(dir, p).split('\\').join('/'), readFileSync(p, 'utf8'));
    }
  };
  walk(dir);
  return new Map([...out].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export function corpusNames(): string[] {
  return readdirSync(CORPUS_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

const yamlOf = (text: string): unknown => parse(text, { schema: 'core', uniqueKeys: true, maxAliasCount: 0 });

export function readCorpusEntry(name: string): CorpusEntry {
  const dir = join(CORPUS_DIR, name);
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as CorpusMeta;
  const legacyFiles = readDir(join(dir, 'legacy', '.factory'));
  const files: Record<string, string> = {};
  for (const [p, t] of legacyFiles) {
    if (!['factory.yaml', 'policies/local.yaml', 'models.yaml'].includes(p)) files[p] = t;
  }
  const serviceText = readFileSync(join(dir, 'service.yaml'), 'utf8');
  const setupDir = join(dir, 'setup');
  const host: LegacyHost = { service: yamlOf(serviceText) };
  if (exists(setupDir)) {
    host.setupState = Object.fromEntries([...readDir(setupDir)].map(([k, v]) => [k, v.trim()]));
  }
  return {
    name,
    dir,
    meta,
    legacyFiles,
    tree: {
      factory: yamlOf(legacyFiles.get('factory.yaml') ?? ''),
      policy: yamlOf(legacyFiles.get('policies/local.yaml') ?? ''),
      models: yamlOf(legacyFiles.get('models.yaml') ?? ''),
      files,
    },
    host,
    serviceText,
  };
}

function exists(p: string): boolean {
  try {
    statSync(p);
    return true;
  } catch {
    return false;
  }
}

export function controlRepoOf(meta: CorpusMeta): { owner: string; name: string } {
  const [owner = '', name = ''] = meta.controlRepo.split('/');
  return { owner, name };
}

// ---- rendering (what `--write` writes) ----

const YAML_OPTS = { lineWidth: 0 } as const;

export function renderYaml(doc: unknown): string {
  return stringify(doc, YAML_OPTS);
}

export function renderMarkdown(m: OfsMarkdown): string {
  return `---\n${stringify(m.frontmatter, YAML_OPTS)}---\n${m.body}`;
}

/** The OFS tree as files, by path relative to `.factory/`, sorted. */
export function renderTree(t: OfsTreeDocs): Map<string, string> {
  const out = new Map<string, string>();
  out.set('factory.yaml', renderYaml(t.factory));
  for (const [n, m] of Object.entries(t.automations)) out.set(`automations/${n}/automation.md`, renderMarkdown(m));
  for (const [n, r] of Object.entries(t.runners)) out.set(`runners/${n}.yaml`, renderYaml(r));
  for (const [n, w] of Object.entries(t.webhooks)) out.set(`webhooks/${n}.yaml`, renderYaml(w));
  for (const [p, text] of Object.entries(t.files)) out.set(p, text);
  return new Map([...out].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** The report beside the goldens: everything `convert` returns except the tree and the host. */
export function renderReport(r: ConvertResult): string {
  return `${JSON.stringify({ removed: r.removed, setupState: r.setupState, notes: r.notes }, null, 2)}\n`;
}
