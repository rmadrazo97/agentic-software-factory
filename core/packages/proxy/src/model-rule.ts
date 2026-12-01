// The model rule at the proxy (plan-v0.7 3.1, 3.2; inv-59, inv-62, inv-65): its checks and the one
// decision it makes per request. The key goes only on the bound host, `POST` and an exact path:
// the path before `?` equals a bound path byte for byte, never as a prefix, so
// `/v1/messages/batches` (no `usage`, bills later), `/v1//messages`, `/V1/messages`, a dot segment
// or an escape never carries it. Every header in `strip` (a name, or a prefix ending in `*`) is
// removed first, so a credential the sandbox sends never arrives; `stripValues` drops values of a
// list header. `decideModel` follows route-key's `decide` (the reference, `rules.ts`), which this
// package may not import (only seams and api: plan §8 wave B).
//
// The key is injected here though `INJECTION_MODE` is `off` (inv-54): the model key is the plan's
// own exception. `INJECTION_MODE` gates registered-credential rules (`sandbox.inject`) and the alpha
// `credential_injector` filter (L4); v0.6's ID-1 row: "injection stays off; v0.7 injects with a
// header-mutation filter and SDS instead". So the model rule injects whatever the constant says,
// and the Envoy side never uses `credential_injector` for it while the constant is `off`.
import { MAX_OPEN_CALLS, METER_MODES, type ModelRule, EGRESS_PLAN_RULES as R, type Refusal } from '@asf/seams';
import { hostProblem, normaliseHost } from './hosts.js';

/** A secret's name: an SDS resource and a file name (`render.ts`), never the value. */
export const SECRET_REF = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** An exact model path: `/` and plain segments only; no empty, dot or escaped segment, no query. */
export const MODEL_PATH = /^(?:\/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)+$/;
/** A strip entry: a lowercase header name, or a name prefix ending in `*` (at least two characters before it). */
export const STRIP_ENTRY = /^(?:[a-z0-9][a-z0-9-]{0,63}|[a-z0-9][a-z0-9-]{1,62}\*)$/;
const HEADER_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** Headers every model rule removes, whatever its own list says: both key headers and the sandbox's credentials. */
export const MODEL_CREDENTIAL_HEADERS = ['x-api-key', 'authorization', 'proxy-authorization', 'cookie'] as const;
/** The key header and the prefix written before the key, as pairs (`authorization` takes `Bearer `). */
const HEADER_PREFIX: Record<ModelRule['header'], ModelRule['valuePrefix']> = {
  'x-api-key': '',
  authorization: 'Bearer ',
};
/** Headers a `stripValues` entry may not name: framing, routing and the credentials (stripped whole). */
const RESERVED = new Set(['host', 'content-length', 'transfer-encoding', 'connection', ...MODEL_CREDENTIAL_HEADERS]);

function isPlainPath(p: unknown): p is string {
  return typeof p === 'string' && p.length <= 256 && MODEL_PATH.test(p) && !p.split('/').some((s) => /^\.+$/.test(s));
}

/** True when `name` (lower case) is in `strip`, by name or by a `prefix*` entry. */
export function stripped(strip: readonly string[], name: string): boolean {
  return strip.some((s) => {
    const e = s.toLowerCase();
    return e.endsWith('*') ? name.startsWith(e.slice(0, -1)) : name === e;
  });
}

/** A list header without the values that start with one of `prefixes` (any case); null when nothing is left. */
export function keptValues(v: string | readonly string[], prefixes: readonly string[]): string | null {
  const lower = prefixes.map((p) => p.toLowerCase());
  const values = (typeof v === 'string' ? [v] : [...v])
    .flatMap((x) => x.split(','))
    .map((x) => x.trim())
    .filter((x) => x.length > 0 && !lower.some((p) => x.toLowerCase().startsWith(p)));
  return values.length > 0 ? values.join(',') : null;
}

/** A list header with only the values that start with one of `prefixes` (any case); null when nothing is left. */
export function onlyValues(v: string | readonly string[], prefixes: readonly string[]): string | null {
  const lower = prefixes.map((p) => p.toLowerCase());
  const values = (typeof v === 'string' ? [v] : [...v])
    .flatMap((x) => x.split(','))
    .map((x) => x.trim())
    .filter((x) => x.length > 0 && lower.some((p) => x.toLowerCase().startsWith(p)));
  return values.length > 0 ? values.join(',') : null;
}

/** A `stripValues` / `keepValues` list: at most eight plain header names, each with plain prefixes. */
function valueRulesOk(sv: unknown): boolean {
  return (
    Array.isArray(sv) &&
    sv.length <= 8 &&
    sv.every(
      (s) =>
        typeof s === 'object' &&
        s !== null &&
        typeof s.header === 'string' &&
        HEADER_NAME.test(s.header) &&
        !RESERVED.has(s.header) &&
        Array.isArray(s.prefixes) &&
        s.prefixes.length > 0 &&
        s.prefixes.length <= 64 &&
        s.prefixes.every((p: unknown) => typeof p === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(p)),
    )
  );
}

/**
 * Every problem of one model rule's own fields (`bad-model-rule`, `bad-host`). Messages name the
 * field, never a value. A valid rule: a public host, `POST` only, one or more exact paths and
 * disjoint unmetered paths, `x-api-key` with no prefix or `authorization` with `Bearer `, a plain
 * `secretRef`, a strip list holding every credential header, concrete model IDs, a known mode,
 * `maxOpenCalls` 4.
 */
export function modelRuleProblems(rule: ModelRule): Refusal[] {
  const out: Refusal[] = [];
  const bad = (what: string) => out.push({ rule: R.badModelRule, message: `model: ${what}` });
  if (typeof rule !== 'object' || rule === null) {
    bad('not a rule');
    return out;
  }
  const host = typeof rule.host === 'string' ? normaliseHost(rule.host) : '';
  const hp = hostProblem(host);
  if (hp) out.push({ rule: R.badHost, message: `model.host is ${hp}` });
  else if (host !== rule.host) bad('host is not lower case');
  if (!Array.isArray(rule.methods) || rule.methods.length !== 1 || rule.methods[0] !== 'POST')
    bad('methods is not [POST]');
  const paths = Array.isArray(rule.paths) ? rule.paths : null;
  const unmetered = Array.isArray(rule.unmeteredPaths) ? rule.unmeteredPaths : null;
  if (!paths || paths.length === 0 || paths.length > 4 || !paths.every(isPlainPath))
    bad('paths are not exact plain paths');
  if (!unmetered || unmetered.length > 4 || !unmetered.every(isPlainPath))
    bad('unmeteredPaths are not exact plain paths');
  const all = [...(paths ?? []), ...(unmetered ?? [])];
  if (new Set(all).size !== all.length) bad('a path is listed twice');
  if (!Object.hasOwn(HEADER_PREFIX, rule.header) || HEADER_PREFIX[rule.header] !== rule.valuePrefix)
    bad('header and valuePrefix are not x-api-key with none or authorization with Bearer');
  if (typeof rule.secretRef !== 'string' || !SECRET_REF.test(rule.secretRef)) bad('secretRef is not a plain name');
  const strip = Array.isArray(rule.strip) ? rule.strip : null;
  if (!strip || strip.length > 64 || !strip.every((s) => typeof s === 'string' && STRIP_ENTRY.test(s)))
    bad('strip is not a list of lowercase header names or prefixes');
  else if (!MODEL_CREDENTIAL_HEADERS.every((h) => stripped(strip, h))) bad('strip keeps a credential header');
  if (!valueRulesOk(rule.stripValues)) bad('stripValues is not a list of header names and plain prefixes');
  if (!valueRulesOk(rule.keepValues)) bad('keepValues is not a list of header names and plain prefixes');
  const models = Array.isArray(rule.models) ? rule.models : null;
  if (
    !models ||
    models.length === 0 ||
    models.length > 16 ||
    !models.every((m) => typeof m === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(m))
  )
    bad('models is not a list of concrete model IDs');
  if (!(METER_MODES as readonly string[]).includes(rule.mode)) bad('mode is not a meter mode');
  if (rule.maxOpenCalls !== MAX_OPEN_CALLS) bad(`maxOpenCalls is not ${MAX_OPEN_CALLS}`);
  return out;
}

/** The MCP door rule's problems (inv-69): a port and one plain path. */
export function mcpRuleProblems(mcp: { port: number; path: string }): Refusal[] {
  const ok =
    typeof mcp === 'object' &&
    mcp !== null &&
    Number.isInteger(mcp.port) &&
    mcp.port >= 1 &&
    mcp.port <= 65535 &&
    isPlainPath(mcp.path);
  return ok ? [] : [{ rule: R.badMcpRule, message: 'mcp is not a port and one plain path' }];
}

/** One request to the model host as the proxy received it (TLS ended, or absolute form). */
export interface ModelRequest {
  method: string;
  /** The authority the request named (`host` or `host:443`). */
  host: string;
  /** The raw request target: path and optional query, exactly as received (no decoding, no merging). */
  target: string;
  headers: Readonly<Record<string, string | readonly string[] | undefined>>;
}

export type ModelDecision =
  | {
      ok: true;
      /** True for a metered path: `admit` before forwarding, one record after. */
      metered: boolean;
      /** The headers to forward: the request's minus `strip` and stripped values, plus the key. */
      headers: Record<string, string | string[]>;
    }
  | { ok: false; why: 'host' | 'method' | 'path' | 'fragment' };

/** The path part of a raw request target; the query and any fragment are ignored. */
export function pathOf(target: string): string {
  const q = target.search(/[?#]/);
  return q === -1 ? target : target.slice(0, q);
}

function sameHost(ruleHost: string, authority: string): boolean {
  const a = authority.toLowerCase();
  return a === ruleHost || a === `${ruleHost}:443`;
}

/**
 * Decides one request to the model host. Refused (403, no key): another host, any method but
 * `POST`, any path that is not a bound path byte for byte. Hop-by-hop handling is the caller's.
 */
export function decideModel(rule: ModelRule, req: ModelRequest, secret: string): ModelDecision {
  if (!sameHost(rule.host, req.host)) return { ok: false, why: 'host' };
  if (!(rule.methods as readonly string[]).includes(req.method)) return { ok: false, why: 'method' };
  // Review fix S8: a request target never carries a fragment. One that does is refused, so the
  // target forwarded is exactly the path checked plus its query.
  if (req.target.includes('#')) return { ok: false, why: 'fragment' };
  const path = pathOf(req.target);
  const metered = rule.paths.includes(path);
  if (!metered && !rule.unmeteredPaths.includes(path)) return { ok: false, why: 'path' };
  const headers: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(req.headers)) {
    const name = k.toLowerCase();
    if (
      v === undefined ||
      name === rule.header ||
      stripped(rule.strip, name) ||
      stripped(MODEL_CREDENTIAL_HEADERS, name)
    )
      continue;
    const strip = rule.stripValues.find((s) => s.header.toLowerCase() === name);
    const keep = rule.keepValues.find((s) => s.header.toLowerCase() === name);
    if (strip || keep) {
      // Review fix S1: values stripped by name, then (default deny) only the listed ones kept.
      let kept: string | null = strip ? keptValues(v, strip.prefixes) : typeof v === 'string' ? v : v.join(',');
      if (kept !== null && keep) kept = onlyValues(kept, keep.prefixes);
      if (kept) headers[name] = kept;
      continue;
    }
    headers[name] = typeof v === 'string' ? v : [...v];
  }
  headers[rule.header] = `${rule.valuePrefix}${secret}`;
  return { ok: true, metered, headers };
}
