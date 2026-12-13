// What a brief took for granted (`assumptions`), on the served, hashed brief body; and what a fix or
// verify step may be told about its own run (`earlier`, `answers`).
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BriefViewSchema, NeedsYouRowSchema } from './actions.js';
import { effectiveRisk } from './autopilot.js';
import { briefSha256 } from './canonical.js';
import {
  BriefBodySchema,
  BriefInputSchema,
  briefInputOf,
  ClassifiedDraftSchema,
  DraftBriefSchema,
  type EarlierStep,
  earlierChars,
  FIELD_LABELS,
  FixInputSchema,
  STEP_KINDS,
  STEP_LIMITS,
  StoredBriefBodySchema,
  stepOutputJsonSchema,
  UnofferedDraftBriefSchema,
  VerifyInputSchema,
} from './steps.js';
import { visualOutputJsonSchema } from './visuals.js';

const DRAFT = {
  route: 'direct' as const,
  title: 'Export invoices',
  intent: 'A CSV file.',
  acceptance: ['A file downloads.'],
  questions: [],
};
const WITH = { ...DRAFT, assumptions: ['Amounts are in euros.', 'One file per month.'] };
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

describe('assumptions on a brief', () => {
  it('is 1 to 5 sentences of 300 characters; a brief without it parses unchanged', () => {
    const ok = (assumptions: unknown) => DraftBriefSchema.safeParse({ ...DRAFT, assumptions }).success;
    expect(ok(Array(5).fill('x'.repeat(300)))).toBe(true);
    expect(ok([])).toBe(false);
    expect(ok(Array(6).fill('x'))).toBe(false);
    expect(ok(['x'.repeat(301)])).toBe(false);
    expect(ok([''])).toBe(false);
    expect(Object.keys(DraftBriefSchema.parse(DRAFT))).toEqual(Object.keys(DRAFT));
  });

  it('every shape of a brief carries it', () => {
    for (const s of [DraftBriefSchema, ClassifiedDraftSchema, BriefBodySchema, StoredBriefBodySchema]) {
      expect(s.parse(WITH)).toEqual(WITH);
      expect(s.safeParse({ ...DRAFT, assumptions: [] }).success).toBe(false);
    }
    const view = {
      ...WITH,
      version: 1,
      status: 'draft',
      sha256: briefSha256(WITH),
      acceptable: true,
      expiresAt: '2026-12-20T00:00:00.000Z',
    };
    expect(BriefViewSchema.parse(view)).toEqual(view);
  });

  it('a brief without it keeps its hash; adding or changing one makes a new hash', () => {
    const before =
      '{"acceptance":["A file downloads."],"intent":"A CSV file.","questions":[],"route":"direct","title":"Export invoices"}';
    expect(briefSha256(DRAFT)).toBe(sha(before));
    expect(briefSha256(DraftBriefSchema.parse(DRAFT))).toBe(sha(before));
    expect(briefSha256(WITH)).not.toBe(sha(before));
    expect(briefSha256({ ...WITH, assumptions: ['Amounts are in dollars.'] })).not.toBe(briefSha256(WITH));
  });

  it('a step gets a copy of it, and without it exactly the input from before', () => {
    const input = briefInputOf(WITH);
    expect(BriefInputSchema.parse(input).assumptions).toEqual(WITH.assumptions);
    expect(input.assumptions).not.toBe(WITH.assumptions);
    expect(Object.keys(briefInputOf(DRAFT))).toEqual(['title', 'intent', 'acceptance']);
  });

  it('a sensitive word in one raises the risk floor', () => {
    const body = { ...DRAFT, title: 'Tidy the footer', kind: 'bugfix' as const, risk: 'low' as const };
    expect(effectiveRisk(body)).toMatchObject({ risk: 'low', classes: [] });
    expect(effectiveRisk({ ...body, assumptions: ['The login page stays as it is.'] })).toMatchObject({
      risk: 'high',
      classes: ['auth'],
    });
  });

  it('a needs-you row may count them, never zero', () => {
    const row = {
      kind: 'brief',
      id: 'brief:GH-3:1',
      key: 'GH-3',
      app: 'web',
      title: DRAFT.title,
      route: 'direct',
      acceptable: true,
      version: 1,
      acceptanceCount: 1,
      questionCount: 0,
      expiresAt: '2026-12-20T00:00:00.000Z',
    };
    expect(NeedsYouRowSchema.parse(row)).toEqual(row);
    expect(NeedsYouRowSchema.parse({ ...row, assumptionCount: 2 })).toEqual({ ...row, assumptionCount: 2 });
    expect(NeedsYouRowSchema.safeParse({ ...row, assumptionCount: 0 }).success).toBe(false);
  });
});

describe('assumptions are offered to triage only on request', () => {
  const fields = (s: Record<string, unknown>) => Object.keys(s.properties as object);

  it('by default triage gets the schema from before the field, byte for byte', () => {
    // Recorded on the schema before `assumptions` existed.
    expect(sha(JSON.stringify(stepOutputJsonSchema('triage')))).toBe(
      '7e13dc552bfb064703e93e5a8c6e723057c17679b98b544041b1abda37f68d07',
    );
    expect(stepOutputJsonSchema('triage', { assumptions: false })).toEqual(stepOutputJsonSchema('triage'));
    expect(fields(visualOutputJsonSchema('triage'))).not.toContain('assumptions');
  });

  it('on request it is one more optional field, with visuals too; other kinds are unchanged', () => {
    const { assumptions, ...rest } = stepOutputJsonSchema('triage', { assumptions: true }).properties as Record<
      string,
      unknown
    >;
    expect(assumptions).toMatchObject({ type: 'array', minItems: 1, maxItems: 5 });
    expect(rest).toEqual(stepOutputJsonSchema('triage').properties);
    expect(stepOutputJsonSchema('triage', { assumptions: true }).required).not.toContain('assumptions');
    expect(fields(visualOutputJsonSchema('triage', { assumptions: true }))).toContain('assumptions');
    for (const kind of STEP_KINDS.filter((k) => k !== 'triage')) {
      expect(stepOutputJsonSchema(kind, { assumptions: true })).toEqual(stepOutputJsonSchema(kind));
    }
  });

  it('output that was not offered the field is refused with it', () => {
    expect(UnofferedDraftBriefSchema.parse(DRAFT)).toEqual(DRAFT);
    expect(UnofferedDraftBriefSchema.safeParse(WITH).success).toBe(false);
  });
});

describe('what a fix and a verify step are told about the run', () => {
  const answers = [{ n: 1, question: 'Which currency?', answer: 'Euros.' }];
  const fix = { kind: 'fix', key: 'GH-3', app: 'web', brief: briefInputOf(DRAFT), failedChecks: [] };
  const build: EarlierStep = {
    kind: 'build',
    outcome: 'published',
    summary: 'Added the export.',
    testsRun: [{ command: 'pnpm test', passed: true }],
  };
  const repair: EarlierStep = { ...build, kind: 'fix', cause: 'checks', outcome: 'unchanged' };
  const ok = (earlier: unknown) => FixInputSchema.safeParse({ ...fix, earlier }).success;

  it('a fix takes earlier steps and answers; an input without them parses unchanged', () => {
    expect(FixInputSchema.parse(fix)).toEqual(fix);
    const full = { ...fix, earlier: [build, repair], answers };
    expect(FixInputSchema.parse(full)).toEqual(full);
  });

  it('earlier is strict and never empty; a fix names its cause, a build has none', () => {
    expect(ok([])).toBe(false);
    expect(ok([{ ...build, log: 'x' }])).toBe(false);
    expect(ok([{ ...build, kind: 'verify' }])).toBe(false);
    expect(ok([{ ...build, outcome: 'failed' }])).toBe(false);
    expect(ok([{ ...build, cause: 'checks' }])).toBe(false);
    expect(ok([{ ...repair, cause: undefined }])).toBe(false);
  });

  it('earlier is capped: 3 steps, 600 characters, 3 commands of 120, 2,500 in all', () => {
    const test = { command: 'c'.repeat(120), passed: true };
    expect(ok([build, repair, repair])).toBe(true);
    expect(ok([build, repair, repair, repair])).toBe(false);
    expect(ok([{ ...build, summary: 's'.repeat(601) }])).toBe(false);
    expect(ok([{ ...build, testsRun: Array(4).fill(test) }])).toBe(false);
    expect(ok([{ ...build, testsRun: [{ ...test, command: 'c'.repeat(121) }] }])).toBe(false);
    const big = { ...build, summary: 's'.repeat(600), testsRun: Array(3).fill(test) };
    const last = { ...build, summary: 's'.repeat(580), testsRun: [] };
    expect(earlierChars([big, big, last])).toBe(STEP_LIMITS.earlierTotal);
    expect(ok([big, big, last])).toBe(true);
    expect(ok([big, big, { ...last, summary: 's'.repeat(581) }])).toBe(false);
  });

  it('a verify step takes the answers, and no earlier steps', () => {
    const verify = {
      kind: 'verify',
      key: 'GH-3',
      brief: briefInputOf(DRAFT),
      baseSha: 'a'.repeat(40),
      headSha: 'b'.repeat(40),
      diff: '',
      diffTruncated: false,
      checks: [],
    };
    expect(VerifyInputSchema.parse(verify)).toEqual(verify);
    expect(VerifyInputSchema.parse({ ...verify, answers })).toEqual({ ...verify, answers });
    expect(VerifyInputSchema.safeParse({ ...verify, answers: [] }).success).toBe(false);
    expect(VerifyInputSchema.safeParse({ ...verify, earlier: [build] }).success).toBe(false);
  });
});

describe('the label of a newer field', () => {
  it('is one line that names its field, so a pack text can be searched for it', () => {
    for (const [field, label] of Object.entries(FIELD_LABELS)) {
      expect(label).toContain(`\`${field}\``);
      expect(label).not.toContain('\n');
    }
  });
});
