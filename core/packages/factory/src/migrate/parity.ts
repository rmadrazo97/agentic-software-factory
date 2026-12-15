// plan-ofs §1.4 item 2, §11.1 step 6 (WP2c): what the parity check sets aside, and the two
// documented normalisations of the legacy side. Pure. Used by the parity tests now and by
// `factory migrate` (WP6c) later.
import { FIXED_SECRET_NAMES, hookSecretName, runCredentialSecretName, serviceSecretName } from './secret-names.js';

/**
 * One difference the parity check sets aside (§1.4 item 2), each tied to the owner question that
 * would remove it. Applied to both sides before they are compared:
 * - `value`: the value at `path` is removed;
 * - `order`: the array at `path` is sorted by its elements' `by` key (the values are still compared);
 *   with `where`, only the matching elements are sorted, and they move after the others, whose
 *   order is still compared;
 * - `elements`: the array elements at `path` that `where` matches are removed;
 * - `fields`: the listed keys are removed from the array elements at `path` that `where` matches
 *   (their other keys are still compared).
 * `entries`: only these corpus entries (absent: every entry). `path` is dotted; `*` matches one segment.
 */
export type ParityIgnore = {
  readonly path: string;
  readonly question: string;
  readonly entries?: readonly string[];
} & (
  | { readonly kind: 'value' }
  | { readonly kind: 'order'; readonly by: string; readonly where?: (element: unknown) => boolean }
  | { readonly kind: 'elements'; readonly what: string; readonly where: (element: unknown) => boolean }
  | {
      readonly kind: 'fields';
      readonly what: string;
      readonly fields: readonly string[];
      readonly where: (element: unknown) => boolean;
    }
);

const isServiceSecretEntry = (e: unknown): boolean => isObj(e) && e.kind !== undefined && e.kind !== 'run';

/**
 * The differences parity sets aside today. §1.4 starts this list empty; each line here is a place
 * where the merged WP2b/WP6a code and the plan leave no way to keep a legacy value, and it names
 * the owner question in the WP2c PR (§16) that would remove it. Adding a line is an owner decision.
 */
export const PARITY_IGNORED_PATHS: readonly ParityIgnore[] = Object.freeze([
  {
    path: 'service.deploy.credentials',
    kind: 'fields',
    what: 'the registry facts of a service-secret entry (kind other than run)',
    fields: ['name', 'owner', 'rotatesOn', 'production'],
    where: isServiceSecretEntry,
    question:
      "Q1: row 18 makes a service secret a host binding; WP6a's binding keeps file, use and clientId, so the entry's name, owner, rotatesOn and production have no home",
  },
  {
    path: 'service.deploy.credentials',
    kind: 'order',
    by: 'file',
    where: isServiceSecretEntry,
    question:
      'Q18: a service-secret entry becomes a binding in the host.yaml secrets map, so its place among the credentials is not kept',
  },
  {
    path: 'service.deploy.hooks.sources',
    kind: 'order',
    by: 'name',
    entries: ['order-lost'],
    question: 'Q5: one webhooks/<name>.yaml per source, so the legacy order of hooks.sources is not kept',
  },
]);

/** The fake commit both sides of a parity check load at (§1.4). */
export const PARITY_COMMIT = 'c'.repeat(40);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The two normalisations of §1.4 item 2, applied to the legacy side's parsed service config (the
 * object `loadServiceConfig` returns) before it is compared:
 * 1. `spikeS3.mcpAuthMode` is folded into `oauth.mode` (§7.1 row 34): `oauth.mode` keeps its value,
 *    else takes `mcpAuthMode`; the key leaves `spikeS3` (and an emptied `spikeS3` goes).
 * 2. Secret file paths are replaced by their binding names (§11.1 step 4), and so is the registry
 *    name a hook source gives as its `secret` (the webhook names the binding, §6.6).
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
  // consoleApiTokenPath stays a host key with its path (WP6a: no door use names it).
  for (const key of ['apiTokenPath', 'slackApiTokenPath', 'slackTeamApiTokenPath'] as const) {
    if (typeof c[key] === 'string') c[key] = FIXED_SECRET_NAMES[key].name;
  }
  const d = c.deploy;
  if (isObj(d)) {
    if (isObj(d.modelKey)) d.modelKey.file = FIXED_SECRET_NAMES.modelKey.name;
    if (isObj(d.openrouterKey)) d.openrouterKey.file = FIXED_SECRET_NAMES.openrouterKey.name;
    if (isObj(d.sandbox) && typeof d.sandbox.apiKeyPath === 'string') {
      d.sandbox.apiKeyPath = FIXED_SECRET_NAMES.e2bApiKey.name;
    }
    // pages keep their token file paths in code (row 20 as WP6a landed it): nothing to replace.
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
    // A hook source names its secret by the binding (`webhooks/<name>.yaml secretName`, §6.6).
    for (const src of sources) {
      if (typeof src.secret === 'string') src.secret = hookSecretName(String(src.name));
    }
  }
  return c;
}

/**
 * What the parity check normalises on both sides (stronger than §1.4's normalisation 2, which
 * would hide a swapped binding): `spikeS3.mcpAuthMode` folded (normalisation 1), and a hook
 * source's `secret` (a registry name the OFS side cannot give back) replaced by the source's
 * binding name. Secret file paths stay paths, so each binding's file is compared where it lands.
 * WP6c: `deploy.ask: {}` is dropped, because `{}` and a left-out `ask` are one value to the service
 * (`DeployAskConfigSchema`: Ask on); the start merge writes an enabled ask automation as left out.
 * WP6c review: a `deploy` whose every key is null (the start merge's `{sandbox: null, proxy: null}`
 * for a cloud install with neither), a null one, and none (the legacy file with no deploy block) are
 * one value, and all three normalise to none.
 */
export function normaliseForParity(config: unknown): unknown {
  const c = foldMcpAuthMode(config);
  if (!isObj(c)) return c;
  if (isObj(c.deploy) && isObj(c.deploy.ask) && Object.keys(c.deploy.ask).length === 0) delete c.deploy.ask;
  if (c.deploy === null || (isObj(c.deploy) && Object.values(c.deploy).every((v) => v === null))) delete c.deploy;
  const d = c.deploy;
  const sources = isObj(d) && isObj(d.hooks) && Array.isArray(d.hooks.sources) ? (d.hooks.sources as Obj[]) : [];
  for (const src of sources) if (typeof src.secret === 'string') src.secret = hookSecretName(String(src.name));
  return c;
}

function segmentsMatch(pattern: readonly string[], path: readonly string[]): boolean {
  return pattern.length === path.length && pattern.every((s, i) => s === '*' || s === path[i]);
}

/** `value` with every ignore that applies to `entry` done (a copy; the input is not changed). */
export function applyParityIgnores(
  value: unknown,
  entry: string,
  ignores: readonly ParityIgnore[] = PARITY_IGNORED_PATHS,
): unknown {
  const root = structuredClone(value);
  for (const ig of ignores) {
    if (ig.entries && !ig.entries.includes(entry)) continue;
    const pattern = ig.path.split('.');
    const visit = (node: unknown, at: string[], parent: Obj | unknown[] | null, key: string | number | null) => {
      if (segmentsMatch(pattern, at)) {
        if (ig.kind === 'value') {
          if (Array.isArray(parent)) parent.splice(Number(key), 1);
          else if (parent && key !== null) delete (parent as Obj)[String(key)];
        } else if (Array.isArray(node)) {
          if (ig.kind === 'elements') {
            const kept = node.filter((e) => !ig.where(e));
            node.splice(0, node.length, ...kept);
          } else if (ig.kind === 'fields') {
            for (const e of node) if (isObj(e) && ig.where(e)) for (const f of ig.fields) delete e[f];
          } else {
            const where = ig.where ?? (() => true);
            const by = (e: unknown) => String(isObj(e) ? e[ig.by] : e);
            const moved = node.filter((e) => where(e));
            moved.sort((a, b) => (by(a) < by(b) ? -1 : by(a) > by(b) ? 1 : 0));
            node.splice(0, node.length, ...node.filter((e) => !where(e)), ...moved);
          }
        }
        return;
      }
      if (at.length >= pattern.length) return;
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) visit(node[i], [...at, String(i)], node, i);
      } else if (isObj(node)) for (const [k, v] of Object.entries(node)) visit(v, [...at, k], node, k);
    };
    visit(root, [], null, null);
  }
  return root;
}

/**
 * The dotted paths where `a` and `b` differ (deep, order-sensitive for arrays). Empty means parity
 * holds. Values are never returned, so a report can show secret-bearing paths safely.
 */
export function parityDiff(a: unknown, b: unknown): string[] {
  const out: string[] = [];
  const walk = (x: unknown, y: unknown, path: string): void => {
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
          out.push(p);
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
