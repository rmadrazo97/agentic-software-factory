// The two frontmatter keys a cited file's flags need (design "Shared context"): `source`, the
// commit the file was written against, and `stale_after`, an instant after which a dated fact
// needs a re-check. "Overdue" means re-check, not false: an overdue file is still quoted, with
// the flag. An unreadable `stale_after` counts as overdue (design). Moved here from `@asf/ask` (which
// re-exports it) so the service's context browser reads the same flags (`contextFiles`).

export interface Frontmatter {
  /** A 40- or 64-hex commit, lower case; null when absent or not a full SHA. */
  source: string | null;
  /** `absent`, a parsed instant, or `unreadable` (a bad value or a repeated key). */
  staleAfter: { kind: 'absent' } | { kind: 'at'; at: Date } | { kind: 'unreadable' };
}

const FULL_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|z|[+-]\d{2}:\d{2})$/;

function unquote(v: string): string {
  const t = v.trim();
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) {
    return t.slice(1, -1);
  }
  return t;
}

function validDate(y: number, m: number, d: number): boolean {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** `YYYY-MM-DD` (00:00 UTC) or a date-time with `Z` or an offset; anything else is null. */
export function parseInstant(raw: string): Date | null {
  const v = unquote(raw);
  const d = DATE_ONLY.exec(v);
  if (d) {
    const [y, m, day] = [Number(d[1]), Number(d[2]), Number(d[3])];
    return validDate(y, m, day) ? new Date(Date.UTC(y, m - 1, day)) : null;
  }
  const t = DATE_TIME.exec(v);
  if (!t) return null;
  const [y, m, day, hh, mm, ss] = [t[1], t[2], t[3], t[4], t[5], t[6] ?? '0'].map(Number) as number[];
  if (!validDate(y as number, m as number, day as number)) return null;
  if ((hh as number) > 23 || (mm as number) > 59 || (ss as number) > 59) return null;
  const ms = Date.parse(v.replace(' ', 'T'));
  return Number.isNaN(ms) ? null : new Date(ms);
}

/**
 * Reads the frontmatter block: the first line is `---`, up to the next `---` line (at most 50
 * lines, ours). Only top-level `key: value` lines are read; nested YAML is ignored. A file without
 * a block has neither key.
 */
export function readFrontmatter(text: string): Frontmatter {
  const out: Frontmatter = { source: null, staleAfter: { kind: 'absent' } };
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return out;
  let end = -1;
  for (let i = 1; i < Math.min(lines.length, 51); i++) {
    if (lines[i]?.trim() === '---') {
      end = i;
      break;
    }
  }
  if (end < 0) return out;
  let staleSeen = 0;
  let staleRaw = '';
  for (const line of lines.slice(1, end)) {
    const m = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1] as string;
    const value = (m[2] as string).trim();
    if (key === 'source') {
      const v = unquote(value).toLowerCase();
      out.source = FULL_SHA.test(v) ? v : null;
    } else if (key === 'stale_after') {
      staleSeen += 1;
      staleRaw = value;
    }
  }
  if (staleSeen > 1) out.staleAfter = { kind: 'unreadable' };
  else if (staleSeen === 1) {
    const at = parseInstant(staleRaw);
    out.staleAfter = at ? { kind: 'at', at } : { kind: 'unreadable' };
  }
  return out;
}

/** Overdue: `stale_after` has passed (at or before `now`), or cannot be read. */
export function isOverdue(fm: Frontmatter, now: Date): boolean {
  if (fm.staleAfter.kind === 'absent') return false;
  if (fm.staleAfter.kind === 'unreadable') return true;
  return fm.staleAfter.at.getTime() <= now.getTime();
}
