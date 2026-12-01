// Grant rules (operator model "Access without standing rights"; plan v0.8 §11, OP-1): 30 minutes by
// default, one client per grant, an approver for writes, the solo-firm rule, no self-approval.

import { describe, expect, it } from 'vitest';
import {
  type Approval,
  approveGrant,
  GRANT_DEFAULT_MINUTES,
  type Grant,
  type GrantContext,
  grantStatus,
  REQUEST_TTL_MINUTES,
  requestDigest,
  requestGrant,
  requireActive,
  revokeGrant,
} from './grant.js';
import type { Result } from './result.js';
import { ACME, ctx, fingerprint, GLOBEX, input, minutes, PAIR, SOLO, T0 } from './testing/fixtures.js';

function value<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.refusal.code} ${r.refusal.detail}`);
  return r.value;
}

function code<T>(r: Result<T>): string {
  return r.ok ? 'ok' : r.refusal.code;
}

function approvalFor(g: Grant, approver: string): Approval {
  return { requestId: g.request.id, requestDigest: requestDigest(g.request), approver };
}

function pendingWrite(c: GrantContext = ctx(SOLO), over = {}): Grant {
  return value(requestGrant(input({ scope: 'write', ...over }), c, T0)).grant;
}

describe('request', () => {
  it('a read grant is active at once for 30 minutes by default, and expires at the end', () => {
    const { grant } = value(requestGrant(input(), ctx(), T0));
    expect(grant.request.minutes).toBe(GRANT_DEFAULT_MINUTES);
    expect(grant.startsAt).toEqual(T0);
    expect(grant.endsAt).toEqual(minutes(30));
    expect(grantStatus(grant, minutes(29.99))).toBe('active');
    expect(grantStatus(grant, minutes(30))).toBe('expired');
    expect(code(requireActive(grant, minutes(30)))).toBe('grant-expired');
    expect(code(requireActive(grant, minutes(-1)))).toBe('grant-not-started');
  });

  it('a write grant waits for its approver and is not usable before', () => {
    const g = pendingWrite();
    expect(g.startsAt).toBeNull();
    expect(grantStatus(g, T0)).toBe('pending');
    expect(code(requireActive(g, T0))).toBe('grant-pending');
  });

  it('refuses a malformed id, no work item, and durations outside 15 to 60 minutes', () => {
    expect(code(requestGrant(input({ id: 'G-UPPER' }), ctx(), T0))).toBe('bad-grant-id');
    expect(code(requestGrant(input({ id: 'g-has space' }), ctx(), T0))).toBe('bad-grant-id');
    for (const workItem of ['', '#42', 'gh-42', 'GH-0', 'GH-42 rm -rf', 'closes GH-1']) {
      expect(code(requestGrant(input({ workItem }), ctx(), T0)), workItem).toBe('bad-work-item');
    }
    for (const m of [0, 14, 61, 1440, 30.5, Number.NaN, -30]) {
      expect(code(requestGrant(input({ minutes: m }), ctx(), T0)), String(m)).toBe('bad-duration');
    }
    expect(code(requestGrant(input({ minutes: 60 }), ctx(), T0))).toBe('ok');
    expect(code(requestGrant(input({ scope: 'admin' as 'read' }), ctx(), T0))).toBe('bad-scope');
  });

  it('refuses a reused grant id', () => {
    const first = value(requestGrant(input({ id: 'g-aaaaaaaa' }), ctx(), T0)).grant;
    expect(code(requestGrant(input({ id: 'g-aaaaaaaa' }), ctx(SOLO, [first]), T0))).toBe('bad-grant-id');
  });

  it('only our operators request, only for a known client', () => {
    expect(code(requestGrant(input({ requester: 'acme-contact-1' }), ctx(), T0))).toBe('requester-not-operator');
    expect(code(requestGrant(input({ requester: 'stranger' }), ctx(), T0))).toBe('requester-not-operator');
    expect(code(requestGrant(input({ clientId: 'initech' }), ctx(), T0))).toBe('unknown-client');
  });

  it('binds the session key and the principal to the one client of the grant', () => {
    const { ledger } = value(requestGrant(input({ sshKeyFingerprint: fingerprint('k1') }), ctx(), T0));
    expect(ledger.get(`ssh-key:${fingerprint('k1')}`)).toBe(ACME.id);
    expect(ledger.get(`aws-principal:${ACME.principalArn}`)).toBe(ACME.id);
  });
});

describe('one client per grant, one client at a time', () => {
  it('an operator with an active grant on one client cannot open one on another', () => {
    const a = value(requestGrant(input({ clientId: ACME.id }), ctx(), T0)).grant;
    const r = requestGrant(input({ clientId: GLOBEX.id }), ctx(SOLO, [a]), minutes(10));
    expect(code(r)).toBe('other-client-grant-active');
    // After it expires, or once revoked, the other client is fine.
    expect(code(requestGrant(input({ clientId: GLOBEX.id }), ctx(SOLO, [a]), minutes(30)))).toBe('ok');
    const revoked = revokeGrant(a, minutes(5));
    expect(code(requestGrant(input({ clientId: GLOBEX.id }), ctx(SOLO, [revoked]), minutes(6)))).toBe('ok');
  });

  it('a pending write request elsewhere also blocks, until it goes stale', () => {
    const w = pendingWrite(ctx(PAIR), { clientId: GLOBEX.id });
    expect(code(requestGrant(input({ clientId: ACME.id }), ctx(PAIR, [w]), minutes(5)))).toBe(
      'other-client-grant-active',
    );
    expect(code(requestGrant(input({ clientId: ACME.id }), ctx(PAIR, [w]), minutes(REQUEST_TTL_MINUTES + 1)))).toBe(
      'ok',
    );
  });

  it("a colleague's grant on another client does not block mine", () => {
    const b = value(requestGrant(input({ clientId: GLOBEX.id, requester: 'op-ben' }), ctx(PAIR), T0)).grant;
    expect(code(requestGrant(input({ clientId: ACME.id }), ctx(PAIR, [b]), minutes(1)))).toBe('ok');
  });

  it('a session key used for one client is refused for another', () => {
    const key = fingerprint('shared-key');
    const first = value(requestGrant(input({ clientId: ACME.id, sshKeyFingerprint: key }), ctx(), T0));
    const later = { ...ctx(SOLO, [first.grant]), ledger: first.ledger };
    const r = requestGrant(input({ clientId: GLOBEX.id, sshKeyFingerprint: key }), later, minutes(31));
    expect(code(r)).toBe('credential-other-client');
  });

  it("a ledger that binds a client's principal elsewhere is refused", () => {
    const tampered: GrantContext = { ...ctx(), ledger: new Map([[`aws-principal:${ACME.principalArn}`, GLOBEX.id]]) };
    expect(code(requestGrant(input({ clientId: ACME.id }), tampered, T0))).toBe('credential-other-client');
  });

  it('a registry where one principal serves two clients is refused', () => {
    const shared = { ...GLOBEX, principalArn: ACME.principalArn };
    const bad: GrantContext = { ...ctx(), clients: [ACME, shared] };
    expect(code(requestGrant(input(), bad, T0))).toBe('credential-other-client');
  });

  it('an operator listed as a client contact is refused (they could approve themself)', () => {
    const bad: GrantContext = { ...ctx(PAIR), clients: [{ ...ACME, contacts: ['op-ben'] }, GLOBEX] };
    expect(code(requestGrant(input(), bad, T0))).toBe('registry-conflict');
  });
});

describe('approval', () => {
  it("solo firm: the client's contact approves, and the window opens at approval for the grant's minutes", () => {
    const g = pendingWrite(ctx(SOLO), { minutes: 20 });
    const a = value(approveGrant(g, approvalFor(g, 'acme-contact-1'), ctx(SOLO), minutes(3)));
    expect(a.startsAt).toEqual(minutes(3));
    expect(a.endsAt).toEqual(minutes(23));
    expect(grantStatus(a, minutes(22))).toBe('active');
    expect(code(requireActive(a, minutes(23)))).toBe('grant-expired');
  });

  it('self-approval is refused, at any firm size', () => {
    for (const firm of [SOLO, PAIR]) {
      const g = pendingWrite(ctx(firm));
      expect(code(approveGrant(g, approvalFor(g, 'op-ana'), ctx(firm), minutes(1)))).toBe('self-approval');
    }
  });

  it('solo firm: no one of ours can approve, only the client', () => {
    const g = pendingWrite(ctx(SOLO));
    // A "colleague" who is not in the firm is unknown; at a solo firm there is no colleague.
    expect(code(approveGrant(g, approvalFor(g, 'op-ben'), ctx(SOLO), minutes(1)))).toBe('unknown-approver');
  });

  it('a firm of two: a colleague or the client approves', () => {
    const g = pendingWrite(ctx(PAIR));
    expect(code(approveGrant(g, approvalFor(g, 'op-ben'), ctx(PAIR), minutes(1)))).toBe('ok');
    expect(code(approveGrant(g, approvalFor(g, 'acme-contact-1'), ctx(PAIR), minutes(1)))).toBe('ok');
  });

  it('a firm that shrinks to one falls back to the solo rule', () => {
    const g = pendingWrite(ctx(PAIR));
    const shrunk = { ...ctx(SOLO), firm: { members: ['op-ana'] } };
    expect(code(approveGrant(g, approvalFor(g, 'op-ben'), shrunk, minutes(1)))).toBe('unknown-approver');
    const both = { ...ctx(SOLO), firm: { members: ['op-ana', 'op-ana'] } };
    expect(code(approveGrant(g, approvalFor(g, 'op-ana'), both, minutes(1)))).toBe('self-approval');
  });

  it("another client's contact cannot approve", () => {
    const g = pendingWrite(ctx(SOLO));
    expect(code(approveGrant(g, approvalFor(g, 'globex-contact-1'), ctx(SOLO), minutes(1)))).toBe(
      'approver-other-client',
    );
  });

  it('an approval names one request: moved to another request, or to an edited one, it is refused', () => {
    const g1 = pendingWrite(ctx(PAIR));
    const g2 = pendingWrite(ctx(PAIR), { clientId: ACME.id });
    expect(code(approveGrant(g2, approvalFor(g1, 'op-ben'), ctx(PAIR), minutes(1)))).toBe('approval-mismatch');
    // Same id, but the request was edited after the approver saw it (longer, other client, other key).
    const a = approvalFor(g1, 'acme-contact-1');
    for (const edit of [
      { minutes: 60 },
      { clientId: GLOBEX.id, principalArn: GLOBEX.principalArn },
      { sshKeyFingerprint: fingerprint('swap') },
      { workItem: 'GH-43' },
    ]) {
      const edited: Grant = { ...g1, request: { ...g1.request, ...edit } };
      expect(code(approveGrant(edited, a, ctx(PAIR), minutes(1))), JSON.stringify(edit)).toBe('approval-mismatch');
    }
  });

  it('a stale request is refused, and an approval is used once', () => {
    const g = pendingWrite(ctx(SOLO));
    const a = approvalFor(g, 'acme-contact-1');
    expect(code(approveGrant(g, a, ctx(SOLO), minutes(REQUEST_TTL_MINUTES + 1)))).toBe('request-stale');
    const approved = value(approveGrant(g, a, ctx(SOLO), minutes(1)));
    expect(code(approveGrant(approved, a, ctx(SOLO), minutes(2)))).toBe('already-decided');
  });

  it('a revoked request cannot be approved; a read needs no approval', () => {
    const g = revokeGrant(pendingWrite(ctx(SOLO)), minutes(1));
    expect(code(approveGrant(g, approvalFor(g, 'acme-contact-1'), ctx(SOLO), minutes(2)))).toBe('already-decided');
    const r = value(requestGrant(input(), ctx(), T0)).grant;
    expect(code(approveGrant(r, approvalFor(r, 'acme-contact-1'), ctx(), minutes(1)))).toBe('approval-not-needed');
  });
});

describe('expiry and revocation', () => {
  it('revocation ends the grant at once, and the first revocation time stands', () => {
    const g = value(requestGrant(input(), ctx(), T0)).grant;
    const r = revokeGrant(revokeGrant(g, minutes(5)), minutes(20));
    expect(r.revokedAt).toEqual(minutes(5));
    expect(grantStatus(r, minutes(4))).toBe('active');
    expect(code(requireActive(r, minutes(5)))).toBe('grant-revoked');
  });

  it('no grant is active past its end, whatever the duration (property over 15..60 and random times)', () => {
    for (let m = 15; m <= 60; m++) {
      const g = value(requestGrant(input({ minutes: m }), ctx(), T0)).grant;
      for (let i = 0; i < 20; i++) {
        const t = minutes(Math.random() * 200 - 50);
        const active = grantStatus(g, t) === 'active';
        expect(active).toBe(t >= T0 && t < minutes(m));
      }
    }
  });
});
