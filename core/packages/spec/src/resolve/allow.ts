// `packs.allow` (plan-v0.3 §3.5, invariant 24): may a pack be fetched from this git URL? A
// pattern is either
// - a URL prefix that matches on a path-segment boundary: `https://github.com/asf-packs/` allows
//   that organisation's repos, `https://github.com/me/core-pack` allows that repo (with or without
//   `.git`); or
// - a URL whose path holds `*` segments, each matching exactly one segment:
//   `https://github.com/asf-packs/*` (the spec's own example).
// `*` is a wildcard only as a whole path segment; anywhere else (in the host, inside a segment) the
// pattern is malformed and allows nothing (fail closed).
//
// A URL that could name a different place than it reads is never allowed: credentials, a query or
// fragment, percent-encoding, a backslash, an empty, `.` or `..` path segment.
const SAFE_URL = /^https:\/\/([A-Za-z0-9.-]+)(\/[A-Za-z0-9._~+-]+)*\/?$/;
const SEGMENT = '[A-Za-z0-9._~+-]+';

/** True when `url` is a plain HTTPS URL with no segment or escape that could redirect it. */
export function isPlainPackUrl(url: string): boolean {
  if (!SAFE_URL.test(url)) return false;
  const path = url.slice('https://'.length).split('/').slice(1);
  return path.every((s, i) => (s !== '' || i === path.length - 1) && s !== '.' && s !== '..');
}

function lowerHost(url: string): string {
  const rest = url.slice('https://'.length);
  const slash = rest.indexOf('/');
  return slash < 0
    ? `https://${rest.toLowerCase()}`
    : `https://${rest.slice(0, slash).toLowerCase()}${rest.slice(slash)}`;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
}

function wildcard(url: string, pattern: string): boolean {
  const [host = '', ...path] = pattern.slice('https://'.length).split('/');
  // `*` only as a whole path segment, and the rest of the pattern plain.
  const probe = `https://${host}/${path.map((s) => (s === '*' ? 'x' : s)).join('/')}`;
  if (!isPlainPackUrl(probe)) return false;
  const re = `^https://${escapeRegExp(host.toLowerCase())}/${path.map((s) => (s === '*' ? SEGMENT : escapeRegExp(s))).join('/')}$`;
  // A wildcard segment never matches `.` or `..` (the URL is plain, checked by the caller).
  return new RegExp(re).test(lowerHost(url));
}

function matches(url: string, pattern: string): boolean {
  if (pattern.includes('*')) return wildcard(url, pattern);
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
