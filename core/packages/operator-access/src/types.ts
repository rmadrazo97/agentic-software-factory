// The records the grant rules read. People are opaque IDs (v0.8 3.5): no name or login here.

/** Our firm: the operators (opaque IDs). One member means a solo firm (operator model, defaults per size). */
export interface Firm {
  members: readonly string[];
}

/**
 * One client: the cloud account that holds its Line A host, the host itself, the one principal of
 * ours that may be granted access there, and the client's own contacts (opaque IDs) who may approve
 * a write grant. One client per account, one host per client (decision 16).
 */
export interface ClientRecord {
  id: string;
  /** The client's cloud account (AWS: 12 digits). The client is its owner. */
  accountId: string;
  region: string;
  /** The Line A host (AWS: `i-` followed by 8 or 17 hex digits). */
  instanceId: string;
  /**
   * The principal of ours this client trusts for grants. Used for this client only: the credential
   * checks refuse it anywhere else (operator invariant 1).
   */
  principalArn: string;
  /** The client's named contacts: approvers of a write grant at a solo firm. */
  contacts: readonly string[];
}

export type GrantScope = 'read' | 'write';
export const GRANT_SCOPES = ['read', 'write'] as const satisfies readonly GrantScope[];

/**
 * *(ours)* The host OS users a grant may push a key for: `asf-read` has no sudo, `asf-ops` has.
 * The session hook maps them to the event's `user` class; any other user is `other`.
 */
export const OPERATOR_OS_USERS = { read: 'asf-read', write: 'asf-ops' } as const satisfies Record<GrantScope, string>;
