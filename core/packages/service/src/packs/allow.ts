// `packs.allow` for a locked pack's git URL (plan-v0.3 §3.5, invariant 24). The resolve layer
// (spec) checks the lock against the policy first; `PackSource` checks again before any fetch, so
// a URL outside the allow list never reaches the forge.
import { type EffectiveConfig, OFFICIAL_PACK_PREFIX, type Repo, RepoSchema } from '@asf/api';
import { packUrlAllowed } from '@asf/spec';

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
 * Whether `url` passes `allow`: spec's `packUrlAllowed`, the one matcher resolve, apply and the run
 * start check share (review v0.3-security M2), so a line resolve accepts (a prefix, or a
 * `https://github.com/<owner>/*` pattern) is never refused later. On top, the URL must be a
 * fetchable pack URL (`packRepo`). A prefix matches on a path-segment boundary only:
 * `https://github.com/me` allows `https://github.com/me/core`, not `https://github.com/meteor/core`.
 */
export function packAllowed(url: string, allow: readonly string[]): boolean {
  return packRepo(url) !== null && packUrlAllowed(url, allow);
}

/** The `packs.allow` a config's pack is loaded under: its own, else the built-in default. */
export function packsAllowOf(config: Pick<EffectiveConfig, 'policy'>): readonly string[] {
  return config.policy.packsAllow ?? [OFFICIAL_PACK_PREFIX];
}
