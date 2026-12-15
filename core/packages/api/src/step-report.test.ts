// GH-143 (spec GH-121/3, criterion 1): a build or fix step report may carry a `blocker`. A report
// with one parses into the blocker and its reason; a report without it parses as before; an unknown
// kind, an empty or over-long reason, or an unknown field is refused. The wait kind, text kind and
// log event the blocker needs are named too.
import { describe, expect, it } from 'vitest';
import { LOG_EVENTS } from './events.js';
import { RUN_TEXT_KINDS, STEP_BLOCKER_KINDS, WAIT_KINDS } from './states.js';
import {
  FIELD_LABELS,
  STEP_LIMITS,
  STEP_OUTPUT_SCHEMAS,
  StepBlockerSchema,
  StepReportSchema,
  stepOutputJsonSchema,
} from './steps.js';

const base = { summary: 'Added the page', testsRun: [{ command: 'pnpm test', passed: true }] };

describe('StepReport.blocker (GH-143)', () => {
  it('parses a report with a blocker into the blocker and its reason', () => {
    for (const kind of STEP_BLOCKER_KINDS) {
      const r = StepReportSchema.safeParse({ ...base, blocker: { kind, reason: 'the rules forbid the network read' } });
      expect(r.success).toBe(true);
      expect(r.data?.blocker).toEqual({ kind, reason: 'the rules forbid the network read' });
    }
    expect(STEP_BLOCKER_KINDS).toEqual(['rule-conflict', 'missing-access', 'other']);
  });

  it('parses a report without the field as before', () => {
    const r = StepReportSchema.safeParse(base);
    expect(r.success).toBe(true);
    expect(r.data).toEqual(base);
    expect(r.data).not.toHaveProperty('blocker');
  });

  it('refuses an unknown kind, an empty or over-long reason, and unknown fields', () => {
    const bad = [
      { kind: 'harness', reason: 'x' },
      { kind: 'other', reason: '' },
      { kind: 'other', reason: 'x'.repeat(STEP_LIMITS.blockerReason + 1) },
      { kind: 'other' },
      { reason: 'x' },
      { kind: 'other', reason: 'x', next: 'retry-later' },
    ];
    for (const blocker of bad) expect(StepReportSchema.safeParse({ ...base, blocker }).success).toBe(false);
    expect(StepBlockerSchema.safeParse({ kind: 'other', reason: 'x'.repeat(300) }).success).toBe(true);
    expect(STEP_LIMITS.blockerReason).toBe(300);
    // The report stays strict.
    expect(StepReportSchema.safeParse({ ...base, extra: true }).success).toBe(false);
  });

  it('is the build and fix steps’ output', () => {
    expect(STEP_OUTPUT_SCHEMAS.build).toBe(StepReportSchema);
    expect(STEP_OUTPUT_SCHEMAS.fix).toBe(StepReportSchema);
  });

  it('adds the `blocked` wait kind, the `blocker` text kind and a text-free `run.blocked` event', () => {
    expect(WAIT_KINDS).toContain('blocked');
    expect(RUN_TEXT_KINDS).toContain('blocker');
    expect(LOG_EVENTS['run.blocked'].safeParse({ step: 'build', kind: 'rule-conflict' }).success).toBe(true);
    expect(LOG_EVENTS['run.blocked'].safeParse({ step: 'fix', kind: 'missing-access' }).success).toBe(true);
    // Fixed fields only: never the reason, and only build or fix steps.
    expect(LOG_EVENTS['run.blocked'].safeParse({ step: 'fix', kind: 'other', reason: 'x' }).success).toBe(false);
    expect(LOG_EVENTS['run.blocked'].safeParse({ step: 'verify', kind: 'other' }).success).toBe(false);
  });
});

// Medium memory (DESIGN §4b): a build or fix may say what it `learned` about the app, at most three
// short lines. Optional, so an older pack's agent validates as before; a malformed list is dropped,
// never failing the rest of the report; offered in the agent's schema only on request.
describe('StepReport.learned', () => {
  it('is optional: a report without it parses as before, and an empty list is a good answer', () => {
    expect(StepReportSchema.parse(base)).toEqual(base);
    expect(StepReportSchema.parse({ ...base, learned: [] })).toEqual({ ...base, learned: [] });
    const learned = ['Tests run with go test ./...', 'Prices are in cents.', 'The cache clears at midnight.'];
    expect(StepReportSchema.parse({ ...base, learned })).toEqual({ ...base, learned });
  });

  it('a list over the caps, or with an empty or over-long line, is dropped and the rest of the report kept', () => {
    expect([STEP_LIMITS.learnedMax, STEP_LIMITS.learned]).toEqual([3, 200]);
    for (const learned of [['a', 'b', 'c', 'd'], [''], ['x'.repeat(201)], 'one line', [1]]) {
      const r = StepReportSchema.safeParse({ ...base, learned });
      expect(r.success).toBe(true);
      expect(r.data).toEqual(base);
    }
    expect(StepReportSchema.parse({ ...base, learned: ['x'.repeat(200)] }).learned).toHaveLength(1);
  });

  it('is in the agent’s schema only when offered, and only for build and fix', () => {
    for (const kind of ['build', 'fix'] as const) {
      const plain = stepOutputJsonSchema(kind) as { properties: Record<string, unknown> };
      expect(plain.properties).not.toHaveProperty('learned');
      expect(stepOutputJsonSchema(kind, { learned: false })).toEqual(plain);
      const offered = stepOutputJsonSchema(kind, { learned: true }) as {
        properties: Record<string, { maxItems?: number; items?: { maxLength?: number } }>;
        required: string[];
      };
      expect(offered.properties.learned).toMatchObject({ maxItems: 3, items: { maxLength: 200 } });
      expect(offered.required).not.toContain('learned');
    }
    expect(stepOutputJsonSchema('verify', { learned: true })).toEqual(stepOutputJsonSchema('verify'));
    expect(FIELD_LABELS.learned).toContain('`learned`');
  });
});
