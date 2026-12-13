// v0.5 agent requests, "raise" (plan-v0.5 §3.1 to §3.3, §5, §6; invariants 38 to 41; design
// docs/agent-requests/README.md). Moved here from `@asf/raise`'s proposed contract (request
// ahead-v05-raise items 1, 3, 5) at V5-0. Choices marked (ours) are that package's, kept.
//
// - The payload the `raise` tool takes (`RaiseInputSchema`), its bounds and the dedupe key pattern.
// - The codes: refusals, caps, evidence states and kinds, close reasons.
// - The store port's value types (`RaiseSnapshot`, `RaiseDecision`, ...). The port itself is
//   `RaiseStore` in `store.ts`: dedupe, both counts and the insert run in one transaction under
//   `RAISE_LOCK`; there is deliberately no separate count or occurrence method (inv-39).
//
// The tool's names (`RAISE_TOOL`, `RAISE_TOOL_ID`, `RAISE_STEP_KINDS`) live in `harness.ts`.
import { z } from 'zod';
import { AppNameSchema, UuidSchema } from './ids.js';
import { mask } from './mask.js';
import { AlertEvidenceSchema } from './script-monitor.js';
import type { ItemState } from './states.js';

// ---- constants ----

/**
 * `pg_advisory_xact_lock(int, int)` key: namespace `'ASF\0'` (the sandbox slot's), lock 2. Dedupe,
 * both counts and the insert run in one transaction under it (3.1 step 3) (ours: the number).
 */
export const RAISE_LOCK = { namespace: 0x41534600, key: 2 } as const;

/** A check cut short by pause, kill or the reaper is tried again; after this many it is `unverified` (3.2). */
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

/** `raise.cap_hit {cap}`: which cap refused (`cap-per-day` → `per-day`, `cap-open` → `open`). */
export const RAISE_CAPS = ['per-day', 'open'] as const;
export type RaiseCap = (typeof RAISE_CAPS)[number];

/** `work_items.evidence`: NULL until the check has run, then one of these, never changed again (inv-40). */
export const EVIDENCE_STATES = ['checked', 'unverified'] as const;
export type EvidenceState = (typeof EVIDENCE_STATES)[number];

/**
 * The evidence kinds (3.2). v0.8 agentic defence (v1.x SEC): `alert`, the delivery ID of the raising
 * run's own alert; the service checks it against `alert_events` (an alert run cites only its own
 * alert, C9) and the raise key; from any other run it is `unverified`.
 */
export const EVIDENCE_KINDS = ['command', 'run', 'quote', 'alert'] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];
/** `evidence.checked {kind}`: the evidence kind, or `none` for a raise that had nothing to check. */
export const EVIDENCE_CHECK_KINDS = [...EVIDENCE_KINDS, 'none'] as const;
export type EvidenceCheckKind = (typeof EVIDENCE_CHECK_KINDS)[number];

/**
 * `raise.admitted {evidence}` (ours: the plan names the field, not its values): `pending` (a check
 * is due), `unverified` (nothing to check, or the mask would change the evidence), `dropped` (an
 * occurrence: it adds a count and a run link; its payload is not kept).
 */
export const ADMITTED_EVIDENCE = ['pending', 'unverified', 'dropped'] as const;
export type AdmittedEvidence = (typeof ADMITTED_EVIDENCE)[number];

/** `work_items.close_reason`. `expired` is written only by the daily tick; a person cannot pass it (3.3). */
export const CLOSE_REASONS = ['wrong', 'not-worth-it', 'duplicate', 'later', 'expired'] as const;
export type CloseReason = (typeof CLOSE_REASONS)[number];
/** What `close {key, reason}` takes. */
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

/** Undecided non-private agent items close as `expired` after this many days. Private items never expire (§13 call 6). */
export const RAISED_EXPIRY_DAYS = 14;

/**
 * Built-in caps: Solo's (3.3), `ceilings.maxRaisedPerDay` and `ceilings.maxOpenRaised` when the
 * effective config holds none. A pack or local policy can only lower them (inv-25, V5-2).
 */
export const RAISE_DEFAULTS = { perDay: 2, open: 3 } as const;

/** Bounds of the payload (3.1 step 2, 3.2). Lengths are in code points. */
export const RAISE_LIMITS = {
  title: 80,
  text: 4000,
  script: 4000,
  /** A quote shorter than this is admitted but `unverified`: a short quote matches any file (3.2). */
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

/** "Needs you" shows at most this many raised rows (agent requests, "Routing" 2). */
export const NEEDS_YOU_RAISED_MAX = 3;

/**
 * *Undecided*: an agent item no person has accepted or closed (3.3). An agent item in one of these
 * states is unaccepted by construction. See `isUndecidedItem` for the one more case (review F1).
 */
export const UNDECIDED_ITEM_STATES = ['created', 'triaged'] as const satisfies readonly ItemState[];

/**
 * v0.5 review F1: an agent item whose triage failed is `failed` with no requester (nobody
 * accepted it; `retry` refuses it). It is still *undecided*: it counts toward `maxOpenRaised`,
 * the daily tick expires it, the owner can `close` it, and its private and unverified counts show.
 * Otherwise a raise written to make triage fail would leave every cap and every control while
 * holding its dedupe key. A failed item a person accepted (its run failed) is decided.
 */
export function isUndecidedItem(i: { state: ItemState; accepted: boolean }): boolean {
  return (UNDECIDED_ITEM_STATES as readonly string[]).includes(i.state) || (i.state === 'failed' && !i.accepted);
}
/** *Open* is every state but these; a `failed` item can be retried, so it stays open (3.3, §13 call 9). */
export const NOT_OPEN_ITEM_STATES = ['merged', 'cancelled'] as const satisfies readonly ItemState[];

// ---- payload schemas ----

/** LF, VT, FF, CR, NEL, LS, PS: anything a terminal or a renderer may start a new line on. */
const LINE_BREAKS: ReadonlySet<number> = new Set([0x0a, 0x0b, 0x0c, 0x0d, 0x85, 0x2028, 0x2029]);

export function hasLineBreak(s: string): boolean {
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
 * refused before it is walked), no NUL (Postgres text cannot hold it), optionally non-blank and
 * on one line.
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

/** v0.8's three evidence kinds as the served `raise` tool takes them (3.2). */
const V08_EVIDENCE_SCHEMAS = [
  /** A failing test or reproduction script, run in a fresh sandbox at the protected head. */
  z.object({ kind: z.literal('command'), script: bounded(RAISE_LIMITS.script, { nonBlank: true }) }).strict(),
  /** A run that failed or was refused, in the run log (not the raiser's own). */
  z.object({ kind: z.literal('run'), runId: UuidSchema }).strict(),
  /** A verbatim quote at the protected head of the app's repo. Shorter than 40 is admitted but `unverified`. */
  z
    .object({
      kind: z.literal('quote'),
      path: bounded(RAISE_LIMITS.path, { nonBlank: true, oneLine: true }),
      quote: bounded(RAISE_LIMITS.quoteMax, { nonBlank: true }),
    })
    .strict(),
] as const;

/**
 * The evidence a raise may carry (3.2), as stored and checked. The service re-runs it; the raiser
 * never learns the result (inv-40). v0.8 agentic defence: `alert`, the raising `alert` run's own
 * delivery ID, which only `AlertRaiseInputSchema` admits.
 */
export const EvidenceSchema = z.discriminatedUnion('kind', [...V08_EVIDENCE_SCHEMAS, AlertEvidenceSchema]);
export type Evidence = z.infer<typeof EvidenceSchema>;
/** The evidence the served `raise` tool takes: v0.8's three kinds, unchanged (inv-X-1). */
export const ToolEvidenceSchema = z.discriminatedUnion('kind', [...V08_EVIDENCE_SCHEMAS]);

/**
 * The `raise` tool's input (3.1 step 2), `.strict()`. `raisedBy` and the run are never input: the
 * service stamps them from the run token. A parse failure is the MCP door's `malformed`, with no
 * field value reflected.
 */
export const RaiseInputSchema = z
  .object({
    app: AppNameSchema,
    title: bounded(RAISE_LIMITS.title, { nonBlank: true, oneLine: true }),
    text: bounded(RAISE_LIMITS.text, { nonBlank: true }),
    dedupeKey: DedupeKeySchema,
    private: z.boolean(),
    evidence: ToolEvidenceSchema.optional(),
  })
  .strict();
export type RaiseInput = z.infer<typeof RaiseInputSchema>;

/**
 * v0.8 agentic defence (v1.x SEC): the `raise` input of a `scan` step on an `alert` run: the same
 * fields, evidence `alert` admitted beside v0.8's three. The launch picks it for that step only
 * (VS-6's wiring), so every other run's tool, and the core pack's raise skill, stay v0.8's (X1).
 */
export const AlertRaiseInputSchema = RaiseInputSchema.extend({ evidence: EvidenceSchema.optional() }).strict();
export type AlertRaiseInput = z.infer<typeof AlertRaiseInputSchema>;

// ---- the store port's values (the port is `RaiseStore` in store.ts) ----

export interface RaiseCaps {
  /** `ceilings.maxRaisedPerDay`; 0 pauses all raising (`raise-paused`). */
  perDay: number;
  /** `ceilings.maxOpenRaised`. */
  open: number;
}

/** What the service knows before the admitting transaction: everything but the database's counts. */
export interface RaiseFacts {
  /** The step is `build` or `fix`, and both the agent's `tools` and `ceilings.tools` hold `raise`. */
  toolAllowed: boolean;
  /** The app is known and its `Policy.apps` entry allows the `request` trigger. */
  appAllowed: boolean;
  /** Title or text holds hidden text (checked before the mask). */
  hiddenText: boolean;
  caps: RaiseCaps;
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

/** The pure decision over facts and a snapshot (`decideRaise` in `@asf/raise`). */
export type RaiseDecision =
  | { kind: 'refuse'; code: RaiseRefusal; cap: RaiseCap | null; log: boolean }
  | { kind: 'occurrence'; itemId: string; key: string }
  | { kind: 'new'; regressionOf: string | null };

/** A raise after the schema, the hidden-text scan and the mask (`prepareRaise` in `@asf/raise`). */
export interface PreparedRaise {
  app: string;
  /** Masked, one line, at most 80 code points. */
  title: string;
  /** Masked. */
  text: string;
  dedupeKey: string;
  private: boolean;
  /** Null when absent or when the mask would change it (then `initialEvidence` is `unverified`). */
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
  /** The pure decision bound to facts and now. Called exactly once, inside the transaction. */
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

/** An item whose evidence check is due (`RaiseStore.pendingEvidence`). */
export interface PendingEvidence {
  itemId: string;
  app: string;
  raisedRunId: string;
  evidence: Evidence;
  /** Checks started and cut short so far (`work_items.evidence_tries`). */
  tries: number;
}

/** `RaiseStore.closeRaised`'s refusals; the `close` action maps the first two to `V05_ACTION_ERRORS`. */
export const CLOSE_ERRORS = ['not-agent-raised', 'already-decided', 'not-found', 'bad-reason'] as const;
export type CloseError = (typeof CLOSE_ERRORS)[number];
