// plan-ofs WP7a (§7.4): the stop and resume pull requests that carry an emergency stop into code and
// take it out again. The service opens them as itself, on the control repo, from a `factory/**`
// branch; it never merges them (`.factory/**` is ALWAYS_HUMAN). The edit is confined to three keys
// of `.factory/factory.yaml`, `x-asf.operations.{paused, pauseReason, pausedApps}`, made with the
// `yaml` Document API (comments and order kept), and refused when anything else would change. The
// whole edited tree is validated (`loadFactory`, O1–A5) before anything is pushed.
// WP7c's settings writer (`factory/src/write/`, `setPaused` and `setAppPaused`) is the general form
// of this edit; this module becomes one of its callers then.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Repo } from '@asf/api';
import { loadFactory, OFS_TREE_PREFIX } from '@asf/factory';
import { commitFiles, type Forge, git } from '@asf/seams';
import { type Document, isMap, isScalar, isSeq, type Pair, parse, parseDocument } from 'yaml';
import { treeFormatOf } from '../apply-ofs.js';

/** A stop's scope: the whole factory, or one app. */
export type StopScope = { kind: 'factory' } | { kind: 'app'; app: string };

/**
 * What the pull request writes. `stop` sets the scope paused (`paused: true` with the reason, or the
 * app appended to `pausedApps`). `resume` of the factory clears `paused` and every `pausedApps`
 * entry (`resume` with no app, §7.4); of an app, removes it from `pausedApps`.
 */
export type OperationsEdit = { kind: 'stop'; scope: StopScope; reason: string } | { kind: 'resume'; scope: StopScope };

export type OperationsPrResult =
  | { kind: 'opened'; number: number; branch: string }
  /** The protected head already says what the edit would write: no pull request is needed. */
  | { kind: 'unchanged' }
  /** Nothing pushed: the head is not an OFS tree, or the edited tree does not validate. */
  | { kind: 'refused'; why: 'not-ofs' | 'invalid' | 'outside-operations' | 'branch-taken' };

export interface OperationsPrDeps {
  forge: Pick<Forge, 'readProtectedTree' | 'mirror' | 'mirrorCommit' | 'push' | 'openOrUpdatePR' | 'listBranches'>;
  controlRepo: Repo;
  scratchRoot?: string;
}

const FACTORY_YAML = 'factory.yaml';
const OPS = ['x-asf', 'operations'] as const;
/** The keys an operations pull request may change (§7.6: each edit declares its YAML paths). */
const EDITABLE = ['paused', 'pauseReason', 'pausedApps'] as const;
/** `x-asf.operations.pauseReason`'s schema: at most 300 characters, no control characters. */
const REASON_MAX = 300;

/** `pauseReason` for a stop: fixed text around the stop's reason code. */
export function stopReasonText(code: string): string {
  const text = `Emergency stop (${code}), written by the factory service`;
  return [...text]
    .filter((ch) => {
      const c = ch.charCodeAt(0);
      return c > 0x1f && c !== 0x7f;
    })
    .join('')
    .slice(0, REASON_MAX);
}

/**
 * Thrown by `editOperations` when the edit cannot be confined to the operations block's own lines
 * (review of #208): the file is left as it is, and no pull request is opened.
 */
export class OperationsEditRefused extends Error {
  constructor() {
    super('the edit would change lines outside x-asf.operations');
    this.name = 'OperationsEditRefused';
  }
}

/** The text's lines, each with its own line ending (`\n`, `\r\n`, or none for the last). */
function linesOf(t: string): string[] {
  return t.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

const bare = (l: string) => l.replace(/\r?\n$/, '');

/** The line index holding offset `off` of `t`. */
function lineAt(t: string, off: number): number {
  let n = 0;
  for (let i = 0; i < off && i < t.length; i++) if (t.charCodeAt(i) === 10) n++;
  return n;
}

/**
 * The lines [first, end) of `t` that hold `x-asf.operations` (its key line to its value's last
 * line). Null when absent, or when those lines hold anything else (the key not first on its line,
 * or text after the value on its last line): then the block is not line-confined.
 */
function opsLines(doc: Document, t: string): { first: number; end: number } | null | 'mixed' {
  const xa = doc.getIn(['x-asf']);
  if (!isMap(xa)) return null;
  const pair = xa.items.find((it) => isScalar(it.key) && it.key.value === 'operations') as Pair | undefined;
  if (!pair) return null;
  const key = pair.key as { range?: [number, number, number] };
  const value = pair.value as { range?: [number, number, number] } | null;
  if (!key.range || !value?.range) return 'mixed';
  const start = key.range[0];
  const endOff = value.range[1];
  const first = lineAt(t, start);
  const lines = linesOf(t);
  const lineStart = lines.slice(0, first).reduce((a, l) => a + l.length, 0);
  if (t.slice(lineStart, start).trim() !== '') return 'mixed';
  // The value's last character's line; anything after it there but a comment is not ours.
  let last = lineAt(t, Math.max(start, endOff - 1));
  if (t.charCodeAt(endOff - 1) === 10) last = lineAt(t, endOff - 1);
  const lastStart = lines.slice(0, last).reduce((a, l) => a + l.length, 0);
  const tail = bare(lines[last] ?? '').slice(Math.max(0, endOff - lastStart));
  if (tail.trim() !== '' && !tail.trim().startsWith('#')) return 'mixed';
  return { first, end: last + 1 };
}

/**
 * Applies `edit` to `factory.yaml`'s text. Null: not an OFS `factory.yaml` with an `x-asf` mapping.
 * Pure; the result equals `text` when the file already says what the edit writes. Every line outside
 * `x-asf.operations` is kept byte for byte (line endings included); `OperationsEditRefused` when the
 * edit cannot be confined to that block's lines.
 */
export function editOperations(text: string, edit: OperationsEdit): string | null {
  if (treeFormatOf(Buffer.from(text, 'utf8')) !== 'ofs') return null;
  const doc = parseDocument(text, { schema: 'core', uniqueKeys: true, keepSourceTokens: false });
  if (doc.errors.length > 0 || !isMap(doc.contents) || !isMap(doc.getIn(['x-asf']))) return null;
  const ops = doc.getIn([...OPS]);
  if (ops !== undefined && !isMap(ops)) return null;
  const has = (k: string) => doc.hasIn([...OPS, k]);
  const set = (k: string, v: unknown) => doc.setIn([...OPS, k], doc.createNode(v));
  const apps = (): string[] => {
    const seq = doc.getIn([...OPS, 'pausedApps']);
    if (seq === undefined) return [];
    if (!isSeq(seq)) return [];
    return seq.items.map((n) => String((n as { value?: unknown }).value ?? n));
  };
  if (edit.kind === 'stop' && edit.scope.kind === 'factory') {
    if (doc.getIn([...OPS, 'paused']) === true) return text;
    set('paused', true);
    set('pauseReason', edit.reason);
  } else if (edit.kind === 'stop' && edit.scope.kind === 'app') {
    const app = edit.scope.app;
    if (apps().includes(app)) return text;
    const seq = doc.getIn([...OPS, 'pausedApps']);
    if (isSeq(seq)) seq.add(doc.createNode(app));
    else set('pausedApps', [app]);
  } else if (edit.scope.kind === 'factory') {
    if (doc.getIn([...OPS, 'paused']) !== true && apps().length === 0) return text;
    if (has('paused')) set('paused', false);
    if (has('pauseReason')) set('pauseReason', '');
    if (has('pausedApps')) set('pausedApps', []);
  } else {
    const app = edit.scope.app;
    if (!apps().includes(app)) return text;
    set(
      'pausedApps',
      apps().filter((a) => a !== app),
    );
  }
  const out = doc.toString({ lineWidth: 0, flowCollectionPadding: false, indent: indentOf(text) });
  return keepUntouchedLines(text, out, doc.toJS() as unknown);
}

/** The column of `x-asf`'s first key (the file's own indentation step; 2 when unknown). */
function indentOf(text: string): number {
  const doc = parseDocument(text, { schema: 'core' });
  const xa = doc.getIn(['x-asf']);
  const first = isMap(xa) ? (xa.items[0]?.key as { range?: [number, number, number] } | undefined) : undefined;
  if (!first?.range) return 2;
  const off = first.range[0];
  const col = off - (text.lastIndexOf('\n', off - 1) + 1);
  return col >= 1 && col <= 8 ? col : 2;
}

/** The line just after `x-asf`'s value (where a new `operations` block goes). */
function afterXAsf(doc: Document, t: string): number | null {
  const xa = doc.getIn(['x-asf']) as { range?: [number, number, number] } | undefined;
  if (!isMap(xa) || !xa.range) return null;
  const end = xa.range[1];
  return lineAt(t, Math.max(0, end - 1)) + 1;
}

/**
 * Splices the operations block of `out` (the whole file as the yaml library prints it) into `text`
 * in place of `text`'s own block, so no other line changes; then checks the result reads as `want`.
 * A file with CRLF line endings keeps them in the new block too.
 */
function keepUntouchedLines(text: string, out: string, want: unknown): string {
  const before = parseDocument(text, { schema: 'core', uniqueKeys: true });
  const after = parseDocument(out, { schema: 'core', uniqueKeys: true });
  const was = opsLines(before, text);
  const now = opsLines(after, out);
  if (now === null || now === 'mixed' || was === 'mixed') throw new OperationsEditRefused();
  const orig = linesOf(text);
  const printed = linesOf(out);
  const crlf = /\r\n/.test(text);
  const block = printed.slice(now.first, now.end).map((l) => {
    const b = bare(l);
    return `${b}${crlf ? '\r\n' : '\n'}`;
  });
  let head: string[];
  let rest: string[];
  if (was !== null) {
    head = orig.slice(0, was.first);
    rest = orig.slice(was.end);
  } else {
    // A new block goes after `x-asf`'s last line (the yaml library appends it there too).
    const at = afterXAsf(before, text);
    if (at === null) throw new OperationsEditRefused();
    head = orig.slice(0, at);
    rest = orig.slice(at);
  }
  // The line before the block must end in a newline for the block to start a line.
  const prev = head[head.length - 1];
  if (prev !== undefined && !prev.endsWith('\n')) head[head.length - 1] = `${prev}${crlf ? '\r\n' : '\n'}`;
  // The last line of the file keeps whether it had a final newline.
  if (rest.length === 0 && block.length > 0 && !/\n$/.test(text)) {
    block[block.length - 1] = bare(block[block.length - 1] as string);
  }
  const result = [...head, ...block, ...rest].join('');
  let reread: unknown;
  try {
    reread = parse(result, { schema: 'core', uniqueKeys: true });
  } catch {
    throw new OperationsEditRefused();
  }
  if (!isDeepStrictEqual(reread, want)) throw new OperationsEditRefused();
  return result;
}

/** Whether `a` and `b` differ only in the lines of the operations block (each file's own). */
export function onlyOperationsLinesChanged(a: string, b: string): boolean {
  try {
    const da = parseDocument(a, { schema: 'core', uniqueKeys: true });
    const db = parseDocument(b, { schema: 'core', uniqueKeys: true });
    const la = opsLines(da, a);
    const lb = opsLines(db, b);
    if (la === 'mixed' || lb === 'mixed' || lb === null) return false;
    const A = linesOf(a);
    const B = linesOf(b);
    const aHead = la === null ? A.slice(0, lb.first) : A.slice(0, la.first);
    const aRest = la === null ? A.slice(lb.first) : A.slice(la.end);
    const bHead = B.slice(0, lb.first);
    const bRest = B.slice(lb.end);
    const eq = (x: string[], y: string[]) => x.length === y.length && x.every((l, i) => bare(l) === bare(y[i] ?? ''));
    return eq(aHead, bHead) && eq(aRest, bRest);
  } catch {
    return false;
  }
}

/**
 * True when `after` differs from `before` only in the editable operations keys (§7.6: the writer
 * refuses any diff outside the edit's declared paths).
 */
export function onlyOperationsChanged(before: string, after: string): boolean {
  const strip = (t: string): unknown => {
    const v = parse(t, { schema: 'core' }) as Record<string, unknown>;
    const xa = { ...(v['x-asf'] as Record<string, unknown>) };
    const ops = { ...((xa.operations ?? {}) as Record<string, unknown>) };
    for (const k of EDITABLE) delete ops[k];
    xa.operations = ops;
    return { ...v, 'x-asf': xa };
  };
  try {
    return isDeepStrictEqual(strip(before), strip(after));
  } catch {
    return false;
  }
}

function scopeSlug(scope: StopScope): string {
  return scope.kind === 'factory' ? 'factory' : `app-${scope.app}`;
}

/** How many other names a branch taken by something else is tried under (`-r1` to `-r5`). */
const BRANCH_RETRIES = 5;

/**
 * The branches `openOperationsPr` names for `kind` and `scope` (any head commit, any retry suffix).
 * Exact for each scope: app `shop`'s pattern never matches app `shop-x`'s branches.
 */
export function operationsBranchPattern(kind: OperationsEdit['kind'], scope: StopScope): RegExp {
  const slug = scopeSlug(scope).replace(/[^a-z0-9-]/g, '');
  return new RegExp(`^factory/operations-${kind}-${slug}-[0-9a-f]{12}(-r[1-${BRANCH_RETRIES}])?$`);
}

function titleOf(edit: OperationsEdit): string {
  const what = edit.kind === 'stop' ? 'emergency stop' : 'resume';
  return edit.scope.kind === 'factory'
    ? `Factory operations: ${what}${edit.kind === 'resume' ? ' (factory and every app)' : ''}`
    : `Factory operations: ${what} of app ${edit.scope.app}`;
}

function bodyOf(edit: OperationsEdit): string {
  const lines =
    edit.kind === 'stop'
      ? [
          'An emergency stop is in force (`factory pause` or `factory kill`). It stopped new runs at once.',
          '',
          `This pull request writes the stop into code: ${
            edit.scope.kind === 'factory'
              ? '`x-asf.operations.paused: true`'
              : `\`${edit.scope.app}\` in \`x-asf.operations.pausedApps\``
          }.`,
          'Once it is merged and applied, the code holds the stop and the emergency flag is dropped.',
          'Merging it with the stop removed leaves the emergency stop in force.',
        ]
      : [
          'The emergency stop was lifted (`factory resume`), but the applied code still holds a stop.',
          '',
          `This pull request clears it: ${
            edit.scope.kind === 'factory'
              ? '`x-asf.operations.paused` and every `pausedApps` entry'
              : `\`${edit.scope.app}\` from \`x-asf.operations.pausedApps\``
          }.`,
          'Runs start again only once it is merged and applied.',
        ];
  return [...lines, '', 'Opened by the factory service. The service never merges a change to `.factory/`.'].join('\n');
}

/**
 * Opens (or finds again) the pull request for `edit` at the control repo's protected head. Throws on
 * a forge failure (the caller retries with backoff); never writes the default branch.
 */
export async function openOperationsPr(deps: OperationsPrDeps, edit: OperationsEdit): Promise<OperationsPrResult> {
  const tree = await deps.forge.readProtectedTree(deps.controlRepo, OFS_TREE_PREFIX);
  const files = new Map(tree.entries.map((e) => [e.path, new Uint8Array(e.bytes)]));
  const before = files.get(FACTORY_YAML);
  if (!before || treeFormatOf(before) !== 'ofs') return { kind: 'refused', why: 'not-ofs' };
  const text = Buffer.from(before).toString('utf8');
  let after: string | null;
  try {
    after = editOperations(text, edit);
  } catch (e) {
    if (e instanceof OperationsEditRefused) return { kind: 'refused', why: 'outside-operations' };
    throw e;
  }
  if (after === null) return { kind: 'refused', why: 'not-ofs' };
  if (after === text) return { kind: 'unchanged' };
  if (!onlyOperationsChanged(text, after) || !onlyOperationsLinesChanged(text, after)) {
    return { kind: 'refused', why: 'outside-operations' };
  }
  files.set(FACTORY_YAML, new Uint8Array(Buffer.from(after, 'utf8')));
  const loaded = loadFactory({ files, commit: tree.commit, controlRepo: deps.controlRepo });
  if (!loaded.ok) return { kind: 'refused', why: 'invalid' };

  const base = `factory/operations-${edit.kind}-${scopeSlug(edit.scope)}-${tree.commit.slice(0, 12)}`;
  const branches = new Map((await deps.forge.listBranches(deps.controlRepo)).map((b) => [b.name, b.sha]));
  const { gitDir: mirror } = await deps.forge.mirror(deps.controlRepo);
  const scratch = await createScratch(mirror, deps.scratchRoot);
  let branch: string | null = null;
  try {
    const commit = await commitFiles(scratch.gitDir, {
      parent: tree.commit,
      files: { [`${OFS_TREE_PREFIX}${FACTORY_YAML}`]: after },
      message: `${titleOf(edit)}\n\nWritten by the factory service (plan-ofs §7.4).`,
    });
    const want = await treeOf(scratch.gitDir, commit);
    // Review of #208: a branch of the name is adopted only when its tip is this very edit (parent:
    // the head; tree: the head's with the edit). One that holds anything else (a person's, or a
    // planted one) is never opened as a stop or resume: the next name is tried instead.
    for (let i = 0; i <= BRANCH_RETRIES && branch === null; i++) {
      const name = i === 0 ? base : `${base}-r${i}`;
      const tip = branches.get(name);
      if (tip === undefined) {
        await deps.forge.push(deps.controlRepo, scratch.gitDir, commit, name, null);
        branch = name;
      } else if (await isTheEdit(deps, tip, tree.commit, want)) {
        branch = name;
      }
    }
  } finally {
    await scratch.cleanup();
  }
  if (branch === null) return { kind: 'refused', why: 'branch-taken' };
  const pr = await deps.forge.openOrUpdatePR(deps.controlRepo, { branch, title: titleOf(edit), body: bodyOf(edit) });
  return { kind: 'opened', number: pr.number, branch };
}

async function treeOf(gitDir: string, commit: string): Promise<string> {
  return (await git(['rev-parse', '--verify', `${commit}^{tree}`], { gitDir })).stdout.trim();
}

/** Whether commit `tip` has exactly one parent, `parent`, and the tree `tree`. */
async function isTheEdit(deps: OperationsPrDeps, tip: string, parent: string, tree: string): Promise<boolean> {
  try {
    const { gitDir } = await deps.forge.mirrorCommit(deps.controlRepo, tip);
    const parents = (await git(['rev-list', '--parents', '-n', '1', tip], { gitDir })).stdout.trim().split(' ');
    if (parents.length !== 2 || parents[1] !== parent) return false;
    return (await treeOf(gitDir, tip)) === tree;
  } catch {
    return false;
  }
}

/** A bare scratch repo borrowing the mirror's objects, as onboarding's control publisher does. */
async function createScratch(mirror: string, root?: string): Promise<{ gitDir: string; cleanup: () => Promise<void> }> {
  const format = (await git(['rev-parse', '--show-object-format'], { gitDir: mirror })).stdout.trim();
  const dir = await mkdtemp(join(root ?? tmpdir(), 'asf-operations-'));
  const gitDir = join(dir, 'scratch.git');
  try {
    await git(['init', '-q', '--bare', '--template=', `--object-format=${format}`, gitDir]);
    await writeFile(join(gitDir, 'objects', 'info', 'alternates'), `${resolve(mirror, 'objects')}\n`, { mode: 0o600 });
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
  return { gitDir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}
