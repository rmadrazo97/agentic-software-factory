// Proposed contract pieces for v0.5 wave A (V5-0). Plan: docs/poc/plan-v0.5.md §3.1 to §3.3, §5,
// §6, invariants 38 to 41. Design: docs/agent-requests/README.md.
//
// Until V5-0 moves them, they live here; after the move this file becomes re-exports from
// `@asf/api` and nothing else in the package changes. The exact diff is in
// core/.build/requests/ahead-v05-raise.md. Choices marked (ours) are this package's, not the plan's.
import { type Actor, AppNameSchema, type ItemState, mask, type StepKind, UuidSchema } from '@asf/api';
import { z } from 'zod';

// ---- constants (api/src/raise.ts) ----

/** The MCP tool's short name (`mcp__factory__raise`). */
export const RAISE_TOOL = 'raise' as const;
/** The only step kinds that may carry the tool (3.1 step 1). */
export const RAISE_STEP_KINDS = ['build', 'fix'] as const satisfies readonly StepKind[];

/**
 * `pg_advisory_xact_lock(int, int)` key: namespace 'ASF\0' (the sandbox slot's), lock 2. Dedupe,
 * both counts and the insert run in one transaction under it (3.1 step 3) (ours: the number).
 */
export const RAISE_LOCK = { namespace: 0x41534600, key: 2 } as const;

/** A check cut short by pause, kill or the reaper is tried again; after this many it is `unverified`. */
export const EVIDENCE_TRIES = 3;

/** Refusal codes, in the order the checks run (3.1 step 3). The agent gets the code and nothing else. */
export const RAISE_REFUSALS = [
  'not-allowed',
  'raise-paused',
  'one-per-run',
  'bad-app',
  'hidden-text',
  'key-blocked',
  'cap-per-day',
  'cap-open',
] as const;
export type RaiseRefusal = (typeof RAISE_REFUSALS)[number];

/** `raise.cap_hit {cap}`. */
export const RAISE_CAPS = ['per-day', 'open'] as const;
export type RaiseCap = (typeof RAISE_CAPS)[number];

/** `evidence` column: NULL until the check has run, then one of these, never changed again. */
export const EVIDENCE_STATES = ['checked', 'unverified'] as const;
export type EvidenceState = (typeof EVIDENCE_STATES)[number];

export const EVIDENCE_KINDS = ['command', 'run', 'quote'] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

/** `close_reason`. `expired` is written only by the daily tick; a person cannot pass it (3.3). */
export const CLOSE_REASONS = ['wrong', 'not-worth-it', 'duplicate', 'later', 'expired'] as const;
export type CloseReason = (typeof CLOSE_REASONS)[number];
export const PERSON_CLOSE_REASONS = ['wrong', 'not-worth-it', 'duplicate', 'later'] as const;
export type PersonCloseReason = (typeof PERSON_CLOSE_REASONS)[number];

/**
 * Days a closed item blocks its key (3.3). `expired` blocks nothing (ours: the design lists only
 * the four a person picks; an expired finding may be raised again and pays the caps again).
 */
export const KEY_BLOCK_DAYS: Readonly<Record<CloseReason, number>> = {
  wrong: 90,
  'not-worth-it': 90,
  duplicate: 90,
  later: 14,
  expired: 0,
};

/** Undecided non-private agent items close as `expired` after this. Private items never expire. */
export const RAISED_EXPIRY_DAYS = 14;

/** Built-in caps: Solo's (3.3). A pack or local policy can only lower them (inv-25, V5-2). */
export const RAISE_DEFAULTS = { perDay: 2, open: 3 } as const;

/** Bounds of the payload (3.1 step 2, 3.2). Lengths are in code points. */
export const RAISE_LIMITS = {
  title: 80,
  text: 4000,
  script: 4000,
  quoteMin: 40,
  quoteMax: 1000,
  /** (ours) A repo path longer than this is refused by the schema. */
  path: 1024,
  key: 128,
} as const;

/** `dedupeKey` (3.1 step 2, ours). Never shown, posted or exported, so it cannot carry text. */
export const DEDUPE_KEY_PATTERN = /^[A-Za-z0-9._:/@#-]{1,128}$/;

/** The command check's time limit (3.2, ours). */
export const COMMAND_CHECK_TIMEOUT_MS = 5 * 60 * 1000;

/** "Needs you" shows at most this many raised rows per digest (F-001 principle 11). */
export const NEEDS_YOU_RAISED_MAX = 3;

/** Item origin (`work_items.origin`, one-way in the database). */
export const ITEM_ORIGINS = ['person', 'agent'] as const;
export type ItemOrigin = (typeof ITEM_ORIGINS)[number];

/** *Undecided*: an agent item no person has accepted or closed (3.3). */
export const UNDECIDED_ITEM_STATES = ['created', 'triaged'] as const satisfies readonly ItemState[];
/** *Open* is every state but these; a `failed` item can be retried, so it stays open (3.3). */
export const NOT_OPEN_ITEM_STATES = ['merged', 'cancelled'] as const satisfies readonly ItemState[];

// ---- payload schemas (api/src/raise.ts) ----

/** LF, VT, FF, CR, NEL, LS, PS: anything a terminal or a renderer may start a new line on. */
const LINE_BREAKS: ReadonlySet<number> = new Set([0x0a, 0x0b, 0x0c, 0x0d, 0x85, 0x2028, 0x2029]);

function hasLineBreak(s: string): boolean {
  for (const ch of s) if (LINE_BREAKS.has(ch.codePointAt(0) as number)) return true;
  return false;
}

function codePoints(s: string): number {
  let n = 0;
  for (const _ of s) n += 1;
  return n;
}

/**
 * A bounded string: at most `max` code points (and `2 * max` UTF-16 units, so a huge string is
 * refused before it is walked), no NUL (Postgres text cannot hold it), optionally non-blank.
 */
function bounded(max: number, o: { nonBlank?: boolean; oneLine?: boolean } = {}) {
  return z
    .string()
    .max(max * 2)
    .refine((s) => codePoints(s) <= max, { message: `at most ${max} characters` })
    .refine((s) => !s.includes('\0'), { message: 'no NUL' })
    .refine((s) => !o.nonBlank || s.trim().length > 0, { message: 'blank' })
    .refine((s) => !o.oneLine || !hasLineBreak(s), { message: 'one line' });
}

/**
 * The dedupe key: the pattern, and nothing the mask would change (ours): an e-mail address or a
 * token is refused even inside the pattern's alphabet, so a key never stores a secret.
 */
export const DedupeKeySchema = z
  .string()
  .regex(DEDUPE_KEY_PATTERN)
  .refine((k) => mask(k) === k, { message: 'maskable' });

export const EvidenceSchema = z.discriminatedUnion('kind', [
  /** A failing test or reproduction script, run in a fresh sandbox at the protected head. */
  z.object({ kind: z.literal('command'), script: bounded(RAISE_LIMITS.script, { nonBlank: true }) }).strict(),
  /** A run that failed or was refused, in the run log. */
  z.object({ kind: z.literal('run'), runId: UuidSchema }).strict(),
  /** A verbatim quote at the protected head of the app's repo. Shorter than 40 is admitted but `unverified`. */
  z
    .object({
      kind: z.literal('quote'),
      path: bounded(RAISE_LIMITS.path, { nonBlank: true, oneLine: true }),
      quote: bounded(RAISE_LIMITS.quoteMax, { nonBlank: true }),
    })
    .strict(),
]);
export type Evidence = z.infer<typeof EvidenceSchema>;

/**
 * The `raise` tool's input (3.1 step 2), `.strict()`. `raisedBy` and the run are never input:
 * the service stamps them from the run token.
 */
export const RaiseInputSchema = z
  .object({
    app: AppNameSchema,
    title: bounded(RAISE_LIMITS.title, { nonBlank: true, oneLine: true }),
    text: bounded(RAISE_LIMITS.text, { nonBlank: true }),
    dedupeKey: DedupeKeySchema,
    private: z.boolean(),
    evidence: EvidenceSchema.optional(),
  })
  .strict();
export type RaiseInput = z.infer<typeof RaiseInputSchema>;

// ---- the MCP door's sink (api/src/mcp.ts) ----

/** What the agent learns: the item key or a refusal code. Never the evidence result. */
export type RaiseAnswer = { key: string } | { refused: RaiseRefusal };

/**
 * `McpDoorOptions.raises`. The door checks the token's kind and form and parses the input with
 * `RaiseInputSchema` (a parse failure is the door's `malformed`); the service does the rest.
 */
export interface RaiseSink {
  raise(tokenHash: string, input: RaiseInput): Promise<RaiseAnswer>;
}

// ---- the store port (api/src/store.ts) ----

/** What the service knows before the transaction: everything but the database's counts. */
export interface RaiseFacts {
  /** The step is `build` or `fix`, the agent's `tools` and `ceilings.tools` both hold `raise`. */
  toolAllowed: boolean;
  /** The app is known and its `Policy.apps` entry allows the `request` trigger. */
  appAllowed: boolean;
  /** Title or text holds hidden text (`scanRaiseText`). */
  hiddenText: boolean;
  caps: RaiseCaps;
}

export interface RaiseCaps {
  /** `ceilings.maxRaisedPerDay`; 0 pauses all raising. */
  perDay: number;
  /** `ceilings.maxOpenRaised`. */
  open: number;
}

/** One item that shares `(app, private, dedupeKey)` with the raise. */
export interface KeyMatch {
  itemId: string;
  key: string;
  state: ItemState;
  closeReason: CloseReason | null;
  closedAt: Date | null;
  createdAt: Date;
}

/**
 * Read by the store inside the admitting transaction, after taking `RAISE_LOCK`, so two raises
 * never see the same counts.
 */
export interface RaiseSnapshot {
  /** The run already has an admitted call: an item with `raised_run_id = run` or an occurrence row. */
  runAdmitted: boolean;
  /** Refusal codes already logged for this run (one `raise.refused` row per code per run). */
  refusalsLogged: readonly RaiseRefusal[];
  /** Every item with the same `(app, private, dedupe_key)`, any state. */
  matches: readonly KeyMatch[];
  /** Agent items `raised_by` this agent, with this `private` flag, created in this UTC day. */
  admittedToday: number;
  /** Undecided agent items (any agent) with this `private` flag. */
  undecided: number;
}

export type RaiseDecision =
  | { kind: 'refuse'; code: RaiseRefusal; cap: RaiseCap | null; log: boolean }
  | { kind: 'occurrence'; itemId: string; key: string }
  | { kind: 'new'; regressionOf: string | null };

/** A raise after the schema, the hidden-text scan and the mask (`prepareRaise`). */
export interface PreparedRaise {
  app: string;
  /** Masked, one line, at most 80 code points. */
  title: string;
  /** Masked. */
  text: string;
  dedupeKey: string;
  private: boolean;
  /** Null when absent or when the mask changed it (then `initialEvidence` is `unverified`). */
  evidence: Evidence | null;
  /** `unverified` at once when there is nothing to check; null while a check is due. */
  initialEvidence: 'unverified' | null;
}

export interface AdmitRaiseInput {
  runId: string;
  /** The agent name, from the run token. */
  raisedBy: string;
  raise: PreparedRaise;
  facts: RaiseFacts;
  now: Date;
  /** The pure decision (`decideRaise` bound to facts and now). Called once, inside the transaction. */
  decide: (snapshot: RaiseSnapshot) => RaiseDecision;
}

export type AdmitRaiseResult =
  | { admitted: 'new'; key: string; itemId: string; regressionOf: string | null }
  | { admitted: 'occurrence'; key: string; itemId: string }
  | { refused: RaiseRefusal; cap: RaiseCap | null; logged: boolean };

/** An agent item as rendering and the evidence check see it. Never title, text, key or script. */
export interface RaisedItemView {
  itemId: string;
  key: string;
  app: string;
  raisedBy: string;
  raisedRunId: string;
  private: boolean;
  state: ItemState;
  evidence: EvidenceState | null;
  occurrences: number;
  createdAt: Date;
  closeReason: CloseReason | null;
  closedAt: Date | null;
  /** True once a person accepted its brief (the accepter became requester). */
  accepted: boolean;
}

export interface PendingEvidence {
  itemId: string;
  app: string;
  raisedRunId: string;
  evidence: Evidence;
  /** Checks started and cut short so far. */
  tries: number;
}

/**
 * The raise part of the store port (V5-1 implements it over Postgres). Invariants every
 * implementation holds, checked by `raiseStoreContract` (`@asf/raise/contract`):
 *
 * 1. **One lock, one transaction.** `admitRaise` takes `RAISE_LOCK` (`pg_advisory_xact_lock`) first,
 *    reads the whole `RaiseSnapshot` in that transaction, calls `decide` exactly once, applies the
 *    decision and its log rows, and commits. No count is read outside it, so concurrent raises at a
 *    cap admit exactly the remainder (inv-39). There is deliberately no public `raiseCounts` or
 *    `addOccurrence`: a count read in one call and an insert in another is the race the review found.
 * 2. **Backstops.** `UNIQUE (raised_run_id)`, `raise_occurrences UNIQUE (run_id)` and the partial
 *    unique index on open `(app, private, dedupe_key)` hold even if a caller skips the lock; a
 *    violation is a refusal (`one-per-run`) or a retry, never a second item.
 * 3. **Bounded log.** A refusal writes `raise.refused {check}` only when `decision.log` is true
 *    (first time for that run and code); a cap refusal also writes `raise.cap_hit {cap}`. An
 *    admitted raise writes `raise.admitted {evidence, private, occurrence}`. Codes and counts only.
 * 4. **Evidence is set once.** `setEvidence` writes only where `evidence IS NULL`; otherwise it
 *    throws `StoreConflictError('state')`. Only the check calls it.
 * 5. **One-way flags.** `origin` never changes; `private` never goes true to false.
 * 6. **Text stays inside.** Title, text and evidence are stored as `run_text` kind `raised` of the
 *    raiser's run; no method here returns them except `pendingEvidence` (the evidence, to the check).
 */
export interface RaiseStore {
  admitRaise(input: AdmitRaiseInput): Promise<AdmitRaiseResult>;
  /** Agent items whose `evidence` is NULL and that have tries left, oldest first. */
  pendingEvidence(limit: number): Promise<PendingEvidence[]>;
  /** A check was cut short (pause, kill, reaper): `tries + 1`. */
  evidenceInterrupted(itemId: string): Promise<{ tries: number }>;
  /** Sets the label once; writes `evidence.checked {kind, result}`. */
  setEvidence(itemId: string, state: EvidenceState): Promise<void>;
  /**
   * `close {key, reason}`: under a row lock, refuses `not-agent-raised` and `already-decided`
   * (via `closeCheck`), else moves the item to `cancelled` with the reason and `closed_at = now`.
   */
  closeRaised(i: {
    key: string;
    reason: PersonCloseReason;
    now: Date;
    actor: Actor;
  }): Promise<{ ok: true } | { ok: false; error: 'not-agent-raised' | 'already-decided' | 'not-found' | 'bad-reason' }>;
  /** The daily tick: non-private undecided agent items created at or before `cutoff` close as `expired`. */
  expireRaised(i: { cutoff: Date; now: Date }): Promise<{ expired: number }>;
  /** Every agent item, for the digest and "needs you" (rendering filters). */
  raisedItems(): Promise<RaisedItemView[]>;
}
