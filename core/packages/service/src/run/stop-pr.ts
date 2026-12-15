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
import { isMap, isSeq, parse, parseDocument } from 'yaml';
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
  | { kind: 'refused'; why: 'not-ofs' | 'invalid' | 'outside-operations' };

export interface OperationsPrDeps {
  forge: Pick<Forge, 'readProtectedTree' | 'mirror' | 'push' | 'openOrUpdatePR' | 'listBranches'>;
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
 * Applies `edit` to `factory.yaml`'s text. Null: not an OFS `factory.yaml` with an `x-asf` mapping.
 * Pure; the result equals `text` when the file already says what the edit writes.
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
  return doc.toString();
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
  const after = editOperations(text, edit);
  if (after === null) return { kind: 'refused', why: 'not-ofs' };
  if (after === text) return { kind: 'unchanged' };
  if (!onlyOperationsChanged(text, after)) return { kind: 'refused', why: 'outside-operations' };
  files.set(FACTORY_YAML, new Uint8Array(Buffer.from(after, 'utf8')));
  const loaded = loadFactory({ files, commit: tree.commit, controlRepo: deps.controlRepo });
  if (!loaded.ok) return { kind: 'refused', why: 'invalid' };

  const branch = `factory/operations-${edit.kind}-${scopeSlug(edit.scope)}-${tree.commit.slice(0, 12)}`;
  const exists = (await deps.forge.listBranches(deps.controlRepo)).some((b) => b.name === branch);
  if (!exists) {
    const { gitDir: mirror } = await deps.forge.mirror(deps.controlRepo);
    const scratch = await createScratch(mirror, deps.scratchRoot);
    try {
      const commit = await commitFiles(scratch.gitDir, {
        parent: tree.commit,
        files: { [`${OFS_TREE_PREFIX}${FACTORY_YAML}`]: after },
        message: `${titleOf(edit)}\n\nWritten by the factory service (plan-ofs §7.4).`,
      });
      await deps.forge.push(deps.controlRepo, scratch.gitDir, commit, branch, null);
    } finally {
      await scratch.cleanup();
    }
  }
  const pr = await deps.forge.openOrUpdatePR(deps.controlRepo, { branch, title: titleOf(edit), body: bodyOf(edit) });
  return { kind: 'opened', number: pr.number, branch };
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
