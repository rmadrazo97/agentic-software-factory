// `packs.allow` for a locked pack's git URL (plan-v0.3 §3.5, invariant 24). The resolve layer
// (spec) checks the lock against the policy first; `PackSource` checks again before any fetch, so
// a URL outside the allow list never reaches the forge.
import { type Repo, RepoSchema } from '@asf/api';

/** The only pack URL shape the PoC fetches: a GitHub repo over HTTPS, optionally `.git`. */
const PACK_URL = /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/;

/** The forge repo of a pack URL, or null when the URL is not exactly `https://github.com/<owner>/<repo>[.git]`. */
export function packRepo(url: string): Repo | null {
  const m = PACK_URL.exec(url);
  if (!m) return null;
  const owner = m[1] as string;
  const raw = m[2] as string;
  const name = raw.endsWith('.git') ? raw.slice(0, -'.git'.length) : raw;
  if (name === '' || /^\.+$/.test(name)) return null;
  const r = RepoSchema.safeParse({ owner, name });
  return r.success ? r.data : null;
}

/**
 * Whether `url` passes `allow` (git URL prefixes). A prefix matches the URL itself or a path below
 * it, never a longer name: `https://github.com/me` allows `https://github.com/me/core`, not
 * `https://github.com/meteor/core`. A URL that is not a fetchable pack URL passes nothing.
 */
export function packAllowed(url: string, allow: readonly string[]): boolean {
  if (!packRepo(url)) return false;
  return allow.some((p) => {
    if (!p.startsWith('https://')) return false;
    if (url === p) return true;
    if (!url.startsWith(p)) return false;
    return p.endsWith('/') || url[p.length] === '/';
  });
}
