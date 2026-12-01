// `.factory/value/criteria.md`: the loader, the validator, the pin at install and the void rule
// (docs/value §1). The file is a template the service opens at onboarding and people edit and
// merge; this module reads it line by line, so a person can write it in the forge's editor.
//
// Layout (ours, one `Key: value` per line, lists as `- ` bullets under a key with no value):
//
//   Outcome: <the business reason, in the client's words>
//   Judged numbers: primary 4 down; guard 3 margin 2 points      (or: guard 3 margin 2 points | none)
//   Smallest detectable change: <computed by the service; never typed>
//   Excluded weeks: 2026-W52, 2027-W01 to 2027-W02               (or: none)
//   Other changes:
//   - 2026-10-12: two hires
//   Terms:
//   - If no better: <text>
//   - If cannot tell or no history: <text>
//   Plain facts:
//   - reverts at most 4
//   Constants:
//   - fee: 1500 USD a month
//
// Headings (`#`) and one-line HTML comments are ignored.

import { type PlainFact, parsePlainFact } from './facts.js';
import type { Direction, Finding, JudgedNumber } from './types.js';
import { isIsoWeek, parseInstant, weekFromOrdinal, weekOrdinal } from './weeks.js';

export interface JudgedNumbers {
  primary: { number: JudgedNumber; direction: Direction } | null;
  /** Number 3 is always the guard, with a not-worse margin in percentage points. */
  guard: { number: 3; marginPoints: number } | null;
}

export interface OtherChange {
  date: string;
  text: string;
}

export interface Criteria {
  outcome: string;
  judged: JudgedNumbers;
  /** The "Smallest detectable change" line's value, as written. */
  dLine: string;
  excludedWeeks: string[];
  otherChanges: OtherChange[];
  terms: { ifNoBetter: string; ifCannotTell: string };
  plainFacts: PlainFact[];
  constants: Record<string, string>;
}

/** The first three lines: an edit to any of them voids the verdict. */
export const PINNED_KEYS = ['Outcome', 'Judged numbers', 'Smallest detectable change'] as const;
const LIST_KEYS = ['Other changes', 'Terms', 'Plain facts', 'Constants'] as const;
const LINE_KEYS = [...PINNED_KEYS, 'Excluded weeks'] as const;
/** Constants the cost section needs (docs/value §1). */
export const REQUIRED_CONSTANTS = [
  'fee',
  'seats',
  'hosts',
  'telemetry plan',
  'hourly rate',
  'reference monthly spend',
] as const;
export const TERM_NO_BETTER = 'If no better';
export const TERM_CANNOT_TELL = 'If cannot tell or no history';

export type ParsedCriteria = { ok: true; criteria: Criteria; findings: Finding[] } | { ok: false; findings: Finding[] };

function norm(s: string): string {
  return s.trim().replace(/\s+/g, ' ');
}

export function parseJudgedNumbers(value: string): JudgedNumbers | string {
  const v = norm(value).toLowerCase();
  if (v === 'none') return { primary: null, guard: null };
  const out: JudgedNumbers = { primary: null, guard: null };
  for (const part of v.split(';').map((p) => p.trim())) {
    let m = /^primary ([34]) (down|up)$/.exec(part);
    if (m) {
      if (out.primary) return 'two primaries';
      out.primary = { number: Number(m[1]) as JudgedNumber, direction: m[2] as Direction };
      continue;
    }
    m = /^guard 3 margin (\d{1,3}(?:\.\d{1,2})?) points?$/.exec(part);
    if (m) {
      if (out.guard) return 'two guards';
      const margin = Number(m[1]);
      if (!(margin > 0)) return 'the guard margin must be above zero';
      out.guard = { number: 3, marginPoints: margin };
      continue;
    }
    return `cannot read "${part}": write "primary 3|4 down|up; guard 3 margin <points> points", a guard alone, or "none"`;
  }
  if (out.primary && !out.guard) return 'number 3 is always the guard: add "guard 3 margin <points> points"';
  return out;
}

export function parseExcludedWeeks(value: string): string[] | string {
  const v = norm(value);
  if (v === '' || v.toLowerCase() === 'none') return [];
  const weeks: string[] = [];
  for (const part of v.split(',').map((p) => p.trim())) {
    const m = /^(\S+)(?: to (\S+))?$/.exec(part);
    const a = m?.[1] ?? '';
    const b = m?.[2] ?? a;
    if (!isIsoWeek(a) || !isIsoWeek(b)) return `not an ISO week or range: "${part}"`;
    const from = weekOrdinal(a);
    const to = weekOrdinal(b);
    if (to < from) return `range runs backwards: "${part}"`;
    if (to - from > 104) return `range longer than two years: "${part}"`;
    for (let o = from; o <= to; o += 1) weeks.push(weekFromOrdinal(o));
  }
  return [...new Set(weeks)].sort((x, y) => weekOrdinal(x) - weekOrdinal(y));
}

/** Reads criteria.md. `ok` is false only on errors; warnings (blank terms, missing constants) stay. */
export function parseCriteria(text: string): ParsedCriteria {
  const findings: Finding[] = [];
  const err = (line: number, message: string) => findings.push({ severity: 'error', line, message });
  const lineValues = new Map<string, { value: string; line: number }>();
  const lists = new Map<string, { value: string; line: number }[]>();
  let current: string | null = null;

  const lines = text.replace(/\r\n/g, '\n').split('\n');
  for (const [i, raw] of lines.entries()) {
    const line = i + 1;
    const t = raw.trim();
    if (t === '' || t.startsWith('#') || /^<!--.*-->$/.test(t)) continue;
    if (t.startsWith('- ')) {
      if (current) lists.get(current)?.push({ value: t.slice(2).trim(), line });
      else err(line, 'a list item outside a list');
      continue;
    }
    const m = /^([^:]+):(.*)$/.exec(t);
    const key = m ? norm(m[1] ?? '') : '';
    const value = m ? (m[2] ?? '').trim() : '';
    if ((LIST_KEYS as readonly string[]).includes(key)) {
      if (lists.has(key)) err(line, `"${key}" appears twice`);
      else if (value !== '') err(line, `"${key}:" takes a list of "- " lines below it`);
      else {
        lists.set(key, []);
        current = key;
      }
      continue;
    }
    current = null;
    if ((LINE_KEYS as readonly string[]).includes(key)) {
      if (lineValues.has(key)) err(line, `"${key}" appears twice`);
      else lineValues.set(key, { value, line });
      continue;
    }
    err(line, `unknown line: "${t.slice(0, 60)}"`);
  }

  for (const key of PINNED_KEYS) {
    const v = lineValues.get(key);
    if (!v) err(0, `missing "${key}:" line`);
    else if (v.value === '' && key !== 'Smallest detectable change') err(v.line, `"${key}" is blank`);
  }

  let judged: JudgedNumbers = { primary: null, guard: null };
  const jn = lineValues.get('Judged numbers');
  if (jn && jn.value !== '') {
    const r = parseJudgedNumbers(jn.value);
    if (typeof r === 'string') err(jn.line, r);
    else judged = r;
  }

  let excludedWeeks: string[] = [];
  const ex = lineValues.get('Excluded weeks');
  if (ex) {
    const r = parseExcludedWeeks(ex.value);
    if (typeof r === 'string') err(ex.line, r);
    else excludedWeeks = r;
  }

  const otherChanges: OtherChange[] = [];
  for (const item of lists.get('Other changes') ?? []) {
    const m = /^(\d{4}-\d{2}-\d{2}):\s*(.+)$/.exec(item.value);
    if (!m || Number.isNaN(parseInstant(m[1] ?? '').getTime())) {
      err(item.line, 'an other change reads "- YYYY-MM-DD: what changed"');
      continue;
    }
    otherChanges.push({ date: m[1] ?? '', text: norm(m[2] ?? '') });
  }

  const terms = { ifNoBetter: '', ifCannotTell: '' };
  for (const item of lists.get('Terms') ?? []) {
    const m = /^([^:]+):(.*)$/.exec(item.value);
    const key = m ? norm(m[1] ?? '') : '';
    if (key === TERM_NO_BETTER) terms.ifNoBetter = norm(m?.[2] ?? '');
    else if (key === TERM_CANNOT_TELL) terms.ifCannotTell = norm(m?.[2] ?? '');
    else err(item.line, `a term reads "- ${TERM_NO_BETTER}: ..." or "- ${TERM_CANNOT_TELL}: ..."`);
  }
  if (terms.ifNoBetter === '' || terms.ifCannotTell === '') {
    findings.push({ severity: 'warning', message: 'a term line is blank: every note prints "no term agreed"' });
  }

  const plainFacts: PlainFact[] = [];
  for (const item of lists.get('Plain facts') ?? []) {
    const f = parsePlainFact(item.value);
    if (!f) {
      err(
        item.line,
        'a plain fact reads "reverts at most <n>", "monthly spend at most <p>% of reference" or "exit checks done"',
      );
      continue;
    }
    plainFacts.push(f);
  }
  if (plainFacts.length === 0) {
    findings.push({ severity: 'warning', message: 'no plain fact agreed: at "cannot tell" no credit can be due' });
  }

  const constants: Record<string, string> = {};
  for (const item of lists.get('Constants') ?? []) {
    const m = /^([^:]+):(.*)$/.exec(item.value);
    if (!m) {
      err(item.line, 'a constant reads "- name: value"');
      continue;
    }
    constants[norm(m[1] ?? '').toLowerCase()] = norm(m[2] ?? '');
  }
  for (const c of REQUIRED_CONSTANTS) {
    if (!constants[c]) findings.push({ severity: 'warning', message: `constant "${c}" is not entered` });
  }

  if (findings.some((f) => f.severity === 'error')) return { ok: false, findings };
  return {
    ok: true,
    findings,
    criteria: {
      outcome: norm(lineValues.get('Outcome')?.value ?? ''),
      judged,
      dLine: norm(lineValues.get('Smallest detectable change')?.value ?? ''),
      excludedWeeks,
      otherChanges,
      terms,
      plainFacts,
      constants,
    },
  };
}

/** The values of the three pinned lines, whitespace-normalised, for the void rule. */
export function pinnedLines(text: string): Record<(typeof PINNED_KEYS)[number], string | null> {
  const out: Record<string, string | null> = {};
  for (const key of PINNED_KEYS) out[key] = null;
  for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
    const m = /^([^:]+):(.*)$/.exec(raw.trim());
    const key = m ? norm(m[1] ?? '') : '';
    if ((PINNED_KEYS as readonly string[]).includes(key) && out[key] === null) out[key] = norm(m?.[2] ?? '');
  }
  return out as Record<(typeof PINNED_KEYS)[number], string | null>;
}

/** A merged version of a file under `.factory/value/`, from the forge's history. */
export interface Revision {
  /** When the pull request merged it: an ISO 8601 date-time. */
  mergedAt: string;
  /** Opaque ID of whoever merged it (printed, never resolved here). */
  author: string;
  text: string;
}

export interface Edit {
  mergedAt: string;
  author: string;
  /** Pinned lines this edit changed against the pinned version. */
  changedPinnedLines: string[];
  voids: boolean;
}

export type PinnedFile =
  | { status: 'not agreed' }
  | { status: 'agreed'; pinned: Revision; current: Revision; edits: Edit[] };

function sortedRevisions(revisions: readonly Revision[], asOf?: string): Revision[] {
  const at = (r: Revision) => {
    const t = parseInstant(r.mergedAt).getTime();
    if (Number.isNaN(t)) throw new RangeError(`revision mergedAt is not a date-time: ${r.mergedAt}`);
    return t;
  };
  const limit = asOf === undefined ? Number.POSITIVE_INFINITY : parseInstant(asOf).getTime();
  return [...revisions].filter((r) => at(r) <= limit).sort((a, b) => at(a) - at(b));
}

/**
 * Pins a file at install: the version merged before the app's first run row is the agreed one.
 * Never merged before it: "not agreed". Every later merge is an edit, printed with its date and
 * author; for criteria.md, an edit that changes a pinned line voids the verdict, for good, even if
 * a later edit puts the line back. Revisions merged after `asOf` (the note's date) are ignored.
 */
export function pinFile(revisions: readonly Revision[], firstRunAt: string, asOf?: string): PinnedFile {
  const firstRun = parseInstant(firstRunAt).getTime();
  if (Number.isNaN(firstRun)) throw new RangeError(`firstRunAt is not a date-time: ${firstRunAt}`);
  const all = sortedRevisions(revisions, asOf);
  const before = all.filter((r) => parseInstant(r.mergedAt).getTime() < firstRun);
  const pinned = before[before.length - 1];
  if (!pinned) return { status: 'not agreed' };
  const after = all.filter((r) => parseInstant(r.mergedAt).getTime() >= firstRun);
  const base = pinnedLines(pinned.text);
  const edits = after.map((r): Edit => {
    const lines = pinnedLines(r.text);
    const changed = PINNED_KEYS.filter((k) => lines[k] !== base[k]);
    return { mergedAt: r.mergedAt, author: r.author, changedPinnedLines: [...changed], voids: changed.length > 0 };
  });
  return { status: 'agreed', pinned, current: after[after.length - 1] ?? pinned, edits };
}

/** True when an edit after install changed one of the first three criteria lines. */
export function criteriaVoided(pin: PinnedFile): boolean {
  return pin.status === 'agreed' && pin.edits.some((e) => e.voids);
}
