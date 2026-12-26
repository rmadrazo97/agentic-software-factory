// The diff-coverage rule (plan-v0.5 3.5, decision 44, invariant 46): the assumed rule, pending the
// short design DC-1. Copy it to `.github/diff-coverage/rule.mjs`. Node 22, Node built-ins only.
//
//   node rule.mjs --repo <dir> --base <sha> --head <sha> --config <config.json> --diff-cover <bin>
//                 [--coverage <file>]
//
// `--coverage` names the coverage file when it is not at the config's path in the repo: the
// workflow's test job (head code) hands it over as an artifact, and this rule runs in a job of its
// own that runs no head code (v0.5 review F2).
//
// Red when a changed code file
//   - has measurable changed lines and none of them was executed (`untested`),
//   - holds a function that the change added or edited and that never ran (`untested-function`): one
//     changed line that ran, such as a constant beside it, no longer speaks for the whole file,
//   - says nothing of its functions and has more changed lines missed than run (`mostly-untested`),
//   - has changed lines that the report measures and diff-cover did not see (`lines-not-seen`),
//   - is missing from the coverage report (`not-in-report`), unless the rule can prove that every
//     line of it is non-executable (below), or
//   - gains a coverage-ignore comment (`ignore-comment`, code health's suppression rule).
// Some tools leave a file with no executable line out of the report (cargo llvm-cov and a Rust
// `lib.rs` of `pub mod` / `pub use` lines). For a language listed in NON_EXECUTABLE, a regular
// file absent from the report passes when every line of it at the head, not only the changed
// ones, is one the language's classifier proves is not code: blank, a comment, a module or import
// declaration, a known inert attribute on a line of its own. That is the one reason the tool may
// leave a file out; a file with any other line, in another language, a symlink, or a file the
// classifier cannot read is still `not-in-report`. No file is ever passed by its name.
// Why functions and not a share of the lines: a share is passed by adding lines that run on import,
// and it fails an honest edit whose error branch no test takes. A function that ran is evidence for
// the lines around its missed branches; a function that never ran has none. So a missed branch inside
// a function that ran stays green, and so does a callback written on a line that ran. The function
// data is lcov's `FN`/`FNDA` (or `FNL`/`FNA`) and Cobertura's `<method>`. Most lcov writers give only
// a function's first line; its last one is then read from the indentation (inferEnd). A report with no
// function data for the file falls back to the share: it is the best that is left, and it is weaker.
// The config's excludes take files out of the rule. A folder-name exclude (`**/build/**`) does not
// apply to the folders below a Rust crate's `src` folder, which are modules (issue 56; isCode).
// The output also lists, per changed code file, the changed lines diff-cover measured and no test
// ran (issue 76), capped; the list never changes the verdict.
// Green when no changed file is code, or no changed code file breaks the rule. Anything the rule
// cannot read (no merge base, no coverage file, a bad config, diff-cover failing or printing an
// unknown shape) is red: the rule fails closed. diff-cover (pinned, Apache-2.0) measures the
// changed lines; this file decides. Exit 0 green, 1 red, 2 bad arguments.
//
// Known limit: the tests that wrote the coverage file are the head's own code, so a green status
// is evidence, not proof. The factory reads it only as one more reason not to merge alone.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/** Comments that take lines out of a coverage count, per tool. Matched on added lines only. */
export const IGNORE_MARKERS =
  /istanbul\s+ignore|c8\s+ignore|v8\s+ignore|node:coverage\s+(ignore|disable)|pragma:\s*no\s*(cover|branch)|:nocov:|#\s*nocov|LCOV_EXCL|@codeCoverageIgnore|ExcludeFromCodeCoverage|coverage:\s*ignore|coverage\s*\(\s*off\s*\)/i;

const CONFIG_KEYS = ['version', 'coverage', 'code', 'exclude'];
const GIT_ENV = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', LANG: 'C.UTF-8' };

/** A glob over `/`-separated repo paths: `**` any folders, `*` and `?` within one segment. */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') {
        re += '(?:.*/)?';
        i += 2;
      } else {
        re += '.*';
        i += 1;
      }
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, 's'); // `s`: a path may hold a line break, and must still match
}

function isStringList(v) {
  return Array.isArray(v) && v.every((s) => typeof s === 'string' && s.length > 0 && s.length <= 256);
}

/** The rule's config, `.github/diff-coverage/config.json`, read from the merge base. Strict. */
export function parseConfig(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, detail: 'not JSON' };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, detail: 'not an object' };
  if (!Object.keys(raw).every((k) => CONFIG_KEYS.includes(k))) return { ok: false, detail: 'unknown key' };
  if (raw.version !== 1) return { ok: false, detail: 'version must be 1' };
  const c = raw.coverage;
  if (typeof c !== 'string' || c === '' || isAbsolute(c) || c.split('/').includes('..')) {
    return { ok: false, detail: 'coverage must be a path inside the repo' };
  }
  if (!isStringList(raw.code) || raw.code.length === 0) return { ok: false, detail: 'code must list globs' };
  if (raw.exclude !== undefined && !isStringList(raw.exclude)) return { ok: false, detail: 'exclude must list globs' };
  const exclude = (raw.exclude ?? []).map((g) => ({ re: globToRegExp(g), folder: isFolderGlob(g) }));
  return { ok: true, config: { coverage: c, code: raw.code.map(globToRegExp), exclude } };
}

// An exclude by folder name at any depth: it starts with `**/` and ends with `/**`.
function isFolderGlob(glob) {
  return glob.length > 6 && glob.startsWith('**/') && glob.endsWith('/**');
}

// A Rust path cut to its first `src` folder and its file name (`a/src/b/c/x.rs` -> `a/src/x.rs`),
// or null when it is not a `.rs` file in a folder below a `src` folder.
function rustSrcTreeCut(path) {
  if (extname(path) !== '.rs') return null;
  const parts = path.split('/');
  const i = parts.indexOf('src');
  if (i === -1 || i >= parts.length - 2) return null;
  return [...parts.slice(0, i + 1), parts[parts.length - 1]].join('/');
}

// True when a code glob matches the path and no exclude does. Issue 56: inside a crate's `src`
// tree, Rust folders named `build`, `tests`, `fixtures` or `dist` are modules (`pub mod build;`
// loads `src/build/mod.rs`), not build output or Cargo's tests, which sit at the crate root next
// to `src`. So for such a `.rs` path, a folder-name exclude must also match the path cut at `src`
// (rustSrcTreeCut). That only ever excludes less. Any other path, and any other exclude (an
// anchored one such as `.github/**`, or a file-name one such as `**/*_test.*`), matches as before.
export function isCode(config, path) {
  if (!config.code.some((r) => r.test(path))) return false;
  const cut = rustSrcTreeCut(path);
  return !config.exclude.some((e) => e.re.test(path) && (cut === null || !e.folder || e.re.test(cut)));
}

/** What the tool says of one file: the lines it measures, and its functions (`end` null: not said). */
const fileCoverage = () => ({ lines: new Set(), functions: [] });

/** Adds a function; the same one in a second record (a merged report) ran if it ran in either. */
function addFunction(file, f) {
  const same = file.functions.find((g) => g.start === f.start && g.end === f.end && g.name === f.name);
  if (same) same.ran ||= f.ran;
  else file.functions.push(f);
}

/** One lcov record's functions. A name used twice is paired in order; a name with no count never ran. */
function lcovFunctions(record) {
  const starts = [];
  const counts = new Map();
  const count = (name, hits) => counts.set(name, [...(counts.get(name) ?? []), Number(hits) > 0]);
  const byIndex = new Map();
  for (const l of record) {
    let m = /^FN:(\d+),(?:(\d+),)?(.*)$/.exec(l);
    if (m) starts.push({ start: Number(m[1]), end: m[2] ? Number(m[2]) : null, name: m[3] });
    m = /^FNDA:(\d+),(.*)$/.exec(l);
    if (m) count(m[2], m[1]);
    m = /^FNL:(\d+),(\d+)(?:,(\d+))?$/.exec(l);
    if (m) byIndex.set(m[1], { start: Number(m[2]), end: m[3] ? Number(m[3]) : null });
    m = /^FNA:(\d+),(\d+),(.*)$/.exec(l);
    if (m && byIndex.has(m[1])) {
      starts.push({ ...byIndex.get(m[1]), name: m[3] });
      count(m[3], m[2]);
    }
  }
  const used = new Map();
  return starts.map((f) => {
    const ran = counts.get(f.name) ?? [];
    const i = used.get(f.name) ?? 0;
    used.set(f.name, i + 1);
    const paired = starts.filter((g) => g.name === f.name).length === ran.length;
    return { ...f, ran: paired ? ran[i] : ran.length > 0 && ran.every(Boolean) };
  });
}

const XML_ATTRS = String.raw`((?:"[^"]*"|[^>"/]|\/(?!>))*)`;
const xmlElements = (name) => new RegExp(String.raw`<${name}\b${XML_ATTRS}(?:\/>|>([\s\S]*?)<\/${name}>)`, 'g');
const XML_LINE = /<line\b[^>]*>/g;

/** The `<line number hits>` elements of a piece of Cobertura XML. */
function xmlLines(text) {
  return [...text.matchAll(XML_LINE)].flatMap(([l]) => {
    const n = /\snumber="(\d+)"/.exec(l);
    return n ? [{ line: Number(n[1]), hits: Number(/\shits="(\d+)"/.exec(l)?.[1] ?? 0) }] : [];
  });
}

/**
 * A coverage file (lcov, or Cobertura XML with `filename` under `source`): repo-relative path to
 * what it says of that file. Null when the text is neither.
 */
export function parseCoverage(text, repoDir) {
  const toRel = (p) => {
    const clean = p.trim().replaceAll('\\', '/');
    if (!isAbsolute(clean)) return clean.replace(/^(\.\/)+/, '');
    const rel = relative(repoDir, clean).replaceAll('\\', '/');
    return rel.startsWith('..') ? null : rel;
  };
  const out = new Map();
  const at = (path) => {
    const rel = toRel(path);
    if (rel === null) return fileCoverage(); // outside the repo: read and dropped
    if (!out.has(rel)) out.set(rel, fileCoverage());
    return out.get(rel);
  };
  if (/^\s*</.test(text)) {
    const unxml = (s) =>
      s
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&quot;', '"')
        .replaceAll('&apos;', "'")
        .replaceAll('&amp;', '&');
    const sources = [...text.matchAll(/<source>([^<]*)<\/source>/g)].map((m) => unxml(m[1]).trim());
    const names = [...text.matchAll(/\sfilename="([^"]*)"/g)].map((m) => unxml(m[1]));
    if (names.length === 0 && !/<coverage[\s>]/.test(text)) return null;
    const paths = (name) => {
      const roots = isAbsolute(name) || sources.length === 0 ? [''] : sources;
      return roots.map((root) => (root === '' ? name : `${root.replace(/\/+$/, '')}/${name}`));
    };
    for (const name of names) for (const path of paths(name)) at(path);
    for (const [, attrs, body = ''] of text.matchAll(xmlElements('class'))) {
      const name = /\sfilename="([^"]*)"/.exec(attrs);
      if (name === null) continue;
      const lines = xmlLines(body);
      const functions = [...body.matchAll(xmlElements('method'))].flatMap(([, a, inside = '']) => {
        const own = xmlLines(inside);
        if (own.length === 0) return [];
        const numbers = own.map((l) => l.line);
        // Istanbul writes a method's first line only, so one line says nothing of where it ends.
        const end = numbers.length > 1 ? Math.max(...numbers) : null;
        const label = `${/\sname="([^"]*)"/.exec(a)?.[1]}${/\ssignature="([^"]*)"/.exec(a)?.[1]}`;
        return [{ start: Math.min(...numbers), end, name: label, ran: own.some((l) => l.hits > 0) }];
      });
      for (const path of paths(unxml(name[1]))) {
        const file = at(path);
        for (const l of lines) file.lines.add(l.line);
        for (const f of functions) addFunction(file, { ...f });
      }
    }
    return out;
  }
  const lines = text.split(/\r?\n/);
  if (!lines.some((l) => l.startsWith('SF:') || l.startsWith('TN:') || l === 'end_of_record')) return null;
  let file = null;
  let record = [];
  const close = () => {
    if (file !== null) for (const f of lcovFunctions(record)) addFunction(file, f);
    file = null;
    record = [];
  };
  for (const l of lines) {
    if (l.startsWith('SF:')) {
      close();
      file = at(l.slice(3));
    } else if (l === 'end_of_record') close();
    else if (file !== null) {
      record.push(l);
      const da = /^DA:(\d+),/.exec(l);
      if (da) file.lines.add(Number(da[1]));
    }
  }
  close();
  return out;
}

/**
 * The last line of a function whose report gives only the first: the line before the next one that is
 * indented no deeper, or that line itself when it closes the function (`}`, `});`, `end`). A bracket
 * that closes the parameters and opens the body (`) {`, `):`) and a `{` alone are inside it.
 */
export function inferEnd(lines, start) {
  const depth = (l) => l.length - l.trimStart().length;
  const base = depth(lines[start - 1] ?? '');
  for (let n = start + 1; n <= lines.length; n++) {
    const l = lines[n - 1];
    if (l.trim() === '' || depth(l) > base) continue;
    const closes = depth(l) === base && /^\s*(?:[)\]}]|end\b|\{\s*$)/.test(l);
    if (!closes) return n - 1;
    if (!/(?:[{([:,]|=>)\s*$/.test(l)) return n;
  }
  return lines.length;
}

/** Generics and templates are compiled once per use, and the report may list each: any that ran counts. */
const COMPILED_PER_USE = /\.(?:rs|swift|cs|c|cc|cpp|cxx|h|hh|hpp|hxx)$/;

/**
 * First lines of the functions this change added or edited and no test called. `added`: the change's
 * lines; `missed`: those of them the tool measured and no test ran.
 *
 * - A missed line belongs to the innermost function that began above it.
 * - A changed first line belongs to its function, measured or not (`export const f = () => 1` runs on
 *   import, f does not), unless a function that ran holds it: then it is one line of that one.
 */
export function uncalledFunctions(functions, added, missed, text, compiledPerUse = false) {
  const lines = text.split('\n');
  const known = compiledPerUse
    ? functions
        .filter((f, i) => functions.findIndex((g) => g.start === f.start) === i)
        .map((f) => ({ ...f, ran: functions.some((g) => g.start === f.start && g.ran) }))
    : functions;
  const spans = known.map((f) => ({ ...f, last: f.end ?? inferEnd(lines, f.start) }));
  const size = (f) => f.last - f.start;
  const out = new Set();
  for (const line of missed) {
    const above = spans.filter((f) => f.start < line);
    let own = above.filter((f) => f.last >= line);
    if (own.length === 0 && !spans.some((f) => f.start === line)) {
      // No function holds it. If the ends are only read from the indentation, that may be wrong, and a
      // line outside every function seldom goes unrun: take the function that began last.
      own = above.filter((f) => f.end === null && f.start === Math.max(...above.map((g) => g.start)));
    }
    const least = Math.min(...own.map(size));
    for (const f of own) if (size(f) === least && !f.ran) out.add(f.start);
  }
  for (const [i, f] of spans.entries()) {
    if (f.ran || !added.has(f.start)) continue;
    const held = spans.some((g, j) => {
      if (!g.ran || g.start > f.start || g.last < f.last) return false;
      // On the very same lines the first one listed is the outer one, if the line ran.
      return size(g) > size(f) || (j < i && !missed.has(f.start));
    });
    if (!held) out.add(f.start);
  }
  return [...out].sort((a, b) => a - b);
}

function isIntList(v) {
  return Array.isArray(v) && v.every((n) => Number.isSafeInteger(n) && n > 0);
}

/** diff-cover's JSON report (11.x): per changed file, the measured lines executed and not (`lines`). Strict. */
export function parseDiffCoverReport(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || typeof raw.src_stats !== 'object' || raw.src_stats === null) {
    return null;
  }
  const stats = new Map();
  for (const [path, s] of Object.entries(raw.src_stats)) {
    if (typeof s !== 'object' || s === null || !isIntList(s.violation_lines) || !isIntList(s.covered_lines)) {
      return null;
    }
    stats.set(path, { missed: s.violation_lines.length, run: s.covered_lines.length, lines: s.violation_lines });
  }
  return stats;
}

function run(bin, args, cwd, env = {}) {
  const r = spawnSync(bin, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? tmpdir(), ...env },
  });
  return { ok: r.status === 0 && r.error === undefined, stdout: r.stdout ?? '', status: r.status };
}

function git(repo, ...args) {
  const r = run('git', args, repo, GIT_ENV);
  return r.ok ? r.stdout : null;
}

function commit(repo, ref) {
  const out = git(repo, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
  return out === null ? null : out.trim();
}

/**
 * The lines a change adds to one file, and how many of them hold a coverage-ignore comment. `from` is
 * the file's old name when it was renamed. `--text`: a file that git would call binary (an attribute,
 * a NUL byte) is read like any other.
 */
function addedLines(repo, base, head, path, from) {
  const names = [...new Set([from, path])].map((p) => `:(literal)${p}`);
  const out = git(repo, 'diff', '-U0', '--text', '--no-color', '--no-ext-diff', '-M', base, head, '--', ...names);
  if (out === null) return null;
  const lines = new Set();
  let ignores = 0;
  let next = null; // the head's line number inside a hunk; null in the headers above the first one
  for (const l of out.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (hunk) next = Number(hunk[1]);
    else if (next !== null && l.startsWith('+')) {
      lines.add(next++);
      if (IGNORE_MARKERS.test(l)) ignores += 1;
    }
  }
  return { lines, ignores };
}

/** The changed files (`-z --name-status`): path at the head to path at the base. */
function changedFiles(out) {
  const fields = out.split('\0');
  const files = new Map();
  for (let i = 0; i + 1 < fields.length; ) {
    const moved = /^[RC]/.test(fields[i]);
    files.set(fields[i + (moved ? 2 : 1)], fields[i + 1]);
    i += moved ? 3 : 2;
  }
  return files;
}

// Rust lines that hold no executable code. Each pattern admits only characters that cannot open a
// string, a char literal or a block comment outside a trailing `//` comment, so every line starts
// at the top level (the guard in rustNonExecutableLines covers the other lines). `\w` is ASCII
// only, so a raw or non-ASCII identifier is judged code (fail closed).
const RS_VIS = String.raw`(?:pub(?:\s*\([\w\s:]*\))?\s+)?`;
const RS_TAIL = String.raw`\s*(?://.*)?$`;
const RS_TREE = String.raw`[\w:{}*,\s]`; // a use tree: names, `::`, braces, `*`, commas, `as`
// An attribute's tokens: a whitelist of characters, and strings with no escape (`r"…"` included;
// a `#`, `'` or `\` is judged code, so no raw string or char literal can hide a closing quote).
const RS_ATTR_ITEM = String.raw`(?:[\w\s(),=:!.]|"[^"\\]*")`;
// Only built-in attributes that never add code: a proc-macro attribute (`#[ctor::ctor]`,
// `#[tracing::instrument(…)]`), `derive` or `cfg_attr` is judged code.
const RS_ATTR_NAME = String.raw`(?:doc|allow|warn|deny|expect|forbid|cfg|macro_use)\s*(?=[(=\]])`;
// `path = …` points a `mod` at a file of the author's choosing, perhaps one no code glob matches.
const RS_ATTR_PATH = /\bpath\s*=/;
const RUST_LINE = [
  /^\s*$/, // blank
  /^\s*\/\/.*$/, // a line comment, doc comments (`///`, `//!`) included
  new RegExp(String.raw`^\s*${RS_VIS}mod\s+\w+\s*;${RS_TAIL}`), // `mod x;`, never `mod x {`
  new RegExp(String.raw`^\s*${RS_VIS}use\s+${RS_TREE}+;${RS_TAIL}`),
  new RegExp(String.raw`^\s*extern\s+crate\s+\w+(?:\s+as\s+\w+)?\s*;${RS_TAIL}`),
  // `#[…]` / `#![…]` alone on its line
  new RegExp(String.raw`^\s*#!?\[\s*${RS_ATTR_NAME}${RS_ATTR_ITEM}*\]\s*$`),
];
const isRustLine = (line) => RUST_LINE.some((r) => r.test(line)) && !(/^\s*#/.test(line) && RS_ATTR_PATH.test(line));
// A use group over several lines (rustfmt's `pub use a::{` … `};`): only use-tree characters.
const RS_USE_OPEN = new RegExp(String.raw`^\s*${RS_VIS}use\s+${RS_TREE}*\{${RS_TREE}*${RS_TAIL}`);
const RS_USE_ITEM = new RegExp(`^${RS_TREE}*${RS_TAIL}`);
const RS_USE_END = new RegExp(`^${RS_TREE}*;${RS_TAIL}`);

/**
 * True when every line of a Rust file is provably not code. A line holding a `"` or a `/*` is
 * proved only by a pattern that closes the string on that line or keeps it in a `//` comment, so
 * no string or block comment can carry a line that only looks like a declaration.
 */
export function rustHasNoExecutableLine(text) {
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  const ok = new Set();
  const alone = (n) => {
    if (isRustLine(lines[n - 1])) ok.add(n);
  };
  let group = null; // the lines of an open use group
  lines.forEach((line, i) => {
    const n = i + 1;
    if (group) {
      if (RS_USE_END.test(line)) {
        for (const m of [...group, n]) ok.add(m);
        group = null;
        return;
      }
      if (RS_USE_ITEM.test(line)) {
        group.push(n);
        return;
      }
      for (const m of group) alone(m);
      group = null;
    }
    if (isRustLine(line)) ok.add(n);
    else if (RS_USE_OPEN.test(line)) group = [n];
  });
  for (const m of group ?? []) alone(m);
  return lines.every((_, i) => ok.has(i + 1));
}

/** Per file extension: proves a file holds nothing a coverage tool measures. Others never do. */
export const NON_EXECUTABLE = { '.rs': rustHasNoExecutableLine };

/**
 * True only when the file's language is listed and the head's file is a regular file (not a
 * symlink, whose blob is its target's name) of which no line is code.
 */
function hasNoExecutableLine(repo, head, path) {
  const ext = extname(path);
  if (!Object.hasOwn(NON_EXECUTABLE, ext)) return false;
  // ls-tree takes no `:(literal)`; its output names each entry, so only an exact match counts.
  const tree = git(repo, 'ls-tree', '-z', head, '--', path);
  if (tree === null) return false;
  const entries = tree
    .split('\0')
    .map((e) => /^(\d{6}) blob ([0-9a-f]+)\t(.*)$/s.exec(e))
    .filter((m) => m !== null && m[3] === path);
  if (entries.length !== 1 || !['100644', '100755'].includes(entries[0][1])) return false;
  const text = git(repo, 'cat-file', 'blob', entries[0][2]);
  return text !== null && NON_EXECUTABLE[ext](text);
}

/**
 * Applies the rule. `diffCover` is the pinned binary; it runs only when a changed file is code.
 * Never throws for a repo, report or tool problem: that is a red result.
 */
export function evaluate(o) {
  const red = (code, detail, path) => ({ verdict: 'red', files: [], failures: [{ code, detail, path }] });
  const parsed = parseConfig(o.configText);
  if (!parsed.ok) return red('bad-config', parsed.detail);
  const { config } = parsed;
  const base = commit(o.repo, o.base);
  const head = commit(o.repo, o.head);
  if (base === null || head === null) return red('no-base', 'base or head not found');
  const mbOut = git(o.repo, 'merge-base', base, head);
  if (mbOut === null) return red('no-base', 'no merge base');
  const mb = mbOut.trim();

  const changedOut = git(o.repo, 'diff', '--name-status', '-z', '-M', '--diff-filter=ACMRT', mb, head);
  if (changedOut === null) return red('git', 'the changed files could not be listed');
  const changed = changedFiles(changedOut);
  const code = [...changed.keys()].filter((p) => isCode(config, p)).sort();
  if (code.length === 0) return { verdict: 'green', files: [], failures: [], note: 'no changed file is code' };

  const failures = [];
  const added = new Map();
  for (const path of code) {
    const a = addedLines(o.repo, mb, head, path, changed.get(path));
    if (a === null) failures.push({ code: 'git', detail: 'the diff could not be read', path });
    else if (a.ignores > 0) failures.push({ code: 'ignore-comment', detail: `${a.ignores} added`, path });
    added.set(path, a?.lines ?? new Set());
  }

  const checkedOut = git(o.repo, 'rev-parse', 'HEAD');
  if (checkedOut === null || checkedOut.trim() !== head) {
    return { verdict: 'red', files: code, failures: [...failures, { code: 'head-not-checked-out', detail: head }] };
  }
  const coverageFile = o.coverageFile ?? join(o.repo, config.coverage);
  if (!existsSync(coverageFile)) {
    return {
      verdict: 'red',
      files: code,
      failures: [...failures, { code: 'no-coverage-file', detail: config.coverage }],
    };
  }
  const listed = parseCoverage(readFileSync(coverageFile, 'utf8'), realpathSync(o.repo));
  if (listed === null) {
    return {
      verdict: 'red',
      files: code,
      failures: [...failures, { code: 'coverage-unparsable', detail: config.coverage }],
    };
  }

  const unmeasured = [];
  const missing = [];
  const work = mkdtempSync(join(o.workDir ?? tmpdir(), 'diff-coverage-'));
  try {
    const reportFile = join(work, 'report.json');
    const dc = run(
      o.diffCover,
      [
        o.coverageFile ?? config.coverage,
        '--compare-branch',
        mb,
        '--format',
        `json:${reportFile}`,
        '--ignore-staged',
        '--ignore-unstaged',
        '--quiet',
      ],
      o.repo,
      GIT_ENV,
    );
    const stats = dc.ok && existsSync(reportFile) ? parseDiffCoverReport(readFileSync(reportFile, 'utf8')) : null;
    if (!dc.ok) failures.push({ code: 'diff-cover-failed', detail: `exit ${dc.status}` });
    else if (stats === null) failures.push({ code: 'report-unparsable', detail: 'diff-cover JSON' });
    for (const path of code) {
      if (!listed.has(path)) {
        if (hasNoExecutableLine(o.repo, head, path)) unmeasured.push(path);
        else failures.push({ code: 'not-in-report', detail: config.coverage, path });
        continue;
      }
      const s = stats?.get(path);
      const file = listed.get(path);
      const lines = added.get(path);
      if (stats && !s && [...lines].some((l) => file.lines.has(l))) {
        failures.push({ code: 'lines-not-seen', detail: 'the report measures them, diff-cover does not', path });
      }
      if (s && s.missed > 0) missing.push({ path, lines: s.lines });
      if (s && s.missed > 0 && s.run === 0) {
        failures.push({ code: 'untested', detail: `${s.missed} lines, none run`, path });
      } else if (file.functions.length > 0) {
        const text = git(o.repo, 'cat-file', 'blob', `${head}:${path}`) ?? '';
        const never = uncalledFunctions(file.functions, lines, new Set(s?.lines), text, COMPILED_PER_USE.test(path));
        if (never.length > 0) {
          const shown = never.slice(0, FUNCTIONS_PER_FILE).join(', ');
          const more = never.length - FUNCTIONS_PER_FILE;
          const at = `${shown}${more > 0 ? ` … ${more} more` : ''}`;
          failures.push({ code: 'untested-function', detail: `never ran, starting at line ${at}`, path });
        }
      } else if (s && s.missed > s.run) {
        failures.push({ code: 'mostly-untested', detail: `${s.missed} of ${s.missed + s.run} lines not run`, path });
      }
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return { verdict: failures.length === 0 ? 'green' : 'red', files: code, failures, unmeasured, missing };
}

export const FUNCTIONS_PER_FILE = 20;
export const MISSING_LINES_PER_FILE = 50;
export const MISSING_MAX_BYTES = 4096;

/**
 * A path as a Markdown code span. Paths are the pull request's file names, so untrusted: control,
 * format (bidi) and line-separator characters become `?`, so no path can start a line of its own
 * (a `::` workflow command, a heading); the fence outruns any backticks in it; long ones are cut.
 */
export function mdPath(path) {
  let s = path.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?');
  const chars = Array.from(s);
  if (chars.length > 200) s = `${chars.slice(0, 200).join('')}…`;
  const ticks = Math.max(0, ...(s.match(/`+/g) ?? []).map((m) => m.length));
  const fence = '`'.repeat(ticks + 1);
  return ticks === 0 ? `${fence}${s}${fence}` : `${fence} ${s} ${fence}`;
}

// The changed lines no test ran, per file: at most MISSING_LINES_PER_FILE numbers a file and
// MISSING_MAX_BYTES in all, each cut ending in "… N more". Line numbers are integers (parsed).
function missingLines(missing) {
  if (!(missing?.length > 0)) return [];
  const out = ['Changed lines no test ran (diff-cover):'];
  let bytes = 0;
  for (const [i, m] of missing.entries()) {
    const more = m.lines.length - MISSING_LINES_PER_FILE;
    const shown = m.lines.slice(0, MISSING_LINES_PER_FILE).join(', ');
    const line = `- ${mdPath(m.path)}: ${shown}${more > 0 ? ` … ${more} more` : ''}`;
    bytes += Buffer.byteLength(line, 'utf8') + 1;
    if (bytes > MISSING_MAX_BYTES) {
      out.push(`… ${missing.length - i} more files`);
      break;
    }
    out.push(line);
  }
  out.push('');
  return out;
}

/** The job summary. Paths are the pull request's file names (mdPath); from a tool, only line numbers. */
export function renderSummary(r) {
  const lines = [`## diff-coverage: ${r.verdict === 'green' ? 'pass' : 'fail'}`, ''];
  if (r.note) lines.push(`${r.note}.`, '');
  if (r.files.length > 0) lines.push(`Changed code files: ${r.files.length}.`, '');
  if (r.unmeasured?.length > 0) {
    lines.push('Not in the report, and no line of it is executable:');
    for (const p of r.unmeasured) lines.push(`- ${mdPath(p)}`);
    lines.push('');
  }
  if (r.failures.length > 0) {
    lines.push('**Fails:**');
    for (const f of r.failures) lines.push(`- ${f.code}${f.path ? ` · ${mdPath(f.path)}` : ''}: ${f.detail}`);
    lines.push('');
  }
  lines.push(...missingLines(r.missing));
  return lines.join('\n');
}

export function main(argv, io) {
  let values;
  try {
    ({ values } = parseArgs({
      args: [...argv],
      options: {
        repo: { type: 'string' },
        base: { type: 'string' },
        head: { type: 'string' },
        config: { type: 'string' },
        'diff-cover': { type: 'string' },
        coverage: { type: 'string' },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch {
    io.stderr(
      'usage: rule --base <sha> --head <sha> --config <file> --diff-cover <bin> [--repo <dir>] [--coverage <file>]\n',
    );
    return 2;
  }
  if (!values.base || !values.head || !values.config || !values['diff-cover']) {
    io.stderr('rule: --base, --head, --config and --diff-cover are required\n');
    return 2;
  }
  let configText;
  try {
    configText = readFileSync(values.config, 'utf8');
  } catch {
    configText = '';
  }
  const r = evaluate({
    repo: resolve(values.repo ?? '.'),
    base: values.base,
    head: values.head,
    configText,
    diffCover: values['diff-cover'],
    ...(values.coverage ? { coverageFile: resolve(values.coverage) } : {}),
  });
  const text = renderSummary(r);
  io.stdout(`${text}\n`);
  const summaryFile = io.env.GITHUB_STEP_SUMMARY;
  if (summaryFile) appendFileSync(summaryFile, `${text}\n`);
  return r.verdict === 'green' ? 0 : 1;
}

// Node resolves links in `import.meta.url` but not in argv: compared as typed, a rule started through a
// linked folder would do nothing and exit 0, which reads as green.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    process.exitCode = main(process.argv.slice(2), {
      stdout: (s) => process.stdout.write(s),
      stderr: (s) => process.stderr.write(s),
      env: process.env,
    });
  } catch {
    process.stderr.write('rule: internal error\n');
    process.exitCode = 1;
  }
}
