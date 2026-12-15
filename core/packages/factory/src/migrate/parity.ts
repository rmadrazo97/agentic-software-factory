// plan-ofs §1.4 item 2, §11.1 step 6 (WP2c): what the parity check may ignore, and the two
// documented normalisations of the legacy side. Pure. Used by the parity tests now and by
// `factory migrate` (WP6c) later.
import { FIXED_SECRET_NAMES, hookSecretName, runCredentialSecretName, serviceSecretName } from './secret-names.js';

/**
 * JSON paths (dotted, `*` for any key or index) the parity comparison ignores. It starts empty
 * (§1.4): both sides load at the fake commit `'c'.repeat(40)`. Adding a path is an owner decision.
 */
export const PARITY_IGNORED_PATHS: readonly string[] = Object.freeze([]);

/** The fake commit both sides of a parity check load at (§1.4). */
export const PARITY_COMMIT = 'c'.repeat(40);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The two normalisations of §1.4 item 2, applied to the legacy side's parsed service config (the
 * object `loadServiceConfig` returns) before it is compared:
 * 1. `spikeS3.mcpAuthMode` is folded into `oauth.mode` (§7.1 row 34): `oauth.mode` keeps its value,
 *    else takes `mcpAuthMode`; the key leaves `spikeS3` (and an emptied `spikeS3` goes).
 * 2. Secret file paths are replaced by their binding names (§11.1 step 4).
 * Returns a new object; the input is not changed.
 */
export function normaliseLegacyServiceConfig(config: unknown): unknown {
  return secretPathsToBindingNames(foldMcpAuthMode(config));
}

/** §1.4 normalisation 1 (§7.1 row 34): `spikeS3.mcpAuthMode` folded into `oauth.mode`. Returns a copy. */
export function foldMcpAuthMode(config: unknown): unknown {
  if (!isObj(config)) return config;
  const c = structuredClone(config);
  const spike = c.spikeS3;
  if (isObj(spike) && Object.hasOwn(spike, 'mcpAuthMode')) {
    if (isObj(c.oauth) && c.oauth.mode === undefined) c.oauth.mode = spike.mcpAuthMode;
    delete spike.mcpAuthMode;
    if (Object.keys(spike).length === 0) delete c.spikeS3;
  }
  return c;
}

/** §1.4 normalisation 2 (§11.1 step 4): each secret file path replaced by its binding name. Returns a copy. */
export function secretPathsToBindingNames(config: unknown): unknown {
  if (!isObj(config)) return config;
  const c = structuredClone(config);
  if (isObj(c.githubApp) && typeof c.githubApp.privateKeyPath === 'string') {
    c.githubApp.privateKeyPath = FIXED_SECRET_NAMES.githubAppPrivateKey.name;
  }
  for (const key of ['apiTokenPath', 'slackApiTokenPath', 'slackTeamApiTokenPath', 'consoleApiTokenPath'] as const) {
    if (typeof c[key] === 'string') c[key] = FIXED_SECRET_NAMES[key].name;
  }
  const d = c.deploy;
  if (isObj(d)) {
    if (isObj(d.modelKey)) d.modelKey.file = FIXED_SECRET_NAMES.modelKey.name;
    if (isObj(d.openrouterKey)) d.openrouterKey.file = FIXED_SECRET_NAMES.openrouterKey.name;
    if (isObj(d.sandbox) && typeof d.sandbox.apiKeyPath === 'string') {
      d.sandbox.apiKeyPath = FIXED_SECRET_NAMES.e2bApiKey.name;
    }
    if (isObj(d.pages)) {
      for (const [side, fixed] of [
        ['ours', FIXED_SECRET_NAMES.pagesOurs],
        ['client', FIXED_SECRET_NAMES.pagesClient],
      ] as const) {
        const p = d.pages[side];
        if (isObj(p) && typeof p.file === 'string') p.file = fixed.name;
      }
    }
    const sources = isObj(d.hooks) && Array.isArray(d.hooks.sources) ? (d.hooks.sources as Obj[]) : [];
    const sourceOf = new Map(sources.map((s) => [String(s.secret), String(s.name)]));
    if (Array.isArray(d.credentials)) {
      for (const e of d.credentials as Obj[]) {
        const name = String(e.name);
        if (e.kind === undefined || e.kind === 'run') e.file = runCredentialSecretName(name);
        else if (e.kind === 'hook-secret' && sourceOf.has(name)) e.file = hookSecretName(sourceOf.get(name) as string);
        else e.file = serviceSecretName(name);
      }
    }
  }
  return c;
}

/** True when `path` (dotted) matches an entry of `PARITY_IGNORED_PATHS` (`*` matches one segment). */
export function parityIgnored(path: string, ignored: readonly string[] = PARITY_IGNORED_PATHS): boolean {
  const segs = path.split('.');
  return ignored.some((p) => {
    const ps = p.split('.');
    return ps.length === segs.length && ps.every((s, i) => s === '*' || s === segs[i]);
  });
}

/**
 * The dotted paths where `a` and `b` differ (deep, order-sensitive for arrays), minus the ignored
 * ones. Empty means parity holds. Values are never returned, so a report can show secret-bearing
 * paths safely.
 */
export function parityDiff(a: unknown, b: unknown, ignored: readonly string[] = PARITY_IGNORED_PATHS): string[] {
  const out: string[] = [];
  const walk = (x: unknown, y: unknown, path: string): void => {
    if (path !== '' && parityIgnored(path, ignored)) return;
    if (Array.isArray(x) && Array.isArray(y)) {
      if (x.length !== y.length) out.push(`${path}(length)`);
      for (let i = 0; i < Math.min(x.length, y.length); i++) walk(x[i], y[i], path ? `${path}.${i}` : String(i));
      return;
    }
    if (isObj(x) && isObj(y)) {
      const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
      for (const k of [...keys].sort()) {
        const p = path ? `${path}.${k}` : k;
        if (!Object.hasOwn(x, k) || !Object.hasOwn(y, k)) {
          if (!parityIgnored(p, ignored)) out.push(p);
          continue;
        }
        walk(x[k], y[k], p);
      }
      return;
    }
    if (!Object.is(x, y)) out.push(path || '(root)');
  };
  walk(a, b, '');
  return out;
}
