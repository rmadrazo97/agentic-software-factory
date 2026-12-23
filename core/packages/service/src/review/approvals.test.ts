// GitHub sign-in, plan item 11: the approvals the poller counts with `access.fromGitHub` on (pure parts).
import type { Review } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import type { RoleReading } from '../people/roles.js';
import { classify, judgeApprovals, latestByAuthor, ownedFiles, type Requester, requesterOf } from './approvals.js';

const HEAD = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
const OWNER = 1;
const WRITER = 2;
const READER = 3;
const MAINTAINER = 4;

let nextId = 100;
function review(authorId: number, state: Review['state'], commitSha = HEAD): Review {
  nextId += 1;
  return { id: nextId, authorId, state, commitSha, body: '' };
}

const role = (r: 'read' | 'triage' | 'write' | 'maintain' | 'admin'): RoleReading => ({ kind: 'role', role: r });
const ROLES = new Map<number, RoleReading>([
  [OWNER, role('admin')],
  [WRITER, role('write')],
  [READER, role('read')],
  [MAINTAINER, role('maintain')],
]);
const none = new Set<number>();
const base = { roles: ROLES, headSha: HEAD, handled: none, requester: new Set([OWNER]) as Requester };

describe('requesterOf (plan item 11, guard 1)', () => {
  const store = (links: Record<string, number>, fails = false) => ({
    forgeIdOf: async (opaque: string) => {
      if (fails) throw new Error('down');
      return links[opaque] ?? null;
    },
  });
  const ctx = (s: ReturnType<typeof store>) => ({ store: s }) as unknown as Parameters<typeof requesterOf>[0];
  const door = { requesterId: OWNER, requester: 'p-writer', eventKind: null };

  it("a door's item: both the owner in requesterId and the person who asked are the requester", async () => {
    expect(await requesterOf(ctx(store({ 'p-writer': WRITER })), door)).toEqual(new Set([OWNER, WRITER]));
  });

  it('a requester that cannot be resolved, or a store that fails, is unknown', async () => {
    expect(await requesterOf(ctx(store({})), door)).toBe('unknown');
    expect(await requesterOf(ctx(store({ 'p-writer': WRITER }, true)), door)).toBe('unknown');
  });

  it('an event item has no requester; an item with only requesterId has that one', async () => {
    expect(await requesterOf(ctx(store({})), { ...door, eventKind: 'dependency' as never })).toEqual(new Set());
    expect(await requesterOf(ctx(store({})), { ...door, requester: null })).toEqual(new Set([OWNER]));
  });
});

describe('classify (plan item 11)', () => {
  it("each person's latest approve or request-changes review is theirs; comments never count", () => {
    const a = review(WRITER, 'changes_requested');
    const b = review(WRITER, 'approved');
    const c = review(WRITER, 'commented');
    expect(latestByAuthor([c, a, b])).toEqual([b]);
  });

  it('a dismissed review is no decision, and an earlier one of its author does not come back', () => {
    const none = { kind: 'none', why: 'no-approval' };
    const dismissed = () => review(WRITER, 'dismissed');
    expect(latestByAuthor([review(WRITER, 'approved'), dismissed(), review(WRITER, 'commented')])).toEqual([]);
    expect(classify({ ...base, reviews: [dismissed()] })).toEqual(none);
    expect(classify({ ...base, reviews: [review(WRITER, 'approved'), dismissed()] })).toEqual(none);
    const asked = review(WRITER, 'changes_requested');
    expect(classify({ ...base, reviews: [asked, dismissed()] })).toEqual(none);
    expect(classify({ ...base, reviews: [asked, dismissed()], handled: new Set([asked.id]) })).toEqual(none);
    // Not a hold either, when the role of its author cannot be read.
    expect(classify({ ...base, roles: new Map(), reviews: [dismissed()] })).toEqual(none);
    // A new decision after it counts, and another person's stands.
    const again = [asked, dismissed(), review(WRITER, 'approved')];
    expect(classify({ ...base, reviews: again })).toMatchObject({ kind: 'approvals' });
    expect(classify({ ...base, reviews: [review(MAINTAINER, 'approved'), dismissed()] })).toMatchObject({
      kind: 'approvals',
      counted: [{ role: 'maintain' }],
    });
  });

  it("a write person's approval of the head counts; read and none never do", () => {
    expect(classify({ ...base, reviews: [review(WRITER, 'approved')] })).toMatchObject({
      kind: 'approvals',
      counted: [{ role: 'write' }],
    });
    expect(classify({ ...base, reviews: [review(READER, 'approved')] })).toEqual({ kind: 'none', why: 'no-approval' });
    expect(classify({ ...base, reviews: [review(99, 'approved')] })).toEqual({ kind: 'none', why: 'no-approval' });
    expect(
      classify({ ...base, roles: new Map([[WRITER, { kind: 'none' }]]), reviews: [review(WRITER, 'approved')] }),
    ).toEqual({ kind: 'none', why: 'no-approval' });
  });

  it('an approval counts only on the head', () => {
    expect(classify({ ...base, reviews: [review(WRITER, 'approved', OLD)] })).toEqual({
      kind: 'none',
      why: 'not-head',
    });
  });

  it('guard 1: the requester may not approve their own item, unless admin', () => {
    const mine = { ...base, requester: new Set([WRITER]) };
    expect(classify({ ...mine, reviews: [review(WRITER, 'approved')] })).toEqual({ kind: 'none', why: 'own-item' });
    expect(classify({ ...mine, requester: new Set([MAINTAINER]), reviews: [review(MAINTAINER, 'approved')] })).toEqual({
      kind: 'none',
      why: 'own-item',
    });
    // The one-person install: the owner (admin) approves the item they asked for.
    expect(classify({ ...base, reviews: [review(OWNER, 'approved')] })).toMatchObject({ kind: 'approvals' });
    // A door's item names the owner in `requesterId` and the person who asked in `requester`: either one is the requester.
    const both = { ...base, requester: new Set([OWNER, WRITER]) };
    expect(classify({ ...both, reviews: [review(WRITER, 'approved')] })).toEqual({ kind: 'none', why: 'own-item' });
    expect(classify({ ...both, reviews: [review(OWNER, 'approved')] })).toMatchObject({ kind: 'approvals' });
    // Another person's approval of the requester's item counts.
    expect(classify({ ...mine, reviews: [review(WRITER, 'approved'), review(MAINTAINER, 'approved')] })).toMatchObject({
      kind: 'approvals',
      counted: [{ role: 'maintain' }],
    });
  });

  it('a requester that cannot be resolved leaves only an admin approval counting', () => {
    const unknown = { ...base, requester: 'unknown' as const };
    expect(classify({ ...unknown, reviews: [review(WRITER, 'approved')] })).toEqual({ kind: 'none', why: 'own-item' });
    expect(classify({ ...unknown, reviews: [review(OWNER, 'approved')] })).toMatchObject({ kind: 'approvals' });
    // An item with no requester (an event or agent item): nobody is the requester.
    expect(classify({ ...base, requester: new Set<number>(), reviews: [review(WRITER, 'approved')] })).toMatchObject({
      kind: 'approvals',
    });
  });

  it("a write person's request for changes starts one fix, then holds the merge until withdrawn", () => {
    const req = review(WRITER, 'changes_requested');
    const ok = review(OWNER, 'approved');
    expect(classify({ ...base, reviews: [req, ok] })).toEqual({ kind: 'fix', review: req });
    expect(classify({ ...base, handled: new Set([req.id]), reviews: [req, ok] })).toEqual({
      kind: 'none',
      why: 'handled',
    });
    // Withdrawn by that person's later approval: the approvals count again.
    expect(
      classify({ ...base, handled: new Set([req.id]), reviews: [req, ok, review(WRITER, 'approved')] }),
    ).toMatchObject({ kind: 'approvals' });
  });

  it("a read person's request for changes starts nothing; one whose role cannot be read holds the merge", () => {
    expect(
      classify({ ...base, reviews: [review(READER, 'changes_requested'), review(OWNER, 'approved')] }),
    ).toMatchObject({ kind: 'approvals' });
    const roles = new Map(ROLES).set(WRITER, { kind: 'unreadable' });
    // Ahead of another person's open request too: nothing is recorded as acted on this tick.
    expect(
      classify({
        ...base,
        roles,
        reviews: [review(WRITER, 'changes_requested'), review(MAINTAINER, 'changes_requested')],
      }),
    ).toEqual({ kind: 'none', why: 'role-unreadable' });
    expect(
      classify({ ...base, roles, reviews: [review(WRITER, 'changes_requested'), review(OWNER, 'approved')] }),
    ).toEqual({ kind: 'none', why: 'role-unreadable' });
  });

  it('of two open requests for changes, the latest is acted on', () => {
    const a = review(WRITER, 'changes_requested');
    const b = review(MAINTAINER, 'changes_requested');
    expect(classify({ ...base, reviews: [a, b] })).toEqual({ kind: 'fix', review: b });
  });
});

describe('judgeApprovals (plan item 11)', () => {
  const w = { review: review(WRITER, 'approved'), role: 'write' as const };
  const o = { review: review(OWNER, 'approved'), role: 'admin' as const };

  it('unreadable rules count nothing', () => {
    expect(judgeApprovals([w], null)).toEqual({ kind: 'none', why: 'rules-unreadable' });
    expect(judgeApprovals([w], { approvals: 0, codeOwners: null })).toEqual({ kind: 'none', why: 'rules-unreadable' });
  });

  it('no review required: the factory still needs one approval', () => {
    expect(judgeApprovals([], { approvals: 0, codeOwners: 'not-required' })).toEqual({ kind: 'none', why: 'too-few' });
    expect(judgeApprovals([w], { approvals: 0, codeOwners: 'not-required' })).toEqual({
      kind: 'merge',
      review: w.review,
      approver: { forgeId: WRITER, role: 'write', reviewId: w.review.id },
    });
  });

  it("the ruleset's required count must be met", () => {
    expect(judgeApprovals([w], { approvals: 2, codeOwners: 'not-required' })).toEqual({ kind: 'none', why: 'too-few' });
    expect(judgeApprovals([w, o], { approvals: 2, codeOwners: 'not-required' })).toMatchObject({
      kind: 'merge',
      approver: { forgeId: OWNER, role: 'admin' },
    });
  });

  it('code owner review: every owned file needs an approval by one of its owners, who is the one named', () => {
    const ownerOnly = { approvals: 0, codeOwners: [new Set([OWNER])] };
    expect(judgeApprovals([w], ownerOnly)).toEqual({ kind: 'none', why: 'no-code-owner' });
    expect(judgeApprovals([w, o], ownerOnly)).toMatchObject({ kind: 'merge', approver: { forgeId: OWNER } });
    // An owner nobody could resolve (an unknown login): no approval meets it.
    expect(judgeApprovals([w, o], { approvals: 0, codeOwners: [new Set<number>()] })).toEqual({
      kind: 'none',
      why: 'no-code-owner',
    });
    // No file is owned: nothing more is asked.
    expect(judgeApprovals([w], { approvals: 0, codeOwners: [] })).toMatchObject({
      kind: 'merge',
      approver: { forgeId: WRITER },
    });
    // A team the writer is in owns the file.
    expect(judgeApprovals([w], { approvals: 0, codeOwners: [new Set([WRITER, 7])] })).toMatchObject({
      kind: 'merge',
      approver: { forgeId: WRITER },
    });
  });
});

describe('ownedFiles (plan item 11)', () => {
  it('the last matching rule wins; a rule with no owner owns nothing', () => {
    const text = '* @owner\n/docs/ @org/docs\n/docs/free.md\n';
    expect(ownedFiles(text, ['src/a.ts', 'docs/x.md', 'docs/free.md'])).toEqual([['@owner'], ['@org/docs']]);
    expect(ownedFiles('', ['src/a.ts'])).toEqual([]);
  });
});
