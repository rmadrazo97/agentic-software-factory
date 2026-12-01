// Turning a verified body into fixed fields. Parsing happens only after the size cap and the
// signature check. Anything outside the fixed shape is rejected, never trimmed (TRG-1).
import type { ResolvedSource } from './config.js';
import type { AlertFieldSpec, AlertFieldValue, GithubWakeEvent } from './contract.js';

/** IDs: no spaces, no prose. Letters, digits and `._:-`, starting with a letter or digit, ≤ 64. */
export const ALERT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
export const ALERT_HEX_RE = /^[0-9a-f]{1,128}$/;

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Strict UTF-8 (no BOM) JSON whose top level is an object, else `null`. */
export function parseJsonObject(body: Uint8Array): Record<string, unknown> | null {
  if (body.length >= 3 && body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf) return null;
  let text: string;
  try {
    text = decoder.decode(body);
  } catch {
    return null;
  }
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  return v as Record<string, unknown>;
}

function own(o: Record<string, unknown>, k: string): unknown {
  return Object.hasOwn(o, k) ? o[k] : undefined;
}

export function checkAlertValue(spec: AlertFieldSpec, v: unknown): v is AlertFieldValue {
  switch (spec.kind) {
    case 'id':
      return typeof v === 'string' && ALERT_ID_RE.test(v);
    case 'hex':
      return typeof v === 'string' && ALERT_HEX_RE.test(v);
    case 'number':
      // Finite only (JSON `1e400` parses to Infinity); an integer must be exact.
      return typeof v === 'number' && Number.isFinite(v) && (!Number.isInteger(v) || Number.isSafeInteger(v));
    case 'bool':
      return typeof v === 'boolean';
  }
}

/** Every key declared, every value of its kind, every required key present; else `null`. */
export function alertFields(
  src: ResolvedSource,
  body: Record<string, unknown>,
): Readonly<Record<string, AlertFieldValue>> | null {
  const out: Record<string, AlertFieldValue> = Object.create(null);
  for (const k of Object.keys(body)) {
    const spec = src.fields.get(k);
    if (!spec) return null;
    const v = body[k];
    if (!checkAlertValue(spec, v)) return null;
    out[k] = v;
  }
  for (const [k, spec] of src.fields) if (spec.required && !Object.hasOwn(out, k)) return null;
  return Object.freeze(out);
}

function positiveInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
}

/**
 * Lookup narrowing for a GitHub wake-up: the repository's numeric ID and the pull request or issue
 * number, when the event has them. Only integers leave this function. A present-but-wrong value
 * rejects the delivery (`null`); an absent one is just absent.
 */
export function githubLookup(
  event: GithubWakeEvent,
  body: Record<string, unknown>,
): { repositoryId?: number; number?: number } | null {
  const out: { repositoryId?: number; number?: number } = {};
  const repo = own(body, 'repository');
  if (repo !== undefined) {
    if (typeof repo !== 'object' || repo === null || Array.isArray(repo)) return null;
    const id = own(repo as Record<string, unknown>, 'id');
    if (!positiveInt(id)) return null;
    out.repositoryId = id;
  }
  const holder =
    event === 'pull_request' || event === 'pull_request_review' || event === 'pull_request_review_comment'
      ? 'pull_request'
      : event === 'issues' || event === 'issue_comment'
        ? 'issue'
        : null;
  if (holder) {
    const h = own(body, holder);
    if (h !== undefined) {
      if (typeof h !== 'object' || h === null || Array.isArray(h)) return null;
      const n = own(h as Record<string, unknown>, 'number');
      if (!positiveInt(n)) return null;
      out.number = n;
    }
  }
  return out;
}
