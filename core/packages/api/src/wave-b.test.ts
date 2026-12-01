// v0.3 wave-B contract requests (core/.build/requests/V3-*.md), applied before wave C: the stored
// text schemas, `SpecInput.route`, pack policies, `brief.refused` `app-exists`, the takeover
// marker's action and event, and the new run fields.
import { describe, expect, it } from 'vitest';
import { ACTIONS } from './actions.js';
import { parseLogEntry } from './events.js';
import { PACK_READ_PATHS } from './pack.js';
import {
  PROGRAM_SPECS_TEXT_DAYS,
  REVIEW_WAIT_EXPIRY_DAYS,
  TAKEOVER_MARKER_MAX_MS,
  TAKEOVER_MARKER_TTL_MS,
  TAKEOVER_STATES,
} from './states.js';
import {
  ParkedAnswersSchema,
  ParkedQuestionsSchema,
  ProgramSpecsSchema,
  SPEC_ROUTES,
  SpecInputSchema,
  SpecOutputSchema,
} from './steps.js';

const KEY = 'ASF-9';
const brief = { title: 't', intent: 'i', acceptance: ['a'] };
const spec = { kind: 'spec', key: KEY, app: 'web', brief, specDir: `specs/${KEY}` } as const;

describe('SpecInput.route (request V3-4)', () => {
  it('is required and is spec or program', () => {
    expect(SPEC_ROUTES).toEqual(['spec', 'program']);
    for (const route of SPEC_ROUTES) expect(SpecInputSchema.safeParse({ ...spec, route }).success, route).toBe(true);
    expect(SpecInputSchema.safeParse(spec).success).toBe(false);
    for (const route of ['brief', 'onboard', 'direct']) {
      expect(SpecInputSchema.safeParse({ ...spec, route }).success, route).toBe(false);
    }
  });
});

describe('stored texts (requests V3-9, V3-14)', () => {
  it('the question row is the parked questions in order, 1 to 5', () => {
    const q = { text: 'Which page?', recommended: 'All of them' };
    expect(ParkedQuestionsSchema.safeParse([q, q]).success).toBe(true);
    expect(ParkedQuestionsSchema.safeParse([]).success).toBe(false);
    expect(ParkedQuestionsSchema.safeParse(Array(6).fill(q)).success).toBe(false);
    expect(ParkedQuestionsSchema.safeParse({ questions: [q] }).success).toBe(false);
    // The same shape the spec step returns, so a parked round is stored as it was validated.
    const out = SpecOutputSchema.parse({ status: 'questions', questions: [q] });
    expect(out.status === 'questions' && ParkedQuestionsSchema.parse(out.questions)).toEqual([q]);
  });

  it('the answer row is exactly SpecInput.answers', () => {
    const answers = [{ n: 1, question: 'Which page?', answer: 'All of them' }];
    expect(ParkedAnswersSchema.parse(answers)).toEqual(answers);
    expect(SpecInputSchema.parse({ ...spec, route: 'spec', answers }).answers).toEqual(answers);
    expect(ParkedAnswersSchema.safeParse([{ n: 1, text: 'x' }]).success).toBe(false);
    expect(ParkedAnswersSchema.safeParse([{ n: 6, question: 'q', answer: 'a' }]).success).toBe(false);
  });

  it('a Program run’s specs row is 1 to 5 validated spec entries, kept past every wait to the merge', () => {
    const entry = { path: `specs/${KEY}/1-a.md`, title: 'A', intent: 'Do A.', acceptance: ['A works'] };
    expect(ProgramSpecsSchema.safeParse([entry]).success).toBe(true);
    expect(ProgramSpecsSchema.safeParse([]).success).toBe(false);
    expect(ProgramSpecsSchema.safeParse(Array(6).fill(entry)).success).toBe(false);
    expect(ProgramSpecsSchema.safeParse([{ ...entry, extra: 1 }]).success).toBe(false);
    expect(PROGRAM_SPECS_TEXT_DAYS).toBeGreaterThan(REVIEW_WAIT_EXPIRY_DAYS * 2);
  });
});

describe('pack policies (request V3-2)', () => {
  it('policies/ is a read path: data only, like the rest', () => {
    expect(PACK_READ_PATHS).toContain('policies/');
  });
});

describe('the takeover marker (v0.2 review M1 under OAuth; request V3-7 coordinator note)', () => {
  const base = { stepId: null, decision: 'ok', reason: null } as const;
  const ids = { workItemId: '00000000-0000-4000-8000-000000000001', runId: '00000000-0000-4000-8000-000000000002' };

  it('the action takes a key and a run, and answers with the expiry', () => {
    const def = ACTIONS.takeover;
    expect(def.input.safeParse({ key: KEY, runId: ids.runId }).success).toBe(true);
    expect(def.input.safeParse({ key: KEY }).success).toBe(false);
    expect(def.input.safeParse({ key: KEY, runId: ids.runId, ttlMs: 1 }).success).toBe(false);
    expect(def.output.safeParse({ key: KEY, runId: ids.runId, expiresAt: '2026-12-01T12:30:00.000Z' }).success).toBe(
      true,
    );
  });

  it('is short-lived, and only for failed or cancelled runs', () => {
    expect(TAKEOVER_MARKER_TTL_MS).toBeLessThanOrEqual(TAKEOVER_MARKER_MAX_MS);
    expect(TAKEOVER_MARKER_MAX_MS).toBeLessThanOrEqual(60 * 60 * 1000);
    expect(TAKEOVER_STATES).toEqual(['failed', 'cancelled']);
  });

  it('the session.takeover event carries the expiry only (v0.8: the owner is the opaque actor, no forge ID)', () => {
    const actor = 'person:00000000-0000-4000-8000-000000000007@cli';
    const entry = (data: unknown) =>
      parseLogEntry({ ...base, ...ids, event: 'session.takeover', actor, data } as never);
    expect(() => entry({ expiresAt: '2026-12-01T12:30:00.000Z' })).not.toThrow();
    expect(() => entry({ expiresAt: '2026-12-01T12:30:00.000Z', token: 'x' })).toThrow();
    expect(() => entry({ ownerId: 7, expiresAt: '2026-12-01T12:30:00.000Z' })).toThrow();
  });
});

describe('brief.refused app-exists (request V3-9)', () => {
  it('an onboarding accept of a listed app can write its run-log row', () => {
    const e = {
      workItemId: '00000000-0000-4000-8000-000000000001',
      runId: null,
      stepId: null,
      decision: 'refused',
      reason: null,
      actor: 'owner:7@cli',
      event: 'brief.refused',
    } as const;
    expect(() => parseLogEntry({ ...e, data: { check: 'app-exists' } } as never)).not.toThrow();
    expect(() => parseLogEntry({ ...e, data: { check: 'app-gone' } } as never)).toThrow();
  });
});
