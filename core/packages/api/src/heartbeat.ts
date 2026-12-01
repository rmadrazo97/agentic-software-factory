// v0.8 (plan-v0.8 3.4, §5; delivery "The heartbeat", value §3): the heartbeat's per-app block, the
// no-owner rule and the value note, as the digest and the run log carry them. Requests
// ahead-v08-heartbeat 3 to 6 and ahead-v08-value 2 to 4 moved them in from the two packages'
// `proposed-contract.ts`. Privacy (delivery "No per-person numbers", inv-74): no shape here holds a
// login, name, forge ID or opaque person ID; counts, codes and times only.
//
// Names: v0.4's per-number row (`HeartbeatRowSchema`, `HEARTBEAT_NOTES`, `HEARTBEAT_NUMBERS` in
// `actions.ts`) stays until V8-6 and V8-13 move the digest to these blocks (`DigestView.heartbeats`);
// the v0.8 names carry `APP_`/`ROW_` so both can live side by side. The value words are
// `VALUE_VERDICTS`, not `VERDICTS` (which `steps.ts` holds for review verdicts).
import { z } from 'zod';
import { AppNameSchema } from './ids.js';
import { IsoWeekSchema } from './week.js';

/** The heartbeat's eight numbers (delivery), as a row's `n`. */
export const APP_HEARTBEAT_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
export type AppHeartbeatNumber = (typeof APP_HEARTBEAT_NUMBERS)[number];

/**
 * How a row is shown:
 * - `value`: the number, with its count;
 * - `counts-only`: under 10 events in the week and in four weeks: counts and totals, no value;
 * - `no-release-data`: 1 and 2 where no release step runs (never zero);
 * - `not-measured`: 8 where no code-health job runs;
 * - `no-data`: a ratio with a zero denominator.
 */
export const HEARTBEAT_ROW_STATES = ['value', 'counts-only', 'no-release-data', 'not-measured', 'no-data'] as const;
export type HeartbeatRowState = (typeof HEARTBEAT_ROW_STATES)[number];

export const HEARTBEAT_ROW_UNITS = ['changes', 'hours', 'percent', 'usd', 'minutes', 'trips'] as const;
export type HeartbeatRowUnit = (typeof HEARTBEAT_ROW_UNITS)[number];

export const HEARTBEAT_ROW_NOTES = [
  'early weeks',
  'reverts and hotfixes, plus reopened items',
  'harness-reported',
  'at list price, not a bill',
  'forge-visible minutes, a floor',
  'still inside 30 days',
] as const;
export type HeartbeatRowNote = (typeof HEARTBEAT_ROW_NOTES)[number];

/** Numbers 3, 4 and 7 may show a "before", only from a baseline computed by the same rule. */
export const HEARTBEAT_BEFORE_NUMBERS: readonly AppHeartbeatNumber[] = [3, 4, 7];

/** One number of one app's block. Strict: no person key, no title. */
export const AppHeartbeatRowSchema = z
  .object({
    n: z.literal(APP_HEARTBEAT_NUMBERS),
    label: z.string().min(1).max(60),
    state: z.enum(HEARTBEAT_ROW_STATES),
    unit: z.enum(HEARTBEAT_ROW_UNITS),
    /** Null unless `state` is `value`. */
    value: z.number().finite().nullable(),
    /** The events the number rests on; always shown. */
    count: z.number().int().nonnegative(),
    /** Numerator and denominator (or sum and count) for ratios and totals. */
    totals: z.object({ numerator: z.number().finite(), denominator: z.number().finite() }).strict().nullable(),
    /** `week`, or `4 weeks` under the small-count rule or at Solo. */
    window: z.enum(['week', '4 weeks']),
    before: z.number().finite().nullable(),
    notes: z.array(z.enum(HEARTBEAT_ROW_NOTES)).max(HEARTBEAT_ROW_NOTES.length),
  })
  .strict()
  .refine((r) => r.before === null || HEARTBEAT_BEFORE_NUMBERS.includes(r.n), {
    message: 'only numbers 3, 4 and 7 show a before',
  })
  .refine((r) => r.state === 'value' || r.value === null, { message: 'a value only in state value' });
export type AppHeartbeatRow = z.infer<typeof AppHeartbeatRowSchema>;

/** The lever a miss line names (delivery "A miss"). */
export const MISS_LEVERS = ['maxOpenPRs', 'mergeTiers.autoMerge'] as const;
export type MissLever = (typeof MISS_LEVERS)[number];
export const MissLineSchema = z
  .object({ n: z.union([z.literal(3), z.literal(4)]), lever: z.enum(MISS_LEVERS) })
  .strict();
export type MissLine = z.infer<typeof MissLineSchema>;

/**
 * One app's heartbeat for one week (`DigestView.heartbeats[]`): at most eight rows, six at Solo or
 * under three reviewers, ordered 1, 2, 3, 5, 4, 6, 7, 8 (speed beside stability). A reader sees
 * only apps they can read on the forge.
 */
export const AppHeartbeatSchema = z
  .object({
    app: AppNameSchema,
    week: IsoWeekSchema,
    rows: z.array(AppHeartbeatRowSchema).max(8),
    miss: z.array(MissLineSchema).max(2),
  })
  .strict();
export type AppHeartbeat = z.infer<typeof AppHeartbeatSchema>;

// ---- the no-owner rule (3.4, inv-75) ----

/** Weeks without a merge or brief accept by a named owner of `.factory/**` before `no-owner` holds. */
export const OWNER_ACTIVE_WEEKS = 8;
export const OWNER_ABSENT_REASONS = ['nobody-named', 'inactive'] as const;
export type OwnerAbsentReason = (typeof OWNER_ABSENT_REASONS)[number];

/** `DigestView.noOwner` and the `owner.absent` event's data. */
export const NoOwnerSchema = z.object({ reason: z.enum(OWNER_ABSENT_REASONS) }).strict();
export type NoOwner = z.infer<typeof NoOwnerSchema>;

/** The kinds of act that keep an owner active (`store.ownerActivity`). */
export const OWNER_ACTIVITY_KINDS = ['merge', 'brief-accept'] as const;
export type OwnerActivityKind = (typeof OWNER_ACTIVITY_KINDS)[number];

/**
 * One act by a person (`store.ownerActivity(since)`): a merge with a person actor or a
 * `brief.accepted` row. `person` is opaque (`person_ids.opaque_id`), used to match `CODEOWNERS`
 * after the service mapped it, never output. Bots and the service never appear.
 */
export interface OwnerActivity {
  person: string;
  kind: OwnerActivityKind;
  at: Date;
}

/** The no-owner rule's answer (`DigestView.noOwner`, events `owner.absent` and `owner.returned`). */
export interface OwnerStatus {
  noOwner: boolean;
  reason: OwnerAbsentReason | null;
  /** The newest qualifying act, or null when there is none. */
  lastActivityAt: Date | null;
}

// ---- value (value §3, §4; plan-v0.8 3.4) ----

/** The three words of a value note (value §3), in the table's order. */
export const VALUE_VERDICTS = ['better', 'no better', 'cannot tell'] as const;
export type ValueVerdict = (typeof VALUE_VERDICTS)[number];

/** Notes are written at weeks 12 and 24, then every 12. */
export const VALUE_NOTE_EVERY_WEEKS = 12;

/** `.factory/value/week-NN.md`, the file the service's pull request adds. */
export const VALUE_NOTE_PATH_RE = /^\.factory\/value\/week-\d{2,3}\.md$/;

/**
 * The `value.note` event's data (value §4: "linked from one digest event line"): the governing
 * word and each judged number's word. Counts and words only; no person, no item title.
 */
export const ValueNoteDataSchema = z
  .object({
    app: AppNameSchema,
    week: z.number().int().min(VALUE_NOTE_EVERY_WEEKS).multipleOf(VALUE_NOTE_EVERY_WEEKS),
    path: z.string().regex(VALUE_NOTE_PATH_RE),
    prUrl: z.url(),
    governing: z.enum(VALUE_VERDICTS),
    words: z
      .array(
        z
          .object({
            number: z.union([z.literal(3), z.literal(4)]),
            word: z.enum(VALUE_VERDICTS),
            standing: z.enum(['binding', 'provisional']),
          })
          .strict(),
      )
      .max(2),
  })
  .strict();
export type ValueNoteData = z.infer<typeof ValueNoteDataSchema>;

/** `DigestView.valueNote`: the digest's one line for the newest note. */
export const DigestValueNoteSchema = z
  .object({
    app: AppNameSchema,
    week: z.number().int().min(VALUE_NOTE_EVERY_WEEKS).multipleOf(VALUE_NOTE_EVERY_WEEKS),
    governing: z.enum(VALUE_VERDICTS),
    prUrl: z.url(),
  })
  .strict();
export type DigestValueNote = z.infer<typeof DigestValueNoteSchema>;
