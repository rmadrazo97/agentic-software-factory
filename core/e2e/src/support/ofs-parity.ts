// plan-ofs §1.4 item 2, §14.1 (WP2c): the two sides of the parity check over the corpus in
// `core/packages/factory/test/corpus/<name>/`. This lives in the e2e suite because the legacy side
// needs `@asf/spec` and `@asf/service`, which `@asf/factory` never imports (depcruise rules
// `factory-imports-only-api-ofs`, `factory-imports-no-service`).
//
// - Legacy side: the legacy `.factory/` through `@asf/spec` `validateFactory`, and the fake
//   `service.yaml` through `@asf/service` `loadServiceConfig`.
// - OFS side: `expected-ofs/.factory/` (convert's goldens) plus the pack-supplied part the migrate
//   writer adds (the blueprint union of WP3's fragments and stand-in workers until WP4 vendors
//   them), through `@asf/ofs` and `@asf/factory` `effectiveFromOfs`; and `expected-host.yaml`
//   through `@asf/api` `HostConfigSchema`, merged with the code half (`CodeSettings`) by
//   `mergeForParity` below, the stand-in for WP6b's start-time merge (§7.1a).
import { chmodSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type HostConfig, HostConfigSchema } from '@asf/api';
import {
  type BlueprintFragment,
  blueprintUnion,
  type CodeSettings,
  checkLayout,
  checkProfile,
  checkXAsf,
  FIXED_SECRET_NAMES,
  type ProfileDocId,
  SERVICE_SECRET_USE,
  type XAsfSchemaFile,
} from '@asf/factory';
import { loadOfsTree, memoryTreeFs, type OfsTree } from '@asf/ofs';
import { parse, stringify } from 'yaml';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

const CORE_DIR = fileURLToPath(new URL('../../../', import.meta.url));
export const CORPUS_DIR = join(CORE_DIR, 'packages', 'factory', 'test', 'corpus');
const PACKS_DIR = join(CORE_DIR, '..', 'packs');
/** The fake home every corpus path lives under. */
export const FAKE_HOME = '/home/fake';

export interface CorpusMeta {
  controlRepo: string;
  legacyProblems?: string[];
}

export interface ParityEntry {
  name: string;
  meta: CorpusMeta;
  controlRepo: { owner: string; name: string };
  legacyFiles: Map<string, string>;
  serviceText: string;
  ofsFiles: Map<string, string>;
  hostRaw: unknown;
}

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

export function readParityEntry(name: string): ParityEntry {
  const dir = join(CORPUS_DIR, name);
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as CorpusMeta;
  const [owner = '', repo = ''] = meta.controlRepo.split('/');
  return {
    name,
    meta,
    controlRepo: { owner, name: repo },
    legacyFiles: readDir(join(dir, 'legacy', '.factory')),
    serviceText: readFileSync(join(dir, 'service.yaml'), 'utf8'),
    ofsFiles: readDir(join(dir, 'expected-ofs', '.factory')),
    hostRaw: parse(readFileSync(join(dir, 'expected-host.yaml'), 'utf8')),
  };
}

/** The fake `service.yaml` in a 0600 file of its own temp folder (the loader reads only such files). */
export function privateFile(text: string): string {
  const file = join(mkdtempSync(join(tmpdir(), 'asf-parity-')), 'service.yaml');
  writeFileSync(file, text);
  chmodSync(file, 0o600);
  return file;
}

// ---- the pack-supplied part of the tree (§6.4; WP4 vendors the real workers) ----

/** Stand-in `agentRef`s: the legacy lane agent each scan worker runs (`scanLanes[].agent`). */
const WORKER_AGENT_REFS: Readonly<Record<string, string>> = {
  scanner: 'security:scanner',
  'log-triage': 'security:log-triage',
  'script-triage': 'security:script-triage',
  curator: 'core:curator',
};
const WORKER_PACK: Readonly<Record<string, string>> = {
  scanner: 'security',
  'log-triage': 'security',
  'script-triage': 'security',
};

function fragment(pack: string): BlueprintFragment {
  return { pack, blueprint: parse(readFileSync(join(PACKS_DIR, pack, 'ofs', 'blueprint.yaml'), 'utf8')) };
}

/**
 * The files `factory install` adds to a converted tree (§6.4): `factory.yaml blueprint` (the union
 * of WP3's fragments of the pinned packs), a worker per staffed name, and each stage's prompt file.
 * The workers and prompt texts are stand-ins until WP4's `packFromVendored`; only `workerRole`,
 * `x-asf.pack` and the scan workers' `agentRef` are read by A5.
 */
export function withPackPart(files: ReadonlyMap<string, string>): Map<string, string> {
  const out = new Map(files);
  const factory = parse(files.get('factory.yaml') ?? '') as Obj;
  const packs = isObj(factory['x-asf']) && isObj(factory['x-asf'].packs) ? Object.keys(factory['x-asf'].packs) : [];
  const fragments = [fragment('core'), ...(packs.includes('security') ? [fragment('security')] : [])];
  const union = blueprintUnion(fragments);
  if (!union.blueprint) throw new Error(`no blueprint union: ${JSON.stringify(union.diagnostics)}`);
  factory.blueprint = union.blueprint;
  out.set('factory.yaml', stringify(factory, { lineWidth: 0 }));
  const stages = union.blueprint.stages as Record<string, Obj>;
  const workers = new Set<string>([String(union.blueprint.worker)]);
  for (const st of Object.values(stages)) {
    if (typeof st.worker === 'string') workers.add(st.worker);
    const file = isObj(st.prompt) ? st.prompt.file : undefined;
    if (typeof file === 'string' && !out.has(file)) out.set(file, `Stand-in text of ${file}.\n`);
  }
  for (const w of workers) {
    const fm: Obj = {};
    if (w === union.blueprint.worker) fm.workerRole = 'foreman';
    const xa: Obj = { pack: WORKER_PACK[w] ?? 'core' };
    if (WORKER_AGENT_REFS[w]) xa.agentRef = WORKER_AGENT_REFS[w];
    fm['x-asf'] = xa;
    out.set(`workers/${w}/worker.md`, `---\n${stringify(fm)}---\nStand-in worker ${w}.\n`);
  }
  return out;
}

/** O1–O5 and A1–A3 over the files: the tree, and every error diagnostic as `code file path` lines. */
export function loadOfsSide(files: ReadonlyMap<string, string>): { tree: OfsTree | null; errors: string[] } {
  const errors: string[] = [];
  const add = (d: { code: string; file: string; severity: string; path?: unknown }): void => {
    if (d.severity !== 'error') return;
    const at = Array.isArray(d.path) ? d.path.join('.') : typeof d.path === 'string' ? d.path : '';
    errors.push(`${d.code} ${d.file}${at ? ` ${at}` : ''}`);
  };
  const r = loadOfsTree(memoryTreeFs(Object.fromEntries(files)), {
    strictness: 'asf',
    defaultHarnessType: 'claude-code',
  });
  r.diagnostics.forEach(add);
  checkLayout({ paths: [...files.keys()], lockListed: null }).forEach(add);
  const docOf = (p: string): Obj => {
    const text = files.get(p) ?? '';
    if (p.endsWith('.md')) return (parse(/^---\n([\s\S]*?)---\n/.exec(text)?.[1] ?? '') as Obj) ?? {};
    return (parse(text) as Obj) ?? {};
  };
  const x = (schema: XAsfSchemaFile, v: unknown, file: string, at: string): void => {
    if (v !== undefined) checkXAsf(schema, v, file, at).forEach(add);
  };
  const f = docOf('factory.yaml');
  checkProfile('factory.schema.json', f, 'factory.yaml').forEach(add);
  x('factory.x-asf.schema.json', f['x-asf'], 'factory.yaml', 'x-asf');
  (Array.isArray(f.repositories) ? (f.repositories as Obj[]) : []).forEach((repo, i) => {
    x('repository.x-asf.schema.json', repo['x-asf'], 'factory.yaml', `repositories[${i}].x-asf`);
  });
  const wd = isObj(f.workerDefaults) ? f.workerDefaults : {};
  x('worker-defaults.x-asf.schema.json', wd['x-asf'], 'factory.yaml', 'workerDefaults.x-asf');
  if (isObj(wd.harness)) x('harness.x-asf.schema.json', wd.harness['x-asf'], 'factory.yaml', 'harness.x-asf');
  if (isObj(f.networkPolicy)) x('network.x-asf.schema.json', f.networkPolicy['x-asf'], 'factory.yaml', 'np.x-asf');
  (Array.isArray(f.integrations) ? (f.integrations as Obj[]) : []).forEach((g, i) => {
    x('integration.x-asf.schema.json', g['x-asf'], 'factory.yaml', `integrations[${i}].x-asf`);
  });
  const perFile: [RegExp, ProfileDocId, XAsfSchemaFile][] = [
    [/^automations\/[^/]+\/automation\.md$/, 'automation.schema.json', 'automation.x-asf.schema.json'],
    [/^runners\/[^/]+\.yaml$/, 'runner.schema.json', 'runner.x-asf.schema.json'],
    [/^webhooks\/[^/]+\.yaml$/, 'webhook.schema.json', 'webhook.x-asf.schema.json'],
    [/^workers\/[^/]+\/worker\.md$/, 'worker.schema.json', 'worker.x-asf.schema.json'],
  ];
  for (const p of files.keys()) {
    for (const [re, doc, xs] of perFile) {
      if (!re.test(p)) continue;
      const d = docOf(p);
      checkProfile(doc, d, p).forEach(add);
      x(xs, d['x-asf'], p, 'x-asf');
    }
  }
  return { tree: r.tree ?? null, errors: [...new Set(errors)].sort() };
}

// ---- the service config: code half + host.yaml (the stand-in for WP6b's merge, §7.1a) ----

const put = (o: Obj, k: string, v: unknown): void => {
  if (v !== undefined) o[k] = structuredClone(v);
};

/** A registry-name stand-in for a hook source's secret (the binding name, lower-cased). */
export const hookRegistryStandIn = (binding: string): string => binding.toLowerCase().replace(/_/g, '-');

/**
 * The `service.yaml` the code half and `host.yaml` give back: host keys verbatim, each binding's
 * file where the legacy key named a path, and the code half's settings under their legacy keys.
 * The result goes through the same `loadServiceConfig` and normalisation as the legacy file, so
 * defaults apply alike. What WP6b's merge must do; written only as far as the corpus needs.
 * The values the OFS side cannot give back get a stand-in, and parity sets them aside (Q1): a
 * service-secret entry's name, owner, rotatesOn and production (rebuilt from its binding: file,
 * kind from use, clientId), and a hook source's registry name (its `secret`, normalised).
 */
export function mergeForParity(
  settings: CodeSettings,
  factory: Obj,
  hostRaw: unknown,
): { host: HostConfig; service: Obj } {
  const host = HostConfigSchema.parse(hostRaw);
  const raw = hostRaw as Obj;
  const fileOf = (name: string): string | undefined => host.secrets[name]?.file;
  const xa = isObj(factory['x-asf']) ? factory['x-asf'] : {};
  const out: Obj = {};
  for (const k of ['controlRepo', 'owner', 'oauth', 'identityApp', 'workerId', 'postgres', 'ports'])
    put(out, k, raw[k]);
  out.githubApp = { ...(raw.githubApp as Obj), privateKeyPath: fileOf(FIXED_SECRET_NAMES.githubAppPrivateKey.name) };
  for (const k of ['harnessBinaryPath', 'mirrorRoot', 'packCacheDir', 'vm', 'consoleApiTokenPath']) put(out, k, raw[k]);
  put(out, 'apiTokenPath', fileOf(FIXED_SECRET_NAMES.apiTokenPath.name));
  put(out, 'slackApiTokenPath', fileOf(FIXED_SECRET_NAMES.slackApiTokenPath.name));
  put(out, 'slackTeamApiTokenPath', fileOf(FIXED_SECRET_NAMES.slackTeamApiTokenPath.name));
  const ops = (settings.operations ?? {}) as Obj;
  put(out, 'dailyRunCap', ops.dailyRunCap);
  if (ops.liveSteps !== undefined) out.run = { maxLiveSteps: ops.liveSteps };
  put(out, 'sessionPollSeconds', ops.sessionPollSeconds);
  const dep = (settings.deployment ?? {}) as Obj;
  put(out, 'environment', dep.environment);
  const models = isObj(xa.models) ? xa.models : {};
  if (isObj(models.seat) && Object.hasOwn(models.seat, 'extraUsageOffConfirmedAt')) {
    out.extraUsageOffConfirmedAt = models.seat.extraUsageOffConfirmedAt;
  }
  put(out, 'spikeS3', dep.spikeS3);

  const d: Obj = {};
  for (const k of ['mode', 'clientWork']) put(d, k, dep[k]);
  if (settings.sandbox) {
    const sb: Obj = { ...structuredClone(settings.sandbox) };
    if (host.sandbox) sb.e2bUrl = host.sandbox.e2bUrl;
    if (host.sandbox?.envdUrl) sb.envdUrl = host.sandbox.envdUrl;
    put(sb, 'apiKeyPath', fileOf(FIXED_SECRET_NAMES.e2bApiKey.name));
    d.sandbox = sb;
  }
  if (host.proxy) d.proxy = { ...structuredClone(host.proxy), ...((dep.proxy as Obj | undefined) ?? {}) };
  put(d, 'seatBox', raw.seatBox);
  put(d, 'organisation', raw.organisation);
  for (const k of ['modelAccount', 'meter', 'openrouter']) put(d, k, dep[k]);
  for (const [k, fixed] of [
    ['modelKey', FIXED_SECRET_NAMES.modelKey],
    ['openrouterKey', FIXED_SECRET_NAMES.openrouterKey],
  ] as const) {
    const file = fileOf(fixed.name);
    if (file) d[k] = { file, ...((dep[k] as Obj | undefined) ?? {}) };
  }
  if (settings.harnessDigests) d.harness = { digests: structuredClone(settings.harnessDigests) };
  const credentials: Obj[] = [];
  for (const c of (dep.credentials as Obj[] | undefined) ?? []) {
    const e: Obj = {};
    for (const [k, v] of Object.entries(c)) {
      if (k === 'secret') e.file = fileOf(String(v));
      else e[k] = structuredClone(v);
    }
    credentials.push(e);
  }
  const sources = (settings.hookSources ?? []).map((src) => {
    const s = structuredClone(src) as unknown as Obj;
    const binding = String(s.secret);
    s.secret = hookRegistryStandIn(binding);
    credentials.push({
      name: s.secret,
      kind: 'hook-secret',
      file: fileOf(binding),
      owner: 'parity',
      rotatesOn: 'on-departure',
      production: false,
    });
    return s;
  });
  // A service-secret registry entry is a binding (row 18): rebuilt from its file, use and clientId.
  const kindOfUse = new Map(Object.entries(SERVICE_SECRET_USE).map(([kind, use]) => [use, kind]));
  const fixedNames = new Set<string>(Object.values(FIXED_SECRET_NAMES).map((f) => f.name));
  const sourceBindings = new Set((settings.hookSources ?? []).map((src) => String(src.secret)));
  for (const [bname, b] of Object.entries(host.secrets)) {
    if (fixedNames.has(bname) || sourceBindings.has(bname) || b.use === 'run') continue;
    const kind = kindOfUse.get(b.use);
    if (kind === undefined) continue;
    credentials.push({
      name: bname.toLowerCase().replace(/_/g, '-'),
      kind,
      file: b.file,
      ...(b.clientId === undefined ? {} : { clientId: b.clientId }),
      owner: 'parity',
      rotatesOn: 'on-departure',
      production: false,
    });
  }
  if (Array.isArray(dep.credentials) || credentials.length > 0) d.credentials = credentials;
  for (const k of ['dump', 'pages', 'tracker']) put(d, k, dep[k]);
  put(d, 'listen', raw.listen);
  put(d, 'channel', dep.channel);
  put(d, 'chat', settings.chat);
  put(d, 'image', dep.image);
  if (settings.hookSources || host.hooks) {
    const hooks: Obj = { sources };
    if (host.hooks) hooks.listen = structuredClone(host.hooks.listen);
    d.hooks = hooks;
  }
  put(d, 'depWatch', dep.depWatch);
  put(d, 'accept', dep.accept);
  put(d, 'schedules', settings.schedules);
  // As WP6b's merge: an enabled ask automation (`{}`) is Ask on, which service.yaml says by leaving `ask` out.
  if (!(isObj(settings.ask) && Object.keys(settings.ask).length === 0)) put(d, 'ask', settings.ask);
  if (isObj(dep.redactor) || host.redactor) {
    d.redactor = { ...((dep.redactor as Obj | undefined) ?? {}), ...structuredClone(host.redactor ?? {}) };
  }
  // convert writes a null sandbox or proxy as absent (WP6a's keys are never null); in cloud mode the
  // start merge writes the null back, also when nothing else is set (`{sandbox: null, proxy: null}`,
  // which `normaliseForParity` folds into the legacy `deploy: null`, WP6c review), and so does this.
  if (dep.mode !== 'local') for (const k of ['sandbox', 'proxy']) if (!Object.hasOwn(d, k)) d[k] = null;
  if (Object.keys(d).length > 0) out.deploy = d;
  return { host, service: out };
}
