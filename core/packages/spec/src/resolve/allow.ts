// `packs.allow` (plan-v0.3 §3.5, invariant 24): may a pack be fetched from this git URL? A
// pattern is a URL prefix that matches on a path-segment boundary: `https://github.com/asf-packs/`
// allows that organisation's repos, `https://github.com/me/core-pack` allows that repo (with or
// without `.git`). Nothing else is a pattern: `*` and the like match only themselves, so they
// allow nothing (fail closed).
//
// A URL that could name a different place than it reads is never allowed: credentials, a query or
// fragment, percent-encoding, a backslash, an empty, `.` or `..` path segment.
const SAFE_URL = /^https:\/\/([A-Za-z0-9.-]+)(\/[A-Za-z0-9._~+-]+)*\/?$/;

/** True when `url` is a plain HTTPS URL with no segment or escape that could redirect it. */
export function isPlainPackUrl(url: string): boolean {
  if (!SAFE_URL.test(url)) return false;
  const path = url.slice('https://'.length).split('/').slice(1);
  return path.every((s, i) => (s !== '' || i === path.length - 1) && s !== '.' && s !== '..');
}

function lowerHost(url: string): string {
  const rest = url.slice('https://'.length);
  const slash = rest.indexOf('/');
  return slash < 0 ? `https://${rest.toLowerCase()}` : `https://${rest.slice(0, slash).toLowerCase()}${rest.slice(slash)}`;
}

function matches(url: string, pattern: string): boolean {
  if (!isPlainPackUrl(pattern)) return false;
  const u = lowerHost(url);
  const p = lowerHost(pattern);
  if (p.endsWith('/')) return u.startsWith(p) && u.length > p.length;
  return u === p || u === `${p}.git` || u === `${p}/` || u.startsWith(`${p}/`);
}

/** True when `url` passes at least one pattern of `allow`. */
export function packUrlAllowed(url: string, allow: readonly string[]): boolean {
  return isPlainPackUrl(url) && allow.some((p) => matches(url, p));
}
