import { createHash } from 'node:crypto';

/** JSON with object keys sorted at every level; arrays keep their order. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v !== null && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      const x = (v as Record<string, unknown>)[k];
      if (x !== undefined) out[k] = sortKeys(x);
    }
    return out;
  }
  return v;
}

/**
 * The fields a stored brief body may carry that are never served: triage's classification (AU-16
 * `kind`, `risk`; `StoredBriefBodySchema`). They are stored beside the served body for the rules
 * and the merge gate, and shown from the `brief.classified` row, never as part of the brief.
 */
export const UNSERVED_BRIEF_FIELDS = ['kind', 'risk'] as const;

/** A stored brief body as served (`status`) and shown (CLI, accept page): without its unserved fields. */
export function servedBriefBody(body: unknown): unknown {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return body;
  const served: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  for (const f of UNSERVED_BRIEF_FIELDS) delete served[f];
  return served;
}

/**
 * The brief snapshot hash `accept` must name: SHA-256 hex of the canonical JSON of the served body
 * (`servedBriefBody`). Issue #37: the hash binds what the person was shown to what is accepted, so
 * it names exactly the served body (X-1, inv-13), never the stored classification beside it. For a
 * body without `kind` and `risk` (every brief before AU-16) it is the same hash as before.
 */
export function briefSha256(body: unknown): string {
  return createHash('sha256')
    .update(canonicalJson(servedBriefBody(body)), 'utf8')
    .digest('hex');
}
