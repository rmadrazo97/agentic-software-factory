// CODEOWNERS areas for CMP-3: each sweep pull request stays in one area, so one set of code owners
// reviews it. Pure. GitHub's rules: the last matching line wins; patterns follow gitignore except
// that `!` negation and `[...]` ranges are unsupported, and `dir/*` matches direct children only.
// An area is the owner set of the winning rule; a path no rule (or an owner-less rule) matches is in
// the unowned area.

export interface CodeownersRule {
  pattern: string;
  owners: string[];
  line: number;
}

export interface Area {
  /** Sorted, lower-cased owners joined by a space; `(unowned)` for none. */
  key: string;
  owners: string[];
}

export const UNOWNED_AREA: Area = { key: '(unowned)', owners: [] };

/** Parses a CODEOWNERS file. Lines GitHub would ignore (negation, ranges) are dropped. */
export function parseCodeowners(text: string): CodeownersRule[] {
  const rules: CodeownersRule[] = [];
  text.split(/\r?\n/).forEach((raw, idx) => {
    const line = raw.replace(/(^|\s)#.*$/, '').trim();
    if (!line) return;
    const [pattern, ...owners] = line.split(/\s+/);
    if (!pattern || pattern.startsWith('!') || /[[\]]/.test(pattern)) return;
    rules.push({ pattern, owners, line: idx + 1 });
  });
  return rules;
}

const cache = new Map<string, RegExp>();

function segmentSource(seg: string): string {
  return seg
    .replace(/[.+^${}()|\\]/g, '\\$&')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]');
}

function patternRegex(pattern: string): RegExp {
  let re = cache.get(pattern);
  if (re) return re;
  let p = pattern;
  const dirOnly = p.endsWith('/');
  if (dirOnly) p = p.slice(0, -1);
  const anchored = p.includes('/');
  if (p.startsWith('/')) p = p.slice(1);
  const childrenOnly = p.endsWith('/*');
  const segs = p.split('/');
  let body = '';
  let afterGlobstar = false;
  segs.forEach((s, i) => {
    const sep = i === 0 ? '' : '/';
    if (s === '**') {
      body += i === segs.length - 1 ? `${sep}.*` : `${sep}(?:[^/]+/)*`;
      afterGlobstar = true;
    } else {
      body += (afterGlobstar ? '' : sep) + segmentSource(s);
      afterGlobstar = false;
    }
  });
  const prefix = anchored ? '^' : '^(?:[^/]+/)*';
  // A matched directory covers its contents, except `dir/*` (direct children only) on GitHub.
  const suffix = childrenOnly ? '$' : dirOnly ? '/.*$' : '(?:/.*)?$';
  re = new RegExp(prefix + body + suffix);
  cache.set(pattern, re);
  return re;
}

export function codeownersMatch(pattern: string, path: string): boolean {
  if (pattern === '*') return true;
  return patternRegex(pattern).test(path);
}

/** The area of one repo-relative path. */
export function areaOf(path: string, rules: readonly CodeownersRule[]): Area {
  for (let i = rules.length - 1; i >= 0; i--) {
    const rule = rules[i] as CodeownersRule;
    if (!codeownersMatch(rule.pattern, path)) continue;
    if (rule.owners.length === 0) return UNOWNED_AREA;
    const owners = [...new Set(rule.owners.map((o) => o.toLowerCase()))].sort();
    return { key: owners.join(' '), owners };
  }
  return UNOWNED_AREA;
}
