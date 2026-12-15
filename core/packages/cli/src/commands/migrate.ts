// `factory migrate [path] [--control-repo owner/name] [--host <path>] [--write]` (plan-ofs §11.1,
// WP6c): the owner's legacy control repo checkout → an OFS tree (profile 1) and `host.yaml`. Local
// only, with the person's own git: it never talks to the service (no service action, §10 S22). It
// reads the checkout's `.factory/`, `service.yaml` beside the host file, and setup's state key names;
// it writes only the checkout's `.factory/`, `migrate-report.md` beside it, and `host.yaml`.
//
// In order (§11.1):
// 0. the raw sources are scanned for secret values before anything is printed (S19);
// 1. the legacy tree is validated with `@asf/spec` (pair A's EffectiveConfig);
// 2. `service.yaml` is loaded with the service's own `loadServiceConfig` (pair A's service config);
// 3. `@asf/factory` `convertLegacy` splits every key (§7.1) and the whole tree that would move into
//    code is scanned (§7.3, S19: `secret-in-tree`, the path only, never the value);
// 4. the packs are vendored from the pinned commit (`factory install`'s plan; lock v2 when the legacy
//    tree had a lock, else a lock-less tree as the legacy one was);
// 5. pair B: `loadFactory` over the new tree and `host.yaml`, then the service's `mergeHostConfig`;
// 6. A deep-equals B (after `normaliseForParity` on both sides and `PARITY_IGNORED_PATHS`), else a
//    path-by-path report and exit 1: a tree that changes behaviour is never written;
// 7. without `--write`: the plan is printed and nothing is written;
// 8. with `--write`: `host.yaml` (0600) first, then the new `.factory/` replaces the legacy one in one
//    rename, and `migrate-report.md` is written. `service.yaml` and setup state are kept (§7.2).
// On an OFS tree it prints "already OFS" and exits 0.

import { createHash } from 'node:crypto';
import { chmod, lstat, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import {
  type EffectiveConfig,
  formatSpecProblem,
  HOST_CONFIG_FILE,
  type HostConfig,
  HostConfigSchema,
  LEGACY_SERVICE_CONFIG_FILE,
  mask,
  type Repo,
  type SpecProblem,
} from '@asf/api';
import {
  applyParityIgnores,
  ConvertError,
  type ConvertResult,
  convertLegacy,
  type FactoryDiagnostic,
  HEADER_RULES,
  LOCK_FILE,
  loadFactory,
  normaliseForParity,
  type OfsTreeDocs,
  parityDiff,
  redactSecrets,
  type ScanDoc,
  scanTreeDocs,
  secretRuleOf,
} from '@asf/factory';
import { parse, stringify } from 'yaml';
import { repoFromRemote } from '../app.js';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { localPath } from '../local-files.js';
import { line } from '../render.js';
import { Refused } from './install.js';
import {
  applyOfsInstall,
  isOfsFactoryYaml,
  lockSummary,
  OFS_ROOT,
  planOfsInstall,
  writeOfsFiles,
} from './install-ofs.js';
import { readFactoryTree } from './validate.js';

/** The report `--write` puts beside `.factory/` (outside the tree; the PR body holds it). */
export const MIGRATE_REPORT = 'migrate-report.md';
/** Placeholder commit when the checkout is not a git repo (both sides load at it). */
const NO_COMMIT = '0'.repeat(40);
/** The name `applyParityIgnores` sees: no corpus entry, so only the ignores that apply to every tree. */
const PARITY_ENTRY = '(factory migrate)';
/** The legacy files the three legacy documents come from. */
const LEGACY_DOCS = ['factory.yaml', 'policies/local.yaml', 'models.yaml'] as const;

export interface MigrateOptions {
  controlRepo?: string;
  host?: string;
  write?: boolean;
}

type Rec = Record<string, unknown>;

/** Every line printed passes here: masked (invariant 15) and every secret-rule match redacted. */
const safe = (text: string): string => line(redactSecrets(mask(text)));

/** A refusal: problems printed (safe), the reason on stderr, then what to do; exit 1. Nothing has been written. */
class MigrateRefused extends Error {
  constructor(
    readonly why: string,
    readonly lines: readonly string[] = [],
    readonly next: readonly string[] = [],
  ) {
    super(why);
  }
}

/** The one line every refusal for something this release cannot carry yet ends with. */
const LATER =
  'stay on the legacy tree: nothing changed, and the service keeps running on it; this is supported in a later release';

/**
 * The start merge's refusals (WP6b `NOT_MERGEABLE`), by field: the legacy key that carries it, so
 * the owner knows what to change to migrate now (dropping the feature) or to keep (staying legacy).
 */
const MERGE_BLOCKED_KEYS: Readonly<Record<string, string>> = {
  hookSources: 'service.yaml deploy.hooks.sources (the inbound webhooks)',
  chat: 'service.yaml deploy.chat (the Slack door)',
  harnessAuthSecretName: 'models.yaml plan: api (the key route; the model key file in service.yaml)',
};

/** Profile refusals of the loaded tree, by the `x-asf` path in the problem: the legacy key it came from. */
const PROFILE_LEGACY_KEYS: readonly (readonly [RegExp, string])[] = [
  [/x-asf\.deployment\.pages\.([^.\s]+)\.client\.file/, 'service.yaml deploy.pages.$1.client.file'],
  [/x-asf\.deployment\.pages\.([^.\s]+)\.file/, 'service.yaml deploy.pages.$1.file'],
  [/x-asf\.deployment\.accept\.listen/, 'service.yaml deploy.accept.listen'],
];

/** The legacy keys a convert refusal names, with what to do for the ones the owner can fix. */
function convertNext(problems: readonly { at: string; message: string }[]): string[] {
  const out: string[] = [];
  for (const p of problems) {
    const skillFile = /^\.factory\/(skills\/[^/]+)\/(.+)$/.exec(p.at);
    if (skillFile && p.message === 'a file the OFS tree has no place for') {
      out.push(
        `move ${p.at} out of .factory/ (a local skill keeps only ${skillFile[1]}/SKILL.md in the OFS tree; fold what it needs into SKILL.md), commit, and run migrate again`,
      );
    } else if (p.message === 'a file the OFS tree has no place for') {
      out.push(`move ${p.at} out of .factory/ (the OFS tree has no place for it), commit, and run migrate again`);
    }
    if (p.at === 'factory.yaml:spec.lanes.ask') {
      out.push(
        'rename the lane `ask` in .factory/factory.yaml spec.lanes (and its schedule, if any), commit, and run migrate again',
      );
    }
  }
  return out;
}

const YAML_OPTS = { lineWidth: 0 } as const;
const yamlText = (doc: unknown): string => stringify(doc, YAML_OPTS);
const markdownText = (frontmatter: Rec, body: string): string =>
  `---\n${stringify(frontmatter, YAML_OPTS)}---\n${body}`;

/** convert's documents as the files `--write` writes, by path relative to `.factory/`, sorted. */
export function renderOfsTree(t: OfsTreeDocs): Map<string, string> {
  const out = new Map<string, string>();
  out.set('factory.yaml', yamlText(t.factory));
  for (const [n, m] of Object.entries(t.automations)) {
    out.set(`automations/${n}/automation.md`, markdownText(m.frontmatter, m.body));
  }
  for (const [n, r] of Object.entries(t.runners)) out.set(`runners/${n}.yaml`, yamlText(r));
  for (const [n, w] of Object.entries(t.webhooks)) out.set(`webhooks/${n}.yaml`, yamlText(w));
  for (const [p, text] of Object.entries(t.files)) out.set(p, text);
  return new Map([...out].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** The documents convert would move into code, for the §7.3 scan (values, never rendered text). */
function scanDocsOf(t: OfsTreeDocs): ScanDoc[] {
  const docs: ScanDoc[] = [{ file: 'factory.yaml', value: t.factory }];
  for (const [n, m] of Object.entries(t.automations)) {
    docs.push({ file: `automations/${n}/automation.md`, value: m.frontmatter, body: m.body });
  }
  for (const [n, r] of Object.entries(t.runners)) docs.push({ file: `runners/${n}.yaml`, value: r });
  for (const [n, w] of Object.entries(t.webhooks)) docs.push({ file: `webhooks/${n}.yaml`, value: w });
  for (const [p, text] of Object.entries(t.files)) docs.push({ file: p, body: text });
  return docs;
}

/** `file:line rule` for every line of every source a secret rule matches (S19; the value never). */
function rawSecretHits(sources: ReadonlyMap<string, string>, skip: ReadonlyMap<string, readonly string[]>): string[] {
  const out: string[] = [];
  for (const [file, text] of sources) {
    const o = { skip: skip.get(file) ?? [] };
    text.split('\n').forEach((l, i) => {
      const rule = secretRuleOf(l, o);
      if (rule) out.push(`${file}:${i + 1} secret-in-tree a value matches the secret rule ${rule}`);
    });
  }
  return out;
}

/** Every lock-listed path with its digest (`sha256:<hex>`). */
function lockedDigests(lock: unknown): Map<string, string> {
  const out = new Map<string, string>();
  const packs = (lock as { packs?: Record<string, { files?: Record<string, string> } | undefined> } | null)?.packs;
  for (const e of Object.values(packs ?? {})) for (const [f, h] of Object.entries(e?.files ?? {})) out.set(f, h);
  return out;
}

const diagLine = (d: FactoryDiagnostic): string =>
  `${OFS_ROOT}/${d.file}${d.path ? ` ${d.path}` : ''} ${d.code} ${d.message}`;

/** The control repo: `--control-repo`, else the checkout's `origin` (§5.9). */
async function controlRepoOf(deps: CliDeps, root: string, flag: string | undefined): Promise<Repo> {
  if (flag !== undefined) {
    const m = /^([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})$/.exec(flag);
    if (!m) throw new CliError('--control-repo must be owner/name');
    return { owner: m[1] as string, name: m[2] as string };
  }
  const origin = await deps.readOrigin(root);
  const repo = origin ? repoFromRemote(origin) : null;
  if (!repo) throw new CliError('cannot tell the control repo: pass --control-repo owner/name');
  return repo;
}

/** Setup's state key names (§7.1 row 39); convert reads the names only, so no value is read. */
async function setupStateKeys(dir: string): Promise<Record<string, string> | undefined> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return undefined;
  }
  return Object.fromEntries(names.filter((n) => !n.startsWith('.')).map((n) => [n, '']));
}

/** A legacy document parsed as the legacy loader read it (validated already; null when absent). */
const docOf = (files: ReadonlyMap<string, Buffer>, p: string): unknown => {
  const b = files.get(p);
  return b ? parse(b.toString('utf8'), { schema: 'core', uniqueKeys: true, maxAliasCount: 0 }) : null;
};

/** The parity report: one line per differing path, no values (§11.1 step 6). */
export function reportText(o: {
  controlRepo: Repo;
  diffs: readonly string[];
  convert: ConvertResult | null;
  written: readonly string[];
  hostKeys: readonly string[];
  lock: string | null;
}): string {
  const lines = [
    '# factory migrate report',
    '',
    `Control repo: ${o.controlRepo.owner}/${o.controlRepo.name}`,
    '',
    '## Parity (plan-ofs §1.4 item 2, §11.1 step 6)',
    '',
  ];
  if (o.diffs.length === 0) {
    lines.push('EffectiveConfig and the parsed service config are equal on both sides.');
  } else {
    lines.push('These paths differ between the legacy and the migrated config (values are not shown):', '');
    for (const d of o.diffs) lines.push(`- \`${d}\``);
  }
  // On a parity failure nothing is replaced or written, so the report lists no tree.
  if (o.convert && o.diffs.length === 0) {
    lines.push('', '## Legacy files replaced', '');
    for (const r of o.convert.removed) lines.push(`- \`.factory/${r}\``);
    if (o.written.length > 0) {
      lines.push('', '## OFS tree', '');
      for (const w of o.written) lines.push(`- \`.factory/${w}\``);
    }
    if (o.lock) lines.push('', `Lock v2: ${o.lock}`);
    lines.push('', '## host.yaml', '', `Keys: ${o.hostKeys.join(', ')}`);
    if (o.convert.setupState.length > 0) {
      lines.push('', '## Setup state (kept; §7.1 row 39)', '');
      for (const s of o.convert.setupState) lines.push(`- \`${s.key}\` → ${s.becomes}: ${s.destination}`);
    }
    if (o.convert.notes.length > 0) {
      lines.push('', '## Notes', '');
      for (const n of o.convert.notes) lines.push(`- ${n}`);
    }
  }
  return `${redactSecrets(mask(lines.join('\n')))}\n`;
}

/**
 * What `host.yaml` at `path` is now, against the text migrate would write. Only a missing file
 * (ENOENT) is absent; a file that cannot be checked or read is a refusal, never overwritten.
 */
type HostState = { kind: 'absent' } | { kind: 'same' } | { kind: 'refuse'; why: string };

async function hostStateOf(path: string, text: string): Promise<HostState> {
  let st: Awaited<ReturnType<typeof lstat>>;
  try {
    st = await lstat(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'absent' };
    return {
      kind: 'refuse',
      why: `${path} cannot be checked (${(e as NodeJS.ErrnoException).code ?? 'error'}); fix its folder's permissions and run migrate again`,
    };
  }
  if (!st.isFile()) {
    return {
      kind: 'refuse',
      why: `${path} is not a regular file (a link or a folder); replace it with a regular file, or move it away, and run migrate again`,
    };
  }
  let existing: string;
  try {
    existing = await readFile(path, 'utf8');
  } catch (e) {
    return {
      kind: 'refuse',
      why: `${path} cannot be read (${(e as NodeJS.ErrnoException).code ?? 'error'}); fix its permissions and run migrate again`,
    };
  }
  if (existing !== text) {
    return { kind: 'refuse', why: `${path} exists with other content; move it away and run migrate again` };
  }
  if ((st.mode & 0o777) !== 0o600) {
    return {
      kind: 'refuse',
      why: `${path} has mode ${(st.mode & 0o777).toString(8).padStart(3, '0')}, not 600; run \`chmod 600 ${path}\` and run migrate again`,
    };
  }
  return { kind: 'same' };
}

/** Writes `text` to a new `path` atomically, 0600 (the caller checked it is absent). */
async function writePrivateAtomic(path: string, text: string): Promise<void> {
  const tmp = join(dirname(path), `.${HOST_CONFIG_FILE}.${process.pid}.tmp`);
  await writeFile(tmp, text, { mode: 0o600, flag: 'wx' });
  await chmod(tmp, 0o600);
  await rename(tmp, path);
}

/**
 * `.factory/` must hold no uncommitted change before `--write` replaces it (the backup then is the
 * commit too). Not a git checkout: allowed, with a warning. Null: go on.
 */
async function uncommittedOf(deps: CliDeps, root: string): Promise<string | null> {
  const inside = await deps.git(root, ['rev-parse', '--is-inside-work-tree']).catch(() => null);
  if (inside?.code !== 0 || inside.stdout.trim() !== 'true') {
    deps.io.err(safe(`${root} is not a git checkout: the legacy ${OFS_ROOT}/ is kept only as the backup folder below`));
    return null;
  }
  const st = await deps.git(root, ['status', '--porcelain', '--untracked-files=all', '--', OFS_ROOT]);
  if (st.code !== 0) return `git status failed in ${root}; commit or stash ${OFS_ROOT}/ and run migrate again`;
  const n = st.stdout.split('\n').filter((l) => l.trim() !== '').length;
  return n === 0
    ? null
    : `${OFS_ROOT}/ has ${n} uncommitted change${n === 1 ? '' : 's'}; commit or stash them and run migrate again`;
}

interface Plan {
  controlRepo: Repo;
  convert: ConvertResult;
  tree: Map<string, string>;
  hostText: string;
  host: HostConfig;
  diffs: string[];
  lockSummary: string | null;
  writeLock: boolean;
  install: Awaited<ReturnType<typeof planOfsInstall>>;
  pre: Map<string, string>;
}

async function plan(deps: CliDeps, root: string, hostPath: string, o: MigrateOptions): Promise<Plan> {
  const servicePath = join(dirname(hostPath), LEGACY_SERVICE_CONFIG_FILE);
  const { files } = await readFactoryTree(root);
  // The same files relative to `.factory/` (the validator takes them with the prefix).
  const rel = new Map<string, Buffer>();
  for (const [p, b] of files) if (b && p.startsWith(`${OFS_ROOT}/`)) rel.set(p.slice(OFS_ROOT.length + 1), b);
  const controlRepo = await controlRepoOf(deps, root, o.controlRepo);

  // 0. S19 over the raw sources, before any message could quote one of their values.
  const serviceText = await readFile(servicePath, 'utf8').catch(() => null);
  if (serviceText === null) {
    throw new MigrateRefused(`${servicePath} not found: migrate reads the legacy service config beside --host`);
  }
  const sources = new Map<string, string>();
  for (const [p, b] of rel) sources.set(`${OFS_ROOT}/${p}`, b.toString('utf8'));
  sources.set(servicePath, serviceText);
  // `url-password` is not run over service.yaml here: a password in a host-only URL (`postgres.url`)
  // stays on the host (host.yaml); any URL that moves into code is scanned with it below (§7.3).
  const raw = rawSecretHits(sources, new Map([[servicePath, ['url-password']]]));
  if (raw.length > 0) throw new MigrateRefused('a source holds a secret value (S19)', raw);

  // 1. The legacy tree (pair A, EffectiveConfig half; agent tools added after the packs load).
  const commit = (await deps.readHead(root)) ?? NO_COMMIT;
  const validate = await deps.loadValidator();
  const legacy = validate(files, { commit, controlRepo });
  if (legacy.problems.length > 0 || !legacy.config) {
    throw new MigrateRefused('the legacy tree is not valid (§11.1 step 1)', legacy.problems.map(formatSpecProblem));
  }

  // 2. The legacy service config, as start reads it (pair A, service half).
  const api = await deps.loadServiceConfigApi?.();
  if (!api) throw new CliError('this build of the CLI cannot read the service config');
  let serviceA: unknown;
  try {
    serviceA = await api.loadServiceConfig(servicePath, deps.homeDir);
  } catch (e) {
    throw new MigrateRefused(`${servicePath} does not load: ${(e as Error).message}`);
  }

  // 3. Convert (§7.1 split) and scan everything that would move into code (§7.3).
  let convert: ConvertResult;
  try {
    convert = convertLegacy(
      {
        factory: docOf(rel, LEGACY_DOCS[0]),
        policy: docOf(rel, LEGACY_DOCS[1]),
        models: docOf(rel, LEGACY_DOCS[2]),
        files: Object.fromEntries(
          [...rel]
            .filter(([p]) => !(LEGACY_DOCS as readonly string[]).includes(p))
            .map(([p, b]) => [p, b.toString('utf8')]),
        ),
      },
      {
        service: parse(serviceText, { schema: 'core', uniqueKeys: true, maxAliasCount: 0 }),
        ...(await setupStateKeys(join(dirname(hostPath), 'setup')).then((s) => (s ? { setupState: s } : {}))),
      },
      { controlRepo },
    );
  } catch (e) {
    if (!(e instanceof ConvertError)) throw e;
    throw new MigrateRefused(
      e.problems.some((p) => p.code === 'url-secret')
        ? 'a URL moving into code may carry a secret (S19, §7.3)'
        : 'the legacy config cannot move without changing behaviour (§11.1 step 4)',
      e.problems.map((p) => `${p.at}${p.code ? ` ${p.code}` : ''} ${p.message}`),
      convertNext(e.problems),
    );
  }
  const hits = scanTreeDocs(scanDocsOf(convert.tree));
  if (hits.length > 0) throw new MigrateRefused('a value moving into code is a secret (S19)', hits.map(diagLine));

  const hostParsed = HostConfigSchema.safeParse(convert.host);
  if (!hostParsed.success) {
    throw new MigrateRefused(
      'the host.yaml migrate would write is not valid',
      hostParsed.error.issues.map((i) => `host.yaml ${i.path.join('.')}: ${i.message}`),
    );
  }

  // 4. Vendor the packs at the pinned commit (lock v2 iff the legacy tree had a lock).
  const pre = renderOfsTree(convert.tree);
  const existing = new Map([...pre].map(([p, t]) => [p, new TextEncoder().encode(t)]));
  const writeLock = rel.has(LOCK_FILE);
  let install: Awaited<ReturnType<typeof planOfsInstall>>;
  try {
    install = await planOfsInstall(deps, await deps.loadSpecLock(), pre.get('factory.yaml') as string, existing);
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    throw new MigrateRefused(
      'the pinned packs cannot be vendored: bump the legacy pins to a release that ships ofs/ first (§11.1)',
      e.problems.map(formatSpecProblem),
    );
  }
  const tree = new Map(pre);
  for (const [p, b] of install.plan.writes) tree.set(p, new TextDecoder().decode(b));
  tree.set('factory.yaml', install.factoryYaml);
  if (writeLock) tree.set(LOCK_FILE, install.plan.lockText);
  const vendoredHits: string[] = [];
  const locked = lockedDigests(install.plan.lock);
  for (const [p, b] of install.plan.writes) {
    // A file whose bytes the lock verifies is the pack's own: the header rules match its code that
    // builds a header from a variable, so they are not run over it (every other rule is).
    const verified = locked.get(p) === `sha256:${createHash('sha256').update(b).digest('hex')}`;
    const rule = secretRuleOf(new TextDecoder().decode(b), { skip: verified ? HEADER_RULES : [] });
    if (rule) vendoredHits.push(`${OFS_ROOT}/${p} secret-in-tree a vendored file matches the secret rule ${rule}`);
  }
  if (vendoredHits.length > 0) throw new MigrateRefused('a vendored file holds a secret value (S19)', vendoredHits);

  // 5. Pair B: the tree as the service applies it, and start's merge with host.yaml.
  const loaded = loadFactory({
    files: new Map([...tree].map(([p, t]) => [p, new TextEncoder().encode(t)])),
    commit,
    controlRepo,
    host: hostParsed.data,
  });
  if (!loaded.ok) {
    const lines = loaded.problems.map((p: SpecProblem) => formatSpecProblem(p));
    const keys = new Set<string>();
    for (const l of lines) {
      for (const [re, key] of PROFILE_LEGACY_KEYS) {
        const m = re.exec(l);
        if (m) keys.add(m[0].replace(re, key));
      }
    }
    throw new MigrateRefused(
      'the migrated tree does not load as the service would apply it',
      lines,
      keys.size > 0
        ? [LATER, ...[...keys].map((k) => `the legacy key that carries it: ${k}; remove it to migrate now without it`)]
        : [],
    );
  }
  const treeFiles = new Map([...tree].map(([f, t]) => [f, new TextEncoder().encode(t)]));
  let serviceB: unknown;
  try {
    // The service's own appliedSettingsOf + mergeHostConfig, as apply then start compute it.
    serviceB = api.startConfigOf(loaded.loaded, treeFiles, hostParsed.data, deps.homeDir);
  } catch (e) {
    const fields = (e as { fields?: unknown }).fields;
    const list = Array.isArray(fields) ? fields.map(String) : [];
    const keys = list.map((f) => MERGE_BLOCKED_KEYS[f]).filter((k): k is string => k !== undefined);
    throw new MigrateRefused(
      `the migrated install would not start: ${(e as Error).message}`,
      list.map((f) => `field ${f}`),
      keys.length > 0
        ? [LATER, ...keys.map((k) => `the legacy key that carries it: ${k}; remove it to migrate now without it`)]
        : [],
    );
  }

  // 6. Parity. The legacy apply adds the loaded pack's implementer tools; so does A here, from the
  // same pack (vendored from the same commit, §8.6), and only when B loaded one.
  const tools = loaded.loaded.packs?.core.agents.implementer.tools;
  const a: EffectiveConfig = tools
    ? (validate(files, { commit, controlRepo }, { packAgentTools: tools }).config as EffectiveConfig)
    : legacy.config;
  const diffs = [
    ...parityDiff(
      applyParityIgnores({ effective: a }, PARITY_ENTRY),
      applyParityIgnores({ effective: loaded.loaded.config }, PARITY_ENTRY),
    ),
    ...parityDiff(
      applyParityIgnores({ service: normaliseForParity(serviceA) }, PARITY_ENTRY),
      applyParityIgnores({ service: normaliseForParity(serviceB) }, PARITY_ENTRY),
    ),
  ];
  return {
    controlRepo,
    convert,
    tree,
    hostText: `# Written by factory migrate (plan-ofs §7.2): bindings, trust anchors and secret bindings only.\n${yamlText(convert.host)}`,
    host: hostParsed.data,
    diffs,
    lockSummary: writeLock ? lockSummary(install.plan.lock) : null,
    writeLock,
    install,
    pre,
  };
}

/** The folder the legacy `.factory/` is moved to by `--write` (beside it, kept until the owner deletes it). */
export const LEGACY_BACKUP_PREFIX = '.factory-legacy-';

/**
 * Replaces `.factory/` with the new tree: built beside it, then swapped in by renames. The legacy
 * tree is moved to a backup folder beside it first and is never deleted here: on a failed swap it is
 * moved back, and when that fails too it stays in the backup. Returns the backup folder.
 */
async function writeTree(root: string, p: Plan, now: Date): Promise<string> {
  const base = join(root, OFS_ROOT);
  const backup = join(root, `${LEGACY_BACKUP_PREFIX}${now.toISOString().replace(/[:.]/g, '-')}`);
  const stage = await mkdtemp(join(root, '.factory-migrate-'));
  try {
    await writeOfsFiles(stage, new Map([...p.pre].filter(([f]) => f !== 'factory.yaml')));
    await applyOfsInstall(stage, p.install, { oldFactoryYaml: null, oldLock: null, writeLock: p.writeLock });
    await rename(base, backup);
    try {
      await rename(join(stage, OFS_ROOT), base);
    } catch (e) {
      try {
        await rename(backup, base);
      } catch {
        throw new CliError(
          `the new ${OFS_ROOT}/ could not be moved in (${(e as Error).message}), and the legacy tree could not be moved back: it is in ${backup}; move it back to ${base}`,
          EXIT.error,
        );
      }
      throw e;
    }
  } finally {
    // The stage holds only the new tree (never the legacy one).
    await rm(stage, { recursive: true, force: true });
  }
  return backup;
}

/** The `.factory-legacy-*` folders beside `.factory/`, oldest first (their names sort by time). */
async function latestBackups(root: string): Promise<string[]> {
  const names = await readdir(root).catch(() => [] as string[]);
  return names.filter((n) => n.startsWith(LEGACY_BACKUP_PREFIX)).sort();
}

export async function migrateCommand(deps: CliDeps, path: string | undefined, o: MigrateOptions): Promise<ExitCode> {
  let root = resolve(deps.cwd, path ?? '.');
  if (root.endsWith(`/${OFS_ROOT}`)) root = resolve(root, '..');
  const base = join(root, OFS_ROOT);
  const st = await lstat(base).catch(() => null);
  if (!st?.isDirectory()) {
    // A `--write` stopped between its two renames leaves no .factory/ and the legacy tree in a backup.
    const kept = st ? [] : await latestBackups(root);
    const newest = kept[kept.length - 1];
    throw new CliError(
      newest
        ? `${base} is not a folder: a migrate --write was stopped before it finished, and the legacy tree is in ${join(root, newest)}. Move it back (mv ${join(root, newest)} ${base}) and run migrate again`
        : `${base} is not a folder`,
      EXIT.refused,
    );
  }
  const factoryYaml = await readFile(join(base, 'factory.yaml'), 'utf8').catch(() => null);
  if (factoryYaml === null) throw new CliError(`${base}/factory.yaml not found`, EXIT.refused);
  if (isOfsFactoryYaml(factoryYaml)) {
    deps.io.out(`${root}: already OFS; nothing to migrate`);
    return EXIT.ok;
  }
  const hostPath =
    o.host !== undefined
      ? isAbsolute(o.host)
        ? o.host
        : resolve(deps.cwd, o.host)
      : join(localPath(deps.homeDir, 'dir', deps.instance), HOST_CONFIG_FILE);

  let p: Plan;
  try {
    p = await plan(deps, root, hostPath, o);
  } catch (e) {
    if (!(e instanceof MigrateRefused)) throw e;
    for (const l of e.lines) deps.io.out(safe(l));
    deps.io.err(safe(`${root}: migrate refused: ${e.why}; nothing written`));
    for (const n of e.next) deps.io.err(safe(n));
    return EXIT.refused;
  }

  const written = [...p.tree.keys()].sort();
  const hostKeys = Object.keys(p.convert.host);
  const report = reportText({
    controlRepo: p.controlRepo,
    diffs: p.diffs,
    convert: p.convert,
    written,
    hostKeys,
    lock: p.lockSummary,
  });
  if (p.diffs.length > 0) {
    for (const d of p.diffs) deps.io.out(safe(`parity: ${d} differs`));
    if (o.write) await writeFile(join(root, MIGRATE_REPORT), report);
    deps.io.err(
      safe(
        `${root}: migrate refused: the migrated config differs from the legacy one in ${p.diffs.length} place${
          p.diffs.length === 1 ? '' : 's'
        }; the tree is not written${o.write ? ` (see ${MIGRATE_REPORT})` : ''}`,
      ),
    );
    return EXIT.refused;
  }

  if (!o.write) {
    deps.io.out(safe(`${root}: migrate plan (nothing written; run with --write to write it)`));
    for (const r of p.convert.removed) deps.io.out(safe(`  remove ${OFS_ROOT}/${r}`));
    for (const w of written) deps.io.out(safe(`  write  ${OFS_ROOT}/${w}`));
    deps.io.out(safe(`  write  ${hostPath} (0600; keys: ${hostKeys.join(', ')})`));
    deps.io.out(safe(`  keep   ${join(dirname(hostPath), LEGACY_SERVICE_CONFIG_FILE)}`));
    for (const l of report.trimEnd().split('\n')) deps.io.out(safe(l));
    const host = await hostStateOf(hostPath, p.hostText);
    if (host.kind === 'refuse') deps.io.err(safe(`warning: --write would refuse: ${host.why}`));
    return EXIT.ok;
  }

  // Nothing is written until every check passes: host.yaml's state, then .factory/'s git state.
  const host = await hostStateOf(hostPath, p.hostText);
  if (host.kind === 'refuse') {
    deps.io.err(safe(`${root}: migrate refused: ${host.why}; nothing written`));
    return EXIT.refused;
  }
  const dirty = await uncommittedOf(deps, root);
  if (dirty !== null) {
    deps.io.err(safe(`${root}: migrate refused: ${dirty}; nothing written`));
    return EXIT.refused;
  }
  if (host.kind === 'absent') await writePrivateAtomic(hostPath, p.hostText);
  const backup = await writeTree(root, p, new Date());
  await writeFile(join(root, MIGRATE_REPORT), report);
  deps.io.out(
    safe(
      `${OFS_ROOT}: ${written.length} files written (${p.lockSummary ? `lock v2: ${p.lockSummary}` : 'no lock: the legacy tree had none'}); ${hostPath} ${host.kind === 'same' ? 'unchanged' : 'written'}; ${MIGRATE_REPORT} written`,
    ),
  );
  deps.io.out(
    safe(
      `The legacy ${OFS_ROOT}/ is kept in ${backup}: do not commit it; delete it once the pull request merges and the service has restarted.`,
    ),
  );
  deps.io.out(
    'Commit .factory/ on a branch and open a pull request with the report as its body; until it merges and the service restarts, the service keeps running on service.yaml.',
  );
  return EXIT.ok;
}
