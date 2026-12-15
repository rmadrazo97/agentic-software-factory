// plan-ofs WP7c (§7.6): the writer changes only the lines its edits need. The `yaml` Document API
// re-serialises a whole document, which can re-lay-out lines no edit touched (flow collections,
// quoting, indentation). `keepUntouchedLines` puts every such line back, byte for byte: a changed
// run of lines is reverted to the original whenever that leaves the document's meaning (the parsed
// value) as the edits made it. `layoutOnlyHunks` is the same test run independently by
// `checkDeclared`: a proposal whose diff has a hunk that changes no meaning is refused.
// Line endings: a file whose every line break is CRLF is worked on as LF and written back as CRLF.

/** One changed run: lines [aFrom, aTo) of the original became lines [bFrom, bTo) of the result. */
export interface Hunk {
  readonly aFrom: number;
  readonly aTo: number;
  readonly bFrom: number;
  readonly bTo: number;
}

/** The writer works on files up to this many lines (an LCS table of at most 4M cells). */
export const MAX_DIFF_CELLS = 4_000_000;

/** The changed runs between two line lists (a longest common subsequence diff), in order. */
export function diffHunks(a: readonly string[], b: readonly string[]): Hunk[] | null {
  const n = a.length;
  const m = b.length;
  if ((n + 1) * (m + 1) > MAX_DIFF_CELLS) return null;
  const w = m + 1;
  const t = new Int32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      t[i * w + j] =
        a[i] === b[j]
          ? (t[(i + 1) * w + j + 1] as number) + 1
          : Math.max(t[(i + 1) * w + j] as number, t[i * w + j + 1] as number);
    }
  }
  const out: Hunk[] = [];
  let i = 0;
  let j = 0;
  let open: { aFrom: number; bFrom: number } | null = null;
  const close = () => {
    if (open) out.push({ aFrom: open.aFrom, aTo: i, bFrom: open.bFrom, bTo: j });
    open = null;
  };
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      close();
      i++;
      j++;
    } else {
      if (!open) open = { aFrom: i, bFrom: j };
      if (j < m && (i === n || (t[i * w + j + 1] as number) >= (t[(i + 1) * w + j] as number))) j++;
      else i++;
    }
  }
  close();
  return out;
}

/** `\r\n` when every line break of `text` is one; else `\n` (the text is then worked on as is). */
export function eolOf(text: string): '\r\n' | '\n' {
  const crlf = text.split('\r\n').length - 1;
  const lf = text.split('\n').length - 1;
  return crlf > 0 && crlf === lf ? '\r\n' : '\n';
}

export const toLf = (text: string, eol: '\r\n' | '\n'): string =>
  eol === '\r\n' ? text.replaceAll('\r\n', '\n') : text;
export const fromLf = (text: string, eol: '\r\n' | '\n'): string =>
  eol === '\r\n' ? text.replaceAll('\n', '\r\n') : text;

/** What a file means: a comparable value, or `undefined` when the text does not parse. */
export type Meaning = (text: string) => { ok: true; value: unknown } | { ok: false };

function replaced(lines: readonly string[], from: number, to: number, with_: readonly string[]): string[] {
  return [...lines.slice(0, from), ...with_, ...lines.slice(to)];
}

/**
 * `after` with every line no edit needed put back as it was in `before` (both LF). The result
 * means exactly what `after` means (`same`). Null when the file is too large to diff.
 */
export function keepUntouchedLines(
  before: string,
  after: string,
  meaning: Meaning,
  same: (a: unknown, b: unknown) => boolean,
): string | null {
  const target = meaning(after);
  if (!target.ok) return after;
  const keeps = (lines: readonly string[]) => {
    const m = meaning(lines.join('\n'));
    return m.ok && same(m.value, target.value);
  };
  const a = before.split('\n');
  let b = after.split('\n');
  const hunks = diffHunks(a, b);
  if (hunks === null) return null;
  // Last hunk first, so the earlier hunks' line numbers in `b` stay right.
  for (const h of [...hunks].reverse()) {
    const whole = replaced(b, h.bFrom, h.bTo, a.slice(h.aFrom, h.aTo));
    if (keeps(whole)) {
      b = whole;
      continue;
    }
    // A run that holds a needed change and re-laid-out neighbours: put the neighbours back one
    // line at a time, pairing the run's lines from its start, then from its end.
    const removed = a.slice(h.aFrom, h.aTo);
    const bTo = h.bTo;
    const pairs = Math.min(removed.length, h.bTo - h.bFrom);
    let k = 0;
    for (; k < pairs; k++) {
      const at = h.bFrom + k;
      if (b[at] === removed[k]) continue;
      const one = replaced(b, at, at + 1, [removed[k] as string]);
      if (keeps(one)) b = one;
      else break;
    }
    for (let e = 1; e <= pairs - k; e++) {
      const at = bTo - e;
      const was = removed[removed.length - e] as string;
      if (b[at] === was) continue;
      const one = replaced(b, at, at + 1, [was]);
      if (keeps(one)) b = one;
      else break;
    }
  }
  return b.join('\n');
}

/**
 * The hunks of `before` → `after` (both LF) that change no meaning: each one, reverted alone,
 * leaves `after`'s parsed value as it is. Empty: every changed line is needed. Null: too large.
 */
export function layoutOnlyHunks(
  before: string,
  after: string,
  meaning: Meaning,
  same: (a: unknown, b: unknown) => boolean,
): Hunk[] | null {
  const target = meaning(after);
  if (!target.ok) return [];
  const a = before.split('\n');
  const b = after.split('\n');
  const hunks = diffHunks(a, b);
  if (hunks === null) return null;
  return hunks.filter((h) => {
    const m = meaning(replaced(b, h.bFrom, h.bTo, a.slice(h.aFrom, h.aTo)).join('\n'));
    return m.ok && same(m.value, target.value);
  });
}

/** The 1-based line numbers of `after` that are not lines of `before` kept in place (a diff). */
export function changedLines(before: string, after: string): number[] {
  const hunks = diffHunks(before.split('\n'), after.split('\n')) ?? [];
  return hunks.flatMap((h) => Array.from({ length: h.bTo - h.bFrom }, (_, i) => h.bFrom + i + 1));
}
