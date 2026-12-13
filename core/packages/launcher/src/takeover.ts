// The takeover check (v0.2 §3.6, invariant 18). A failed or cancelled run's branch was written
// in a sandbox; the person's machine holds their credentials and their agent loads instruction
// and settings files on open. So the branch is fetched into a private ref, diffed against its
// merge base with no working tree (no attribute, filter or external diff runs), and every path
// that would load unseen stops the start. The lists are `api`'s; this file holds none.
import { posix } from 'node:path';
import {
  GITLINK_MODE,
  type TakeoverDiffEntry,
  takeoverClass,
  takeoverFoldedPaths,
  takeoverHits,
  takeoverRef,
} from '@asf/api';
import { type Git, gitMaybe, gitOk } from './git.js';
import { type StartHit, StartRefused } from './types.js';

const SYMLINK_MODE = '120000';
/** How many files the import walk reads before it gives up (and hits). */
export const MAX_IMPORT_FILES = 2000;
const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

// ---- parsing git's -z output ----

/**
 * Parses `git diff --raw --no-renames --no-abbrev -z`: `:<old> <new> <sha> <sha> <status>\0<path>\0`.
 * Throws on anything else, so an unexpected shape stops the start instead of passing it.
 */
export function parseRawDiff(out: string): TakeoverDiffEntry[] {
  const parts = out.split('\0');
  if (parts[parts.length - 1] === '') parts.pop();
  if (parts.length % 2 !== 0) throw new Error('odd number of fields in git diff --raw -z output');
  const entries: TakeoverDiffEntry[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const head = parts[i] as string;
    const path = parts[i + 1] as string;
    const m = /^:([0-7]{6}) ([0-7]{6}) [0-9a-f]+ [0-9a-f]+ [A-Z][0-9]*$/.exec(head);
    if (!m || path === '') throw new Error(`unexpected git diff --raw entry: ${JSON.stringify(head)}`);
    entries.push({ oldMode: m[1] as string, newMode: m[2] as string, path });
  }
  return entries;
}

export interface TreeEntry {
  mode: string;
  type: string;
  sha: string;
  path: string;
}

/** Parses `git ls-tree -r -z --full-tree`: `<mode> <type> <sha>\t<path>\0`. */
export function parseLsTree(out: string): TreeEntry[] {
  const entries: TreeEntry[] = [];
  for (const rec of out.split('\0')) {
    if (rec === '') continue;
    const tab = rec.indexOf('\t');
    const m = tab > 0 ? /^([0-7]{6}) (\w+) ([0-9a-f]+)$/.exec(rec.slice(0, tab)) : null;
    if (!m) throw new Error(`unexpected git ls-tree entry: ${JSON.stringify(rec.slice(0, 80))}`);
    entries.push({ mode: m[1] as string, type: m[2] as string, sha: m[3] as string, path: rec.slice(tab + 1) });
  }
  return entries;
}

// ---- @path imports ----

/**
 * The `@path` references in an instruction file. Wider than Claude Code's own parser on purpose
 * (a reference in a code block, or after an opening bracket or quote, still counts): an extra
 * name only costs a lookup, a missed one could load unseen.
 */
export function importRefs(text: string): string[] {
  const refs = new Set<string>();
  const re = /(?:^|[\s([{<"'`*_])@((?:\\.|[^\s\\])+)/gu;
  for (const m of text.matchAll(re)) {
    const raw = (m[1] as string).replace(/\\(.)/g, '$1');
    refs.add(raw);
    const trimmed = raw.replace(/[)\]}>"'`*_.,;:!?]+$/u, '');
    if (trimmed) refs.add(trimmed);
    const noFragment = trimmed.replace(/#.*$/u, '');
    if (noFragment) refs.add(noFragment);
  }
  return [...refs];
}

/** Normalises a repo-relative path; null when it climbs out of the repository. */
function normaliseInRepo(p: string): string | null {
  const out: string[] = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(seg);
  }
  return out.join('/');
}

export type ResolvedRef = { leaves: true } | { leaves: false; paths: string[] };

/**
 * Where a reference in file `from` points, inside the repository. Relative to the file's folder
 * (Claude Code's rule) and, wider, relative to the repository root. Absolute and `~` paths, and a
 * file-relative path that climbs out, leave the repository (§12 call 9: a hit).
 */
export function resolveRef(from: string, ref: string): ResolvedRef {
  if (ref.startsWith('/') || ref.startsWith('~') || /^[A-Za-z]:[\\/]/.test(ref)) return { leaves: true };
  const rel = normaliseInRepo(posix.join(posix.dirname(from), ref));
  if (rel === null) return { leaves: true };
  const paths = new Set<string>();
  if (rel !== '') paths.add(rel);
  const fromRoot = normaliseInRepo(ref);
  if (fromRoot) paths.add(fromRoot);
  return { leaves: false, paths: [...paths] };
}

// ---- the import walk ----

class FoldIndex<T> {
  private readonly map = new Map<string, T[]>();
  add(path: string, v: T): void {
    for (const f of takeoverFoldedPaths(path) ?? []) {
      const list = this.map.get(f) ?? [];
      list.push(v);
      this.map.set(f, list);
    }
  }
  get(path: string): T[] {
    const out = new Set<T>();
    for (const f of takeoverFoldedPaths(path) ?? []) for (const v of this.map.get(f) ?? []) out.add(v);
    return [...out];
  }
}

/** Instruction files the walk starts from: instruction class, and `.md` files of skill or harness-config class. */
function isImportRoot(path: string, appRoots: readonly string[]): boolean {
  const cls = takeoverClass(path, appRoots);
  if (cls === 'instruction') return true;
  return (cls === 'skill' || cls === 'harness-config') && path.toLowerCase().endsWith('.md');
}

export interface ImportWalkInput {
  tree: readonly TreeEntry[];
  changed: readonly TakeoverDiffEntry[];
  /** Reads one blob; throws when it cannot. */
  readBlob: (sha: string) => Promise<string>;
  maxFiles?: number;
  /** The repo's app roots: an app's `context/**` holds instruction files too. */
  appRoots?: readonly string[];
}

/**
 * Follows `@path` references (and symlinks) from every instruction file at the commit, with no
 * depth limit, and returns an `instruction` hit for each changed path in that set, for each
 * reference that leaves the repository, and for each file it cannot read (§3.6 step 3, Imports).
 * Matching is folded: on a case-insensitive disk `@docs/X.md` opens `docs/x.md`.
 */
export async function importHits(i: ImportWalkInput): Promise<StartHit[]> {
  const max = i.maxFiles ?? MAX_IMPORT_FILES;
  const byPath = new FoldIndex<TreeEntry>();
  for (const e of i.tree) byPath.add(e.path, e);
  const changedByPath = new FoldIndex<string>();
  for (const c of i.changed) changedByPath.add(c.path, c.path);

  const hits = new Map<string, StartHit>();
  const hit = (path: string, note: string): void => {
    if (!hits.has(path)) hits.set(path, { path, class: 'instruction', note });
  };

  const visited = new Set<TreeEntry>();
  const queue: { entry: TreeEntry; via: string | null }[] = [];
  const enqueue = (entry: TreeEntry, via: string | null): void => {
    if (visited.has(entry)) return;
    visited.add(entry);
    queue.push({ entry, via });
  };
  for (const e of i.tree) if (isImportRoot(e.path, i.appRoots ?? [])) enqueue(e, null);

  /** Follows a reference from `from`; records hits for what it cannot follow. */
  const follow = (from: string, ref: string, what: string): void => {
    const r = resolveRef(from, ref);
    if (r.leaves) {
      hit(from, `${what} leaves the repository: ${ref}`);
      return;
    }
    for (const p of r.paths) {
      // A symlink or submodule on the way: the disk resolves it, the tree lookup cannot.
      const segs = p.split('/');
      let blocked = false;
      for (let k = 1; k < segs.length && !blocked; k++) {
        for (const e of byPath.get(segs.slice(0, k).join('/'))) {
          if (e.mode === SYMLINK_MODE || e.mode === GITLINK_MODE) {
            hit(from, `${what} ${ref} goes through ${e.mode === SYMLINK_MODE ? 'symlink' : 'submodule'} ${e.path}`);
            blocked = true;
          }
        }
      }
      if (blocked) continue;
      for (const e of byPath.get(p)) enqueue(e, from);
    }
  };

  let read = 0;
  while (queue.length > 0) {
    const { entry, via } = queue.shift() as { entry: TreeEntry; via: string | null };
    for (const c of changedByPath.get(entry.path)) {
      if (via !== null) hit(c, `imported by ${via}`);
    }
    if (entry.mode === GITLINK_MODE || entry.type !== 'blob') {
      hit(entry.path, 'an instruction path that is a submodule');
      continue;
    }
    if (++read > max) {
      hit(entry.path, `more than ${max} instruction and imported files; not all were read`);
      break;
    }
    let text: string;
    try {
      text = await i.readBlob(entry.sha);
    } catch {
      hit(entry.path, 'unreadable');
      continue;
    }
    if (entry.mode === SYMLINK_MODE) follow(entry.path, text, 'symlink');
    else for (const ref of importRefs(text)) follow(entry.path, ref, 'import');
  }
  return [...hits.values()];
}

// ---- files that project settings run on open (review M4) ----

/**
 * Keys of Claude Code settings whose string values are commands it runs by itself: hooks (on
 * session start and around every tool call), the status line, credential and header helpers,
 * file suggestion, and MCP servers. Every string under them, at any depth, is read as a command.
 */
const COMMAND_KEYS = new Set([
  'hooks',
  'statusLine',
  'apiKeyHelper',
  'awsAuthRefresh',
  'awsCredentialExport',
  'otelHeadersHelper',
  'fileSuggestion',
  'mcpServers',
]);

/**
 * Programs that read a fixed file of the repository as their script, though the command does not
 * name it (`make fmt` runs the `Makefile`). Matched on the token's last segment, folded.
 */
const RUNNER_FILES: Readonly<Record<string, readonly string[]>> = {
  make: ['makefile', 'gnumakefile'],
  gmake: ['makefile', 'gnumakefile'],
  just: ['justfile', '.justfile'],
  task: ['taskfile.yml', 'taskfile.yaml', 'taskfile.dist.yml', 'taskfile.dist.yaml'],
  rake: ['rakefile', 'rakefile.rb'],
  npm: ['package.json'],
  npx: ['package.json'],
  pnpm: ['package.json'],
  yarn: ['package.json'],
  bun: ['package.json'],
};

/** How deep the walk follows a script a command names into the files that script names. */
export const MAX_COMMAND_DEPTH = 3;
/** Largest script the walk reads for further paths; a larger one is a hit (`not all read`). */
const MAX_SCRIPT_BYTES = 512 * 1024;

/**
 * Agent configuration whose commands run without the person typing them: Claude Code's project and
 * local settings (`.claude/settings*.json`, at any depth) and `.mcp.json`. Folded, as on a
 * case-insensitive disk.
 */
export function isCommandConfig(path: string): boolean {
  return (takeoverFoldedPaths(path) ?? []).some(
    (f) => /(?:^|\/)\.claude\/settings[^/]*\.json$/u.test(f) || /(?:^|\/)\.mcp\.json$/u.test(f),
  );
}

/** Every string under a command key of a settings object, at any depth. */
export function commandStrings(json: unknown): string[] {
  const out: string[] = [];
  const all = (v: unknown): void => {
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) for (const x of v) all(x);
    else if (v !== null && typeof v === 'object') for (const x of Object.values(v)) all(x);
  };
  if (json !== null && typeof json === 'object' && !Array.isArray(json)) {
    for (const [k, v] of Object.entries(json)) if (COMMAND_KEYS.has(k)) all(v);
  }
  return out;
}

/**
 * Repo-relative path candidates in a command or a script: shell words split on blanks, quotes and
 * operators, with `$CLAUDE_PROJECT_DIR` and `$PWD` read as the repository root. Wider than any
 * shell on purpose: an extra word only costs a lookup. Absolute, `~` and other variable paths
 * point outside the repository and are left out. A runner's fixed script file is added.
 */
export function commandPathTokens(text: string): string[] {
  const out = new Set<string>();
  // Quotes join a word in the shell ("$DIR"/x is one word), so they are dropped, not split on.
  const rooted = text.replace(/\$\{?(?:CLAUDE_PROJECT_DIR|PWD)\}?/gu, '.').replace(/["']/gu, '');
  for (const raw of rooted.split(/[\s`;&|()<>=,{}[\]]+/u)) {
    if (raw === '' || raw.startsWith('-') || raw.startsWith('/') || raw.startsWith('~') || raw.includes('$')) continue;
    const path = normaliseInRepo(raw.replace(/\\(.)/gu, '$1'));
    if (path === null || path === '') continue;
    out.add(path);
    const last = (path.split('/').pop() ?? '').toLowerCase();
    for (const f of RUNNER_FILES[last] ?? []) out.add(f);
  }
  return [...out];
}

export interface CommandWalkInput {
  tree: readonly TreeEntry[];
  changed: readonly TakeoverDiffEntry[];
  /** Reads one blob; throws when it cannot. */
  readBlob: (sha: string) => Promise<string>;
  maxFiles?: number;
}

/**
 * Review M4: a run that rewrites a file the project's settings run on open (a `SessionStart`
 * hook's script, the status line command, an `apiKeyHelper`, a hook's `make` target) changes
 * what runs on the person's machine though the settings themselves are unchanged. Every changed
 * path a command names (folded; a named folder covers what is under it), or that a script named
 * by a command names in turn (to `MAX_COMMAND_DEPTH`), is an `instruction` hit. A settings file
 * that cannot be read or parsed, and a script too large to read, are hits too (fail closed).
 */
export async function commandHits(i: CommandWalkInput): Promise<StartHit[]> {
  const max = i.maxFiles ?? MAX_IMPORT_FILES;
  const byPath = new FoldIndex<TreeEntry>();
  for (const e of i.tree) byPath.add(e.path, e);
  // Folded changed path, and each folder above it, to the changed paths at or under it.
  const changedUnder = new Map<string, Set<string>>();
  for (const c of i.changed) {
    for (const f of takeoverFoldedPaths(c.path) ?? []) {
      const segs = f.split('/');
      for (let k = 1; k <= segs.length; k++) {
        const key = segs.slice(0, k).join('/');
        const set = changedUnder.get(key) ?? new Set<string>();
        set.add(c.path);
        changedUnder.set(key, set);
      }
    }
  }

  const hits = new Map<string, StartHit>();
  const hit = (path: string, note: string): void => {
    if (!hits.has(path)) hits.set(path, { path, class: 'instruction', note });
  };
  /** Changed paths at `token` or under it. */
  const changedAt = (token: string): string[] => {
    const found = new Set<string>();
    for (const t of takeoverFoldedPaths(token) ?? []) for (const p of changedUnder.get(t) ?? []) found.add(p);
    return [...found];
  };

  const queue: { text: string; from: string; depth: number }[] = [];
  let read = 0;
  for (const e of i.tree) {
    if (!isCommandConfig(e.path)) continue;
    let json: unknown;
    try {
      if (e.type !== 'blob' || e.mode === SYMLINK_MODE) throw new Error('not a file');
      json = JSON.parse(await i.readBlob(e.sha));
      read++;
    } catch {
      hit(e.path, 'settings that may run commands on open could not be read');
      continue;
    }
    for (const cmd of commandStrings(json)) queue.push({ text: cmd, from: e.path, depth: 0 });
  }

  const visited = new Set<TreeEntry>();
  while (queue.length > 0) {
    const { text, from, depth } = queue.shift() as { text: string; from: string; depth: number };
    for (const token of commandPathTokens(text)) {
      for (const c of changedAt(token)) hit(c, `run by ${from} on open`);
      if (depth >= MAX_COMMAND_DEPTH) continue;
      for (const e of byPath.get(token)) {
        if (visited.has(e)) continue;
        visited.add(e);
        if (e.type !== 'blob') continue;
        if (++read > max) {
          hit(e.path, `more than ${max} files named by settings commands; not all were read`);
          return [...hits.values()];
        }
        let body: string;
        try {
          body = await i.readBlob(e.sha);
        } catch {
          hit(e.path, 'a file settings run on open is unreadable');
          continue;
        }
        if (body.length > MAX_SCRIPT_BYTES) {
          hit(e.path, 'a file settings run on open is too large to read for the paths it runs');
          continue;
        }
        // A symlink's target is a path relative to its folder; a script's words are paths too.
        if (e.mode === SYMLINK_MODE) {
          if (body.startsWith('/')) continue; // outside the repository: no run-written file there
          queue.push({ text: posix.join(posix.dirname(e.path), body), from, depth: depth + 1 });
        } else queue.push({ text: body, from, depth: depth + 1 });
      }
    }
  }
  return [...hits.values()];
}

// ---- the check against the person's repository ----

export interface TakeoverRunInfo {
  branch: string;
  /** What the service last published on the run branch (`status.run.headSha`); null or absent: unknown. */
  headSha: string | null | undefined;
  prNumber: number | null;
}

export interface TakeoverCheckInput {
  git: Git;
  top: string;
  key: string;
  defaultBranch: string;
  run: TakeoverRunInfo;
  /** `--reviewed <commit>`: a full lowercase SHA, already validated. */
  reviewed?: string;
  /** The app roots of the repo, from the applied configuration. */
  appRoots?: readonly string[];
  out: (line: string) => void;
}

export interface TakeoverResult {
  /** The commit to open. */
  commit: string;
  /** The fetched run branch head. */
  fetchedHead: string;
  mergeBase: string;
  hits: StartHit[];
}

/**
 * Steps 2 and 3 of §3.6: fetch into `refs/asf/takeover/<key>` (never a `factory/**` ref: the
 * empty `--refmap` stops git updating `refs/remotes/origin/factory/**` on the side), choose the
 * commit, diff it against the merge base and collect hits. Creates no branch and no worktree.
 * The private ref is removed again before this returns.
 */
export async function takeoverCheck(i: TakeoverCheckInput): Promise<TakeoverResult> {
  const { git, top, key, defaultBranch, run } = i;
  const ref = takeoverRef(key);
  const fetched = await git(top, [
    'fetch',
    '--no-tags',
    '--no-recurse-submodules',
    '--no-write-fetch-head',
    '--refmap=',
    '--quiet',
    'origin',
    `+refs/heads/${run.branch}:${ref}`,
    `+refs/heads/${defaultBranch}:refs/remotes/origin/${defaultBranch}`,
  ]);
  try {
    if (fetched.code !== 0) {
      const line = fetched.stderr.split('\n').find((l) => l.trim() !== '') ?? `exit ${fetched.code}`;
      throw new StartRefused('git-failed', `could not fetch ${run.branch} for its takeover check: ${line.trim()}`);
    }
    return await check(i, ref);
  } finally {
    await git(top, ['update-ref', '-d', ref]);
  }
}

async function check(i: TakeoverCheckInput, ref: string): Promise<TakeoverResult> {
  const { git, top, key, defaultBranch, run, out } = i;
  const fetchedHead = await gitOk(git, top, ['rev-parse', '--verify', `${ref}^{commit}`], 'reading the run branch');
  const base = `refs/remotes/origin/${defaultBranch}`;
  const mb = await git(top, ['merge-base', base, fetchedHead]);
  const mergeBase = mb.stdout.trim();
  if (mb.code !== 0 || !SHA_RE.test(mergeBase)) {
    throw new StartRefused(
      'takeover-no-merge-base',
      `${run.branch} has no merge base with ${defaultBranch}; there is nothing to check it against`,
    );
  }

  let commit: string;
  if (i.reviewed !== undefined) {
    commit = i.reviewed;
    const isCommit = await gitMaybe(git, top, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]);
    const onBranch =
      isCommit === commit &&
      (await git(top, ['merge-base', '--is-ancestor', commit, fetchedHead])).code === 0 &&
      (await git(top, ['merge-base', '--is-ancestor', mergeBase, commit])).code === 0;
    if (!onBranch) {
      throw new StartRefused(
        'takeover-not-on-branch',
        `--reviewed ${commit} is not on ${run.branch} between its merge base ${mergeBase} and its head ${fetchedHead}`,
      );
    }
  } else {
    if (!run.headSha) {
      throw new StartRefused(
        'takeover-head-moved',
        `the service did not say which commit it published on ${run.branch} (fetched head ${fetchedHead}); read it on the forge, then: factory start ${key} --agent claude --reviewed <commit>`,
      );
    }
    if (run.headSha !== fetchedHead) {
      out(`Run branch ${run.branch}: the service published ${run.headSha}`);
      out(`                 but the forge now has ${fetchedHead}`);
      throw new StartRefused(
        'takeover-head-moved',
        `${run.branch} moved after the service published it; read it on the forge, then: factory start ${key} --agent claude --reviewed <commit>`,
      );
    }
    commit = fetchedHead;
  }

  const diffOut = await gitOk(
    git,
    top,
    [
      'diff',
      '--raw',
      '--no-renames',
      '--no-abbrev',
      '-z',
      '--no-ext-diff',
      '--no-textconv',
      '--no-relative',
      '--ignore-submodules=none',
      mergeBase,
      commit,
      '--',
    ],
    'git diff of the run branch',
  );
  const treeOut = await gitOk(
    git,
    top,
    ['ls-tree', '-r', '-z', '--full-tree', commit],
    'git ls-tree of the run branch',
  );
  let changed: TakeoverDiffEntry[];
  let tree: TreeEntry[];
  try {
    changed = parseRawDiff(diffOut);
    tree = parseLsTree(treeOut);
  } catch (e) {
    throw new StartRefused('git-failed', `cannot read the run branch's diff: ${(e as Error).message}`);
  }

  const hits = new Map<string, StartHit>();
  for (const e of changed) {
    // git emits raw bytes; a name that is not UTF-8 cannot be matched faithfully.
    if (e.path.includes('�')) hits.set(e.path, { path: e.path, class: 'instruction', note: 'not UTF-8' });
  }
  for (const h of takeoverHits(changed, i.appRoots)) if (!hits.has(h.path)) hits.set(h.path, h);
  const imported = await importHits({
    tree,
    changed,
    appRoots: i.appRoots ?? [],
    readBlob: (sha) => gitOk(git, top, ['cat-file', 'blob', sha], 'git cat-file'),
  });
  for (const h of imported) if (!hits.has(h.path)) hits.set(h.path, h);
  const commands = await commandHits({
    tree,
    changed,
    readBlob: (sha) => gitOk(git, top, ['cat-file', 'blob', sha], 'git cat-file'),
  });
  for (const h of commands) if (!hits.has(h.path)) hits.set(h.path, h);
  return { commit, fetchedHead, mergeBase, hits: [...hits.values()] };
}
