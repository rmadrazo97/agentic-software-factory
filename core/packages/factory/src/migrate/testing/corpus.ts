// Test code (plan-ofs §14.1, WP2c): reads the parity corpus, renders `convert`'s documents as the
// files `factory migrate --write` would write, and rebuilds the legacy `service.yaml` from the OFS
// code half + `host.yaml` (the inverse of the host split), so a test can prove the split loses
// nothing. Fake values only; the Slack door's tokens are added in memory and never committed.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';
import type { ConvertResult, LegacyHost, LegacyTree, OfsMarkdown, OfsTreeDocs } from '../convert.js';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** `core/packages/factory/test/corpus`. */
export const CORPUS_DIR = fileURLToPath(new URL('../../../test/corpus/', import.meta.url));

/** The fake Slack door tokens the reader adds to every `slack.yaml` (shaped like real ones). */
export const FAKE_SLACK_TOKENS = { botToken: 'xoxb-0000-fake-corpus', appToken: 'xapp-0-fake-corpus' } as const;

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
  /** Where the fake install keeps `slack.yaml` (default `~/.config/asf/slack.yaml`). */
  slackPath?: string;
  /**
   * Legacy arrays whose order the OFS tree does not keep (asked in the PR, §16): the round trip
   * gives them back in the canonical order (`canonicalOrder`), and the test proves they differ.
   */
  orderLost?: string[];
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
  const slackPath = join(dir, 'slack.yaml');
  const setupDir = join(dir, 'setup');
  const host: LegacyHost = { service: yamlOf(serviceText) };
  if (exists(slackPath)) {
    host.slack = { ...(yamlOf(readFileSync(slackPath, 'utf8')) as Obj), ...FAKE_SLACK_TOKENS };
    if (meta.slackPath) host.slackPath = meta.slackPath;
  }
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
  return `${JSON.stringify(
    { removed: r.removed, secretMoves: r.secretMoves, setupState: r.setupState, notes: r.notes },
    null,
    2,
  )}\n`;
}

/** Parses rendered OFS files back into documents (for the host-half round trip from the goldens). */
export function parseTreeFiles(files: ReadonlyMap<string, string>): OfsTreeDocs {
  const t: OfsTreeDocs = { factory: {}, automations: {}, runners: {}, webhooks: {}, files: {} };
  for (const [p, text] of files) {
    const auto = /^automations\/([^/]+)\/automation\.md$/.exec(p);
    const runner = /^runners\/([^/]+)\.yaml$/.exec(p);
    const hook = /^webhooks\/([^/]+)\.yaml$/.exec(p);
    if (p === 'factory.yaml') t.factory = yamlOf(text) as Obj;
    else if (auto) {
      const fm = /^---\n([\s\S]*?)---\n([\s\S]*)$/.exec(text);
      t.automations[auto[1] as string] = { frontmatter: (yamlOf(fm?.[1] ?? '') as Obj) ?? {}, body: fm?.[2] ?? '' };
    } else if (runner) t.runners[runner[1] as string] = yamlOf(text) as Obj;
    else if (hook) t.webhooks[hook[1] as string] = yamlOf(text) as Obj;
    else t.files[p] = text;
  }
  return t;
}

// ---- the inverse of the host split ----

/**
 * The order `reassembleServiceYaml` gives the two split arrays: `deploy.credentials` run entries
 * first (in their order), then service secrets by binding name; `deploy.hooks.sources` by name (one
 * webhook file each). Applied to a raw `service.yaml` (a copy) to show what order is lost.
 */
export function canonicalOrder(service: unknown, bindingOf: (entry: Obj, sources: Obj[]) => string): unknown {
  const s = structuredClone(service) as Obj;
  const d = isObj(s.deploy) ? s.deploy : {};
  const sources = isObj(d.hooks) && Array.isArray(d.hooks.sources) ? (d.hooks.sources as Obj[]) : [];
  if (Array.isArray(d.credentials)) {
    const all = d.credentials as Obj[];
    const run = all.filter((c) => c.kind === undefined || c.kind === 'run');
    const svc = all
      .filter((c) => !(c.kind === undefined || c.kind === 'run'))
      .sort((a, b) => bindingOf(a, sources).localeCompare(bindingOf(b, sources)));
    d.credentials = [...run, ...svc];
  }
  if (isObj(d.hooks) && Array.isArray(d.hooks.sources)) {
    d.hooks.sources = [...sources].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }
  return s;
}

const o = (v: unknown): Obj => (isObj(v) ? v : {});
function put(x: Obj, k: string, v: unknown): void {
  if (v !== undefined) x[k] = v;
}

/**
 * The legacy `service.yaml` (raw) rebuilt from the OFS tree's code half and `host.yaml`. Test code
 * only: it proves the split keeps every value. The service's real merge is WP6a's `mergeHost`.
 * Arrays the OFS tree keeps as one file per item (hook sources) or splits between code and host
 * (the credential registry) come back in a fixed order: code order, then bindings by name.
 */
export function reassembleServiceYaml(tree: OfsTreeDocs, host: Obj): Obj {
  const f = tree.factory;
  const xa = o(f['x-asf']);
  const dep = o(xa.deployment);
  const ops = o(xa.operations);
  const secrets = o(host.secrets);
  const fileOf = (name: string): string | undefined => o(secrets[name]).file as string | undefined;
  const s: Obj = {};

  for (const k of ['controlRepo', 'owner']) put(s, k, host[k]);
  if (isObj(host.githubApp)) {
    s.githubApp = { ...host.githubApp };
    put(s.githubApp as Obj, 'privateKeyPath', fileOf('GITHUB_APP_PRIVATE_KEY'));
  }
  for (const k of [
    'identityApp',
    'workerId',
    'postgres',
    'vm',
    'ports',
    'harnessBinaryPath',
    'mirrorRoot',
    'packCacheDir',
  ]) {
    put(s, k, host[k]);
  }
  put(s, 'dailyRunCap', ops.dailyRunCap);
  if (ops.liveSteps !== undefined) s.run = { maxLiveSteps: ops.liveSteps };
  put(s, 'sessionPollSeconds', ops.sessionPollSeconds);
  put(s, 'environment', dep.environment);
  const seat = o(o(xa.models).seat);
  if (Object.hasOwn(seat, 'extraUsageOffConfirmedAt')) s.extraUsageOffConfirmedAt = seat.extraUsageOffConfirmedAt;
  put(s, 'apiTokenPath', fileOf('ASF_DOOR_CLI_TOKEN'));
  put(s, 'slackApiTokenPath', fileOf('ASF_DOOR_SLACK_TOKEN'));
  put(s, 'slackTeamApiTokenPath', fileOf('ASF_DOOR_SLACK_TEAM_TOKEN'));
  put(s, 'consoleApiTokenPath', fileOf('ASF_DOOR_CONSOLE_TOKEN'));
  put(s, 'oauth', host.oauth);
  if (isObj(dep.spikeS3)) s.spikeS3 = { ...dep.spikeS3 };

  const d: Obj = {};
  put(d, 'mode', dep.mode);
  put(d, 'clientWork', dep.clientWork);
  const runnerX = o(Object.values(tree.runners)[0]?.['x-asf']);
  if (isObj(runnerX.sandbox)) {
    const sb: Obj = { ...runnerX.sandbox, e2bUrl: o(host.sandbox).e2bUrl };
    put(sb, 'apiKeyPath', fileOf('E2B_API_KEY'));
    d.sandbox = sb;
  } else if (host.sandbox === null) d.sandbox = null;
  if (isObj(host.proxy)) d.proxy = { ...host.proxy, envoyDigest: o(dep.proxy).envoyDigest };
  else if (host.proxy === null) d.proxy = null;
  put(d, 'seatBox', host.seatBox);
  for (const [key, name] of [
    ['modelKey', 'ANTHROPIC_API_KEY'],
    ['openrouterKey', 'OPENROUTER_API_KEY'],
  ] as const) {
    const b = o(secrets[name]);
    if (b.file !== undefined) d[key] = { file: b.file, secretRef: b.secretRef };
  }
  for (const k of ['modelAccount', 'meter', 'openrouter']) put(d, k, dep[k]);
  const digests = o(o(o(f.workerDefaults).harness)['x-asf']).digests;
  if (digests !== undefined) d.harness = { digests };
  put(d, 'organisation', host.organisation);
  if (Array.isArray(dep.credentials)) {
    const run = (dep.credentials as Obj[]).map((c) => {
      const e: Obj = {};
      for (const [k, v] of Object.entries(c)) {
        if (k === 'secret') e.file = fileOf(String(v));
        else e[k] = v;
      }
      return e;
    });
    const service = Object.keys(secrets)
      .sort()
      .map((n) => o(secrets[n]))
      .filter((b) => isObj(b.registry))
      .map((b) => ({ ...(b.registry as Obj), file: b.file }));
    d.credentials = [...run, ...service];
  }
  put(d, 'dump', dep.dump);
  if (isObj(dep.pages)) {
    const pages: Obj = {};
    for (const side of ['ours', 'client']) {
      const p = o(dep.pages[side]);
      const out: Obj = { url: p.url };
      if (typeof p.secret === 'string') out.file = fileOf(p.secret);
      pages[side] = out;
    }
    d.pages = pages;
  }
  put(d, 'tracker', dep.tracker);
  put(d, 'listen', host.listen);
  put(d, 'channel', dep.channel);
  put(d, 'image', dep.image);
  if (isObj(host.hooks)) {
    const sources = Object.entries(tree.webhooks).map(([name, w]) => {
      const x = o(w['x-asf']);
      const src: Obj = { name, ...x, secret: o(o(secrets[String(w.secretName)]).registry).name };
      if (w.authMode === 'token') src.auth = 'token';
      return src;
    });
    d.hooks = { listen: host.hooks.listen, sources };
  }
  put(d, 'depWatch', dep.depWatch);
  if (isObj(dep.accept)) {
    d.accept = { ...dep.accept };
    put(d.accept as Obj, 'listen', o(host.accept).listen);
  }
  const schedules: Obj = {};
  let ask: unknown;
  for (const [name, a] of Object.entries(tree.automations)) {
    const t = o((a.frontmatter.triggers as unknown[] | undefined)?.[0]);
    if (t.provider === 'schedule' && a.frontmatter.enabled !== false) schedules[name] = o(t.schedule).cron;
    if (t.provider === 'asf' && t.event === 'question_asked') ask = a.frontmatter.enabled === false ? false : {};
  }
  if (Object.keys(schedules).length > 0) d.schedules = schedules;
  put(d, 'ask', ask);
  if (isObj(dep.redactor)) {
    d.redactor = { ...dep.redactor };
    put(d.redactor as Obj, 'url', o(host.redactor).url);
    put(d.redactor as Obj, 'anonymizerUrl', o(host.redactor).anonymizerUrl);
  }
  const slack = (f.integrations as Obj[] | undefined)?.find((i) => i.type === 'slack');
  put(d, 'chat', o(slack?.['x-asf']).door);
  if (Object.keys(d).length > 0) s.deploy = d;
  return s;
}
