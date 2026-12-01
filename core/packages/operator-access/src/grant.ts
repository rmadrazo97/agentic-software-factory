// Host-session grants (operator model, "Access without standing rights"; plan v0.8 §11, OP-1).
// A grant covers one client, links one work item and lasts 30 minutes by default. Reading needs no
// approver. Writing needs one: a colleague, or the client's contact; at a solo firm only the client's
// contact. Nobody approves their own grant. Pure functions: the caller passes `now` and stores the
// returned values; nothing here reads a clock, a file or the network.

import { createHash } from 'node:crypto';
import { bindCredential, boundClient, type CredentialLedger, validateRegistry } from './credentials.js';
import { ok, type Result, refuse } from './result.js';
import type { ClientRecord, Firm, GrantScope } from './types.js';

/** Operator model: "30 minutes by default [S-457]". */
export const GRANT_DEFAULT_MINUTES = 30;
/** *(ours)* AWS STS refuses sessions under 15 minutes. */
export const GRANT_MIN_MINUTES = 15;
/** *(ours)* The draft's "at most 60 minutes"; a longer job takes a second grant. */
export const GRANT_MAX_MINUTES = 60;
/** *(ours)* A write request nobody approves within an hour goes stale; the operator asks again. */
export const REQUEST_TTL_MINUTES = 60;

/** v0.8 3.2 `WorkItemKeySchema`: `<prefix>-<n>`, so `ASF-n` and `GH-n` both parse. */
export const WORK_ITEM_KEY = /^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}$/;
/** Grant IDs double as the cloud session name (AWS `RoleSessionName`: `[\w+=,.@-]{2,64}`). */
export const GRANT_ID = /^g-[a-z0-9]{8,32}$/;

const MINUTE = 60_000;

export interface GrantRequestInput {
  /** Caller-generated, random. */
  id: string;
  clientId: string;
  /** Opaque ID of the operator asking. */
  requester: string;
  scope: GrantScope;
  workItem: string;
  minutes?: number;
  /** The fresh SSH key the session will push (EC2 Instance Connect). Bound to this client. */
  sshKeyFingerprint: string;
}

export interface GrantRequest {
  id: string;
  clientId: string;
  requester: string;
  scope: GrantScope;
  workItem: string;
  minutes: number;
  sshKeyFingerprint: string;
  principalArn: string;
  requestedAt: Date;
}

export interface Approval {
  requestId: string;
  /** `requestDigest(request)`: an approval names exactly what it approves, so it cannot be moved. */
  requestDigest: string;
  approver: string;
}

export interface Grant {
  request: GrantRequest;
  approval: (Approval & { at: Date }) | null;
  /** Null while a write grant waits for its approver. */
  startsAt: Date | null;
  endsAt: Date | null;
  revokedAt: Date | null;
}

export type GrantStatus = 'pending' | 'stale' | 'active' | 'not-started' | 'expired' | 'revoked';

export interface GrantContext {
  firm: Firm;
  clients: readonly ClientRecord[];
  /** Every grant the firm holds, any client; used for the one-client-at-a-time rule. */
  grants: readonly Grant[];
  ledger: CredentialLedger;
}

/** Canonical SHA-256 of the fields an approver sees. */
export function requestDigest(r: GrantRequest): string {
  const canonical = JSON.stringify([
    'asf-grant-v1',
    r.id,
    r.clientId,
    r.requester,
    r.scope,
    r.workItem,
    r.minutes,
    r.sshKeyFingerprint,
    r.principalArn,
    r.requestedAt.toISOString(),
  ]);
  return createHash('sha256').update(canonical).digest('hex');
}

export function grantStatus(g: Grant, now: Date): GrantStatus {
  if (g.revokedAt !== null && g.revokedAt.getTime() <= now.getTime()) return 'revoked';
  if (g.startsAt === null || g.endsAt === null) {
    const age = now.getTime() - g.request.requestedAt.getTime();
    return age > REQUEST_TTL_MINUTES * MINUTE ? 'stale' : 'pending';
  }
  if (now.getTime() < g.startsAt.getTime()) return 'not-started';
  if (now.getTime() >= g.endsAt.getTime()) return 'expired';
  return 'active';
}

/** The grant, if it may be used at `now`; otherwise why not. Every use of a grant goes through this. */
export function requireActive(g: Grant, now: Date): Result<Grant> {
  switch (grantStatus(g, now)) {
    case 'active':
      return ok(g);
    case 'pending':
    case 'stale':
      return refuse('grant-pending', 'a write grant needs its approver first');
    case 'not-started':
      return refuse('grant-not-started', 'the window has not opened');
    case 'expired':
      return refuse('grant-expired', 'the window has closed');
    case 'revoked':
      return refuse('grant-revoked', 'the grant was revoked');
  }
}

function clientOf(ctx: GrantContext, id: string): ClientRecord | undefined {
  return ctx.clients.find((c) => c.id === id);
}

/**
 * Validates a request and issues the grant. A read grant is active at once; a write grant waits for
 * `approveGrant`. Returns the ledger with the session's SSH key bound to this client.
 */
export function requestGrant(
  input: GrantRequestInput,
  ctx: GrantContext,
  now: Date,
): Result<{ grant: Grant; ledger: CredentialLedger }> {
  if (!GRANT_ID.test(input.id)) return refuse('bad-grant-id', 'grant id must match g-[a-z0-9]{8,32}');
  if (ctx.grants.some((g) => g.request.id === input.id)) return refuse('bad-grant-id', 'grant id already used');
  if (!WORK_ITEM_KEY.test(input.workItem)) return refuse('bad-work-item', 'a grant links one work item key');
  const minutes = input.minutes ?? GRANT_DEFAULT_MINUTES;
  if (!Number.isInteger(minutes) || minutes < GRANT_MIN_MINUTES || minutes > GRANT_MAX_MINUTES) {
    return refuse('bad-duration', `minutes must be an integer from ${GRANT_MIN_MINUTES} to ${GRANT_MAX_MINUTES}`);
  }
  if (input.scope !== 'read' && input.scope !== 'write') return refuse('bad-scope', 'scope is read or write');

  const registry = validateRegistry(ctx.clients);
  if (!registry.ok) return registry;
  const client = clientOf(ctx, input.clientId);
  if (!client) return refuse('unknown-client', 'no such client');
  if (!ctx.firm.members.includes(input.requester)) return refuse('requester-not-operator', 'only our operators ask');
  if (ctx.clients.some((c) => c.contacts.some((p) => ctx.firm.members.includes(p)))) {
    return refuse('registry-conflict', 'an operator is also listed as a client contact');
  }

  // One client at a time per operator: an open grant elsewhere would let one session bridge two clients.
  for (const g of ctx.grants) {
    if (g.request.requester !== input.requester || g.request.clientId === input.clientId) continue;
    const s = grantStatus(g, now);
    if (s === 'active' || s === 'pending' || s === 'not-started') {
      return refuse('other-client-grant-active', 'close or let expire the grant on the other client first');
    }
  }

  // The principal must be this client's, in the ledger and in the registry.
  const principal = { kind: 'aws-principal' as const, id: client.principalArn };
  const owner = boundClient(ctx.ledger, principal) ?? boundClient(registry.value, principal);
  if (owner !== client.id) return refuse('credential-other-client', 'the principal is bound to another client');
  let ledger = ctx.ledger;
  for (const ref of [principal, { kind: 'ssh-key' as const, id: input.sshKeyFingerprint }]) {
    const bound = bindCredential(ledger, ref, client.id);
    if (!bound.ok) return bound;
    ledger = bound.value;
  }

  const request: GrantRequest = {
    id: input.id,
    clientId: client.id,
    requester: input.requester,
    scope: input.scope,
    workItem: input.workItem,
    minutes,
    sshKeyFingerprint: input.sshKeyFingerprint,
    principalArn: client.principalArn,
    requestedAt: now,
  };
  const grant: Grant =
    input.scope === 'read'
      ? {
          request,
          approval: null,
          startsAt: now,
          endsAt: new Date(now.getTime() + minutes * MINUTE),
          revokedAt: null,
        }
      : { request, approval: null, startsAt: null, endsAt: null, revokedAt: null };
  return ok({ grant, ledger });
}

/**
 * Approves a pending write grant. The window opens at approval: `now` to `now + minutes`.
 * Refused: a read grant, a decided or stale request, an approval naming another request, the
 * requester approving themself, an unknown approver, another client's contact, and at a solo firm
 * anyone but this client's contact.
 */
export function approveGrant(g: Grant, approval: Approval, ctx: GrantContext, now: Date): Result<Grant> {
  const r = g.request;
  if (r.scope === 'read') return refuse('approval-not-needed', 'reading needs no approver');
  if (g.approval !== null || g.revokedAt !== null) return refuse('already-decided', 'the request is decided');
  const status = grantStatus(g, now);
  if (status === 'stale') return refuse('request-stale', 'ask again');
  if (status !== 'pending') return refuse('already-decided', 'the request is decided');
  if (approval.requestId !== r.id || approval.requestDigest !== requestDigest(r)) {
    return refuse('approval-mismatch', 'the approval names another request');
  }
  if (approval.approver === r.requester) return refuse('self-approval', 'nobody approves their own grant');

  const client = clientOf(ctx, r.clientId);
  if (!client) return refuse('unknown-client', 'no such client');
  const isContact = client.contacts.includes(approval.approver);
  const isOtherContact = ctx.clients.some((c) => c.id !== client.id && c.contacts.includes(approval.approver));
  const isColleague = ctx.firm.members.includes(approval.approver);
  const solo = new Set(ctx.firm.members).size <= 1;

  if (isOtherContact && !isContact) return refuse('approver-other-client', "another client's contact");
  if (!isContact && !isColleague) return refuse('unknown-approver', "not a colleague or this client's contact");
  if (solo && !isContact) return refuse('solo-needs-client-contact', "a solo firm's write grant needs the client");

  return ok({
    ...g,
    approval: { ...approval, at: now },
    startsAt: now,
    endsAt: new Date(now.getTime() + r.minutes * MINUTE),
  });
}

/** Ends a grant early. Revoking twice keeps the first time. */
export function revokeGrant(g: Grant, now: Date): Grant {
  return g.revokedAt !== null ? g : { ...g, revokedAt: now };
}
