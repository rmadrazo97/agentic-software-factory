import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { DecisionNonceSchema, OPTIONAL_ACTIONS } from './actions.js';
import {
  BRIEF_REFUSAL_CHECKS,
  DECISION_REFUSAL_ACTIONS,
  DECISION_REFUSAL_CHECKS,
  LOG_EVENTS,
  parseLogEntry,
} from './events.js';
import { ReviewAppSchema } from './host.js';
import {
  ApproveInputSchema,
  REVIEW_ACTIONS,
  REVIEW_CAN_RULES,
  REVIEW_LIMITS,
  REVIEW_REFUSAL_CHECKS,
  REVIEW_REFUSAL_RULES,
  REVIEW_STATES,
  RequestChangesInputSchema,
  ReviewCardInputSchema,
  ReviewCardOutputSchema,
  ReviewSubmitOutputSchema,
} from './review-actions.js';
import { ACTION_ROLES } from './roles.js';
import { STEP_LIMITS } from './steps.js';

const HEAD = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
const NONCE = 'N'.repeat(43);
const AT = '2026-12-21T10:00:00.000Z';
// Invented people, apps and repositories only.
const card = {
  key: 'SHOP-12',
  app: 'shop',
  pr: { number: 7, url: 'https://github.com/example-org/shop/pull/7' },
  headSha: HEAD,
  checks: 'green',
  reviewApp: { clientId: 'Iv23liREVIEW' },
  can: { approve: null, requestChanges: null },
  ifApprove: 'merges',
  ifChanges: { round: 1, limit: 2, onExhausted: 'review', thenNeedsPerson: true },
  reviews: [
    {
      reviewId: 101,
      login: 'helper-two',
      state: 'changes_requested',
      headSha: OLD,
      onHead: false,
      at: AT,
      url: 'https://github.com/example-org/shop/pull/7#pullrequestreview-101',
      note: 'Please keep the old route working.',
    },
  ],
  mine: null,
} as const;
const approve = { key: 'SHOP-12', headSha: HEAD, nonce: NONCE, userToken: 'ghu_identity', reviewToken: 'ghu_review' };

describe('reviews from the console: the contract (spec SA/RV §4.1, RV-1)', () => {
  it('the three actions take these schemas; the two reviews share one answer', () => {
    expect(OPTIONAL_ACTIONS.reviewCard.input).toBe(ReviewCardInputSchema);
    expect(OPTIONAL_ACTIONS.reviewCard.output).toBe(ReviewCardOutputSchema);
    expect(OPTIONAL_ACTIONS.approve.input).toBe(ApproveInputSchema);
    expect(OPTIONAL_ACTIONS.requestChanges.input).toBe(RequestChangesInputSchema);
    expect(OPTIONAL_ACTIONS.approve.output).toBe(ReviewSubmitOutputSchema);
    expect(OPTIONAL_ACTIONS.requestChanges.output).toBe(ReviewSubmitOutputSchema);
    expect(ACTION_ROLES.reviewCard).toEqual({ scope: 'app', role: 'read' });
    expect(ACTION_ROLES.approve).toEqual({ scope: 'app', role: 'write' });
    expect(ACTION_ROLES.requestChanges).toEqual({ scope: 'app', role: 'write' });
  });

  it('the local nonce and client ID patterns are the ones actions.ts and host.ts take', () => {
    const nonce = ApproveInputSchema.shape.nonce;
    for (const v of [NONCE, 'a_-'.repeat(14).concat('x'), 'x'.repeat(42), 'x'.repeat(44), 'x'.repeat(42).concat('=')]) {
      expect(nonce.safeParse(v).success, v).toBe(DecisionNonceSchema.safeParse(v).success);
    }
    const ids = ['Iv23liREVIEW', 'a.b_c-d', '', 'x'.repeat(65), 'has space', 'Iv1.abc/def'];
    for (const v of ids) {
      const here = ReviewCardOutputSchema.safeParse({ ...card, reviewApp: { clientId: v } }).success;
      expect(here, v).toBe(ReviewAppSchema.safeParse({ clientId: v }).success);
    }
  });

  it('no refusal enum grows: every rule maps onto a check the decision row already takes', () => {
    for (const a of REVIEW_ACTIONS) expect(DECISION_REFUSAL_ACTIONS as readonly string[]).toContain(a);
    expect(REVIEW_REFUSAL_RULES.length).toBe(Object.keys(REVIEW_REFUSAL_CHECKS).length);
    for (const r of REVIEW_REFUSAL_RULES) {
      expect(DECISION_REFUSAL_CHECKS as readonly string[], r).toContain(REVIEW_REFUSAL_CHECKS[r]);
    }
    // The spec's table (§4.1): the finer rule is in the answer, the row keeps its check.
    expect(REVIEW_REFUSAL_CHECKS).toMatchObject({
      'role-none': 'not-owner',
      'role-too-low': 'not-owner',
      'role-unreadable': 'not-owner',
      'role-owner-only': 'not-owner',
      'review-app-not-installed': 'review-rejected',
      'not-in-review': 'not-waiting',
      'note-secret': 'note-unredacted',
      'head-moved': 'head-moved',
      'self-review': 'self-review',
      'review-token': 'review-token',
    });
    // The digest's refusal list (X-1) is untouched by these rules.
    for (const c of ['head-moved', 'self-review', 'review-token', 'review-rejected'])
      expect(BRIEF_REFUSAL_CHECKS as readonly string[]).not.toContain(c);
    // A card's reason not to offer a button is a rule the action would refuse with, or `sign-in-again`
    // (the console has no signed-in person: no call is made at all).
    for (const r of REVIEW_CAN_RULES) {
      if (r !== 'sign-in-again') expect(REVIEW_REFUSAL_RULES as readonly string[], r).toContain(r);
    }
  });

  it('the note cap is the fix step’s reviewText cap', () => {
    expect(REVIEW_LIMITS.note).toBe(STEP_LIMITS.reviewText);
  });
});

describe('reviewCard', () => {
  it('takes a key only', () => {
    expect(ReviewCardInputSchema.parse({ key: 'SHOP-12' })).toEqual({ key: 'SHOP-12' });
    for (const bad of [{}, { key: 'shop-12' }, { key: 'SHOP-12', repo: 'example-org/shop' }, { key: 'SHOP-12', pr: 7 }])
      expect(ReviewCardInputSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });

  it('parses a card, strict at every level', () => {
    expect(ReviewCardOutputSchema.parse(card)).toEqual(card);
    expect(ReviewCardOutputSchema.safeParse({ ...card, extra: 1 }).success).toBe(false);
    expect(ReviewCardOutputSchema.safeParse({ ...card, pr: { ...card.pr, repo: 'x' } }).success).toBe(false);
    expect(
      ReviewCardOutputSchema.safeParse({ ...card, reviewApp: { clientId: 'Iv23liREVIEW', secret: 's' } }).success,
    ).toBe(false);
    expect(ReviewCardOutputSchema.safeParse({ ...card, can: { ...card.can, merge: null } }).success).toBe(false);
    expect(ReviewCardOutputSchema.safeParse({ ...card, ifChanges: { ...card.ifChanges, note: 'x' } }).success).toBe(
      false,
    );
    const r = card.reviews[0];
    expect(ReviewCardOutputSchema.safeParse({ ...card, reviews: [{ ...r, token: 'ghu_x' }] }).success).toBe(false);
  });

  it('no review App: the console keeps the Open PR link', () => {
    expect(ReviewCardOutputSchema.safeParse({ ...card, reviewApp: null }).success).toBe(true);
  });

  it('each reason a button is not offered, and only self-review is approve-only', () => {
    for (const rule of REVIEW_CAN_RULES) {
      expect(ReviewCardOutputSchema.safeParse({ ...card, can: { approve: rule, requestChanges: null } }).success).toBe(
        true,
      );
      expect(
        ReviewCardOutputSchema.safeParse({ ...card, can: { approve: null, requestChanges: rule } }).success,
        rule,
      ).toBe(rule !== 'self-review');
    }
    expect(
      ReviewCardOutputSchema.safeParse({ ...card, can: { approve: 'remote', requestChanges: null } }).success,
    ).toBe(false);
  });

  it('every outcome item 11 can name, and the ways a run ends', () => {
    for (const ifApprove of [
      'merges',
      'merges-when-green',
      'needs-code-owner',
      'needs-approvals',
      'held-by-change-request',
      'not-known',
    ])
      expect(ReviewCardOutputSchema.safeParse({ ...card, ifApprove }).success, ifApprove).toBe(true);
    expect(ReviewCardOutputSchema.safeParse({ ...card, ifApprove: 'merged' }).success).toBe(false);
    for (const onExhausted of ['checks', 'review', 'follow-up', null])
      expect(
        ReviewCardOutputSchema.safeParse({ ...card, ifChanges: { ...card.ifChanges, onExhausted } }).success,
        String(onExhausted),
      ).toBe(true);
    for (const checks of ['green', 'pending', 'red', 'none'])
      expect(ReviewCardOutputSchema.safeParse({ ...card, checks }).success).toBe(true);
  });

  it('a review is on the head exactly when its commit is the card’s head', () => {
    const r = card.reviews[0];
    expect(ReviewCardOutputSchema.safeParse({ ...card, reviews: [{ ...r, onHead: true }] }).success).toBe(false);
    expect(
      ReviewCardOutputSchema.safeParse({ ...card, reviews: [{ ...r, headSha: HEAD, onHead: true }] }).success,
    ).toBe(true);
    expect(ReviewCardOutputSchema.safeParse({ ...card, reviews: [{ ...r, headSha: HEAD }] }).success).toBe(false);
    expect(ReviewCardOutputSchema.safeParse({ ...card, reviews: [{ ...r, state: 'commented' }] }).success).toBe(false);
  });

  it('caps the history and the note; links are https with no user', () => {
    const r = card.reviews[0];
    const many = Array.from({ length: REVIEW_LIMITS.reviews + 1 }, (_, i) => ({ ...r, reviewId: i + 1 }));
    expect(ReviewCardOutputSchema.safeParse({ ...card, reviews: many }).success).toBe(false);
    expect(ReviewCardOutputSchema.safeParse({ ...card, reviews: many.slice(1) }).success).toBe(true);
    const long = 'x'.repeat(REVIEW_LIMITS.note + 1);
    expect(ReviewCardOutputSchema.safeParse({ ...card, reviews: [{ ...r, note: long }] }).success).toBe(false);
    for (const url of [
      'http://github.com/example-org/shop/pull/7',
      'https://user:pw@github.com/example-org/shop/pull/7',
    ])
      expect(ReviewCardOutputSchema.safeParse({ ...card, pr: { ...card.pr, url } }).success, url).toBe(false);
    expect(ReviewCardOutputSchema.safeParse({ ...card, mine: 'approved-on-head' }).success).toBe(true);
    expect(ReviewCardOutputSchema.safeParse({ ...card, mine: 'approved' }).success).toBe(false);
  });
});

describe('approve and requestChanges', () => {
  it('approve takes the key, the head and the proof, all required, and nothing else', () => {
    expect(ApproveInputSchema.parse(approve)).toEqual(approve);
    for (const f of ['key', 'headSha', 'nonce', 'userToken', 'reviewToken'] as const) {
      const { [f]: _, ...rest } = approve;
      expect(ApproveInputSchema.safeParse(rest).success, f).toBe(false);
    }
    // Threat 11: the input never names a repository or a pull request; the service takes both from the run.
    for (const extra of [
      { repo: 'example-org/shop' },
      { owner: 'example-org' },
      { pr: 7 },
      { prNumber: 7 },
      { number: 7 },
      { app: 'shop' },
    ])
      expect(ApproveInputSchema.safeParse({ ...approve, ...extra }).success, JSON.stringify(extra)).toBe(false);
    // A note is request-changes only; `signedInAt` (retiring) is not taken here.
    expect(ApproveInputSchema.safeParse({ ...approve, note: 'x' }).success).toBe(false);
    expect(ApproveInputSchema.safeParse({ ...approve, signedInAt: AT }).success).toBe(false);
    expect(ApproveInputSchema.safeParse({ ...approve, headSha: 'abc123' }).success).toBe(false);
    expect(ApproveInputSchema.safeParse({ ...approve, userToken: '' }).success).toBe(false);
    expect(ApproveInputSchema.safeParse({ ...approve, reviewToken: 'x'.repeat(REVIEW_LIMITS.token + 1) }).success).toBe(
      false,
    );
  });

  it('requestChanges adds a note of 1 to 4000 characters after trim, never cut', () => {
    const ok = RequestChangesInputSchema.parse({ ...approve, note: '  keep the old route  ' });
    expect(ok.note).toBe('keep the old route');
    expect(RequestChangesInputSchema.safeParse({ ...approve }).success).toBe(false);
    expect(RequestChangesInputSchema.safeParse({ ...approve, note: '   ' }).success).toBe(false);
    expect(RequestChangesInputSchema.safeParse({ ...approve, note: 'x'.repeat(REVIEW_LIMITS.note) }).success).toBe(
      true,
    );
    // Over the cap fails the schema: the note is the person's words, under their name, so it is not cut.
    expect(RequestChangesInputSchema.safeParse({ ...approve, note: 'x'.repeat(REVIEW_LIMITS.note + 1) }).success).toBe(
      false,
    );
    expect(RequestChangesInputSchema.safeParse({ ...approve, note: 'x', repo: 'example-org/shop' }).success).toBe(
      false,
    );
  });

  it('answers the review, and what happens next as its state says', () => {
    const base = {
      reviewId: 202,
      headSha: HEAD,
      url: 'https://github.com/example-org/shop/pull/7#pullrequestreview-202',
      adopted: false,
    };
    const ok = (o: object) => ReviewSubmitOutputSchema.safeParse({ ...base, ...o }).success;
    expect(ok({ state: 'approved', next: 'merges-when-green' })).toBe(true);
    expect(ok({ state: 'approved', next: 'needs-code-owner', adopted: true })).toBe(true);
    expect(ok({ state: 'changes_requested', next: { round: 1, limit: 2 } })).toBe(true);
    expect(ok({ state: 'changes_requested', next: { ends: 'follow-up' } })).toBe(true);
    expect(ok({ state: 'approved', next: { round: 1, limit: 2 } })).toBe(false);
    expect(ok({ state: 'changes_requested', next: 'merges' })).toBe(false);
    expect(ok({ state: 'changes_requested', next: { round: 1, limit: 2, ends: 'review' } })).toBe(false);
    expect(ok({ state: 'approved', next: 'merges', token: 'ghu_x' })).toBe(false);
    expect(ok({ state: 'commented', next: 'merges' })).toBe(false);
  });

  it('the inputs carry no default or transform but the note’s trim, so a JSON Schema can be made of each', () => {
    for (const s of [ReviewCardInputSchema, ApproveInputSchema, RequestChangesInputSchema]) {
      const j = z.toJSONSchema(s, { io: 'input' }) as { additionalProperties?: unknown };
      expect(j.additionalProperties).toBe(false);
    }
  });
});

describe('the review.submitted log event (spec SA/RV §4.1, §5.3 step 13, RV-2)', () => {
  const schema = LOG_EVENTS['review.submitted'];
  const row = { reviewId: 4242, state: 'approved', headSha: HEAD, adopted: false } as const;
  const access = { scope: 'app', app: 'shop', role: 'write', level: 'build', source: 'repo-role' } as const;

  it('holds the review ID, its state, the head and whether an existing review was adopted', () => {
    expect(schema.safeParse(row).success).toBe(true);
    expect(schema.safeParse({ ...row, state: 'changes_requested', adopted: true }).success).toBe(true);
    expect(schema.safeParse({ ...row, headSha: 'c'.repeat(64) }).success).toBe(true);
    expect(schema.safeParse({ ...row, access }).success).toBe(true);
  });

  it('names only the two states the actions submit (a comment-only review is neither)', () => {
    expect(schema.shape.state.options).toEqual([...REVIEW_STATES]);
    expect(schema.safeParse({ ...row, state: 'commented' }).success).toBe(false);
    expect(schema.safeParse({ ...row, state: 'dismissed' }).success).toBe(false);
  });

  it('refuses a missing field, a bad ID or head, and any extra field: the note is never logged', () => {
    for (const k of Object.keys(row)) {
      const { [k as keyof typeof row]: _, ...rest } = row;
      expect(schema.safeParse(rest).success, k).toBe(false);
    }
    expect(schema.safeParse({ ...row, reviewId: 0 }).success).toBe(false);
    expect(schema.safeParse({ ...row, reviewId: 1.5 }).success).toBe(false);
    expect(schema.safeParse({ ...row, headSha: 'main' }).success).toBe(false);
    for (const extra of ['note', 'body', 'url', 'login', 'userToken', 'reviewToken', 'nonce']) {
      expect(schema.safeParse({ ...row, [extra]: 'x' }).success, extra).toBe(false);
    }
  });

  it('parses as a run-log row whose actor is the person at the console door', () => {
    const entry = {
      workItemId: null,
      runId: null,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: 'person:0b6c3f1e-2a4d-4c8e-9f10-1a2b3c4d5e6f@console',
      event: 'review.submitted',
      data: { ...row, access },
    } as const;
    expect(() => parseLogEntry(entry)).not.toThrow();
  });
});
