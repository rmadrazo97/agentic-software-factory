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
  /**
   * The host's own login user (the cloud image's, e.g. `ubuntu`), the one a pass pushes its
   * one-minute key for. Decision 62: not a user of ours, never `root`; the same for both scopes.
   */
  loginUser: string;
}

export type GrantScope = 'read' | 'write';
export const GRANT_SCOPES = ['read', 'write'] as const satisfies readonly GrantScope[];

/**
 * Decision 62: operator access is the cloud-managed 30-minute pass only. Read and write are two
 * cloud roles (`asf-operator-read`, `asf-operator-write`; write needs a client contact's approval at
 * a solo firm), never two OS users: the install adds no user or key of ours, and the pass logs in as
 * the host's own login user (`ClientRecord.loginUser`). The session hook logs every session; the
 * cloud audit log names the role.
 */
export const OS_LOGIN_USER = /^[a-z_][a-z0-9_-]{0,31}$/;
