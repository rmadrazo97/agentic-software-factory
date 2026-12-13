// v1.x ASK (wave 1 wiring; V1x contracts design D3): the Postgres `AskStore`. An ask runs under a
// `runs` row (trigger `ask`: no item, brief, branch or pull request), opened `running` and claimed by
// the service itself (the ask is answered in the caller's request, so no worker claims it), and ended
// `done` or `failed` once its one `ask` step is over. The log (`ask_log`) holds the asker's opaque
// ID, the masked question and the cited paths; `admit` counts the person's last 24 hours and inserts
// under a per-person transaction lock (ASK-4), so concurrent asks cannot pass the cap. Rows expire
// whole at 30 days. Nothing here holds raw question text: callers pass `mask(question)` (ASK-3).
import { type Actor, type AlertRunFields, ASK_LIMITS, type AskStore, StoreConflictError } from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';
import { isUuid } from './items.js';
import { appendLog } from './log.js';

/** `pg_advisory_xact_lock(int, int)` namespace of the ask log, per person ('ASF\0', key 3: `ASK_LOCK`). */
const ASK_NAMESPACE = 0x41534600;
const ASK_KEY = 3;
const DAY_MS = 24 * 3_600_000;
const SERVICE: Actor = 'service';

function checkPerson(personId: string): void {
  if (!isUuid(personId)) throw new StoreInputError('run', 'ask: the person is an opaque UUID');
}

export function askStore(db: Db): AskStore {
  return {
    async openAskRun({ run, workerId }: { run: AlertRunFields; workerId: string }) {
      if (run.lane !== 'maintenance') throw new StoreInputError('run', 'an ask run records the lane kind maintenance');
      const rows = await db.query<{ id: string }>(
        `INSERT INTO runs (app, lane, agent, trigger, state, route, spend_note, isolation_delivered, egress_delivered,
           harness_type, harness_version, model_tier, model_id, factory_commit, app_commit, start_class,
           claimed_by, claimed_at)
         VALUES ($1, $2, $3, 'ask', 'running', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'background', $14, now())
         RETURNING id`,
        [
          run.app,
          run.lane,
          run.agent,
          run.route,
          run.route === 'seat' ? (run.spendNote ?? 'seat, uncounted') : null,
          run.isolationDelivered,
          run.egressDelivered,
          run.harnessType,
          run.harnessVersion,
          run.modelTier,
          run.modelId,
          run.factoryCommit,
          run.appCommit,
          workerId,
        ],
      );
      return { runId: String(rows[0]?.id) };
    },

    async endAskRun(runId, end) {
      if (!isUuid(runId)) throw new StoreConflictError('not-found', 'run not found');
      await db.atomic(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE runs SET state = $2, reason = $3, expires_at = NULL, claimed_by = NULL, claimed_at = NULL
            WHERE id = $1 AND trigger = 'ask' AND state = 'running' RETURNING id`,
          [runId, end.state, end.state === 'failed' ? end.reason : null],
        );
        if (!rows[0]) return;
        await appendLog(t, {
          event: 'run.transition',
          data: { from: 'running', to: end.state, waitKind: null },
          workItemId: null,
          runId,
          stepId: null,
          decision: end.state === 'done' ? 'ok' : 'failed',
          reason: end.state === 'failed' ? end.reason : null,
          actor: SERVICE,
        });
      });
    },

    async countSince(personId, since) {
      checkPerson(personId);
      const r = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM ask_log WHERE person = $1 AND at > $2', [
        personId,
        since,
      ]);
      return Number(r[0]?.n ?? 0);
    },

    async admit(i) {
      checkPerson(i.personId);
      if (!isUuid(i.runId)) throw new StoreInputError('run', 'ask: the run is a UUID');
      return db.atomic(async (t) => {
        await t.query('SELECT pg_advisory_xact_lock($1, hashtext($2::text) # $3)', [
          ASK_NAMESPACE,
          i.personId,
          ASK_KEY,
        ]);
        const n = await t.query<{ n: number }>('SELECT count(*)::int AS n FROM ask_log WHERE person = $1 AND at > $2', [
          i.personId,
          new Date(i.at.getTime() - DAY_MS),
        ]);
        if (Number(n[0]?.n ?? 0) >= i.perDay) return { refused: 'cap-per-day' as const };
        const r = await t.query<{ id: string }>(
          'INSERT INTO ask_log (person, at, masked_question, run_id) VALUES ($1, $2, $3, $4) RETURNING id::text AS id',
          [i.personId, i.at, i.maskedQuestion, i.runId],
        );
        return { admitted: { id: String(r[0]?.id) } };
      });
    },

    async cited(id, paths) {
      if (!/^\d{1,18}$/.test(id)) throw new StoreInputError('run', 'ask: the log row is a number');
      // Set once: a row that already holds paths is not rewritten (the database trigger refuses too).
      await db.query("UPDATE ask_log SET paths = $2 WHERE id = $1::bigint AND paths = '{}'", [
        id,
        [...paths].slice(0, ASK_LIMITS.claimsMax),
      ]);
    },

    async withdraw(id) {
      if (!/^\d{1,18}$/.test(id)) throw new StoreInputError('run', 'ask: the log row is a number');
      await db.query('DELETE FROM ask_log WHERE id = $1::bigint', [id]);
    },

    async expire(now) {
      const r = await db.query('DELETE FROM ask_log WHERE at <= $1 RETURNING 1', [
        new Date(now.getTime() - ASK_LIMITS.logDays * DAY_MS),
      ]);
      return r.length;
    },
  };
}
