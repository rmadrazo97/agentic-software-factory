// v0.3 queries (plan-v0.3 §3.1 to §3.4, §5 `store.ts`): parked runs, the changed-criteria accept,
// the crash requeue, onboarding items and Program children. Each is one transaction (`atomic`),
// so a refusal leaves nothing behind, and each writes its own log rows.
import {
  type Actor,
  AppNameSchema,
  type Brief,
  type BriefBody,
  briefSha256,
  type DraftBrief,
  DraftBriefSchema,
  MAX_ATTEMPTS,
  OnboardRepoUrlSchema,
  type Repo,
  RepoSchema,
  type Run,
  type RunStep,
  ShaSchema,
  STEP_BLOCKER_KINDS,
  STEP_LIMITS,
  type StepBlockerKind,
  StoreConflictError,
  // AU-16: the stored body (the served one plus an optional classification).
  StoredBriefBodySchema,
  TERMINAL_ITEM_STATES,
  type WorkItem,
} from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';
import { isUuid, lockItem, moveItemIn } from './items.js';
import { appendLog, personRef } from './log.js';
import { BRIEF_COLUMNS, ITEM_COLUMNS, RUN_COLUMNS, toBrief, toRun, toWorkItem } from './rows.js';
import { moveRunIn } from './runs.js';
import { finishStepIn, LOST_STEP_WALL_MS_SQL, lostStepWallMs } from './steps.js';

/** At most this many parked questions, and this many Program children (§3.1, §3.2). */
const MAX_PARKED = 5;
/** `pg_advisory_xact_lock(int, int)` namespace for onboarding by app name ('ASF\1'; the slot is 'ASF\0'). */
const ONBOARD_NAMESPACE = 0x41534601;

async function lockRunRecord(db: Db, id: string): Promise<Run> {
  if (!isUuid(id)) throw new StoreConflictError('not-found', 'run not found');
  const rows = await db.query(`SELECT ${RUN_COLUMNS} FROM runs r WHERE r.id = $1 FOR UPDATE`, [id]);
  if (!rows[0]) throw new StoreConflictError('not-found', 'run not found');
  return toRun(rows[0]);
}

function checkCount(count: number, what: string): void {
  if (!Number.isSafeInteger(count) || count < 1 || count > MAX_PARKED) {
    throw new StoreInputError('run', `${what} count must be 1 to ${MAX_PARKED}`);
  }
}

/** Stored question and answer text is the service's masked JSON; anything else is refused. */
function checkJson(text: string, what: string): void {
  try {
    JSON.parse(text);
  } catch {
    throw new StoreInputError('run', `${what} must be JSON`);
  }
}

function parseBody<T extends BriefBody>(
  schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: unknown } },
  body: unknown,
  sha256: string,
): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new StoreInputError('brief', 'brief does not match its shape', { cause: parsed.error });
  // The hash `accept` must name is the hash of what is stored, as served (invariant 13): a stored
  // classification is not part of it (`briefSha256` hashes `servedBriefBody`; issue #37).
  if (briefSha256(parsed.data) !== sha256) throw new StoreInputError('brief', 'sha256 is not the hash of the body');
  return parsed.data;
}

/** Inserts the item's next draft version (older drafts `superseded`) and logs `brief.drafted`. */
async function insertDraft(
  db: Db,
  i: { item: WorkItem; body: BriefBody; sha256: string; expiresAt: Date; runId: string | null; actor: Actor },
): Promise<Brief> {
  await db.query(`UPDATE briefs SET status = 'superseded' WHERE work_item_id = $1 AND status = 'draft'`, [i.item.id]);
  const rows = await db.query(
    `INSERT INTO briefs (work_item_id, version, status, body, sha256, expires_at)
     VALUES ($1, (SELECT coalesce(max(version), 0) + 1 FROM briefs WHERE work_item_id = $1), 'draft', $2, $3, $4)
     RETURNING ${BRIEF_COLUMNS}`,
    [i.item.id, JSON.stringify(i.body), i.sha256, i.expiresAt],
  );
  const brief = toBrief(rows[0] ?? {});
  await appendLog(db, {
    event: 'brief.drafted',
    data: {
      briefId: brief.id,
      version: brief.version,
      route: i.body.route,
      acceptance: i.body.acceptance.length,
      questions: i.body.questions.length,
    },
    workItemId: i.item.id,
    runId: i.runId,
    stepId: null,
    decision: 'ok',
    reason: null,
    actor: i.actor,
  });
  return brief;
}

/** `waiting → queued` for the run and `running → queued` for its item, claim cleared. */
async function requeue(db: Db, run: Run, actor: Actor): Promise<Run> {
  await db.query('UPDATE runs SET claimed_by = NULL, claimed_at = NULL WHERE id = $1', [run.id]);
  return moveRunIn(db, run.id, { from: run.state, to: 'queued', actor, item: { from: 'running', to: 'queued' } });
}

// ---- parked runs (§3.1) ----

export async function parkRun(
  db: Db,
  i: {
    runId: string;
    wait:
      | { kind: 'answer'; maskedQuestionsJson: string; count: number }
      | { kind: 'accept'; draft: BriefBody; sha256: string; draftExpiresAt: Date };
    expiresAt: Date;
    actor: Actor;
  },
): Promise<Run> {
  const w = i.wait;
  let draft: BriefBody | null = null;
  if (w.kind === 'answer') {
    checkCount(w.count, 'question');
    checkJson(w.maskedQuestionsJson, 'questions');
  } else {
    draft = parseBody(StoredBriefBodySchema, w.draft, w.sha256);
  }
  return db.atomic(async (t) => {
    const run = await lockRunRecord(t, i.runId);
    if (run.state !== 'running') throw new StoreConflictError('state', `run is ${run.state}, cannot park`);
    const item = await lockItem(t, run.workItemId);
    if (item.state !== 'running') throw new StoreConflictError('state', `item is ${item.state}, cannot park`);
    const ids = {
      workItemId: item.id,
      runId: run.id,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: i.actor,
    } as const;
    if (w.kind === 'answer') {
      const text = await t.query<{ id: string }>(
        `INSERT INTO run_text (kind, body, expires_at) VALUES ('question', $1, $2) RETURNING id`,
        [w.maskedQuestionsJson, i.expiresAt],
      );
      await t.query('UPDATE runs SET question_text_id = $2 WHERE id = $1', [run.id, text[0]?.id]);
      await appendLog(t, { ...ids, event: 'run.parked', data: { count: w.count } });
    } else if (draft !== null) {
      // The changed criteria keep the route the run was accepted on.
      const accepted = await t.query<{ route: string }>(`SELECT body->>'route' AS route FROM briefs WHERE id = $1`, [
        run.briefId,
      ]);
      if (accepted[0]?.route !== draft.route) throw new StoreInputError('brief', 'a changed draft keeps the run route');
      const brief = await insertDraft(t, {
        item,
        body: draft,
        sha256: w.sha256,
        expiresAt: w.draftExpiresAt,
        runId: run.id,
        actor: i.actor,
      });
      await appendLog(t, { ...ids, event: 'brief.changed', data: { version: brief.version } });
    }
    return moveRunIn(t, run.id, {
      from: 'running',
      to: 'waiting',
      waitKind: w.kind,
      expiresAt: i.expiresAt,
      actor: i.actor,
    });
  });
}

/**
 * GH-143 (spec GH-121/3): a `build` or `fix` step reported a blocker. One transaction: the masked
 * reason as one `blocker` text row (expiring with the wait), `blocker_text_id`, `run.blocked
 * { step, kind }` (no text) and `running → waiting (blocked)`. The item is not moved.
 */
export async function blockRun(
  db: Db,
  i: {
    runId: string;
    stepId: string;
    step: 'build' | 'fix';
    kind: StepBlockerKind;
    maskedReason: string;
    expiresAt: Date;
    actor: Actor;
  },
): Promise<Run> {
  if (!(STEP_BLOCKER_KINDS as readonly string[]).includes(i.kind))
    throw new StoreInputError('run', 'unknown blocker kind');
  if (i.step !== 'build' && i.step !== 'fix') throw new StoreInputError('run', 'only a build or fix step blocks');
  if (i.maskedReason.length < 1 || i.maskedReason.length > STEP_LIMITS.blockerReason) {
    throw new StoreInputError('run', 'blocker reason length');
  }
  return db.atomic(async (t) => {
    const run = await lockRunRecord(t, i.runId);
    if (run.state !== 'running') throw new StoreConflictError('state', `run is ${run.state}, cannot park`);
    const text = await t.query<{ id: string }>(
      `INSERT INTO run_text (kind, body, expires_at) VALUES ('blocker', $1, $2) RETURNING id`,
      [i.maskedReason, i.expiresAt],
    );
    await t.query('UPDATE runs SET blocker_text_id = $2 WHERE id = $1', [run.id, text[0]?.id]);
    await appendLog(t, {
      event: 'run.blocked',
      data: { step: i.step, kind: i.kind },
      workItemId: run.workItemId,
      runId: run.id,
      stepId: i.stepId,
      decision: 'info',
      reason: null,
      actor: i.actor,
    });
    return moveRunIn(t, run.id, {
      from: 'running',
      to: 'waiting',
      waitKind: 'blocked',
      expiresAt: i.expiresAt,
      actor: i.actor,
    });
  });
}

/** The question count of the run's latest `run.parked` row. */
async function parkedCount(db: Db, runId: string): Promise<number | null> {
  const rows = await db.query<{ count: number }>(
    `SELECT (data->>'count')::int AS count FROM run_log
     WHERE run_id = $1 AND event = 'run.parked' ORDER BY id DESC LIMIT 1`,
    [runId],
  );
  return rows[0]?.count ?? null;
}

export async function answerRun(
  db: Db,
  i: { runId: string; maskedAnswersJson: string; count: number; textExpiresAt: Date; actor: Actor },
): Promise<Run> {
  checkJson(i.maskedAnswersJson, 'answers');
  return db.atomic(async (t) => {
    const run = await lockRunRecord(t, i.runId);
    if (run.state !== 'waiting' || run.waitKind !== 'answer') {
      throw new StoreConflictError('state', `run is ${run.state}, not waiting on answers`);
    }
    const expired = await t.query('SELECT 1 FROM runs WHERE id = $1 AND expires_at <= now()', [run.id]);
    if (expired[0]) throw new StoreConflictError('state', 'the wait has expired');
    const parked = await parkedCount(t, run.id);
    if (parked === null || i.count !== parked) {
      throw new StoreConflictError('incomplete', 'answers must take every open question');
    }
    const text = await t.query<{ id: string }>(
      `INSERT INTO run_text (kind, body, expires_at) VALUES ('answer', $1, $2) RETURNING id`,
      [i.maskedAnswersJson, i.textExpiresAt],
    );
    await t.query('UPDATE runs SET answer_text_id = $2 WHERE id = $1', [run.id, text[0]?.id]);
    // Lifecycle review M2: the questions are read again by the next `spec` step, which may start
    // long after the wait's deadline (a full lane, a pause, a crash requeue). They live as long
    // as the answers do.
    await t.query('UPDATE run_text SET expires_at = greatest(expires_at, $2) WHERE id = $1', [
      run.questionTextId,
      i.textExpiresAt,
    ]);
    await appendLog(t, {
      event: 'run.answered',
      data: { count: parked },
      workItemId: run.workItemId,
      runId: run.id,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: i.actor,
    });
    return requeue(t, run, i.actor);
  });
}

export async function resumeWithBrief(
  db: Db,
  i: {
    runId: string;
    briefId: string;
    version: number;
    sha256: string;
    acceptedBy: number;
    at: Date;
    actor: Actor;
    signedInAt?: Date;
  },
): Promise<{ brief: Brief; run: Run }> {
  if (!isUuid(i.briefId)) throw new StoreConflictError('not-found', 'brief not found');
  return db.atomic(async (t) => {
    const run = await lockRunRecord(t, i.runId);
    const item = await lockItem(t, run.workItemId);
    if (run.state !== 'waiting' || run.waitKind !== 'accept') {
      throw new StoreConflictError('state', `run is ${run.state}, not waiting on an accept`);
    }
    if (item.state !== 'running') throw new StoreConflictError('state', `item is ${item.state}, cannot accept`);
    const found = await t.query(`SELECT ${BRIEF_COLUMNS} FROM briefs WHERE id = $1 FOR UPDATE`, [i.briefId]);
    if (!found[0]) throw new StoreConflictError('not-found', 'brief not found');
    const brief = toBrief(found[0]);
    if (brief.workItemId !== item.id) throw new StoreConflictError('not-found', 'brief not found');
    const latest = await t.query<{ v: number }>('SELECT max(version)::int AS v FROM briefs WHERE work_item_id = $1', [
      item.id,
    ]);
    if (brief.status !== 'draft') throw new StoreConflictError('state', `brief is ${brief.status}`);
    if (brief.version !== latest[0]?.v || brief.version !== i.version) {
      throw new StoreConflictError('version', 'brief is not the latest draft at that version');
    }
    if (brief.sha256 !== i.sha256) throw new StoreConflictError('sha', 'brief hash does not match');
    if (brief.expiresAt.getTime() <= i.at.getTime()) throw new StoreConflictError('state', 'brief has expired');

    // Old accepted first: one accepted brief per item (`briefs_one_accepted`).
    await t.query(`UPDATE briefs SET status = 'superseded' WHERE work_item_id = $1 AND status = 'accepted'`, [item.id]);
    const accepted = await t.query(
      `UPDATE briefs SET status = 'accepted', accepted_by = $2, accepted_at = $3 WHERE id = $1
       RETURNING ${BRIEF_COLUMNS}`,
      [brief.id, i.acceptedBy, i.at],
    );
    await t.query('UPDATE runs SET brief_id = $2 WHERE id = $1', [run.id, brief.id]);
    await appendLog(t, {
      event: 'brief.accepted',
      data: {
        briefId: brief.id,
        version: brief.version,
        sha256: brief.sha256,
        acceptorId: await personRef(t, i.acceptedBy),
        // GH-115 part 2: the console's GitHub sign-in time, on a console accept only.
        ...(i.signedInAt !== undefined ? { signedInAt: i.signedInAt.toISOString() } : {}),
      },
      workItemId: item.id,
      runId: run.id,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: i.actor,
    });
    const queued = await requeue(t, run, i.actor);
    return { brief: toBrief(accepted[0] ?? {}), run: queued };
  });
}

// ---- crash requeue (§3.3) ----

export async function requeueRun(
  db: Db,
  i: { runId: string; fromSha: string | null; adoptSha?: string; stepCapMs: number; now: Date; actor: Actor },
): Promise<Run> {
  if (!Number.isFinite(i.stepCapMs) || i.stepCapMs < 0) {
    throw new StoreInputError('run', 'stepCapMs must be a non-negative number');
  }
  if (i.fromSha !== null && !ShaSchema.safeParse(i.fromSha).success) {
    throw new StoreInputError('run', 'fromSha must be a git object id');
  }
  if (i.adoptSha !== undefined && (!ShaSchema.safeParse(i.adoptSha).success || i.adoptSha === i.fromSha)) {
    throw new StoreInputError('run', 'adoptSha must be a git object id other than fromSha');
  }
  return db.atomic(async (t) => {
    const run = await lockRunRecord(t, i.runId);
    if (run.state !== 'running') throw new StoreConflictError('state', `run is ${run.state}, cannot requeue`);
    if (run.attempts >= MAX_ATTEMPTS) throw new StoreConflictError('attempts', `run has had ${MAX_ATTEMPTS} attempts`);
    // Fail closed on a moved head: the caller compared the forge, the store compares its own record.
    if (run.headSha !== i.fromSha) throw new StoreConflictError('sha', 'fromSha is not the run head');

    const stale = await t.query<{ id: string; wall_ms: string }>(
      `SELECT id, ${LOST_STEP_WALL_MS_SQL} AS wall_ms
       FROM run_steps WHERE run_id = $1 AND state = 'running' ORDER BY seq FOR UPDATE`,
      [run.id],
    );
    const ended: RunStep[] = [];
    for (const s of stale) {
      // The lost step keeps the time the service saw it run (to its last heartbeat), capped at
      // its own limit: the downtime after the crash is not charged (lifecycle review M1).
      ended.push(
        await finishStepIn(
          t,
          s.id,
          {
            state: 'killed',
            exitCode: null,
            timedOut: false,
            turns: null,
            reportedCostUsd: null,
            permissionDenials: 0,
            errorCode: null,
            wallMs: lostStepWallMs(Number(s.wall_ms), i.stepCapMs),
          },
          i.actor,
        ),
      );
    }
    const attempt = run.attempts + 1;
    await t.query('UPDATE runs SET attempts = $2, claimed_by = NULL, claimed_at = NULL WHERE id = $1', [
      run.id,
      attempt,
    ]);
    // Lifecycle review L1: this run's own commit on top of its recorded head is kept.
    if (i.adoptSha !== undefined) await t.query('UPDATE runs SET head_sha = $2 WHERE id = $1', [run.id, i.adoptSha]);
    await appendLog(t, {
      event: 'run.requeued',
      data: { attempt, fromSha: i.adoptSha ?? i.fromSha },
      workItemId: run.workItemId,
      runId: run.id,
      stepId: ended[0]?.id ?? null,
      decision: 'ok',
      reason: null,
      actor: i.actor,
    });
    return moveRunIn(t, run.id, {
      from: 'running',
      to: 'queued',
      actor: i.actor,
      item: { from: 'running', to: 'queued' },
    });
  });
}

// ---- onboarding (§3.4) and Program children (§3.2) ----

async function insertItem(
  db: Db,
  i: {
    app: string;
    requesterId: number;
    route: string;
    /** v0.8 (inv-70): an onboarding item's repository, `<owner>/<name>`; no request text. */
    onboardRepo: string | null;
    parentId: string | null;
    actor: Actor;
  },
): Promise<WorkItem> {
  const rows = await db.query(
    // v0.8 (V8-1): the opaque requester too, when the person already has a link row (never made here).
    `INSERT INTO work_items (app, requester_id, route, onboard_repo, parent_id, requester)
     VALUES ($1, $2, $3, $4, $5, (SELECT opaque_id FROM person_ids WHERE forge_id = $2)) RETURNING ${ITEM_COLUMNS}`,
    [i.app, i.requesterId, i.route, i.onboardRepo, i.parentId],
  );
  const item = toWorkItem(rows[0] ?? {});
  await appendLog(db, {
    event: 'item.created',
    data: { key: item.key, app: item.app, requesterId: await personRef(db, i.requesterId) },
    workItemId: item.id,
    runId: null,
    stepId: null,
    decision: 'ok',
    reason: null,
    actor: i.actor,
  });
  return item;
}

export async function createOnboardItem(
  db: Db,
  i: {
    app: string;
    repo: Repo;
    requesterId: number;
    brief: BriefBody;
    sha256: string;
    expiresAt: Date;
    actor: Actor;
  },
): Promise<{ item: WorkItem; brief: Brief }> {
  if (!AppNameSchema.safeParse(i.app).success) throw new StoreInputError('run', 'app must be an app name');
  // The repository is an identifier (`onboard_repo`), checked as the onboarding URL was.
  const repo = RepoSchema.safeParse(i.repo);
  if (
    !repo.success ||
    !OnboardRepoUrlSchema.safeParse(`https://github.com/${repo.data.owner}/${repo.data.name}`).success
  ) {
    throw new StoreInputError('run', 'repo must be a GitHub owner and name');
  }
  const body = parseBody(StoredBriefBodySchema, i.brief, i.sha256);
  if (body.route !== 'onboard') throw new StoreInputError('brief', 'an onboarding brief has route onboard');
  return db.atomic(async (t) => {
    // One open onboarding per app name, even for two concurrent requests.
    await t.query('SELECT pg_advisory_xact_lock($1, hashtext($2))', [ONBOARD_NAMESPACE, i.app]);
    const open = await t.query(
      `SELECT 1 FROM work_items WHERE app = $1 AND route = 'onboard' AND NOT (state = ANY($2::text[]))`,
      [i.app, TERMINAL_ITEM_STATES],
    );
    if (open[0]) throw new StoreConflictError('unique', 'an onboarding of this app is open');
    const created = await insertItem(t, {
      app: i.app,
      requesterId: i.requesterId,
      route: 'onboard',
      onboardRepo: `${repo.data.owner}/${repo.data.name}`,
      parentId: null,
      actor: i.actor,
    });
    const brief = await insertDraft(t, {
      item: created,
      body,
      sha256: i.sha256,
      expiresAt: i.expiresAt,
      runId: null,
      actor: i.actor,
    });
    const item = await moveItemIn(t, created.id, { from: 'created', to: 'triaged', actor: i.actor });
    return { item, brief };
  });
}

export async function createChildItems(
  db: Db,
  i: { parentRunId: string; children: readonly { body: DraftBrief; sha256: string }[]; expiresAt: Date; actor: Actor },
): Promise<WorkItem[]> {
  if (i.children.length < 1 || i.children.length > MAX_PARKED) {
    throw new StoreInputError('brief', `a Program has 1 to ${MAX_PARKED} children`);
  }
  const bodies = i.children.map((c) => {
    const body = parseBody(DraftBriefSchema, c.body, c.sha256);
    if (body.route !== 'brief') throw new StoreInputError('brief', 'a Program child has route brief');
    return { body, sha256: c.sha256 };
  });
  return db.atomic(async (t) => {
    const run = await lockRunRecord(t, i.parentRunId);
    const parent = await lockItem(t, run.workItemId);
    const existing = await t.query(
      `SELECT ${ITEM_COLUMNS} FROM work_items WHERE parent_id = $1 ORDER BY created_at, length(key), key`,
      [parent.id],
    );
    if (existing.length > 0) return existing.map(toWorkItem);
    if (parent.route !== 'program') throw new StoreConflictError('state', 'only a Program item has children');
    // v0.5: an agent item has no requester until accepted; a child needs its parent's (V5-0).
    const { requesterId } = parent;
    if (requesterId === null) throw new StoreConflictError('state', 'the parent has no requester');

    const children: WorkItem[] = [];
    for (const c of bodies) {
      // A child has no request text of its own: its brief is the validated spec entry.
      const created = await insertItem(t, {
        app: parent.app,
        requesterId,
        route: 'brief',
        onboardRepo: null,
        parentId: parent.id,
        actor: i.actor,
      });
      await insertDraft(t, {
        item: created,
        body: c.body,
        sha256: c.sha256,
        expiresAt: i.expiresAt,
        runId: null,
        actor: i.actor,
      });
      children.push(await moveItemIn(t, created.id, { from: 'created', to: 'triaged', actor: i.actor }));
    }
    await appendLog(t, {
      event: 'program.spawned',
      data: { count: children.length },
      workItemId: parent.id,
      runId: run.id,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: i.actor,
    });
    return children;
  });
}
