// Every decision in this package returns a value, never throws: a refusal carries a fixed code and
// a short fixed-vocabulary detail, so a caller can log it without copying free text.

/** Why a grant, an approval, a document or a credential was refused. Fixed list. */
export const REFUSALS = [
  // grant request
  'bad-grant-id',
  'bad-work-item',
  'bad-duration',
  'bad-scope',
  'unknown-client',
  'requester-not-operator',
  'other-client-grant-active',
  // approval
  'approval-not-needed',
  'already-decided',
  'request-stale',
  'approval-mismatch',
  'self-approval',
  'unknown-approver',
  'approver-other-client',
  'solo-needs-client-contact',
  // grant state
  'grant-pending',
  'grant-expired',
  'grant-revoked',
  'grant-not-started',
  // credentials
  'bad-credential',
  'long-lived-credential',
  'broad-principal',
  'credential-other-client',
  'registry-conflict',
  // cloud documents
  'document-unsafe',
  // session hook
  'hook-line-unreadable',
] as const;
export type RefusalCode = (typeof REFUSALS)[number];

export interface Refusal {
  code: RefusalCode;
  detail: string;
}

export type Result<T> = { ok: true; value: T } | { ok: false; refusal: Refusal };

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function refuse<T = never>(code: RefusalCode, detail: string): Result<T> {
  return { ok: false, refusal: { code, detail } };
}
