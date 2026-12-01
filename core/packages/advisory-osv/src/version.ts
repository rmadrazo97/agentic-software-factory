// Version order for one question only: is a fixed version above the installed one, and which fixed
// version is lowest (review A5: the exception names the lowest reviewed fix above current). Not a
// full semver, PEP 440 or Maven comparator: dotted numbers, then pre-release words below the release
// and post-release words above it. Where the order is unclear the answer is null, and the caller
// then names no fixed version (no exception, fail closed).

/** Words a version may hold, ranked against the release itself (0) and a number (1). */
const WORD_RANK: Readonly<Record<string, number>> = {
  snapshot: -5,
  dev: -4,
  a: -3,
  alpha: -3,
  b: -2,
  beta: -2,
  c: -1,
  pre: -1,
  preview: -1,
  rc: -1,
  final: 0,
  ga: 0,
  release: 0,
  post: 2,
  p: 2,
  pl: 2,
  patch: 2,
  r: 2,
  rev: 2,
};

type Token = number | string;

function tokens(v: string): Token[] | null {
  const s = v.startsWith('v') || v.startsWith('V') ? v.slice(1) : v;
  if (s.length === 0 || s.length > 214 || !/^[0-9]/.test(s)) return null;
  // Build metadata never orders (semver 10).
  const core = s.split('+')[0] as string;
  const parts = core.match(/[0-9]+|[A-Za-z]+/g);
  if (!parts) return null;
  const out: Token[] = [];
  for (const p of parts) {
    if (/^[0-9]+$/.test(p)) {
      if (p.length > 15) return null;
      out.push(Number(p));
    } else {
      const w = p.toLowerCase();
      if (!Object.hasOwn(WORD_RANK, w)) return null;
      out.push(w);
    }
  }
  return out;
}

function rank(t: Token | undefined): number {
  if (t === undefined) return 0;
  if (typeof t === 'number') return 1;
  return WORD_RANK[t] as number;
}

/** `a` vs `b`: negative, zero or positive; null when either cannot be ordered. */
export function compareVersions(a: string, b: string): number | null {
  const x = tokens(a);
  const y = tokens(b);
  if (!x || !y) return null;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i += 1) {
    const p = x[i];
    const q = y[i];
    if (typeof p === 'number' && typeof q === 'number') {
      if (p !== q) return p - q;
      continue;
    }
    const d = rank(p) - rank(q);
    if (d !== 0) return d;
  }
  return 0;
}
