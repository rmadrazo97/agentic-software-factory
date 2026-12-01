// Decision 82 (plan-v0.8-security §3, VS-3's post-install check): the service's read-only package
// metadata lookups. A version's publish time, from the public npm registry and PyPI only, for the
// 7-day check (`checkLockfile`'s `publishedAt`). No install, no other host, no credential, no
// redirect, a bounded answer; anything it cannot read is `null`, which fails the check closed.
// The names come from a lockfile the run wrote (hostile): each is checked against its ecosystem's
// name grammar and percent-encoded as one path segment, so no name can reach another path or host
// (security review 10).
import type { PackageManager } from '../egress/pm-config.js';

/** The only hosts the lookups reach (decision 82). */
export const REGISTRY_META_HOSTS = ['registry.npmjs.org', 'pypi.org'] as const;
/** One answer's bytes at most (an npm packument of a large package is tens of MiB). */
export const REGISTRY_ANSWER_MAX_BYTES = 64 * 1024 * 1024;
export const REGISTRY_TIMEOUT_MS = 20_000;

/** npm: an optional `@scope/` and a name; lower case, no path or URL character. */
const NPM_NAME_RE = /^(?:@[a-z0-9][a-z0-9._~-]{0,213}\/)?[a-z0-9][a-z0-9._~-]{0,213}$/;
/** PyPI (PEP 508 names): letters, digits, `.`, `_`, `-`, starting and ending alphanumeric. */
const PYPI_NAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,198}[A-Za-z0-9])?$/;
/** A version: no `/`, `:`, `%`, space or `..` (semver and PEP 440 both fit). */
const VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9.+_!-]{0,127}$/;

export type RegistryFetch = (url: string, init: RequestInit) => Promise<Response>;

/** The publish-time lookup (`checkLockfile`'s `publishedAt`), per package manager. */
export interface RegistryMeta {
  publishedAt(manager: PackageManager, name: string, version: string): Promise<Date | null>;
}

/** Fails every lookup closed: no registry is reached (tests, and a service built without one). */
export const NO_REGISTRY_META: RegistryMeta = { publishedAt: async () => null };

/** The URL to read, or null when the name or version is not one the ecosystem allows. */
export function registryMetaUrl(manager: PackageManager, name: string, version: string): string | null {
  if (typeof name !== 'string' || typeof version !== 'string' || !VERSION_RE.test(version) || version.includes('..'))
    return null;
  if (manager === 'uv') {
    if (!PYPI_NAME_RE.test(name)) return null;
    return `https://pypi.org/pypi/${encodeURIComponent(name)}/${encodeURIComponent(version)}/json`;
  }
  if (!NPM_NAME_RE.test(name) || name.includes('..')) return null;
  // A scoped name is one segment with its `/` encoded (the registry's own form).
  return `https://registry.npmjs.org/${encodeURIComponent(name)}`;
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

function time(v: unknown): Date | null {
  if (typeof v !== 'string' || !ISO_RE.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function obj(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** The publish time in an answer's JSON, or null. Data only: nothing else of the answer is kept. */
export function publishTimeOf(manager: PackageManager, version: string, body: unknown): Date | null {
  if (manager === 'uv') {
    // `/pypi/<name>/<version>/json`: the earliest upload of that release's files.
    const urls = obj(body)?.urls;
    if (!Array.isArray(urls) || urls.length === 0) return null;
    let first: Date | null = null;
    for (const u of urls) {
      const t = time(obj(u)?.upload_time_iso_8601);
      if (t === null) return null;
      if (first === null || t < first) first = t;
    }
    return first;
  }
  const times = obj(obj(body)?.time);
  return times && Object.hasOwn(times, version) ? time(times[version]) : null;
}

/** The lookups over `fetch` (tests pass a fake; nothing here reaches a host the table does not name). */
export function registryMeta(o: { fetch?: RegistryFetch; timeoutMs?: number } = {}): RegistryMeta {
  const doFetch: RegistryFetch = o.fetch ?? ((url, init) => fetch(url, init));
  const timeoutMs = o.timeoutMs ?? REGISTRY_TIMEOUT_MS;
  return {
    async publishedAt(manager, name, version) {
      const url = registryMetaUrl(manager, name, version);
      if (url === null) return null;
      const host = new URL(url).host;
      if (!(REGISTRY_META_HOSTS as readonly string[]).includes(host)) return null;
      let res: Response;
      try {
        res = await doFetch(url, {
          method: 'GET',
          headers: { accept: 'application/json' },
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        return null;
      }
      try {
        if (!res.ok) return null;
        const declared = Number(res.headers.get('content-length') ?? '0');
        if (declared > REGISTRY_ANSWER_MAX_BYTES) return null;
        const bytes = Buffer.from(await res.arrayBuffer());
        if (bytes.length > REGISTRY_ANSWER_MAX_BYTES) return null;
        return publishTimeOf(manager, version, JSON.parse(bytes.toString('utf8')));
      } catch {
        return null;
      } finally {
        await res.body?.cancel().catch(() => undefined);
      }
    },
  };
}
