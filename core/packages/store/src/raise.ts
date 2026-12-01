// v0.5 agent requests over Postgres (plan-v0.5 §3.1 to §3.3, §6; `RaiseStore` in @asf/api
// store.ts, whose seven invariants this file holds). Admission reads its snapshot and writes its
// rows in one transaction under `RAISE_LOCK`, so concurrent raises at a cap admit exactly the
// remainder (inv-39); the unique indexes and triggers of the gates migration are the backstops.
// Raised title, text and evidence stay in `run_text`: no method returns them but `pendingEvidence`
// (the evidence, to the check) and `raisedTriageText` (title and text, to the item's triage step),
// and no log row carries them (inv-41).
import {
  type Actor,
  type AdmitRaiseInput,
  type AdmitRaiseResult,
  AgentNameSchema,
  AppNameSchema,
  type AutoMergeReportRecord,
  type CloseError,
  type CloseRaisedInput,
  type CloseReason,
  DEDUPE_KEY_PATTERN,
  EVIDENCE_STATES,
  EVIDENCE_TRIES,
  type EvidenceCheckKind,
  EvidenceSchema,
  type EvidenceState,
  type ItemState,
  isUndecidedItem,
  type KeyMatch,
  LOG_EVENTS,
  NOT_OPEN_ITEM_STATES,
  PERSON_CLOSE_REASONS,
  type PendingEvidence,
  type PreparedRaise,
  RAISE_LOCK,
  RAISE_REFUSALS,
  type RaiseDecision,
  type RaisedItemView,
  type RaiseRefusal,
  type RaiseSnapshot,
  StoreConflictError,
  TEXT_TTL_DAYS,
  UNDECIDED_ITEM_STATES,
} from '@asf/api';
import type { Db, Row } from './db.js';
import { StoreInputError } from './errors.js';
import { isUuid, moveItemIn } from './items.js';
import { appendLog } from './log.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * `isUndecidedItem` in SQL, for agent rows (review F1): `created`/`triaged`, or `failed` with no
 * requester (its triage failed before anyone accepted it). `$n` holds `UNDECIDED_ITEM_STATES`.
 */
function undecidedSql(n: number): string {
  return `(state = ANY($${n}::text[]) OR (state = 'failed' AND requester_id IS NULL))`;
}
/** A retry after a backstop fired outside the lock (a caller that moved a matched item meanwhile). */
const ADMIT_ATTEMPTS = 3;

// ---- triage input ----

/** The triage kit's separator; a line like it inside raised text is defused (ours, defence in depth). */
const SEPARATOR_LIKE = /^[ \t]*-{3,}.*-{3,}[ \t]*$/;

/**
 * The text an agent item's triage reads, built from its `raised` row (`raisedTriageText`; v0.8
 * inv-70: no `request` row is stored): `raisedRequestText` of `@asf/raise`, which the store cannot
 * import at run time (a dev dependency). `raise.test.ts` holds the two equal.
 */
export function raisedRequestText(r: Pick<PreparedRaise, 'title' | 'text'>): string {
  const defuse = (s: string) =>
    s
      .split('\n')
      .map((l) => (SEPARATOR_LIKE.test(l) ? `> ${l}` : l))
      .join('\n');
  return `${defuse(r.title)}\n\n${defuse(r.text)}`;
}

// ---- admission ----

/** A unique backstop fired inside the attempt: roll it back and decide again on fresh reads. */
class AdmitRetry extends Error {
  override readonly name = 'AdmitRetry';
}

function checkAdmitInput(i: AdmitRaiseInput): void {
  const r = i.raise;
  const ok =
    isUuid(i.runId) &&
    AgentNameSchema.safeParse(i.raisedBy).success &&
    AppNameSchema.safeParse(r.app).success &&
    typeof r.dedupeKey === 'string' &&
    DEDUPE_KEY_PATTERN.test(r.dedupeKey) &&
    typeof r.private === 'boolean' &&
    typeof r.title === 'string' &&
    typeof r.text === 'string' &&
    !r.title.includes('\0') &&
    !r.text.includes('\0') &&
    (r.initialEvidence === null || r.initialEvidence === 'unverified') &&
    // Nothing to check is `unverified` at once; a check due has evidence (store invariant 4).
    (r.evidence === null) === (r.initialEvidence === 'unverified') &&
    (r.evidence === null || EvidenceSchema.safeParse(r.evidence).success) &&
    i.now instanceof Date &&
    !Number.isNaN(i.now.getTime());
  if (!ok) throw new StoreInputError('raise', 'raise input refused');
}

function utcDayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function date(v: unknown): Date {
  return v instanceof Date ? v : new Date(String(v));
}

function dateOrNull(v: unknown): Date | null {
  return v === null || v === undefined ? null : date(v);
}

/**
 * Store invariant 1: the whole snapshot, read after `RAISE_LOCK` in the admitting transaction. The
 * matched items are also row-locked, so no accept, merge or retry moves one between this read and
 * the write.
 */
async function readSnapshot(t: Db, i: AdmitRaiseInput): Promise<RaiseSnapshot> {
  const taken = await t.query<{ n: number }>(
    `SELECT ((SELECT count(*) FROM work_items WHERE raised_run_id = $1)
           + (SELECT count(*) FROM raise_occurrences WHERE run_id = $1))::int AS n`,
    [i.runId],
  );
  const logged = await t.query<{ check: string }>(
    `SELECT DISTINCT data ->> 'check' AS check FROM run_log WHERE run_id = $1 AND event = 'raise.refused'`,
    [i.runId],
  );
  // Same `(app, private, key)`; plus, from the other flag, items a person closed with a reason:
  // a block on either flag refuses both (review F7), so a key closed `wrong` is not laundered
  // through `private`. Such an item is never open, so it adds no occurrence and no regression.
  const matches = await t.query(
    `SELECT id, key, state, close_reason, closed_at, created_at FROM work_items
     WHERE app = $1 AND dedupe_key = $3
       AND (private = $2 OR (state = 'cancelled' AND close_reason IS NOT NULL))
     ORDER BY created_at, id FOR UPDATE`,
    [i.raise.app, i.raise.private, i.raise.dedupeKey],
  );
  const dayStart = utcDayStart(i.now);
  const counts = await t.query<{ today: number; undecided: number }>(
    `SELECT
       (SELECT count(*) FROM work_items
         WHERE origin = 'agent' AND raised_by = $1 AND private = $2
           AND created_at >= $3 AND created_at < $4)::int AS today,
       (SELECT count(*) FROM work_items
         WHERE origin = 'agent' AND private = $2 AND ${undecidedSql(5)})::int AS undecided`,
    [i.raisedBy, i.raise.private, dayStart, new Date(dayStart.getTime() + DAY_MS), UNDECIDED_ITEM_STATES],
  );
  return {
    runAdmitted: (taken[0]?.n ?? 0) > 0,
    refusalsLogged: logged
      .map((r) => r.check)
      .filter((c): c is RaiseRefusal => (RAISE_REFUSALS as readonly string[]).includes(c)),
    matches: matches.map(
      (r): KeyMatch => ({
        itemId: String(r.id),
        key: String(r.key),
        state: r.state as ItemState,
        closeReason: (r.close_reason ?? null) as CloseReason | null,
        closedAt: dateOrNull(r.closed_at),
        createdAt: date(r.created_at),
      }),
    ),
    admittedToday: counts[0]?.today ?? 0,
    undecided: counts[0]?.undecided ?? 0,
  };
}

function isOpen(state: ItemState): boolean {
  return !(NOT_OPEN_ITEM_STATES as readonly string[]).includes(state);
}

/** The decision must fit the snapshot it was made on; anything else is a caller's bug (fail closed). */
function checkDecision(d: RaiseDecision, s: RaiseSnapshot): void {
  const bad = (m: string) => new StoreInputError('raise', `raise decision refused: ${m}`);
  if (d.kind === 'refuse') {
    if (!(RAISE_REFUSALS as readonly string[]).includes(d.code)) throw bad('unknown code');
    const cap = d.code === 'cap-per-day' ? 'per-day' : d.code === 'cap-open' ? 'open' : null;
    if (d.cap !== cap) throw bad('cap does not match the code');
    return;
  }
  if (s.runAdmitted) throw bad('the run already raised');
  if (d.kind === 'occurrence') {
    const m = s.matches.find((x) => x.itemId === d.itemId);
    if (!m || !isOpen(m.state) || m.key !== d.key) throw bad('occurrence on an item that is not an open match');
    return;
  }
  if (s.matches.some((x) => isOpen(x.state))) throw bad('a new item where an open one holds the key');
  if (d.regressionOf !== null && !s.matches.some((x) => x.itemId === d.regressionOf && x.state === 'merged')) {
    throw bad('regression of an item that is not a merged match');
  }
}

async function admitOnce(t: Db, i: AdmitRaiseInput): Promise<AdmitRaiseResult> {
  await t.query('SELECT pg_advisory_xact_lock($1, $2)', [RAISE_LOCK.namespace, RAISE_LOCK.key]);
  const run = await t.query('SELECT 1 FROM runs WHERE id = $1', [i.runId]);
  if (!run[0]) throw new StoreConflictError('not-found', 'run not found');
  const snapshot = await readSnapshot(t, i);
  const d = i.decide(snapshot);
  checkDecision(d, snapshot);
  const base = { runId: i.runId, stepId: null, reason: null, actor: 'service' } as const;

  if (d.kind === 'refuse') {
    // Store invariant 3: one row per run and code, whatever the caller's `log` says.
    const log = d.log && !snapshot.refusalsLogged.includes(d.code);
    if (log) {
      await appendLog(t, {
        ...base,
        workItemId: null,
        event: 'raise.refused',
        decision: 'refused',
        data: { check: d.code },
      });
      if (d.cap) {
        await appendLog(t, {
          ...base,
          workItemId: null,
          event: 'raise.cap_hit',
          decision: 'refused',
          data: { cap: d.cap },
        });
      }
    }
    return { refused: d.code, cap: d.cap, logged: log };
  }

  try {
    return await t.atomic(async (s) => {
      if (d.kind === 'occurrence') {
        await s.query('INSERT INTO raise_occurrences (work_item_id, run_id, at) VALUES ($1, $2, $3)', [
          d.itemId,
          i.runId,
          i.now,
        ]);
        await s.query('UPDATE work_items SET occurrences = occurrences + 1, updated_at = now() WHERE id = $1', [
          d.itemId,
        ]);
        await appendLog(s, {
          ...base,
          workItemId: d.itemId,
          event: 'raise.admitted',
          decision: 'ok',
          data: { evidence: 'dropped', private: i.raise.private, occurrence: true },
        });
        return { admitted: 'occurrence', key: d.key, itemId: d.itemId };
      }
      // Text rows: the database clock bounds their life (v0.4), and a fake clock never extends it.
      const expires = `LEAST($2::timestamptz, now()) + make_interval(days => ${TEXT_TTL_DAYS})`;
      // Store invariant 6: the payload, one `raised` row whose id is the raiser's run (a run admits
      // one raise, and an occurrence keeps no payload), so the check finds it without a new column.
      await s.query(`INSERT INTO run_text (id, kind, body, expires_at) VALUES ($3, 'raised', $1, ${expires})`, [
        JSON.stringify({ title: i.raise.title, text: i.raise.text, evidence: i.raise.evidence }),
        i.now,
        i.runId,
      ]);
      const rows = await s.query<{ id: string; key: string }>(
        `INSERT INTO work_items (app, origin, raised_by, raised_run_id, dedupe_key, private, evidence,
                                 regression_of, created_at)
         VALUES ($1, 'agent', $2, $3, $4, $5, $6, $7, $8) RETURNING id, key`,
        [
          i.raise.app,
          i.raisedBy,
          i.runId,
          i.raise.dedupeKey,
          i.raise.private,
          i.raise.initialEvidence,
          d.regressionOf,
          i.now,
        ],
      );
      const item = rows[0] as { id: string; key: string };
      // No `item.created`: that event names a person (store invariant 3).
      await appendLog(s, {
        ...base,
        workItemId: item.id,
        event: 'raise.admitted',
        decision: 'ok',
        data: { evidence: i.raise.initialEvidence ?? 'pending', private: i.raise.private, occurrence: false },
      });
      return { admitted: 'new', key: item.key, itemId: item.id, regressionOf: d.regressionOf };
    });
  } catch (e) {
    if (!(e instanceof StoreConflictError && e.code === 'unique')) throw e;
    // Store invariant 2: a backstop fired. The run raised already: a refusal; else decide again.
    const again = await t.query<{ n: number }>(
      `SELECT ((SELECT count(*) FROM work_items WHERE raised_run_id = $1)
             + (SELECT count(*) FROM raise_occurrences WHERE run_id = $1))::int AS n`,
      [i.runId],
    );
    if ((again[0]?.n ?? 0) > 0) return { refused: 'one-per-run', cap: null, logged: false };
    throw new AdmitRetry('a unique backstop fired');
  }
}

export async function admitRaise(db: Db, i: AdmitRaiseInput): Promise<AdmitRaiseResult> {
  checkAdmitInput(i);
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await db.atomic((t) => admitOnce(t, i));
    } catch (e) {
      if (!(e instanceof AdmitRetry) || attempt >= ADMIT_ATTEMPTS) {
        throw e instanceof AdmitRetry ? new StoreConflictError('unique', 'raise: the key stayed taken') : e;
      }
    }
  }
}

// ---- evidence ----

/** Store invariant 4's read side: due items, oldest first, with the evidence the check re-runs. */
export async function pendingEvidence(db: Db, limit: number): Promise<PendingEvidence[]> {
  const n = Number.isSafeInteger(limit) ? Math.max(0, Math.min(limit, 1000)) : 0;
  if (n === 0) return [];
  // An item whose payload row has expired cannot be checked; it is not offered (ours).
  const rows = await db.query(
    `SELECT w.id, w.app, w.raised_run_id, w.evidence_tries, t.body
     FROM work_items w JOIN run_text t ON t.id = w.raised_run_id AND t.kind = 'raised'
     WHERE w.origin = 'agent' AND w.evidence IS NULL AND w.evidence_tries < $1 AND t.expires_at > now()
     ORDER BY w.created_at, w.id LIMIT $2`,
    [EVIDENCE_TRIES, n],
  );
  const out: PendingEvidence[] = [];
  for (const r of rows) {
    const evidence = parseEvidence(r.body);
    if (evidence === null) continue;
    out.push({
      itemId: String(r.id),
      app: String(r.app),
      raisedRunId: String(r.raised_run_id),
      evidence,
      tries: Number(r.evidence_tries),
    });
  }
  return out;
}

/**
 * v0.8 (inv-70): the agent item's triage input from its unexpired `raised` row (the row's id is the
 * raiser's run); null for any other item, an expired row or a body that does not parse.
 */
export async function raisedTriageText(db: Db, itemId: string): Promise<string | null> {
  if (!isUuid(itemId)) return null;
  const rows = await db.query(
    `SELECT t.body FROM work_items w JOIN run_text t ON t.id = w.raised_run_id AND t.kind = 'raised'
     WHERE w.id = $1 AND w.origin = 'agent' AND t.expires_at > now()`,
    [itemId],
  );
  if (!rows[0]) return null;
  try {
    const p = JSON.parse(String(rows[0].body)) as { title?: unknown; text?: unknown };
    if (typeof p.title !== 'string' || typeof p.text !== 'string') return null;
    return raisedRequestText({ title: p.title, text: p.text });
  } catch {
    return null;
  }
}

function parseEvidence(body: unknown): PendingEvidence['evidence'] | null {
  try {
    const parsed = EvidenceSchema.safeParse((JSON.parse(String(body)) as { evidence?: unknown }).evidence);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function lockAgentItem(t: Db, itemId: string): Promise<Row> {
  if (!isUuid(itemId)) throw new StoreConflictError('not-found', 'work item not found');
  const rows = await t.query(
    'SELECT id, origin, evidence, evidence_tries, raised_run_id FROM work_items WHERE id = $1 FOR UPDATE',
    [itemId],
  );
  const row = rows[0];
  if (!row) throw new StoreConflictError('not-found', 'work item not found');
  if (row.origin !== 'agent') throw new StoreConflictError('state', 'not an agent item');
  return row;
}

export function evidenceInterrupted(db: Db, itemId: string): Promise<{ tries: number }> {
  return db.atomic(async (t) => {
    const row = await lockAgentItem(t, itemId);
    if (row.evidence !== null) throw new StoreConflictError('state', 'evidence already set');
    if (Number(row.evidence_tries) >= EVIDENCE_TRIES) throw new StoreConflictError('state', 'no tries left');
    const rows = await t.query<{ tries: number }>(
      'UPDATE work_items SET evidence_tries = evidence_tries + 1, updated_at = now() WHERE id = $1 RETURNING evidence_tries AS tries',
      [itemId],
    );
    return { tries: Number(rows[0]?.tries) };
  });
}

export async function setEvidence(db: Db, itemId: string, state: EvidenceState): Promise<void> {
  if (!(EVIDENCE_STATES as readonly string[]).includes(state))
    throw new StoreInputError('raise', 'unknown evidence state');
  await db.atomic(async (t) => {
    const row = await lockAgentItem(t, itemId);
    if (row.evidence !== null) throw new StoreConflictError('state', 'evidence already set');
    await t.query('UPDATE work_items SET evidence = $2, updated_at = now() WHERE id = $1', [itemId, state]);
    // The kind only; read even past the text's expiry (the row is gone only after the sweep).
    const text = await t.query(`SELECT body FROM run_text WHERE id = $1 AND kind = 'raised'`, [row.raised_run_id]);
    const kind: EvidenceCheckKind = parseEvidence(text[0]?.body)?.kind ?? 'none';
    await appendLog(t, {
      event: 'evidence.checked',
      data: { kind, result: state },
      workItemId: itemId,
      runId: String(row.raised_run_id),
      stepId: null,
      decision: 'info',
      reason: null,
      actor: 'service',
    });
  });
}

// ---- close and expiry (store invariant 7) ----

async function closeIn(t: Db, id: string, reason: CloseReason, now: Date, actor: Actor): Promise<void> {
  await moveItemIn(t, id, {
    // `failed`: only an unaccepted one gets here (the callers' check; `moveItemIn` refuses others).
    from: [...UNDECIDED_ITEM_STATES, 'failed'],
    to: 'cancelled',
    reason: reason === 'expired' ? 'expired' : null,
    actor,
  });
  await t.query('UPDATE work_items SET close_reason = $2, closed_at = $3 WHERE id = $1', [id, reason, now]);
  await appendLog(t, {
    event: 'raise.closed',
    data: { reason },
    workItemId: id,
    runId: null,
    stepId: null,
    decision: 'ok',
    reason: null,
    actor,
  });
}

export async function closeRaised(
  db: Db,
  i: CloseRaisedInput,
): Promise<{ ok: true } | { ok: false; error: CloseError }> {
  if (!(PERSON_CLOSE_REASONS as readonly string[]).includes(i.reason)) return { ok: false, error: 'bad-reason' };
  return db.atomic(async (t) => {
    const rows = await t.query('SELECT id, origin, state, requester_id FROM work_items WHERE key = $1 FOR UPDATE', [
      i.key,
    ]);
    const row = rows[0];
    if (!row) return { ok: false, error: 'not-found' };
    if (row.origin !== 'agent') return { ok: false, error: 'not-agent-raised' };
    const accepted = row.requester_id !== null && row.requester_id !== undefined;
    if (!isUndecidedItem({ state: row.state as ItemState, accepted })) {
      return { ok: false, error: 'already-decided' };
    }
    await closeIn(t, String(row.id), i.reason, i.now, i.actor);
    return { ok: true };
  });
}

export function expireRaised(db: Db, i: { cutoff: Date; now: Date }): Promise<{ expired: number }> {
  return db.atomic(async (t) => {
    // SKIP LOCKED: an item a person is deciding right now is left for tomorrow's tick.
    const rows = await t.query(
      `SELECT id FROM work_items
       WHERE origin = 'agent' AND NOT private AND ${undecidedSql(1)} AND created_at <= $2
       ORDER BY created_at, id FOR UPDATE SKIP LOCKED`,
      [UNDECIDED_ITEM_STATES, i.cutoff],
    );
    for (const r of rows) await closeIn(t, String(r.id), 'expired', i.now, 'service');
    return { expired: rows.length };
  });
}

// ---- views ----

export async function raisedItems(db: Db): Promise<RaisedItemView[]> {
  const rows = await db.query(
    `SELECT id, key, app, raised_by, raised_run_id, private, state, evidence, occurrences, created_at,
            close_reason, closed_at, requester_id
     FROM work_items WHERE origin = 'agent' ORDER BY created_at, id`,
  );
  return rows.map((r) => ({
    itemId: String(r.id),
    key: String(r.key),
    app: String(r.app),
    raisedBy: String(r.raised_by),
    raisedRunId: String(r.raised_run_id),
    private: r.private === true,
    state: r.state as ItemState,
    evidence: (r.evidence ?? null) as EvidenceState | null,
    occurrences: Number(r.occurrences),
    createdAt: date(r.created_at),
    closeReason: (r.close_reason ?? null) as CloseReason | null,
    closedAt: dateOrNull(r.closed_at),
    // The accepter became requester at accept (plan 3.1 step 5), in the same transaction.
    accepted: r.requester_id !== null && r.requester_id !== undefined,
  }));
}

// ---- the auto-merge report (plan 3.6, report only) ----

export async function setAutoMergeReport(
  db: Db,
  runId: string,
  report: AutoMergeReportRecord,
  actor: Actor,
): Promise<void> {
  const parsed = LOG_EVENTS['automerge.report'].safeParse(report);
  if (!parsed.success) throw new StoreInputError('automerge', 'auto-merge report refused', { cause: parsed.error });
  if (!isUuid(runId)) throw new StoreConflictError('not-found', 'run not found');
  const data = parsed.data;
  await db.atomic(async (t) => {
    // Inv-43: the report columns only; no tier, state or merge changes here.
    const rows = await t.query<{ work_item_id: string }>(
      'UPDATE runs SET would_auto_merge = $2, auto_merge_blockers = $3::text[] WHERE id = $1 RETURNING work_item_id',
      [runId, data.would, data.blockers],
    );
    if (!rows[0]) throw new StoreConflictError('not-found', 'run not found');
    await appendLog(t, {
      event: 'automerge.report',
      data,
      workItemId: rows[0].work_item_id,
      runId,
      stepId: null,
      decision: 'info',
      reason: null,
      actor,
    });
  });
}
