// `factory explain [target] [--diff <ref>]` (plan-v0.4 §3.3): a local spec verb, like `validate`
// and `install`. Every effective value, its origin (`file:line`, built-in or pack) and the ceiling
// that bounds it, from `@asf/spec`'s own resolve and combine code. Only `.factory/` is read:
// never `service.yaml`, never an `OTEL_*` variable, never the service.
// `--diff <ref>` reads `.factory/` at two commits with the person's own git (no checkout, so no
// hook or filter runs) and prints only the rows whose effective value, bound or origin file changed.
import { resolve } from 'node:path';
import {
  type AutoAcceptRule,
  // AU-16
  type BriefKind,
  type ExplainRow,
  FACTORY_FILES,
  formatSpecProblem,
  ITEM_ROUTES,
  type ItemRoute,
  matchAutoAcceptRule,
  // AU-1
  REQUEST_ORIGINS,
  type Repo,
  type RequestOrigin,
  type RiskLevel,
  SpecNotBuilt,
  type SpecProblem,
} from '@asf/api';
import { InvalidArgumentError } from 'commander';
import { repoFromRemote } from '../app.js';
import type { CliDeps, SpecExplain } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { line } from '../render.js';
import { explainOfsRows, OFS_EXPLAIN_TARGETS, renderOfsRows } from './explain-ofs.js';
import { isOfsFactoryYaml, readOfsTree } from './install-ofs.js';
import { isOfsRoot, MAX_TREE_FILE_BYTES, MAX_TREE_FILES, readFactoryTree } from './validate.js';

/** The folder `explain` reads, at the repo root. */
const FACTORY_DIR = '.factory';
const MAX_DEPTH = 8;
/** Column widths: wider paths or values push the next column out rather than being cut. */
const PATH_COLUMN_MAX = 48;
const VALUE_COLUMN_MAX = 24;

export interface ExplainOptions {
  diff?: string;
  path?: string;
  json?: boolean;
  /** AU-1: `<app>:<route>:<requester>`: which standing rule would accept such a brief. */
  wouldAccept?: WouldAccept;
}

// ---- AU-1: which standing rule would accept a brief ----

export interface WouldAccept {
  app: string;
  route: ItemRoute;
  requester: RequestOrigin;
  // AU-16: optional `:<kind>:<risk>` (the brief's kind and effective risk); absent: unclassified.
  kind?: BriefKind;
  risk?: RiskLevel;
}

/** `--would-accept <app>:<route>:<requester>`, e.g. `my-app:direct:owner`. */
export function parseWouldAccept(v: string): WouldAccept {
  // AU-16: an optional `:<kind>:<risk>` tail, split off first (a requester may hold one colon).
  const tail = /^(.*):(maintenance|bugfix|small-feature|feature):(low|medium|high)$/.exec(v);
  const head = tail ? (tail[1] as string) : v;
  const m = /^([a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?):([a-z]+):([a-z:-]+)$/.exec(head);
  const route = m?.[2] as ItemRoute | undefined;
  const requester = m?.[3] as WouldAccept['requester'] | undefined;
  if (
    !m?.[1] ||
    !route ||
    !requester ||
    !(ITEM_ROUTES as readonly string[]).includes(route) ||
    !(REQUEST_ORIGINS as readonly string[]).includes(requester)
  ) {
    throw new InvalidArgumentError(
      `<app>:<route>:<requester>[:<kind>:<risk>], route one of ${ITEM_ROUTES.join('|')}, requester one of ${REQUEST_ORIGINS.join('|')}`,
    );
  }
  return {
    app: m[1],
    route,
    requester,
    ...(tail ? { kind: tail[2] as BriefKind, risk: tail[3] as RiskLevel } : {}),
  };
}

/** The effective standing rules, read back from the rows (`policy.autoAccept[i].*`), in order. */
export function rulesFromRows(rows: readonly ExplainRow[]): { rule: AutoAcceptRule; row: ExplainRow }[] {
  const out: { rule: AutoAcceptRule; row: ExplainRow }[] = [];
  for (let i = 0; ; i++) {
    const get = (k: string) => rows.find((r) => r.path === `policy.autoAccept[${i}].${k}`);
    const app = get('app');
    if (!app) return out;
    const list = (r: ExplainRow | undefined) => (Array.isArray(r?.value) ? r.value.map(String) : []);
    out.push({
      rule: {
        app: String(app.value),
        routes: list(get('routes')) as AutoAcceptRule['routes'],
        requesters: list(get('requesters')) as AutoAcceptRule['requesters'],
        expires: String(get('expires')?.value ?? ''),
        // AU-16: the rule's filters, when it names them.
        ...(get('kinds') ? { kinds: list(get('kinds')) as BriefKind[] } : {}),
        ...(get('maxRisk') ? { maxRisk: String(get('maxRisk')?.value) as RiskLevel } : {}),
      },
      row: app,
    });
  }
}

/**
 * The verdict line for a brief of `w` (no open questions, not cross-app, no undo, no assumptions, not private; a raised
 * item with checked evidence), from the same function the service decides with (`matchAutoAcceptRule`).
 */
export function wouldAcceptLine(rows: readonly ExplainRow[], w: WouldAccept, now: Date): { ok: boolean; text: string } {
  const rules = rulesFromRows(rows);
  const triggers = (path: string) => {
    const v = rows.find((r) => r.path === path)?.value;
    return Array.isArray(v) ? v.map(String) : [];
  };
  // The request lane's triggers (`lane.triggers`), as the service reads `config.lane.triggers`.
  const laneTakesRequests = triggers('lane.triggers').includes('request');
  const d = matchAutoAcceptRule(
    {
      app: w.app,
      route: w.route,
      questions: 0,
      crossApp: false,
      undo: false,
      assumptions: false,
      origin: w.requester,
      private: false,
      gated: false,
      event: false,
      evidence: w.requester === 'raised' ? 'checked' : null,
      programChild: false,
      // A level-1 app (`untested`) takes requests, but no rule accepts its briefs.
      appTakesRequests:
        laneTakesRequests &&
        triggers(`policy.apps.${w.app}.triggers`).includes('request') &&
        rows.find((r) => r.path === `policy.apps.${w.app}.untested`)?.value !== true,
      // AU-16
      kind: w.kind ?? null,
      risk: w.risk ?? null,
    },
    rules.map((r) => r.rule),
    now,
  );
  const what = `${w.app} ${w.route} brief from ${w.requester}${w.kind ? ` (${w.kind}, risk ${w.risk})` : ''}`;
  if ('rule' in d) {
    const row = rules[d.index]?.row;
    return {
      ok: true,
      text: `would accept: policy.autoAccept[${d.index}] accepts a ${what} (${row ? formatOrigin(row.origin) : 'policy'}, expires ${d.rule.expires})`,
    };
  }
  return { ok: false, text: `would not accept: no standing rule accepts a ${what} (${d.refused})` };
}
// ---- end AU-1 ----

/** `[target]`: a row path or its prefix, in `ExplainRowSchema`'s alphabet (`agent/build`, `lanes.development`). */
export function parseTarget(v: string): string {
  if (v.length > 200 || !/^[A-Za-z0-9_][A-Za-z0-9_.:/[\]-]*$/.test(v)) {
    throw new InvalidArgumentError('a config path such as agent/build or lanes.development.maxOpenPRs');
  }
  return v;
}

/** `--diff <ref>`: a branch, tag or commit; never an option-looking or multi-word string. */
export function parseRef(v: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
  if (v === '' || v.length > 256 || v.startsWith('-') || /[\s\u0000-\u001f\u007f]/.test(v)) {
    throw new InvalidArgumentError('a git ref, e.g. origin/main');
  }
  return v;
}

// ---- rendering ----

type ExplainValue = ExplainRow['value'];

export function formatExplainValue(v: ExplainValue): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return `[${v.map((x) => line(String(x))).join(', ')}]`;
  return line(String(v));
}

export function formatOrigin(o: ExplainRow['origin']): string {
  return typeof o === 'string' ? o : `${line(o.file)}:${o.line}`;
}

function formatBound(b: ExplainRow['bound']): string {
  return b ? `bounded by ${line(b.by)} = ${formatExplainValue(b.value)}` : '';
}

function widths(rows: readonly ExplainRow[]): { path: number; value: number } {
  return {
    path: Math.min(PATH_COLUMN_MAX, Math.max(0, ...rows.map((r) => line(r.path).length))),
    value: Math.min(VALUE_COLUMN_MAX, Math.max(0, ...rows.map((r) => formatExplainValue(r.value).length))),
  };
}

export function renderExplainRows(rows: readonly ExplainRow[]): string {
  const w = widths(rows);
  return rows
    .map((r) =>
      [
        line(r.path).padEnd(w.path),
        formatExplainValue(r.value).padEnd(w.value),
        formatOrigin(r.origin),
        formatBound(r.bound),
      ]
        .filter((c, i) => i < 3 || c !== '')
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
}

// ---- the diff ----

export interface ExplainChange {
  path: string;
  before: ExplainRow | null;
  after: ExplainRow | null;
}

/**
 * What a reviewer must see: the value, the bound, and where the value comes from. The origin's
 * line number is left out, so a line inserted above a value does not list every row below it.
 */
function compareKey(r: ExplainRow): string {
  const origin = typeof r.origin === 'string' ? r.origin : r.origin.file;
  return JSON.stringify([r.value, origin, r.bound ?? null]);
}

/** Changed rows only: in the after side's order, then the rows that are gone, in the before side's. */
export function diffExplainRows(before: readonly ExplainRow[], after: readonly ExplainRow[]): ExplainChange[] {
  const old = new Map(before.map((r) => [r.path, r]));
  const now = new Map(after.map((r) => [r.path, r]));
  const changes: ExplainChange[] = [];
  for (const [path, a] of now) {
    const b = old.get(path) ?? null;
    if (!b || compareKey(b) !== compareKey(a)) changes.push({ path, before: b, after: a });
  }
  for (const [path, b] of old) if (!now.has(path)) changes.push({ path, before: b, after: null });
  return changes;
}

function side(label: string, r: ExplainRow | null): string {
  if (!r) return `  ${label}  (absent)`;
  const bound = formatBound(r.bound);
  return `  ${label}  ${formatExplainValue(r.value)}  ${formatOrigin(r.origin)}${bound ? `  ${bound}` : ''}`;
}

export function renderExplainChanges(changes: readonly ExplainChange[]): string {
  return changes.map((c) => [line(c.path), side('before', c.before), side('after ', c.after)].join('\n')).join('\n');
}

// ---- reading .factory/ at a commit ----

async function git(deps: CliDeps, cwd: string, args: readonly string[]): Promise<string | null> {
  const r = await deps.git(cwd, args);
  return r.code === 0 ? r.stdout : null;
}

function firstLine(s: string): string {
  return line(s.split('\n').find((l) => l.trim() !== '') ?? '').slice(0, 200);
}

async function commitOf(deps: CliDeps, root: string, rev: string): Promise<string> {
  const r = await deps.git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${rev}^{commit}`]);
  const sha = r.stdout.trim();
  if (r.code !== 0 || !/^[0-9a-f]{40,64}$/.test(sha)) throw new CliError(`${line(rev)} does not name a commit here`);
  return sha;
}

/** One `git ls-tree -r -l -z` record: `<mode> <type> <object> <size>\t<path>`. */
const LS_TREE_LONG = /^([0-7]{6}) ([a-z]+) ([0-9a-f]{40,64}) +(-|[0-9]+)\t([\s\S]+)$/;

/**
 * `.factory/` at `commit` as the file map `SpecApi.explain` takes (every `FACTORY_FILES` key present,
 * null when absent), with `validate`'s rules: plain files only (a link or a submodule refuses), at
 * most `MAX_TREE_FILES` files of `MAX_TREE_FILE_BYTES`, and text that is strict UTF-8.
 * `found` is false when the commit has no `.factory/` at all.
 */
export async function readFactoryAt(
  deps: CliDeps,
  root: string,
  commit: string,
): Promise<{ found: boolean; files: Map<string, Buffer | null> }> {
  const files = new Map<string, Buffer | null>();
  for (const f of FACTORY_FILES) files.set(f, null);
  const listing = await deps.git(root, ['ls-tree', '-r', '-l', '-z', commit, '--', FACTORY_DIR]);
  if (listing.code !== 0) throw new CliError(`cannot list .factory/ at ${commit}: ${firstLine(listing.stderr)}`);
  let count = 0;
  for (const rec of listing.stdout.split('\0')) {
    if (rec === '') continue;
    const m = LS_TREE_LONG.exec(rec);
    if (!m?.[1] || !m[2] || !m[3] || !m[4] || !m[5]) {
      throw new CliError(`unexpected git ls-tree entry: ${line(rec.slice(0, 80))}`);
    }
    const [, mode, type, object, size, path] = m;
    count += 1;
    if (mode === '120000') throw new CliError(`${line(path)} is a symbolic link at ${commit}`, EXIT.refused);
    if (type !== 'blob' || (mode !== '100644' && mode !== '100755')) {
      throw new CliError(`${line(path)} is not a plain file at ${commit}`, EXIT.refused);
    }
    if (path.split('/').length > MAX_DEPTH + 1) throw new CliError(`${line(path)}: folders nest too deep`);
    if (count > MAX_TREE_FILES) {
      throw new CliError(`more than ${MAX_TREE_FILES} files under .factory/ at ${commit}`);
    }
    if (Number(size) > MAX_TREE_FILE_BYTES) {
      throw new CliError(`${line(path)} is larger than ${MAX_TREE_FILE_BYTES} bytes at ${commit}`);
    }
    const text = await git(deps, root, ['cat-file', 'blob', object]);
    if (text === null) throw new CliError(`cannot read ${line(path)} at ${commit}`);
    // The runner decodes as UTF-8; a replacement character means bytes that were not (fail closed).
    if (text.includes('�')) throw new CliError(`${line(path)} is not UTF-8 text at ${commit}`, EXIT.refused);
    files.set(path, Buffer.from(text, 'utf8'));
  }
  return { found: count > 0, files };
}

// ---- the command ----

class Refused extends Error {
  constructor(
    readonly where: string,
    readonly problems: readonly SpecProblem[],
  ) {
    super('refused');
  }
}

function explainOrRefuse(
  run: SpecExplain,
  files: ReadonlyMap<string, Buffer | null>,
  target: string | undefined,
  controlRepo: Repo,
  where: string,
): ExplainRow[] {
  let r: ReturnType<SpecExplain>;
  try {
    r = run(files, target, { controlRepo });
  } catch (e) {
    if (e instanceof SpecNotBuilt) throw new CliError('explain is not built into this @asf/spec yet');
    throw e;
  }
  if (!r.ok) throw new Refused(where, r.problems);
  return r.rows;
}

async function controlRepoOf(deps: CliDeps, root: string): Promise<Repo> {
  const origin = await deps.readOrigin(root);
  return (origin ? repoFromRemote(origin) : null) ?? { owner: 'local', name: 'local' };
}

/** The repo root `explain` reads: the folder holding `.factory/` (given as either). */
function rootOf(deps: CliDeps, path: string | undefined): string {
  const p = resolve(deps.cwd, path ?? '.');
  return p.endsWith(`/${FACTORY_DIR}`) ? resolve(p, '..') : p;
}

async function explainHere(
  deps: CliDeps,
  run: SpecExplain,
  root: string,
  target: string | undefined,
  o: ExplainOptions,
): Promise<ExitCode> {
  // plan-ofs WP8b: an OFS tree is explained by its own targets (read as install reads it).
  if (await isOfsRoot(root)) return explainOfsHere(deps, root, await readOfsTree(root), target, o);
  const { mode, files } = await readFactoryTree(root);
  if (mode === 'pack') throw new CliError(`${root} is a pack; explain reads a .factory/ folder`, EXIT.refused);
  const rows = explainOrRefuse(run, files, target, await controlRepoOf(deps, root), root);
  // AU-1: `--would-accept`: the verdict alone (every row read, whatever the target).
  if (o.wouldAccept) {
    const all =
      target === undefined ? rows : explainOrRefuse(run, files, undefined, await controlRepoOf(deps, root), root);
    const v = wouldAcceptLine(all, o.wouldAccept, deps.now());
    if (o.json) deps.io.out(JSON.stringify({ wouldAccept: v.ok, line: v.text }, null, 2));
    else deps.io.out(v.text);
    return v.ok ? EXIT.ok : EXIT.refused;
  }
  if (o.json) {
    deps.io.out(JSON.stringify({ rows }, null, 2));
  } else if (rows.length > 0) {
    deps.io.out(renderExplainRows(rows));
  }
  if (rows.length === 0 && target) {
    deps.io.err(`${root}: no effective value under ${line(target)}`);
    return EXIT.refused;
  }
  return EXIT.ok;
}

const FACTORY_YAML = `${FACTORY_DIR}/factory.yaml`;
const OFS_NO_DIFF = 'explain --diff compares legacy trees in this release; an OFS tree is not compared';

function isOfsTree(files: ReadonlyMap<string, Buffer | null>): boolean {
  const f = files.get(FACTORY_YAML);
  return f !== null && f !== undefined && isOfsFactoryYaml(f.toString('utf8'));
}

function explainOfsHere(
  deps: CliDeps,
  root: string,
  files: ReadonlyMap<string, Uint8Array>,
  target: string | undefined,
  o: ExplainOptions,
): ExitCode {
  if (o.wouldAccept) {
    throw new CliError('--would-accept reads a legacy .factory/ in this release; this tree is OFS', EXIT.refused);
  }
  const texts = new Map<string, string>();
  const utf8 = new TextDecoder();
  for (const [p, b] of files) if (p.endsWith('.yaml') || p.endsWith('.md')) texts.set(p, utf8.decode(b));
  const r = explainOfsRows(texts, target);
  if (!r.ok) {
    deps.io.err(`${root}: ${r.why}`);
    return EXIT.refused;
  }
  if (r.rows.length === 0 && target) {
    deps.io.err(
      `${root}: no row under ${line(target)}; an OFS tree is explained by ${OFS_EXPLAIN_TARGETS.join(', ')} (or a row path under one)`,
    );
    return EXIT.refused;
  }
  if (o.json) deps.io.out(JSON.stringify({ rows: r.rows }, null, 2));
  else if (r.rows.length > 0) deps.io.out(renderOfsRows(r.rows));
  return EXIT.ok;
}

async function explainDiff(
  deps: CliDeps,
  run: SpecExplain,
  root: string,
  target: string | undefined,
  ref: string,
  o: ExplainOptions,
): Promise<ExitCode> {
  if ((await git(deps, root, ['rev-parse', '--is-inside-work-tree']))?.trim() !== 'true') {
    throw new CliError(`${root} is not in a git repository; --diff compares two commits`);
  }
  if (await isOfsRoot(root)) throw new CliError(OFS_NO_DIFF, EXIT.refused);
  const head = await commitOf(deps, root, 'HEAD');
  const theirs = await commitOf(deps, root, ref);
  // As a pull request shows it: from where the branch left `ref`, so changes made on `ref`
  // since then are not shown as this branch's.
  const base = (await git(deps, root, ['merge-base', theirs, head]))?.trim();
  if (!base || !/^[0-9a-f]{40,64}$/.test(base)) {
    throw new CliError(`${line(ref)} and HEAD share no history; nothing to compare`);
  }
  const controlRepo = await controlRepoOf(deps, root);
  const before = await readFactoryAt(deps, root, base);
  const after = await readFactoryAt(deps, root, head);
  if (isOfsTree(before.files) || isOfsTree(after.files)) {
    throw new CliError(OFS_NO_DIFF, EXIT.refused);
  }
  // A branch that adds `.factory/` compares with nothing; a base the spec refuses is reported.
  const beforeRows = before.found
    ? explainOrRefuse(run, before.files, target, controlRepo, `${line(ref)} (${base})`)
    : [];
  const afterRows = explainOrRefuse(run, after.files, target, controlRepo, `HEAD (${head})`);
  const changes = diffExplainRows(beforeRows, afterRows);

  if (o.json) {
    deps.io.out(JSON.stringify({ ref, base, head, changes }, null, 2));
    return EXIT.ok;
  }
  const n = changes.length;
  deps.io.out(
    `explain --diff ${line(ref)}: ${n === 0 ? 'no effective value changed' : `${n} changed value${n === 1 ? '' : 's'}`}` +
      ` (base ${base.slice(0, 12)}, the merge base with HEAD ${head.slice(0, 12)})` +
      (before.found ? '' : '; no .factory/ at the base'),
  );
  if (n > 0) deps.io.out(renderExplainChanges(changes));
  return EXIT.ok;
}

export async function explainCommand(deps: CliDeps, target: string | undefined, o: ExplainOptions): Promise<ExitCode> {
  const root = rootOf(deps, o.path);
  if (o.wouldAccept && o.diff !== undefined) throw new CliError('--would-accept reads HEAD only; drop --diff');
  const run = await deps.loadSpecExplain();
  try {
    return o.diff === undefined
      ? await explainHere(deps, run, root, target, o)
      : await explainDiff(deps, run, root, target, o.diff, o);
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    for (const p of e.problems) deps.io.out(line(formatSpecProblem(p)));
    const k = e.problems.length;
    deps.io.err(`${e.where}: refused, ${k} problem${k === 1 ? '' : 's'}`);
    return EXIT.refused;
  }
}
