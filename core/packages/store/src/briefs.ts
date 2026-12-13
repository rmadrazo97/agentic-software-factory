import {
  type Actor,
  type Brief,
  type BriefUndo,
  BriefUndoSchema,
  briefSha256,
  // AU-16
  type ClassifiedDraft,
  ClassifiedDraftSchema,
  type DraftBrief,
  type NewRun,
  type RiskLevel,
  type Run,
  type RunStart,
  riskRank,
  type SensitiveClass,
  StoreConflictError,
} from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';
import { isUuid, lockItem, moveItemIn } from './items.js';
import { appendLog, personRef } from './log.js';
import { BRIEF_COLUMNS, RUN_COLUMNS, toBrief, toRun } from './rows.js';
import { insertRun, runStartFields } from './runs.js';

export async function insertDraftBrief(
  db: Db,
  i: {
    workItemId: string;
    body: DraftBrief | ClassifiedDraft;
    sha256: string;
    expiresAt: Date;
    actor: Actor;
    // AU-16: the service's floor and effective risk of a classified draft.
    classified?: { floor: RiskLevel; risk: RiskLevel; classes: SensitiveClass[] };
  },
): Promise<Brief> {
  // AU-16: a classified draft carries `kind` and `risk` (both or neither); otherwise exactly v0.8's shape.
  const parsed = ClassifiedDraftSchema.safeParse(i.body);
  if (!parsed.success)
    throw new StoreInputError('brief', 'draft brief does not match its shape', { cause: parsed.error });
  const body = parsed.data;
  // The hash `accept` must name is the hash of what is stored, as served (invariant 13): a stored
  // classification is not part of it (`briefSha256` hashes `servedBriefBody`; issue #37).
  if (briefSha256(body) !== i.sha256) throw new StoreInputError('brief', 'sha256 is not the hash of the body');
  return db.atomic(async (t) => {
    const item = await lockItem(t, i.workItemId);
    if (item.state !== 'created' && item.state !== 'triaged') {
      throw new StoreConflictError('state', `item is ${item.state}, cannot take a draft`);
    }
    await t.query(`UPDATE briefs SET status = 'superseded' WHERE work_item_id = $1 AND status = 'draft'`, [item.id]);
    const rows = await t.query(
      `INSERT INTO briefs (work_item_id, version, status, body, sha256, expires_at)
       VALUES ($1, (SELECT coalesce(max(version), 0) + 1 FROM briefs WHERE work_item_id = $1), 'draft', $2, $3, $4)
       RETURNING ${BRIEF_COLUMNS}`,
      [item.id, JSON.stringify(body), i.sha256, i.expiresAt],
    );
    const brief = toBrief(rows[0] ?? {});
    await t.query('UPDATE work_items SET route = $2, updated_at = now() WHERE id = $1', [item.id, body.route]);
    await appendLog(t, {
      event: 'brief.drafted',
      data: {
        briefId: brief.id,
        version: brief.version,
        route: body.route,
        acceptance: body.acceptance.length,
        questions: body.questions.length,
      },
      workItemId: item.id,
      runId: null,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: i.actor,
    });
    // ---- AU-16: the classification beside the draft (§4.7: shown in status) ----
    if (body.kind !== undefined && body.risk !== undefined) {
      const c = i.classified ?? { floor: 'low' as const, risk: body.risk, classes: [] };
      await appendLog(t, {
        event: 'brief.classified',
        data: {
          briefId: brief.id,
          version: brief.version,
          kind: body.kind,
          modelRisk: body.risk,
          floor: c.floor,
          // Never below the model's own risk.
          risk: riskRank(c.risk) >= riskRank(body.risk) ? c.risk : body.risk,
          classes: [...c.classes],
        },
        workItemId: item.id,
        runId: null,
        stepId: null,
        decision: 'info',
        reason: null,
        actor: i.actor,
      });
    }
    // ---- end AU-16 ----
    if (item.state === 'created') await moveItemIn(t, item.id, { from: 'created', to: 'triaged', actor: i.actor });
    return brief;
  });
}

export async function getBrief(db: Db, id: string): Promise<Brief | null> {
  if (!isUuid(id)) return null;
  const rows = await db.query(`SELECT ${BRIEF_COLUMNS} FROM briefs WHERE id = $1`, [id]);
  return rows[0] ? toBrief(rows[0]) : null;
}

export async function getLatestBrief(db: Db, workItemId: string): Promise<Brief | null> {
  if (!isUuid(workItemId)) return null;
  const rows = await db.query(
    `SELECT ${BRIEF_COLUMNS} FROM briefs WHERE work_item_id = $1 ORDER BY version DESC LIMIT 1`,
    [workItemId],
  );
  return rows[0] ? toBrief(rows[0]) : null;
}

export async function getAcceptedBrief(db: Db, workItemId: string): Promise<Brief | null> {
  if (!isUuid(workItemId)) return null;
  const rows = await db.query(`SELECT ${BRIEF_COLUMNS} FROM briefs WHERE work_item_id = $1 AND status = 'accepted'`, [
    workItemId,
  ]);
  return rows[0] ? toBrief(rows[0]) : null;
}

/**
 * By the merge's log row, as `updated_at` moves. A merge whose row is gone (12 months) is older than
 * every other: those go by when they were asked for, as an undo of an undo is asked for after it.
 * An undo stored in a shape that no longer parses is left out: it names nothing that can be trusted.
 */
export async function mergedUndos(db: Db): Promise<{ key: string; undo: BriefUndo }[]> {
  const rows = await db.query<{ key: string; undo: unknown }>(
    `SELECT i.key, b.body -> 'undo' AS undo FROM briefs b JOIN work_items i ON i.id = b.work_item_id
      WHERE i.state = 'merged' AND b.status = 'accepted' AND jsonb_exists(b.body, 'undo')
      ORDER BY (SELECT max(l.id) FROM run_log l WHERE l.work_item_id = i.id
                   AND l.event = 'merge.decision' AND l.data ->> 'merged' = 'true') DESC NULLS LAST,
               i.created_at DESC, i.id`,
  );
  return rows.flatMap(({ key, undo }) => {
    const u = BriefUndoSchema.safeParse(undo);
    return u.success ? [{ key, undo: u.data }] : [];
  });
}

export async function acceptBrief(
  db: Db,
  i: {
    briefId: string;
    version: number;
    sha256: string;
    acceptedBy: number;
    at: Date;
    run: Omit<NewRun, 'briefId' | 'trigger'>;
    actor: Actor;
    via?: 'page' | 'rule' | 'tracker';
    // AU-1: the standing rule that accepted (`via: 'rule'` only).
    rule?: { index: number; commit: string };
    // GH-115 part 2: a console accept's GitHub sign-in time.
    signedInAt?: Date;
    // GH-115 part 3: an adjust's settled answers (masked JSON), stored as the run's text rows.
    answers?: { maskedQuestionsJson: string; maskedAnswersJson: string; count: number; textExpiresAt: Date };
  } & RunStart,
): Promise<{ brief: Brief; run: Run }> {
  const start = runStartFields(i);
  // AU-1: a rule is named exactly on an accept by rule (the log row's shape refuses anything else).
  if ((i.via === 'rule') !== (i.rule !== undefined)) throw new StoreInputError('brief', 'a rule exactly with via rule');
  if (!isUuid(i.briefId)) throw new StoreConflictError('not-found', 'brief not found');
  if (i.answers) {
    // GH-115 part 3: the texts are JSON in the parked formats, one answer per question.
    checkJsonArray(i.answers.maskedQuestionsJson, i.answers.count, 'questions');
    checkJsonArray(i.answers.maskedAnswersJson, i.answers.count, 'answers');
  }
  return db.atomic(async (t) => {
    const found = await t.query(`SELECT ${BRIEF_COLUMNS} FROM briefs WHERE id = $1`, [i.briefId]);
    if (!found[0]) throw new StoreConflictError('not-found', 'brief not found');
    const item = await lockItem(t, toBrief(found[0]).workItemId);
    // Re-read under the item lock: a concurrent draft or accept holds the same lock.
    const locked = await t.query(`SELECT ${BRIEF_COLUMNS} FROM briefs WHERE id = $1 FOR UPDATE`, [i.briefId]);
    const brief = toBrief(locked[0] ?? {});
    const latest = await t.query<{ v: number }>('SELECT max(version)::int AS v FROM briefs WHERE work_item_id = $1', [
      item.id,
    ]);
    if (brief.status !== 'draft') throw new StoreConflictError('state', `brief is ${brief.status}`);
    if (brief.version !== latest[0]?.v || brief.version !== i.version) {
      throw new StoreConflictError('version', 'brief is not the latest draft at that version');
    }
    if (brief.sha256 !== i.sha256) throw new StoreConflictError('sha', 'brief hash does not match');
    if (brief.expiresAt.getTime() <= i.at.getTime()) throw new StoreConflictError('state', 'brief has expired');
    if (i.run.workItemId !== item.id) throw new StoreInputError('run', 'run.workItemId differs from the brief item');
    if (item.state !== 'triaged') throw new StoreConflictError('state', `item is ${item.state}, cannot accept`);
    // v0.5 3.1 step 5: an agent item's acceptor becomes its requester, once (the trigger refuses a
    // change); v0.8: a polled tracker item's too. And the opaque requester, when the acceptor has a
    // link row. (V8-14: no login is stored.)
    if (item.requesterId === null) {
      await t.query(
        `UPDATE work_items SET requester_id = $2,
           requester = coalesce(requester, (SELECT opaque_id FROM person_ids WHERE forge_id = $2)) WHERE id = $1`,
        [item.id, i.acceptedBy],
      );
    }

    const accepted = await t.query(
      `UPDATE briefs SET status = 'accepted', accepted_by = $2, accepted_at = $3 WHERE id = $1
       RETURNING ${BRIEF_COLUMNS}`,
      [brief.id, i.acceptedBy, i.at],
    );
    const inserted = await insertRun(t, { ...i.run, briefId: brief.id }, 'request');
    const run = i.answers ? await storeAcceptAnswers(t, inserted, i.answers) : inserted;
    const common = {
      workItemId: item.id,
      runId: run.id,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: i.actor,
    } as const;
    await appendLog(t, {
      ...common,
      event: 'brief.accepted',
      data: {
        briefId: brief.id,
        version: brief.version,
        sha256: brief.sha256,
        acceptorId: await personRef(t, i.acceptedBy),
        ...(i.via !== undefined ? { via: i.via } : {}),
        // AU-1: the rule's index and the control commit it was read at.
        ...(i.rule !== undefined ? { rule: { index: i.rule.index, commit: i.rule.commit } } : {}),
        // GH-115 part 2: the console's GitHub sign-in time, on a console accept only.
        ...(i.signedInAt !== undefined ? { signedInAt: i.signedInAt.toISOString() } : {}),
        // GH-115 part 3: how many questions an adjust answered (the texts are the run's rows).
        ...(i.answers !== undefined ? { answers: i.answers.count } : {}),
      },
    });
    await appendLog(t, { ...common, event: 'run.created', data: { trigger: 'request', briefId: brief.id, ...start } });
    await moveItemIn(t, item.id, { from: 'triaged', to: 'queued', actor: i.actor }, { runId: run.id, stepId: null });
    return { brief: toBrief(accepted[0] ?? {}), run };
  });
}

/** GH-115 part 3: `text` is a JSON array of `count` entries (the service built and masked it). */
function checkJsonArray(text: string, count: number, what: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new StoreInputError('brief', `accept ${what}: not JSON`);
  }
  if (!Array.isArray(parsed) || parsed.length !== count || count < 1) {
    throw new StoreInputError('brief', `accept ${what}: one entry per question`);
  }
}

/**
 * GH-115 part 3: an adjust's settled answers, stored as the new run's `question` and `answer` text
 * rows (the parked formats), in the accept's transaction. Returns the run as it now reads.
 */
async function storeAcceptAnswers(
  t: Db,
  run: Run,
  a: { maskedQuestionsJson: string; maskedAnswersJson: string; textExpiresAt: Date },
): Promise<Run> {
  const q = await t.query<{ id: string }>(
    `INSERT INTO run_text (kind, body, expires_at) VALUES ('question', $1, $2) RETURNING id`,
    [a.maskedQuestionsJson, a.textExpiresAt],
  );
  const ans = await t.query<{ id: string }>(
    `INSERT INTO run_text (kind, body, expires_at) VALUES ('answer', $1, $2) RETURNING id`,
    [a.maskedAnswersJson, a.textExpiresAt],
  );
  const rows = await t.query(
    `UPDATE runs r SET question_text_id = $2, answer_text_id = $3 WHERE r.id = $1 RETURNING ${RUN_COLUMNS}`,
    [run.id, q[0]?.id, ans[0]?.id],
  );
  if (!rows[0]) throw new StoreConflictError('not-found', 'run not found');
  return toRun(rows[0]);
}

/**
 * v0.8 (3.6, decision 50; request V8-4 §1): accepts an event item's service-built brief and queues
 * its run, in one transaction: the brief `accepted` with no person (`accepted_by` NULL), the run's
 * trigger the item's `event_kind`, the item `triaged → queued`, `brief.accepted` (acceptor null) and
 * `run.created`. Refused (`StoreConflictError` 'state') on an item without `event_kind`: a person's
 * item is only ever accepted by a person (`acceptBrief`).
 */
export async function acceptEventBrief(
  db: Db,
  i: { briefId: string; sha256: string; at: Date; run: Omit<NewRun, 'briefId' | 'trigger'>; actor: Actor } & RunStart,
): Promise<{ brief: Brief; run: Run }> {
  const start = runStartFields(i);
  if (!isUuid(i.briefId)) throw new StoreConflictError('not-found', 'brief not found');
  return db.atomic(async (t) => {
    const found = await t.query(`SELECT ${BRIEF_COLUMNS} FROM briefs WHERE id = $1`, [i.briefId]);
    if (!found[0]) throw new StoreConflictError('not-found', 'brief not found');
    const item = await lockItem(t, toBrief(found[0]).workItemId);
    const kind = await t.query<{ event_kind: string | null }>('SELECT event_kind FROM work_items WHERE id = $1', [
      item.id,
    ]);
    const eventKind = kind[0]?.event_kind ?? null;
    if (eventKind === null) throw new StoreConflictError('state', 'only an event item has a service-accepted brief');
    const locked = await t.query(`SELECT ${BRIEF_COLUMNS} FROM briefs WHERE id = $1 FOR UPDATE`, [i.briefId]);
    const brief = toBrief(locked[0] ?? {});
    const latest = await t.query<{ v: number }>('SELECT max(version)::int AS v FROM briefs WHERE work_item_id = $1', [
      item.id,
    ]);
    if (brief.status !== 'draft') throw new StoreConflictError('state', `brief is ${brief.status}`);
    if (brief.version !== latest[0]?.v) throw new StoreConflictError('version', 'brief is not the latest draft');
    if (brief.sha256 !== i.sha256) throw new StoreConflictError('sha', 'brief hash does not match');
    if (brief.expiresAt.getTime() <= i.at.getTime()) throw new StoreConflictError('state', 'brief has expired');
    if (i.run.workItemId !== item.id) throw new StoreInputError('run', 'run.workItemId differs from the brief item');
    if (item.state !== 'triaged') throw new StoreConflictError('state', `item is ${item.state}, cannot accept`);
    const accepted = await t.query(
      `UPDATE briefs SET status = 'accepted', accepted_by = NULL, accepted_at = $2 WHERE id = $1
       RETURNING ${BRIEF_COLUMNS}`,
      [brief.id, i.at],
    );
    const run = await insertRun(t, { ...i.run, briefId: brief.id }, eventKind as Run['trigger']);
    const common = {
      workItemId: item.id,
      runId: run.id,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: i.actor,
    } as const;
    await appendLog(t, {
      ...common,
      event: 'brief.accepted',
      data: { briefId: brief.id, version: brief.version, sha256: brief.sha256, acceptorId: null },
    });
    await appendLog(t, {
      ...common,
      event: 'run.created',
      data: { trigger: eventKind as Run['trigger'], briefId: brief.id, ...start },
    });
    await moveItemIn(t, item.id, { from: 'triaged', to: 'queued', actor: i.actor }, { runId: run.id, stepId: null });
    return { brief: toBrief(accepted[0] ?? {}), run };
  });
}

export async function listExpiredDrafts(db: Db, now: Date): Promise<Brief[]> {
  const rows = await db.query(
    `SELECT ${BRIEF_COLUMNS.split(', ')
      .map((c) => `b.${c}`)
      .join(', ')}
     FROM briefs b JOIN work_items w ON w.id = b.work_item_id
     WHERE b.status = 'draft' AND b.expires_at <= $1 AND w.state = 'triaged'
     ORDER BY b.expires_at, b.id`,
    [now],
  );
  return rows.map(toBrief);
}
