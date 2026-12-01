// Shared fixtures: two clients in two accounts, each with its own principal of ours. All IDs are
// made up; no account here exists.

import { EMPTY_LEDGER } from '../credentials.js';
import type { Grant, GrantContext, GrantRequestInput } from '../grant.js';
import type { ClientRecord, Firm } from '../types.js';

export const T0 = new Date('2026-12-01T10:00:00Z');
export const minutes = (n: number, from: Date = T0) => new Date(from.getTime() + n * 60_000);

export const OUR_ACCOUNT = '999900001111';

export const ACME: ClientRecord = {
  id: 'acme',
  accountId: '111111111111',
  region: 'eu-central-1',
  instanceId: 'i-0123456789abcdef0',
  principalArn: `arn:aws:iam::${OUR_ACCOUNT}:role/asf/operator-acme`,
  contacts: ['acme-contact-1'],
  loginUser: 'ubuntu',
};

export const GLOBEX: ClientRecord = {
  id: 'globex',
  accountId: '222222222222',
  region: 'eu-west-1',
  instanceId: 'i-0fedcba9876543210',
  principalArn: `arn:aws:iam::${OUR_ACCOUNT}:role/asf/operator-globex`,
  contacts: ['globex-contact-1'],
  loginUser: 'ec2-user',
};

export const CLIENTS = [ACME, GLOBEX] as const;

export const SOLO: Firm = { members: ['op-ana'] };
export const PAIR: Firm = { members: ['op-ana', 'op-ben'] };

/** Distinct, well-formed SSH SHA256 fingerprints (43 base64 characters). */
export function fingerprint(seed: string): string {
  const body = Buffer.from(seed.padEnd(32, '.')).toString('base64').replace(/=+$/, '');
  return `SHA256:${body.slice(0, 43).padEnd(43, 'A')}`;
}

export function ctx(firm: Firm = SOLO, grants: readonly Grant[] = []): GrantContext {
  return { firm, clients: CLIENTS, grants, ledger: EMPTY_LEDGER };
}

let n = 0;
export function input(over: Partial<GrantRequestInput> = {}): GrantRequestInput {
  n += 1;
  return {
    id: `g-${String(n).padStart(8, '0')}`,
    clientId: ACME.id,
    requester: 'op-ana',
    scope: 'read',
    workItem: 'GH-42',
    sshKeyFingerprint: fingerprint(`key-${n}`),
    ...over,
  };
}
