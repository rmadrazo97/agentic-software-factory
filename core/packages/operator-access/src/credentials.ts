// No credential of ours spans two clients (operator invariant 1, inv-84). Every credential a grant
// uses is bound to exactly one client in a ledger; binding it to a second client is refused. A
// long-lived secret is refused outright: we keep no token on a laptop (operator model, §11).

import { ok, type Result, refuse } from './result.js';
import { type ClientRecord, OS_LOGIN_USER } from './types.js';

export type CredentialKind = 'aws-principal' | 'ssh-key';

export interface CredentialRef {
  kind: CredentialKind;
  id: string;
}

/** `<kind>:<id>` → client ID. Immutable: every bind returns a new ledger. */
export type CredentialLedger = ReadonlyMap<string, string>;

export const EMPTY_LEDGER: CredentialLedger = new Map();

/** An IAM role ARN. Users are refused (they hold passwords and access keys); so is an account root. */
const ROLE_ARN = /^arn:aws:iam::(\d{12}):role\/([\w+=,.@-]{1,64}(?:\/[\w+=,.@-]{1,64})*)$/;
const ANY_IAM_ARN = /^arn:aws:iam::(\d{12}):(root|user\/.+|role\/.+)$/;
/** OpenSSH SHA256 fingerprint, as `ssh-keygen -lf` prints it. */
const SSH_FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}$/;

/**
 * Prefixes of long-lived secrets we must never hold: AWS user access key IDs (`AKIA`; `ASIA` is a
 * temporary session key and also not ours to keep), GitHub tokens, private key blocks.
 */
const LONG_LIVED = [
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bASIA[0-9A-Z]{16}\b/,
  /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

/** Refuses any value that is, or contains, a long-lived secret. Used on every credential ID. */
export function refuseSecret(value: string): Result<void> {
  for (const re of LONG_LIVED) {
    if (re.test(value)) return refuse('long-lived-credential', 'a secret value, not a credential reference');
  }
  return ok(undefined);
}

/** The account of an IAM role ARN, or a refusal. Only a named role in one account is a principal. */
export function principalAccount(arn: string): Result<string> {
  const secret = refuseSecret(arn);
  if (!secret.ok) return secret;
  const any = ANY_IAM_ARN.exec(arn);
  if (any && any[2] === 'root') return refuse('broad-principal', 'an account root trusts every principal in it');
  if (any?.[2]?.startsWith('user/')) return refuse('long-lived-credential', 'an IAM user holds long-lived keys');
  if (any && arn.includes('*')) return refuse('broad-principal', 'a wildcard principal');
  const role = ROLE_ARN.exec(arn);
  if (!role?.[1]) return refuse('bad-credential', 'not an IAM role ARN');
  return ok(role[1]);
}

export function checkCredentialRef(ref: CredentialRef): Result<void> {
  const secret = refuseSecret(ref.id);
  if (!secret.ok) return secret;
  if (ref.kind === 'aws-principal') {
    const acct = principalAccount(ref.id);
    return acct.ok ? ok(undefined) : acct;
  }
  if (ref.kind === 'ssh-key') {
    return SSH_FINGERPRINT.test(ref.id) ? ok(undefined) : refuse('bad-credential', 'not an SSH SHA256 fingerprint');
  }
  return refuse('bad-credential', 'unknown credential kind');
}

function ledgerKey(ref: CredentialRef): string {
  return `${ref.kind}:${ref.id}`;
}

/** The client a credential is bound to, if any. */
export function boundClient(ledger: CredentialLedger, ref: CredentialRef): string | undefined {
  return ledger.get(ledgerKey(ref));
}

/**
 * Binds a credential to one client. Binding it again to the same client is a no-op; binding it to
 * another client is refused, whatever the order or the kind.
 */
export function bindCredential(
  ledger: CredentialLedger,
  ref: CredentialRef,
  clientId: string,
): Result<CredentialLedger> {
  const valid = checkCredentialRef(ref);
  if (!valid.ok) return valid;
  const existing = ledger.get(ledgerKey(ref));
  if (existing !== undefined && existing !== clientId) {
    return refuse('credential-other-client', `${ref.kind} already bound to another client`);
  }
  if (existing === clientId) return ok(ledger);
  const next = new Map(ledger);
  next.set(ledgerKey(ref), clientId);
  return ok(next);
}

const ACCOUNT_ID = /^\d{12}$/;
const INSTANCE_ID = /^i-(?:[0-9a-f]{8}|[0-9a-f]{17})$/;
const REGION = /^[a-z]{2}(?:-[a-z]+)+-\d$/;
const OPAQUE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;

/**
 * Checks the client registry as a whole: one client per account and per host, one principal per
 * client, and no principal living in another client's account. Returns the ledger with every
 * client's principal bound, so later grant checks start from it.
 */
export function validateRegistry(clients: readonly ClientRecord[]): Result<CredentialLedger> {
  const ids = new Set<string>();
  const accounts = new Map<string, string>();
  const instances = new Set<string>();
  const contacts = new Map<string, string>();
  for (const c of clients) {
    if (!OPAQUE_ID.test(c.id)) return refuse('registry-conflict', 'bad client id');
    if (ids.has(c.id)) return refuse('registry-conflict', 'duplicate client id');
    ids.add(c.id);
    if (!ACCOUNT_ID.test(c.accountId)) return refuse('registry-conflict', 'bad account id');
    if (accounts.has(c.accountId)) return refuse('registry-conflict', 'two clients share one account');
    accounts.set(c.accountId, c.id);
    if (!INSTANCE_ID.test(c.instanceId)) return refuse('registry-conflict', 'bad instance id');
    if (instances.has(`${c.accountId}/${c.instanceId}`)) return refuse('registry-conflict', 'duplicate host');
    instances.add(`${c.accountId}/${c.instanceId}`);
    if (!REGION.test(c.region)) return refuse('registry-conflict', 'bad region');
    if (!OS_LOGIN_USER.test(c.loginUser) || c.loginUser === 'root') {
      return refuse('registry-conflict', 'bad host login user');
    }
    if (c.contacts.length === 0) return refuse('registry-conflict', 'a client needs a named contact');
    for (const p of c.contacts) {
      if (!OPAQUE_ID.test(p)) return refuse('registry-conflict', 'bad contact id');
      const other = contacts.get(p);
      if (other !== undefined && other !== c.id) return refuse('registry-conflict', 'a contact of two clients');
      contacts.set(p, c.id);
    }
  }
  let ledger: CredentialLedger = EMPTY_LEDGER;
  for (const c of clients) {
    const acct = principalAccount(c.principalArn);
    if (!acct.ok) return acct;
    const home = accounts.get(acct.value);
    if (home !== undefined && home !== c.id) {
      return refuse('credential-other-client', "the principal lives in another client's account");
    }
    const bound = bindCredential(ledger, { kind: 'aws-principal', id: c.principalArn }, c.id);
    if (!bound.ok) return bound;
    ledger = bound.value;
  }
  return ok(ledger);
}
