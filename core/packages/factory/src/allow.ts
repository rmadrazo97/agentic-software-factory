// `packs.allow` for profile 1 (plan-ofs §8.4 step 1, WP5): may a pack be fetched from this git URL?
// The matcher is COPIED from the legacy reader (`@asf/spec` `resolve/allow.ts`, plan-ofs §11.3: copy,
// never move), so `factory install` and the legacy apply cannot disagree on what a pattern allows.
// A pattern is either a URL prefix that matches on a path-segment boundary, or a URL whose path holds
// `*` segments, each matching exactly one segment. Anything else allows nothing (fail closed).
import { OFFICIAL_PACK_PREFIX } from '@asf/api';

/**
 * This repository, which ships the core, security, new-product and visual packs under `packs/`
 * (§8.4 step 1: "built-in `https://github.com/asf-packs/` **and this repo's URL** when it is unset").
 */
export const FACTORY_REPO_URL = 'https://github.com/rmadrazo97/agentic-software-factory';

/** The built-in `packs.allow` of profile 1, used when `x-asf.policy.packs.allow` is unset (§8.4). */
export const BUILT_IN_PACKS_ALLOW: readonly string[] = [OFFICIAL_PACK_PREFIX, FACTORY_REPO_URL];

/** The effective `packs.allow`: the tree's own line replaces the built-in list (as a legacy local policy did). */
export function packsAllowOf(own: readonly string[] | undefined): readonly string[] {
  return own ?? BUILT_IN_PACKS_ALLOW;
}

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
