// biome-ignore-all lint: a generated bundle; its source is linted where it lives.
// The code-health comparison step (plan-v0.5 3.4 step 2, invariant 44). Copy it to
// `.github/code-health/compare.mjs`. Node 22, Node built-ins only, no dependency.
// Generated from core/packages/code-health/src/ratchet/main.ts by
// packs/core/scripts/bundle-compare.mjs. Do not edit: regenerate it.
// source-sha256: eba2f762b96c86057fbf507fe5b9c4b213c4dcd6cc5176f0d4237c9adf97970c

import { execFile } from 'node:child_process';
import { appendFile, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

// core/packages/code-health/src/ratchet/biome.ts
/** Categories that mean the tool itself failed, not the code. */
const TOOL_ERROR_CATEGORY = /^(configuration|internalError|flags|args|io|vcs)(\/|$)/;
/** Rule keys must be plain: they are printed in the job summary. */
const RULE_KEY = /^[A-Za-z0-9_./:@-]{1,128}$/;
/**
 * The argv for one Biome run on `tree` (absolute; also the cwd). `configDir` is the merge base's
 * `.github/code-health/` copy, outside every tree; `--config-path` turns Biome's own config
 * discovery off. Biome resolves `vcs.root` from the config's folder, so the tree is passed as the
 * VCS root: its (overlaid) `.gitignore` and `.ignore` files are the ones read when `ignoreFiles`.
 * Without it (the counts compared, review F3) every file of the tree is linted: a worktree holds
 * tracked files only, so that is every tracked file, wherever an ignore file points.
 */
function biomeArgs(configDir, tree, ignoreFiles = false) {
  return [
    'lint',
    `--config-path=${configDir}`,
    `--vcs-root=${tree}`,
    ...(ignoreFiles ? [] : ['--vcs-use-ignore-file=false']),
    '--reporter=json',
    '--max-diagnostics=none',
    '--colors=off',
    '.',
  ];
}
function isRecord$2(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function nonNegInt$1(v) {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}
/**
 * Counts per diagnostic category: every lint rule, `parse` (a head that breaks a file's syntax
 * hides that file's warnings, so a parse error is counted like a rule), and any other code
 * category. Plus `summary/skipped`: files Biome skipped. A tool-level category is `tool-error`.
 */
function parseBiomeJson(stdout) {
  let raw;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return {
      ok: false,
      failure: 'tool-unparsable',
      detail: 'not JSON',
    };
  }
  if (!isRecord$2(raw) || !isRecord$2(raw.summary) || !Array.isArray(raw.diagnostics))
    return {
      ok: false,
      failure: 'tool-unparsable',
      detail: 'unexpected shape',
    };
  const s = raw.summary;
  if (![s.errors, s.warnings, s.infos, s.skipped, s.diagnosticsNotPrinted].every(nonNegInt$1))
    return {
      ok: false,
      failure: 'tool-unparsable',
      detail: 'unexpected summary',
    };
  if (s.diagnosticsNotPrinted !== 0)
    return {
      ok: false,
      failure: 'tool-unparsable',
      detail: 'diagnostics not printed',
    };
  const counts = new Map();
  for (const d of raw.diagnostics) {
    if (!isRecord$2(d) || typeof d.category !== 'string' || typeof d.severity !== 'string')
      return {
        ok: false,
        failure: 'tool-unparsable',
        detail: 'unexpected diagnostic',
      };
    if (TOOL_ERROR_CATEGORY.test(d.category))
      return {
        ok: false,
        failure: 'tool-error',
        detail: 'tool diagnostic',
      };
    const key = RULE_KEY.test(d.category) ? d.category : 'unnamed';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  if (raw.diagnostics.length !== s.errors + s.warnings + s.infos)
    return {
      ok: false,
      failure: 'tool-unparsable',
      detail: 'summary does not match diagnostics',
    };
  if (s.skipped > 0) counts.set('summary/skipped', s.skipped);
  return {
    ok: true,
    counts,
  };
}
/** The file types Biome handles; suppressions are counted in every tracked file of these. */
const BIOME_EXTENSIONS = [
  'js',
  'jsx',
  'mjs',
  'cjs',
  'ts',
  'tsx',
  'mts',
  'cts',
  'json',
  'jsonc',
  'css',
  'graphql',
  'gql',
  'html',
  'vue',
  'svelte',
  'astro',
  'grit',
];
function isBiomeFile(path) {
  const dot = path.lastIndexOf('.');
  if (dot < 0 || dot < path.lastIndexOf('/')) return false;
  return BIOME_EXTENSIONS.includes(path.slice(dot + 1).toLowerCase());
}
/**
 * `biome-ignore`, `biome-ignore-all` and `biome-ignore-start`, each with its category
 * (`lint/suspicious/noExplicitAny`, `lint`, `format`, with an optional `(value)`). `-end` closes a
 * range and is not counted. Matched anywhere in the text, comment or not: both sides are read the
 * same way, and a suppression Biome honours always matches.
 */
const SUPPRESSION = /biome-ignore(-all|-start|-end)?(?:[ \t]+([^\s:(]+)(?:\([^)\n]*\))?)?/g;
/** Counts per suppressed category, keyed `suppression/<category>` (per rule, so swaps are seen). */
function countSuppressions(texts) {
  const counts = new Map();
  for (const text of texts)
    for (const m of text.matchAll(SUPPRESSION)) {
      if (m[1] === '-end') continue;
      const key = `suppression/${m[2] && RULE_KEY.test(m[2]) ? m[2] : 'unnamed'}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  return counts;
}
/** `biome --version` prints `Version: 2.6.9`. */
function biomeVersionMatches(stdout, pinned) {
  return stdout.trim() === `Version: ${pinned}`;
}
// core/packages/code-health/src/ratchet/compare.ts
function count(c, rule) {
  return c.get(rule) ?? 0;
}
function validCounts(c) {
  for (const v of c.values()) if (!Number.isSafeInteger(v) || v < 0) return false;
  return true;
}
function outcomeFailure(tool, side, o) {
  if (!o.ok)
    return {
      code: o.failure,
      tool,
      side,
      detail: o.detail,
    };
  if (!validCounts(o.counts))
    return {
      code: 'tool-unparsable',
      tool,
      side,
      detail: 'invalid count',
    };
  return null;
}
function verdictOf(base, head, atBase) {
  if (head > base) return atBase ? 'up' : 'new';
  return head < base ? 'down' : 'equal';
}
function compareRatchet(i) {
  const failures = [...i.setup];
  const notes = [];
  const rows = [];
  if (i.mergeBase === null && !failures.some((f) => f.code === 'no-base')) failures.push({ code: 'no-base' });
  if (failures.length === 0 && i.tools.length === 0) failures.push({ code: 'no-tools' });
  for (const t of [...i.tools].sort((a, b) => a.tool.localeCompare(b.tool))) {
    const sink = t.reportOnly ? notes : failures;
    const broken = [
      outcomeFailure(t.tool, 'base', t.base),
      outcomeFailure(t.tool, 'head', t.head),
      t.headAsIs ? outcomeFailure(t.tool, 'head-as-is', t.headAsIs) : null,
      t.headIgnoring ? outcomeFailure(t.tool, 'head', t.headIgnoring) : null,
    ].filter((f) => f !== null);
    if (broken.length > 0) {
      sink.push(...broken);
      continue;
    }
    if (!t.base.ok || !t.head.ok) continue;
    const base = t.base.counts;
    const head = t.head.counts;
    const rules = [...new Set([...base.keys(), ...head.keys()])].sort();
    for (const rule of rules) {
      const b = count(base, rule);
      const h = count(head, rule);
      if (b === 0 && h === 0) continue;
      const verdict = verdictOf(b, h, base.has(rule) && b > 0);
      rows.push({
        tool: t.tool,
        rule,
        base: b,
        head: h,
        verdict,
        reportOnly: t.reportOnly,
      });
      if (verdict === 'up' || verdict === 'new')
        sink.push({
          code: verdict === 'up' ? 'rule-up' : 'rule-new',
          tool: t.tool,
          rule,
          detail: `${b} -> ${h}`,
        });
    }
    if (t.headAsIs?.ok) {
      const asIs = t.headAsIs.counts;
      const ignoring = t.headIgnoring?.ok ? t.headIgnoring.counts : head;
      const asIsRules = [...new Set([...ignoring.keys(), ...asIs.keys()])].sort();
      for (const rule of asIsRules) {
        const h = count(ignoring, rule);
        const a = count(asIs, rule);
        if (a < h)
          sink.push({
            code: 'head-files-hide',
            tool: t.tool,
            rule,
            side: 'head-as-is',
            detail: `${h} -> ${a}`,
          });
      }
    }
  }
  return {
    verdict: failures.length === 0 ? 'green' : 'red',
    mergeBase: i.mergeBase,
    head: i.head,
    rows,
    failures,
    notes,
  };
}
// core/packages/code-health/src/ratchet/config.ts
/** Where every limit lives: an always-human path. */
const CONFIG_DIR = '.github/code-health';
const CONFIG_FILE = 'ratchet.json';
/** Ring 0's adapters (plan-v0.5 3.4 step 2). */
const TOOL_IDS = ['biome', 'biome-suppressions', 'jscpd'];
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;
function isRecord$1(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function onlyKeys(o, keys) {
  return Object.keys(o).every((k) => keys.includes(k));
}
function parseRatchetConfig(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return {
      ok: false,
      detail: 'not JSON',
    };
  }
  if (!isRecord$1(raw) || !onlyKeys(raw, ['version', 'tools']))
    return {
      ok: false,
      detail: 'unknown key',
    };
  if (raw.version !== 1)
    return {
      ok: false,
      detail: 'version must be 1',
    };
  if (!Array.isArray(raw.tools))
    return {
      ok: false,
      detail: 'tools must be a list',
    };
  const tools = [];
  for (const t of raw.tools) {
    if (!isRecord$1(t) || !onlyKeys(t, ['id', 'reportOnly', 'version']))
      return {
        ok: false,
        detail: 'bad tool entry',
      };
    if (typeof t.id !== 'string' || !TOOL_IDS.includes(t.id))
      return {
        ok: false,
        detail: 'unknown tool',
      };
    if (tools.some((x) => x.id === t.id))
      return {
        ok: false,
        detail: 'duplicate tool',
      };
    if (t.reportOnly !== void 0 && typeof t.reportOnly !== 'boolean')
      return {
        ok: false,
        detail: 'reportOnly must be true or false',
      };
    if (t.version !== void 0 && (typeof t.version !== 'string' || !VERSION.test(t.version)))
      return {
        ok: false,
        detail: 'bad version',
      };
    tools.push({
      id: t.id,
      reportOnly: t.reportOnly === true,
      version: t.version ?? null,
    });
  }
  if (tools.length === 0)
    return {
      ok: false,
      detail: 'no tool',
    };
  return {
    ok: true,
    config: {
      version: 1,
      tools,
    },
  };
}
// core/packages/code-health/src/ratchet/proc.ts
const MAX_BUFFER = 536870912;
function runProc(file, args, o) {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      {
        cwd: o.cwd,
        env: o.env ?? process.env,
        timeout: o.timeoutMs ?? 0,
        killSignal: 'SIGKILL',
        maxBuffer: MAX_BUFFER,
        encoding: 'utf8',
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({
            code: 0,
            signal: null,
            timedOut: false,
            notFound: false,
            stdout,
            stderr,
          });
          return;
        }
        const e = err;
        const notFound = e.code === 'ENOENT' || e.code === 'EACCES';
        resolve({
          code: typeof e.code === 'number' ? e.code : null,
          signal: e.signal ?? null,
          timedOut: e.killed === true && (o.timeoutMs ?? 0) > 0,
          notFound,
          stdout: stdout ?? '',
          stderr: stderr ?? '',
        });
      },
    );
  });
}
// core/packages/code-health/src/ratchet/git.ts
const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
function gitEnv() {
  return {
    ...process.env,
    GIT_LITERAL_PATHSPECS: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
  };
}
function git(cwd, args) {
  return runProc('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], {
    cwd,
    env: gitEnv(),
  });
}
async function gitOk(cwd, args) {
  const r = await git(cwd, args);
  if (r.code !== 0) throw new Error(`git ${args[0]} failed (exit ${r.code ?? r.signal})`);
  return r.stdout;
}
/** The commit a ref names, or null. */
async function resolveCommit(repo, ref) {
  if (ref.startsWith('-')) return null;
  const r = await git(repo, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]);
  const sha = r.stdout.trim();
  return r.code === 0 && SHA.test(sha) ? sha : null;
}
/**
 * The merge base of the protected base and the head: the commit the change branched from, never
 * the base branch's tip. Null when there is none (unrelated histories, or a shallow clone that
 * lacks it): the ratchet is then red.
 */
async function mergeBase(repo, base, head) {
  const r = await git(repo, ['merge-base', '--end-of-options', base, head]);
  const sha = r.stdout.trim();
  return r.code === 0 && SHA.test(sha) ? sha : null;
}
/** `git ls-tree -r` of a commit: every blob, symlink and gitlink with its mode and object id. */
async function listTree(repo, commit) {
  const out = await gitOk(repo, ['ls-tree', '-r', '-z', '--full-tree', commit]);
  const tree = new Map();
  for (const rec of out.split('\0')) {
    if (rec === '') continue;
    const tab = rec.indexOf('	');
    const [mode, , oid] = rec.slice(0, tab).split(' ');
    if (tab < 0 || !mode || !oid) throw new Error('git ls-tree: unexpected output');
    tree.set(rec.slice(tab + 1), {
      mode,
      oid,
    });
  }
  return tree;
}
/** `git ls-files -s` of a worktree (its index after stripping and the overlay). */
async function listIndex(worktree) {
  const out = await gitOk(worktree, ['ls-files', '-s', '-z']);
  const tree = new Map();
  for (const rec of out.split('\0')) {
    if (rec === '') continue;
    const tab = rec.indexOf('	');
    const [mode, oid] = rec.slice(0, tab).split(' ');
    if (tab < 0 || !mode || !oid) throw new Error('git ls-files: unexpected output');
    tree.set(rec.slice(tab + 1), {
      mode,
      oid,
    });
  }
  return tree;
}
/**
 * Writes the merge base's regular files under `prefix` into `dest` (the tools' config, copied out
 * of every tree so no tree can shadow it). Symlinks and gitlinks are skipped. Returns the paths
 * written, relative to `prefix`.
 */
async function copyPrefix(repo, commit, tree, prefix, dest) {
  const written = [];
  for (const [path, e] of tree) {
    if (!path.startsWith(prefix) || (e.mode !== '100644' && e.mode !== '100755')) continue;
    const rel = path.slice(prefix.length);
    if (rel.split('/').some((s) => s === '' || s === '.' || s === '..')) continue;
    const r = await runProc('git', ['cat-file', 'blob', e.oid], {
      cwd: repo,
      env: gitEnv(),
    });
    if (r.code !== 0) throw new Error(`git cat-file failed for ${commit}`);
    const target = join(dest, rel);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, r.stdout, { mode: 384 });
    written.push(rel);
  }
  return written.sort();
}
async function addWorktree(repo, dir, commit) {
  await gitOk(repo, ['worktree', 'add', '--detach', '--quiet', dir, commit]);
}
async function removeWorktree(repo, dir) {
  await git(repo, ['worktree', 'remove', '--force', dir]);
}
async function pruneWorktrees(repo) {
  await git(repo, ['worktree', 'prune']);
}
/** Deletes paths from a worktree and its index. Listed paths only, so no parent is a symlink. */
async function removePaths(worktree, paths) {
  for (let i = 0; i < paths.length; i += 500)
    await gitOk(worktree, ['rm', '-r', '-q', '-f', '--ignore-unmatch', '--', ...paths.slice(i, i + 500)]);
}
/** Checks paths out of `commit` into a worktree. Git refuses to write beyond a symlink. */
async function checkoutPaths(worktree, commit, paths) {
  for (let i = 0; i < paths.length; i += 500)
    await gitOk(worktree, ['checkout', commit, '--', ...paths.slice(i, i + 500)]);
}
// core/packages/code-health/src/ratchet/jscpd.ts
const JSCPD_REPORT = 'jscpd-report.json';
const FORMAT = /^[a-z0-9_+#.-]{1,64}$/;
/**
 * Without `ignoreFiles` (the counts compared, review F3) `--no-gitignore` overrides the config's
 * `gitignore`, so tracked files under ignored paths count. The config's own `ignore` list (the
 * owner's, always-human, from the merge base) stays.
 */
function jscpdArgs(configFile, outDir, ignoreFiles = false) {
  return [
    '--config',
    configFile,
    '--reporters',
    'json',
    '--output',
    outDir,
    '--no-colors',
    ...(ignoreFiles ? [] : ['--no-gitignore']),
    '.',
  ];
}
function isRecord(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function nonNegInt(v) {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}
function parseJscpdReport(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return {
      ok: false,
      failure: 'tool-unparsable',
      detail: 'not JSON',
    };
  }
  if (!isRecord(raw) || !isRecord(raw.statistics) || !Array.isArray(raw.duplicates))
    return {
      ok: false,
      failure: 'tool-unparsable',
      detail: 'unexpected shape',
    };
  const { formats, total } = raw.statistics;
  if (!isRecord(formats) || !isRecord(total) || !nonNegInt(total.clones))
    return {
      ok: false,
      failure: 'tool-unparsable',
      detail: 'unexpected statistics',
    };
  const counts = new Map();
  let sum = 0;
  for (const [format, stats] of Object.entries(formats)) {
    if (!FORMAT.test(format) || !isRecord(stats) || !nonNegInt(stats.clones))
      return {
        ok: false,
        failure: 'tool-unparsable',
        detail: 'unexpected format entry',
      };
    sum += stats.clones;
    if (stats.clones > 0) counts.set(`clones/${format}`, stats.clones);
  }
  if (sum !== total.clones)
    return {
      ok: false,
      failure: 'tool-unparsable',
      detail: 'formats do not add up',
    };
  return {
    ok: true,
    counts,
  };
}
/** `jscpd --version` prints `jscpd 5.4.3`. */
function jscpdVersionMatches(stdout, pinned) {
  return stdout.trim() === `jscpd ${pinned}`;
}
// core/packages/code-health/src/ratchet/protect.ts
const STRIPPED_NAMES = ['biome.json', 'biome.jsonc', '.biome.json', '.biome.jsonc', '.jscpd.json'];
const PROTECTED_NAMES = [
  '.gitignore',
  '.ignore',
  '.gitattributes',
  '.eslintignore',
  '.prettierignore',
  '.jscpdignore',
  '.editorconfig',
  'package.json',
];
const SYMLINK = '120000';
const GITLINK = '160000';
function basename(path) {
  const i = path.lastIndexOf('/');
  return i < 0 ? path : path.slice(i + 1);
}
function isStripped(path) {
  return path.startsWith('.github/code-health/') || STRIPPED_NAMES.includes(basename(path));
}
function isProtected(path) {
  return !isStripped(path) && PROTECTED_NAMES.includes(basename(path));
}
/** Paths to delete from a tree before measuring it. */
function strippedPaths(tree) {
  return [...tree.entries()]
    .filter(([p, e]) => e.mode !== GITLINK && isStripped(p))
    .map(([p]) => p)
    .sort();
}
function ancestors(path) {
  const segs = path.split('/');
  const out = [];
  for (let i = 1; i < segs.length; i++) out.push(segs.slice(0, i).join('/'));
  return out;
}
/** How to give the head tree the merge base's protected files. Empty when the head changed none. */
function overlayPlan(base, head) {
  const restore = [];
  const remove = [];
  const unsafe = [];
  for (const [path, b] of base) {
    if (b.mode === GITLINK || !isProtected(path)) continue;
    const h = head.get(path);
    if (h && h.mode === b.mode && h.oid === b.oid) continue;
    if (ancestors(path).some((a) => head.has(a))) unsafe.push(path);
    else restore.push(path);
  }
  for (const [path, h] of head) {
    if (h.mode === GITLINK || !isProtected(path) || base.has(path)) continue;
    remove.push(path);
  }
  return {
    restore: restore.sort(),
    remove: remove.sort(),
    unsafe: unsafe.sort(),
  };
}
function overlayChanges(plan) {
  return plan.restore.length + plan.remove.length + plan.unsafe.length > 0;
}
/** True for a symlink entry: never read as a source file. */
function isSymlink(e) {
  return e.mode === SYMLINK;
}
// core/packages/code-health/src/ratchet/run.ts
const DEFAULT_TIMEOUT_MS = 6e5;
function failed(failure, detail) {
  return {
    ok: false,
    failure,
    detail,
  };
}
/** A run that produced no output to parse. */
function crashOutcome(r) {
  if (r.notFound) return failed('tool-missing', 'binary not found');
  if (r.timedOut) return failed('tool-timeout', 'timed out');
  if (r.signal) return failed('tool-crash', `signal ${r.signal}`);
  return failed('tool-crash', `exit code ${r.code}`);
}
async function exists(path) {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}
function versionCheck(bin, args, matches, cwd) {
  let pending = null;
  return (env) => {
    pending ??= runProc(bin, args, {
      cwd,
      env,
      timeoutMs: 6e4,
    }).then((r) => {
      if (r.code !== 0) return crashOutcome(r);
      return matches(r.stdout) ? null : failed('tool-version', 'not the pinned version');
    });
    return pending;
  };
}
function biomeAdapter(t, bin, cwd) {
  const check =
    bin && t.version ? versionCheck(bin, ['--version'], (o) => biomeVersionMatches(o, t.version ?? ''), cwd) : null;
  return {
    id: t.id,
    reportOnly: t.reportOnly,
    async run(ctx) {
      if (!bin) return failed('tool-missing', 'no binary given');
      if (!(await exists(join(ctx.configDir, 'biome.json'))) && !(await exists(join(ctx.configDir, 'biome.jsonc'))))
        return failed('tool-config-missing', 'no biome.json at the merge base');
      const v = check ? await check(ctx.env) : null;
      if (v) return v;
      const r = await runProc(bin, biomeArgs(ctx.configDir, ctx.tree, ctx.ignoreFiles), {
        cwd: ctx.tree,
        env: ctx.env,
        timeoutMs: ctx.timeoutMs,
      });
      if (r.code !== 0 && r.code !== 1) return crashOutcome(r);
      return parseBiomeJson(r.stdout);
    },
  };
}
function suppressionAdapter(t) {
  return {
    id: t.id,
    reportOnly: t.reportOnly,
    async run(ctx) {
      const index = await listIndex(ctx.tree);
      const texts = [];
      for (const [path, e] of index) {
        if (isSymlink(e) || (e.mode !== '100644' && e.mode !== '100755') || !isBiomeFile(path)) continue;
        try {
          texts.push(await readFile(join(ctx.tree, path), 'utf8'));
        } catch {
          return failed('tool-crash', 'unreadable file');
        }
      }
      return {
        ok: true,
        counts: countSuppressions(texts),
      };
    },
  };
}
function jscpdAdapter(t, bin, cwd) {
  const check =
    bin && t.version ? versionCheck(bin, ['--version'], (o) => jscpdVersionMatches(o, t.version ?? ''), cwd) : null;
  return {
    id: t.id,
    reportOnly: t.reportOnly,
    async run(ctx) {
      if (!bin) return failed('tool-missing', 'no binary given');
      const configFile = join(ctx.configDir, '.jscpd.json');
      if (!(await exists(configFile))) return failed('tool-config-missing', 'no .jscpd.json at the merge base');
      const v = check ? await check(ctx.env) : null;
      if (v) return v;
      const out = join(ctx.scratch, 'jscpd');
      await mkdir(out, { recursive: true });
      const r = await runProc(bin, jscpdArgs(configFile, out, ctx.ignoreFiles), {
        cwd: ctx.tree,
        env: ctx.env,
        timeoutMs: ctx.timeoutMs,
      });
      if (r.code !== 0 && r.code !== 1) return crashOutcome(r);
      let report;
      try {
        report = await readFile(join(out, JSCPD_REPORT), 'utf8');
      } catch {
        return failed('tool-unparsable', 'no report written');
      }
      return parseJscpdReport(report);
    },
  };
}
/** Ring 0's adapters for a config. */
function adaptersFor(config, bins, cwd) {
  return config.tools.map((t) => {
    if (t.id === 'biome') return biomeAdapter(t, bins.biome, cwd);
    if (t.id === 'jscpd') return jscpdAdapter(t, bins.jscpd, cwd);
    return suppressionAdapter(t);
  });
}
function toolEnv(home) {
  return {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: home,
    LANG: 'C.UTF-8',
    NO_COLOR: '1',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
  };
}
function result(i) {
  return compareRatchet({
    mergeBase: i.mergeBase,
    head: i.head,
    setup: i.setup,
    tools: i.tools ?? [],
  });
}
/**
 * Runs the ratchet. Adapters default to ring 0's for the merge base's config; tests may pass
 * their own. Never throws for a repo or tool problem: that is a red result.
 */
async function runRatchet(o, makeAdapters = adaptersFor) {
  const baseSha = await resolveCommit(o.repo, o.base);
  const headSha = await resolveCommit(o.repo, o.head);
  if (!baseSha || !headSha)
    return result({
      mergeBase: null,
      head: headSha,
      setup: [
        {
          code: 'no-base',
          detail: 'base or head not found',
        },
      ],
    });
  const mb = await mergeBase(o.repo, baseSha, headSha);
  if (!mb)
    return result({
      mergeBase: null,
      head: headSha,
      setup: [
        {
          code: 'no-base',
          detail: 'no merge base',
        },
      ],
    });
  const work = await mkdtemp(join(o.workDir ?? tmpdir(), 'code-health-'));
  const worktrees = [];
  try {
    const baseTree = await listTree(o.repo, mb);
    const headTree = await listTree(o.repo, headSha);
    const configDir = join(work, 'config');
    await mkdir(configDir, { recursive: true });
    if (!(await copyPrefix(o.repo, mb, baseTree, `.github/code-health/`, configDir)).includes('ratchet.json'))
      return result({
        mergeBase: mb,
        head: headSha,
        setup: [
          {
            code: 'no-config',
            detail: `no ${CONFIG_DIR}/${CONFIG_FILE}`,
          },
        ],
      });
    const parsed = parseRatchetConfig(await readFile(join(configDir, CONFIG_FILE), 'utf8'));
    if (!parsed.ok)
      return result({
        mergeBase: mb,
        head: headSha,
        setup: [
          {
            code: 'bad-config',
            detail: parsed.detail,
          },
        ],
      });
    const plan = overlayPlan(baseTree, headTree);
    if (plan.unsafe.length > 0)
      return result({
        mergeBase: mb,
        head: headSha,
        setup: [
          {
            code: 'overlay-unsafe',
            detail: `${plan.unsafe.length} path(s)`,
          },
        ],
      });
    const make = async (name, commit, tree) => {
      const dir = join(work, name);
      await addWorktree(o.repo, dir, commit);
      worktrees.push(dir);
      await removePaths(dir, strippedPaths(tree));
      return dir;
    };
    const baseDir = await make('base', mb, baseTree);
    const headDir = await make('head', headSha, headTree);
    await removePaths(headDir, plan.remove);
    await checkoutPaths(headDir, mb, plan.restore);
    const asIsDir = overlayChanges(plan) ? await make('head-as-is', headSha, headTree) : null;
    const home = join(work, 'home');
    await mkdir(home, { recursive: true });
    const env = toolEnv(home);
    const timeoutMs = o.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const tools = [];
    let n = 0;
    for (const a of makeAdapters(parsed.config, o.bins, work)) {
      const measure = async (tree, ignoreFiles = false) => {
        const scratch = join(work, `out-${n++}`);
        await mkdir(scratch, { recursive: true });
        try {
          return await a.run({
            tree,
            configDir,
            scratch,
            env,
            timeoutMs,
            ignoreFiles,
          });
        } catch {
          return failed('tool-crash', 'adapter error');
        }
      };
      tools.push({
        tool: a.id,
        reportOnly: a.reportOnly,
        base: await measure(baseDir),
        head: await measure(headDir),
        headAsIs: asIsDir ? await measure(asIsDir, true) : null,
        headIgnoring: asIsDir ? await measure(headDir, true) : null,
      });
    }
    return result({
      mergeBase: mb,
      head: headSha,
      setup: [],
      tools,
    });
  } catch {
    return result({
      mergeBase: mb,
      head: headSha,
      setup: [
        {
          code: 'tool-crash',
          detail: 'the comparison step failed',
        },
      ],
    });
  } finally {
    for (const d of worktrees) await removeWorktree(o.repo, d);
    await pruneWorktrees(o.repo);
    await rm(work, {
      recursive: true,
      force: true,
    });
  }
}
// core/packages/code-health/src/ratchet/summary.ts
function short(sha) {
  return sha ? sha.slice(0, 12) : 'none';
}
function verdictText(r) {
  if (r.verdict === 'equal') return 'same';
  if (r.verdict === 'down') return 'lower';
  const word = r.verdict === 'up' ? 'higher' : 'new';
  return r.reportOnly ? `${word} (report only)` : `${word}: fails`;
}
function failureText(f) {
  const parts = [f.code, f.tool, f.rule, f.side].filter((x) => typeof x === 'string');
  return f.detail ? `${parts.join(' · ')}: ${f.detail}` : parts.join(' · ');
}
function renderSummary(r) {
  const lines = [
    `## code-health: ${r.verdict === 'green' ? 'pass' : 'fail'}`,
    '',
    `Merge base \`${short(r.mergeBase)}\` → head \`${short(r.head)}\`.`,
    '',
  ];
  if (r.rows.length === 0) lines.push('No findings on either side.', '');
  else {
    lines.push('| Tool | Rule | Base | Head | |', '|---|---|---:|---:|---|');
    for (const row of r.rows)
      lines.push(`| ${row.tool} | \`${row.rule}\` | ${row.base} | ${row.head} | ${verdictText(row)} |`);
    lines.push('');
  }
  if (r.failures.length > 0) lines.push('**Fails:**', ...r.failures.map((f) => `- ${failureText(f)}`), '');
  if (r.notes.length > 0)
    lines.push('**Report only (does not fail):**', ...r.notes.map((f) => `- ${failureText(f)}`), '');
  return lines.join('\n');
}
// core/packages/code-health/src/ratchet/main.ts
async function main(argv, io) {
  let values;
  try {
    ({ values } = parseArgs({
      args: [...argv],
      options: {
        repo: { type: 'string' },
        base: { type: 'string' },
        head: { type: 'string' },
        biome: { type: 'string' },
        jscpd: { type: 'string' },
        'timeout-minutes': { type: 'string' },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch {
    io.stderr('usage: compare --base <sha> --head <sha> [--repo <dir>] [--biome <bin>] [--jscpd <bin>]\n');
    return 2;
  }
  if (!values.base || !values.head) {
    io.stderr('compare: --base and --head are required\n');
    return 2;
  }
  const minutes = values['timeout-minutes'] === void 0 ? 10 : Number(values['timeout-minutes']);
  if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 120) {
    io.stderr('compare: --timeout-minutes must be 1 to 120\n');
    return 2;
  }
  const r = await runRatchet({
    repo: resolve(values.repo ?? '.'),
    base: values.base,
    head: values.head,
    bins: {
      biome: values.biome,
      jscpd: values.jscpd,
    },
    timeoutMs: minutes * 6e4,
  });
  const text = renderSummary(r);
  io.stdout(`${text}\n`);
  const summaryFile = io.env.GITHUB_STEP_SUMMARY;
  if (summaryFile) await appendFile(summaryFile, `${text}\n`);
  return r.verdict === 'green' ? 0 : 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2), {
    stdout: (s) => process.stdout.write(s),
    stderr: (s) => process.stderr.write(s),
    env: process.env,
  }).then(
    (code) => {
      process.exitCode = code;
    },
    () => {
      process.stderr.write('compare: internal error\n');
      process.exitCode = 1;
    },
  );

export { main };
