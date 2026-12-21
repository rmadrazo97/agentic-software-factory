// GitHub sign-in, plan item 10: the merge basis names the approving person (`merge.decision`).
import { describe, expect, it } from 'vitest';
import { LOG_EVENTS, MERGE_APPROVER_ROLES, MERGE_BASES } from './events.js';
import { GITHUB_ROLES } from './roles.js';
import { AUTO_MERGE_REFUSALS } from './states.js';

const row = LOG_EVENTS['merge.decision'];
const OPAQUE = '0b1e5c3a-7d2f-4e8a-9c61-5f0a2b3c4d5e';
const SHA = 'a'.repeat(40);
const base = { tier: 'full-review', merged: true, check: 'merged', mergeSha: SHA } as const;

describe('merge.decision names the approving person (sign-in plan item 10)', () => {
  it('has three bases; the owner basis stays', () => {
    expect(MERGE_BASES).toEqual(['owner', 'approval', 'auto']);
  });

  it("counts GitHub's write and above", () => {
    expect(MERGE_APPROVER_ROLES).toEqual(GITHUB_ROLES.slice(GITHUB_ROLES.indexOf('write')));
  });

  it('a row written before item 10 still parses', () => {
    expect(row.safeParse(base).success).toBe(true);
    expect(row.safeParse({ ...base, merged: false, check: 'not-owner', mergeSha: null }).success).toBe(true);
  });

  it("the owner basis names the owner's opaque ID, or nobody when the link cannot be read", () => {
    expect(row.safeParse({ ...base, basis: 'owner', approverId: OPAQUE, reviewId: 7 }).success).toBe(true);
    expect(row.safeParse({ ...base, basis: 'owner' }).success).toBe(true);
  });

  it('the approval basis names the approver, the review and a role of write or above', () => {
    for (const r of ['write', 'maintain', 'admin'] as const) {
      expect(
        row.safeParse({ ...base, basis: 'approval', approverId: OPAQUE, reviewId: 7, approverRole: r }).success,
      ).toBe(true);
    }
    for (const r of ['read', 'triage'] as const) {
      expect(row.safeParse({ ...base, basis: 'approval', approverId: OPAQUE, approverRole: r }).success).toBe(false);
    }
    expect(row.safeParse({ ...base, basis: 'approval', approverRole: 'write' }).success).toBe(false);
    expect(row.safeParse({ ...base, basis: 'approval', approverId: OPAQUE }).success).toBe(false);
  });

  it('never a forge ID, a login or an unknown role', () => {
    expect(row.safeParse({ ...base, basis: 'owner', approverId: 12345 }).success).toBe(false);
    expect(row.safeParse({ ...base, basis: 'owner', approverId: 'octocat' }).success).toBe(false);
    expect(
      row.safeParse({ ...base, basis: 'approval', approverId: OPAQUE, approverRole: 'ship' as never }).success,
    ).toBe(false);
  });

  it('auto names nobody; a role only on approval; a review only with its approver', () => {
    expect(row.safeParse({ ...base, basis: 'auto' }).success).toBe(true);
    expect(row.safeParse({ ...base, basis: 'auto', approverId: OPAQUE }).success).toBe(false);
    expect(row.safeParse({ ...base, approverId: OPAQUE }).success).toBe(false);
    expect(row.safeParse({ ...base, basis: 'owner', approverId: OPAQUE, approverRole: 'admin' }).success).toBe(false);
    expect(row.safeParse({ ...base, basis: 'owner', reviewId: 7 }).success).toBe(false);
    expect(row.safeParse({ ...base, basis: 'person' as never }).success).toBe(false);
  });

  it('carries the fix-round guard of §5.5 as an auto-merge refusal', () => {
    expect(AUTO_MERGE_REFUSALS).toContain('fix-by-non-admin');
  });
});
