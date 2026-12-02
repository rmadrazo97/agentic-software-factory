// The scan: stale, conflicting and orphaned entries by the design's rules (context "How context
// learns": Prune, "Two certified files disagree", `stale_after`; "this area needs a rule").
// Findings carry paths, line numbers and codes, never file text (CUR-1).
import { type ContextCountsByPath, type Finding, pathSegments } from '@asf/api';
import { countsAreEmpty, negativeSignal } from './counts.js';
import { bodyLineNumbers, type ContextFile, isOverdue, lineMergedAt, type ParsedDoc, parseDoc } from './doc.js';
import {
  appRootOf,
  contextScope,
  FIXED_CONTEXT_FILES,
  isContextPath,
  isStrictAncestor,
  isUnder,
  targetRefusal,
} from './targets.js';

/** One repo's certified context at its protected-branch commit (one curator run, one repo). */
export interface RepoSnapshot {
  /** The repo's name in the Policy (`control`, or the app name). */
  readonly repo: string;
  /** The protected-branch commit every file was read at. */
  readonly commit: string;
  /** App folders in this repo: `['']` for an app repo; `Policy.apps.*.path` for a monorepo. */
  readonly appRoots: readonly string[];
  /** Every tracked path at `commit` (the service's `git ls-tree -r --name-only`). */
  readonly trackedPaths: readonly string[];
  /** Context files at `commit`; other paths are ignored. */
  readonly files: readonly ContextFile[];
}

/** One finding (api `FindingSchema`, CUR D3): paths, line numbers and codes, never file text. */
export type { Finding };

export interface ConflictSide {
  path: string;
  line: number;
}

export type FindingCode = Finding['code'];

/** A path as the scan accepts it from text: plain characters only, so a finding never carries prose. */
const PATH_TOKEN_RE = /^[A-Za-z0-9._/-]+$/;
const EXT_RE = /\.[A-Za-z][A-Za-z0-9]{0,7}$/;
const HEADING_RE = /^ {0,3}#{1,6}(\s|$)/;

interface PathRef {
  /** Candidate repo-relative paths; the ref exists if any one does. */
  candidates: string[];
  /** The ref as reported (the first candidate). */
  shown: string;
}

function normalize(base: string, rel: string): string | null {
  const parts = base === '' ? [] : base.split('/');
  for (const seg of rel.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(seg);
  }
  const out = parts.join('/');
  return out === '' || pathSegments(out) === null ? null : out;
}

function dirOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}

/** Paths a body line names: inline code spans that look like files or folders, and relative links. */
export function pathRefs(line: string, filePath: string, scope: string): PathRef[] {
  const refs: PathRef[] = [];
  const fileDir = dirOf(filePath);
  for (const m of line.matchAll(/`([^`\n]+)`/g)) {
    let t = (m[1] as string).trim();
    // Only a token with a folder part that ends in a file extension or `/`. A bare name
    // (`package.json`) or a word with a slash (`and/or`, `@scope/pkg`) is too generic to call gone.
    if (!PATH_TOKEN_RE.test(t) || t.startsWith('-') || !t.includes('/')) continue;
    if (!t.endsWith('/') && !EXT_RE.test(t)) continue;
    if (t.startsWith('./')) t = t.slice(2);
    const bases = [...new Set(['', scope, fileDir])];
    const candidates = bases.map((b) => normalize(b, t)).filter((p): p is string => p !== null);
    if (candidates.length === 0) continue;
    refs.push({ candidates, shown: candidates[0] as string });
  }
  for (const m of line.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    let t = m[1] as string;
    if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(t) || t.startsWith('#') || t.startsWith('//')) continue;
    t = t.replace(/[#?].*$/, '');
    try {
      t = decodeURIComponent(t);
    } catch {
      continue;
    }
    if (t === '' || !PATH_TOKEN_RE.test(t)) continue;
    const p = t.startsWith('/') ? normalize('', t.slice(1)) : normalize(fileDir, t);
    if (p === null) continue;
    refs.push({ candidates: [p], shown: p });
  }
  return refs;
}

function existsIn(tracked: ReadonlySet<string>, dirs: ReadonlySet<string>, p: string): boolean {
  return tracked.has(p) || dirs.has(p);
}

function dirSet(paths: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const p of paths) {
    const segs = p.split('/');
    for (let i = 1; i < segs.length; i++) out.add(segs.slice(0, i).join('/'));
  }
  return out;
}

/** Body lines the scan reads: after the frontmatter, outside fences, not blank, not a heading. */
export function eligibleLines(doc: ParsedDoc): number[] {
  return bodyLineNumbers(doc).filter((n) => !doc.fenced.has(n) && !HEADING_RE.test(doc.lines[n - 1] as string));
}

interface Definition {
  path: string;
  line: number;
  term: string;
  def: string;
  scope: string;
  appRoot: string | null;
  mergedAt: number | null;
}

/** A `**Term**: definition` line (also `**Term:** ...`, `**Term** — ...`); null otherwise. */
export function parseDefinition(line: string): { term: string; def: string } | null {
  const m = /^ {0,3}(?:[-*+] +)?\*\*([^*\n]+)\*\*(.*)$/.exec(line);
  if (!m) return null;
  let term = (m[1] as string).trim();
  const rest = m[2] as string;
  let def: string | null = null;
  if (term.endsWith(':')) {
    term = term.slice(0, -1).trim();
    def = rest.trim();
  } else {
    const sep = /^\s*:\s*(\S.*)$/.exec(rest) ?? /^\s*[—–]\s*(\S.*)$/.exec(rest) ?? /^\s+-\s+(\S.*)$/.exec(rest);
    if (sep) def = sep[1] as string;
  }
  if (def === null || def === '' || term === '') return null;
  const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  return { term: norm(term), def: norm(def).replace(/[.;]+$/, '') };
}

type Decided = { winner: 'a' | 'b'; rule: 'narrower' | 'later-merge' } | null;

/** Context rule: inside an app the narrower file wins; otherwise the line merged later wins. */
function decide(a: Definition, b: Definition): Decided {
  if (a.appRoot !== null && a.appRoot === b.appRoot) {
    if (isStrictAncestor(a.scope, b.scope)) return { winner: 'b', rule: 'narrower' };
    if (isStrictAncestor(b.scope, a.scope)) return { winner: 'a', rule: 'narrower' };
  }
  if (a.mergedAt !== null && b.mergedAt !== null && a.mergedAt !== b.mergedAt) {
    return { winner: a.mergedAt > b.mergedAt ? 'a' : 'b', rule: 'later-merge' };
  }
  return null;
}

function byPathLine(a: ConflictSide, b: ConflictSide): number {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line;
}

function conflictFindings(defs: Definition[]): Finding[] {
  const groups = new Map<string, Definition[]>();
  for (const d of defs) {
    const g = groups.get(d.term) ?? [];
    g.push(d);
    groups.set(d.term, g);
  }
  const losers = new Map<string, { lines: Set<number>; winners: ConflictSide[]; rule: 'narrower' | 'later-merge' }>();
  const out: Finding[] = [];
  for (const term of [...groups.keys()].sort()) {
    const g = groups.get(term) as Definition[];
    if (new Set(g.map((d) => d.def)).size < 2) continue;
    let winner: Definition | null = null;
    for (const w of g) {
      const beatsAll = g.every((d) => d.def === w.def || decide(w, d)?.winner === 'a');
      if (beatsAll) {
        winner = w;
        break;
      }
    }
    if (winner === null) {
      out.push({ code: 'conflict-undecided', sides: g.map((d) => ({ path: d.path, line: d.line })).sort(byPathLine) });
      continue;
    }
    const w = winner;
    const winners = g
      .filter((d) => d.def === w.def)
      .map((d) => ({ path: d.path, line: d.line }))
      .sort(byPathLine);
    for (const d of g) {
      if (d.def === w.def) continue;
      const rule = (decide(w, d) as NonNullable<Decided>).rule;
      const entry = losers.get(d.path) ?? { lines: new Set<number>(), winners: [], rule };
      entry.lines.add(d.line);
      for (const s of winners)
        if (!entry.winners.some((x) => x.path === s.path && x.line === s.line)) entry.winners.push(s);
      // A file losing by both rules reports `narrower` (the stronger, structural one).
      if (rule === 'narrower') entry.rule = 'narrower';
      losers.set(d.path, entry);
    }
  }
  for (const path of [...losers.keys()].sort()) {
    const e = losers.get(path) as { lines: Set<number>; winners: ConflictSide[]; rule: 'narrower' | 'later-merge' };
    out.push({
      code: 'conflict-loser',
      path,
      lines: [...e.lines].sort((a, b) => a - b),
      winners: e.winners.sort(byPathLine),
      rule: e.rule,
    });
  }
  return out;
}

const CODE_ORDER: Record<FindingCode, number> = {
  'orphan-file': 0,
  'orphan-line': 1,
  'conflict-loser': 2,
  'conflict-undecided': 3,
  overdue: 4,
  'needs-rule': 5,
};

function findingPath(f: Finding): string {
  return f.code === 'conflict-undecided' ? (f.sides[0]?.path ?? '') : f.path;
}

/**
 * Scans one repo's certified context. Deterministic: the same snapshot, counts and `now` give the
 * same findings in the same order. Files outside the context allowlist, decision records and
 * files under `deny` are not scanned. `now` is epoch milliseconds.
 */
export function scan(
  snapshot: RepoSnapshot,
  counts: ContextCountsByPath,
  deny: readonly string[],
  now: number,
): Finding[] {
  const tracked = new Set(snapshot.trackedPaths);
  const dirs = dirSet(snapshot.trackedPaths);
  const findings: Finding[] = [];
  const defs: Definition[] = [];
  const files = [...snapshot.files]
    .filter((f) => targetRefusal(f.path, deny, snapshot.appRoots) === null)
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  for (const file of files) {
    const doc = parseDoc(file.content);
    const scope = contextScope(file.path) as string;
    const eligible = eligibleLines(doc);
    const orphanLines: number[] = [];
    const gone = new Set<string>();
    for (const n of eligible) {
      const text = doc.lines[n - 1] as string;
      const refs = pathRefs(text, file.path, scope);
      if (refs.length > 0 && refs.every((r) => !r.candidates.some((c) => existsIn(tracked, dirs, c)))) {
        orphanLines.push(n);
        for (const r of refs) gone.add(r.shown);
      }
      const d = parseDefinition(text);
      if (d) {
        defs.push({
          ...d,
          path: file.path,
          line: n,
          scope,
          appRoot: appRootOf(scope, snapshot.appRoots),
          mergedAt: lineMergedAt(file, n),
        });
      }
    }
    const fixed = (FIXED_CONTEXT_FILES as readonly string[]).includes(file.path);
    if (!fixed) {
      const scopeGone =
        scope !== '' && !snapshot.trackedPaths.some((p) => isUnder(scope, p) && !isContextPath(p, snapshot.appRoots));
      const fencedBody = bodyLineNumbers(doc).some((n) => doc.fenced.has(n));
      const allOrphan = eligible.length > 0 && orphanLines.length === eligible.length && !fencedBody;
      if (scopeGone || allOrphan) {
        findings.push({
          code: 'orphan-file',
          path: file.path,
          reason: scopeGone ? 'scope-gone' : 'all-lines-orphan',
          lineCount: doc.lines.length,
        });
      }
    }
    if (orphanLines.length > 0) {
      findings.push({ code: 'orphan-line', path: file.path, lines: orphanLines, gonePaths: [...gone].sort() });
    }
    if (isOverdue(doc, now)) {
      findings.push({
        code: 'overdue',
        path: file.path,
        staleAfter: doc.staleAfter.kind === 'instant' ? new Date(doc.staleAfter.at).toISOString() : null,
      });
    }
  }
  findings.push(...conflictFindings(defs));

  // "This area needs a rule": paths with rejected or reverted pull requests or failed checks point
  // at the narrowest AGENTS.md whose scope holds them. No threshold (the design cut them): the
  // skill judges; the guard only lets it add lines there.
  if (!countsAreEmpty(counts)) {
    const agents = files.filter((f) => f.path === 'AGENTS.md' || f.path.endsWith('/AGENTS.md'));
    const byTarget = new Map<string, Set<string>>();
    for (const [p, c] of Object.entries(counts)) {
      if (negativeSignal(c) === 0 || isContextPath(p, snapshot.appRoots)) continue;
      let best: string | null = null;
      let bestScope = '';
      for (const a of agents) {
        const s = contextScope(a.path) as string;
        if (isUnder(s, p) && (best === null || s.length > bestScope.length)) {
          best = a.path;
          bestScope = s;
        }
      }
      if (best === null) continue;
      const set = byTarget.get(best) ?? new Set<string>();
      set.add(p);
      byTarget.set(best, set);
    }
    for (const t of [...byTarget.keys()].sort()) {
      findings.push({ code: 'needs-rule', path: t, fromPaths: [...(byTarget.get(t) as Set<string>)].sort() });
    }
  }

  return findings.sort((a, b) => {
    const pa = findingPath(a);
    const pb = findingPath(b);
    if (pa !== pb) return pa < pb ? -1 : 1;
    return CODE_ORDER[a.code] - CODE_ORDER[b.code];
  });
}
