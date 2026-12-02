// A context file as lines: frontmatter, fences, body. Pure; no file system.

/** One Markdown context file at the protected-branch commit. */
export interface ContextFile {
  /** Repo-relative path, `/` separators. */
  readonly path: string;
  readonly content: string;
  /** When the file's last line was merged (ISO 8601); the fallback for `lineMergedAt`. */
  readonly mergedAt?: string;
  /** Per line (index = line - 1), when that line was merged (the service's blame). */
  readonly lineMergedAt?: readonly (string | undefined)[];
}

export interface ParsedDoc {
  /** Lines without the final empty piece of a trailing newline. */
  readonly lines: readonly string[];
  readonly trailingNewline: boolean;
  /** Last line number (1-based) of the frontmatter, closing `---` included; 0 when none. */
  readonly frontmatterEnd: number;
  /** 1-based line numbers that sit inside a fenced code block (fence lines included). */
  readonly fenced: ReadonlySet<number>;
  /** `stale_after` as read from the frontmatter. */
  readonly staleAfter: StaleAfter;
}

export type StaleAfter = { kind: 'absent' } | { kind: 'instant'; at: number } | { kind: 'unreadable' };

export function splitLines(content: string): { lines: string[]; trailingNewline: boolean } {
  const lines = content.split('\n');
  const trailingNewline = lines.length > 1 && lines[lines.length - 1] === '';
  if (trailingNewline) lines.pop();
  if (lines.length === 1 && lines[0] === '') return { lines: [], trailingNewline: false };
  return { lines, trailingNewline };
}

export function joinLines(lines: readonly string[], trailingNewline: boolean): string {
  if (lines.length === 0) return '';
  return lines.join('\n') + (trailingNewline ? '\n' : '');
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

function validYmd(y: number, m: number, d: number): boolean {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/**
 * An instant from a `stale_after` value (OKF [S-520]): a date (`2027-01-31`, read as 00:00 UTC)
 * or a date-time with `Z` or an offset. Anything else is null: the caller counts it as overdue.
 */
export function parseInstant(raw: string): number | null {
  let v = raw.trim();
  const hash = v.search(/\s#/);
  if (!/^["']/.test(v) && hash >= 0) v = v.slice(0, hash).trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1).trim();
  const d = DATE_RE.exec(v);
  if (d) {
    const [y, m, day] = [Number(d[1]), Number(d[2]), Number(d[3])];
    return validYmd(y, m, day) ? Date.UTC(y, m - 1, day) : null;
  }
  const t = DATETIME_RE.exec(v);
  if (t) {
    const [y, m, day, hh, mm, ss] = [t[1], t[2], t[3], t[4], t[5], t[6] ?? '0'].map(Number) as number[];
    if (!validYmd(y as number, m as number, day as number)) return null;
    if ((hh as number) > 23 || (mm as number) > 59 || (ss as number) > 59) return null;
    const ms = Date.parse(v.replace(' ', 'T'));
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

const STALE_KEY_RE = /^stale_after[ \t]*:(.*)$/;

export function parseDoc(content: string): ParsedDoc {
  const { lines, trailingNewline } = splitLines(content);
  let frontmatterEnd = 0;
  if (lines[0] === '---') {
    for (let i = 1; i < lines.length; i++) {
      if (lines[i] === '---' || lines[i] === '...') {
        frontmatterEnd = i + 1;
        break;
      }
    }
  }
  let staleAfter: StaleAfter = { kind: 'absent' };
  let seen = 0;
  for (let i = 1; i < frontmatterEnd - 1; i++) {
    const m = STALE_KEY_RE.exec(lines[i] as string);
    if (!m) continue;
    seen += 1;
    const at = parseInstant(m[1] as string);
    staleAfter = at === null ? { kind: 'unreadable' } : { kind: 'instant', at };
  }
  // A key given twice has no one meaning: unreadable, so overdue.
  if (seen > 1) staleAfter = { kind: 'unreadable' };

  const fenced = new Set<number>();
  let fence: string | null = null;
  for (let i = frontmatterEnd; i < lines.length; i++) {
    const line = lines[i] as string;
    if (fence === null) {
      const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (open) {
        fence = open[1] as string;
        fenced.add(i + 1);
      }
    } else {
      fenced.add(i + 1);
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (close && (close[1] as string)[0] === fence[0] && (close[1] as string).length >= fence.length) fence = null;
    }
  }
  return { lines, trailingNewline, frontmatterEnd, fenced, staleAfter };
}

/** True when `stale_after` is past (or unreadable) at `now`: "re-check", not "false". */
export function isOverdue(doc: ParsedDoc, now: number): boolean {
  if (doc.staleAfter.kind === 'absent') return false;
  if (doc.staleAfter.kind === 'unreadable') return true;
  return now >= doc.staleAfter.at;
}

/** Body lines: after the frontmatter, non-blank. */
export function bodyLineNumbers(doc: ParsedDoc): number[] {
  const out: number[] = [];
  for (let i = doc.frontmatterEnd; i < doc.lines.length; i++) {
    if ((doc.lines[i] as string).trim() !== '') out.push(i + 1);
  }
  return out;
}

/** When line `n` (1-based) was merged, or null when unknown. */
export function lineMergedAt(file: ContextFile, n: number): number | null {
  const raw = file.lineMergedAt?.[n - 1] ?? file.mergedAt;
  if (raw === undefined) return null;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : null;
}
