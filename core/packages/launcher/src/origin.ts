// Which forge repository a local checkout belongs to, from its raw `remote.origin.url`
// (never the `insteadOf`-rewritten one: the person's rewrite rules do not change identity).
import type { Repo } from '@asf/api';
import { RepoSchema } from '@asf/api';

const FORGE_HOST = 'github.com';

// git@github.com:owner/name(.git)   (scp-like)
const SCP_RE = /^[A-Za-z0-9._-]+@([A-Za-z0-9.-]+):\/?([^/]+)\/([^/]+?)(?:\.git)?\/?$/;

/** Parses an origin URL into a GitHub repo; null for any other host or shape. */
export function parseOriginUrl(raw: string): Repo | null {
  const s = raw.trim();
  let host: string;
  let owner: string;
  let name: string;
  const scp = SCP_RE.exec(s);
  if (scp && !s.includes('://')) {
    host = scp[1] as string;
    owner = scp[2] as string;
    name = scp[3] as string;
  } else {
    let u: URL;
    try {
      u = new URL(s);
    } catch {
      return null;
    }
    if (!['https:', 'http:', 'ssh:', 'git:'].includes(u.protocol)) return null;
    host = u.hostname;
    const parts = u.pathname.replace(/^\/+|\/+$/g, '').split('/');
    if (parts.length !== 2) return null;
    owner = parts[0] as string;
    name = (parts[1] as string).replace(/\.git$/, '');
  }
  if (host.toLowerCase() !== FORGE_HOST) return null;
  const parsed = RepoSchema.safeParse({ owner, name });
  return parsed.success ? parsed.data : null;
}

/** GitHub owner and repo names are case-insensitive. */
export function sameRepo(a: Repo, b: Repo): boolean {
  return a.owner.toLowerCase() === b.owner.toLowerCase() && a.name.toLowerCase() === b.name.toLowerCase();
}
