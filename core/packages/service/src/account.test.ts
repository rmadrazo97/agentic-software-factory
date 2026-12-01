// v0.8 correctness review 1: an install on a client organisation serves the organisation's repos
// (the configured owner is a person, not the account); without one, the owner's own account.
import { describe, expect, it } from 'vitest';
import { inLinkedAccount, linkedAccount } from './account.js';

const OWNER = { login: 'Ana', id: 501 };

describe('the linked account', () => {
  it("is deploy.organisation when set, else the owner's own", () => {
    expect(linkedAccount({ owner: OWNER, deploy: undefined })).toEqual({ login: 'Ana', id: 501 });
    expect(linkedAccount({ owner: OWNER, deploy: { organisation: 'acme' } as never })).toEqual({
      login: 'acme',
      id: null,
    });
    // The owner's own account named as the organisation keeps the ID check.
    expect(linkedAccount({ owner: OWNER, deploy: { organisation: 'ana' } as never })).toEqual({
      login: 'Ana',
      id: 501,
    });
  });

  it("a client organisation's repo is in the account; the owner's personal repo is not", () => {
    const org = { owner: OWNER, deploy: { organisation: 'acme' } as never };
    expect(inLinkedAccount(org, { owner: 'ACME' })).toBe(true);
    expect(inLinkedAccount(org, { owner: 'acme' }, 9999)).toBe(true);
    expect(inLinkedAccount(org, { owner: 'Ana' })).toBe(false);
    const own = { owner: OWNER, deploy: undefined };
    expect(inLinkedAccount(own, { owner: 'ana' }, 501)).toBe(true);
    expect(inLinkedAccount(own, { owner: 'ana' }, 502)).toBe(false);
    expect(inLinkedAccount(own, { owner: 'acme' })).toBe(false);
  });
});
