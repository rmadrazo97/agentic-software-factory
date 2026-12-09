import { createHash } from 'node:crypto';
import type { BriefBody } from './steps.js';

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

/** A brief body as served (`status`'s brief view). */
export type ServedBriefBody = Omit<BriefBody, (typeof UNSERVED_BRIEF_FIELDS)[number]>;

/**
 * A stored brief body as served (`status`) and shown (CLI, accept page): without its unserved
 * fields. `status` serves exactly this, and `briefSha256` hashes exactly this, so the two cannot drift.
 */
export function servedBriefBody(body: BriefBody): ServedBriefBody {
  const served: BriefBody = { ...body };
  for (const f of UNSERVED_BRIEF_FIELDS) delete served[f];
  return served;
}

/**
 * The brief snapshot hash `accept` must name: SHA-256 hex of the canonical JSON of the served body
 * (`servedBriefBody`). Briefs only: it leaves out a brief's unserved fields, so it is not a general
 * hash of a JSON value (`canonicalJson` is). Issue #37: the hash binds what the person was shown to
 * what is accepted, so it names exactly the served body (X-1, inv-13), never the stored
 * classification beside it. For a body without `kind` and `risk` (every brief before AU-16) it is
 * the same hash as before.
 */
export function briefSha256(body: BriefBody): string {
  return createHash('sha256')
    .update(canonicalJson(servedBriefBody(body)), 'utf8')
    .digest('hex');
}
