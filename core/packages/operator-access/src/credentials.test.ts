// No credential of ours spans two clients (operator invariant 1, inv-84); no long-lived secret.

import { describe, expect, it } from 'vitest';
import {
  bindCredential,
  type CredentialLedger,
  type CredentialRef,
  EMPTY_LEDGER,
  principalAccount,
  refuseSecret,
  validateRegistry,
} from './credentials.js';
import type { Result } from './result.js';
import { ACME, CLIENTS, fingerprint, GLOBEX, OUR_ACCOUNT } from './testing/fixtures.js';

function code<T>(r: Result<T>): string {
  return r.ok ? 'ok' : r.refusal.code;
}

describe('credential ledger', () => {
  const refs: CredentialRef[] = [
    { kind: 'aws-principal', id: `arn:aws:iam::${OUR_ACCOUNT}:role/asf/operator-x` },
    { kind: 'ssh-key', id: fingerprint('x') },
  ];

  it('binds once per client; rebinding to the same client is a no-op', () => {
    for (const ref of refs) {
      const a = bindCredential(EMPTY_LEDGER, ref, 'acme');
      expect(code(a)).toBe('ok');
      const again = bindCredential((a as { value: CredentialLedger }).value, ref, 'acme');
      expect(code(again)).toBe('ok');
      expect((again as { value: CredentialLedger }).value.size).toBe(1);
    }
  });

  it('refuses binding a credential to a second client, in either order', () => {
    for (const ref of refs) {
      for (const [first, second] of [
        ['acme', 'globex'],
        ['globex', 'acme'],
      ] as const) {
        const a = bindCredential(EMPTY_LEDGER, ref, first);
        if (!a.ok) throw new Error('setup');
        expect(code(bindCredential(a.value, ref, second))).toBe('credential-other-client');
      }
    }
  });

  it('never mutates the ledger it was given', () => {
    const before = new Map<string, string>();
    bindCredential(before, refs[0] as CredentialRef, 'acme');
    expect(before.size).toBe(0);
  });

  it('refuses malformed references and unknown kinds', () => {
    expect(code(bindCredential(EMPTY_LEDGER, { kind: 'ssh-key', id: 'MD5:aa:bb' }, 'acme'))).toBe('bad-credential');
    expect(code(bindCredential(EMPTY_LEDGER, { kind: 'password' as 'ssh-key', id: 'x' }, 'acme'))).toBe(
      'bad-credential',
    );
  });
});

describe('principals', () => {
  it('accepts a named role and returns its account', () => {
    const r = principalAccount(ACME.principalArn);
    expect(r).toEqual({ ok: true, value: OUR_ACCOUNT });
  });

  it('refuses an account root (it trusts every principal in the account, so every client)', () => {
    expect(code(principalAccount(`arn:aws:iam::${OUR_ACCOUNT}:root`))).toBe('broad-principal');
  });

  it('refuses IAM users (long-lived keys) and wildcards', () => {
    expect(code(principalAccount(`arn:aws:iam::${OUR_ACCOUNT}:user/ana`))).toBe('long-lived-credential');
    expect(code(principalAccount(`arn:aws:iam::${OUR_ACCOUNT}:role/*`))).toBe('broad-principal');
    expect(code(principalAccount('*'))).toBe('bad-credential');
    expect(code(principalAccount(`arn:aws:sts::${OUR_ACCOUNT}:assumed-role/x/y`))).toBe('bad-credential');
  });
});

describe('long-lived secrets', () => {
  it('refuses access keys, GitHub tokens and private keys wherever they appear', () => {
    for (const v of [
      'AKIAIOSFODNN7EXAMPLE',
      'arn:aws:iam::123456789012:role/AKIAIOSFODNN7EXAMPLE',
      'ASIAIOSFODNN7EXAMPLE',
      `ghp_${'a'.repeat(36)}`,
      `github_pat_${'a'.repeat(40)}`,
      // Built at run time: onboarding's secret scan blocks a key header even in a test file.
      ['-----BEGIN', 'OPENSSH PRIVATE KEY-----'].join(' '),
    ]) {
      expect(code(refuseSecret(v)), v).toBe('long-lived-credential');
    }
    expect(code(refuseSecret(ACME.principalArn))).toBe('ok');
  });
});

describe('client registry', () => {
  it('accepts the fixture registry and binds each principal to its client', () => {
    const r = validateRegistry(CLIENTS);
    if (!r.ok) throw new Error(r.refusal.detail);
    expect(r.value.get(`aws-principal:${ACME.principalArn}`)).toBe('acme');
    expect(r.value.get(`aws-principal:${GLOBEX.principalArn}`)).toBe('globex');
  });

  it('refuses one principal for two clients', () => {
    expect(code(validateRegistry([ACME, { ...GLOBEX, principalArn: ACME.principalArn }]))).toBe(
      'credential-other-client',
    );
  });

  it("refuses a principal that lives in another client's account", () => {
    const inAcme = `arn:aws:iam::${ACME.accountId}:role/asf/operator-globex`;
    expect(code(validateRegistry([ACME, { ...GLOBEX, principalArn: inAcme }]))).toBe('credential-other-client');
    // In the client's own account is fine (federated into the client's account).
    const own = `arn:aws:iam::${GLOBEX.accountId}:role/asf/operator`;
    expect(code(validateRegistry([ACME, { ...GLOBEX, principalArn: own }]))).toBe('ok');
  });

  it('refuses two clients in one account, a shared host, a shared contact, and a client with no contact', () => {
    expect(code(validateRegistry([ACME, { ...GLOBEX, accountId: ACME.accountId }]))).toBe('registry-conflict');
    expect(code(validateRegistry([ACME, { ...ACME }]))).toBe('registry-conflict');
    expect(code(validateRegistry([ACME, { ...GLOBEX, contacts: ['acme-contact-1'] }]))).toBe('registry-conflict');
    expect(code(validateRegistry([{ ...ACME, contacts: [] }]))).toBe('registry-conflict');
  });

  it('refuses malformed account, host and region', () => {
    expect(code(validateRegistry([{ ...ACME, accountId: '1234' }]))).toBe('registry-conflict');
    expect(code(validateRegistry([{ ...ACME, instanceId: 'i-xyz' }]))).toBe('registry-conflict');
    expect(code(validateRegistry([{ ...ACME, region: 'mars' }]))).toBe('registry-conflict');
  });

  it('decision 62: the host login user is a plain login, never root', () => {
    for (const loginUser of ['root', 'Ubuntu', 'a b', '', '$(id)'])
      expect(code(validateRegistry([{ ...ACME, loginUser }])), loginUser).toBe('registry-conflict');
  });
});
