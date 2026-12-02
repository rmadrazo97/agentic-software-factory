// v0.8 agentic defence (plan-v0.8-security §3 "write new", §5 VS-1): the Postgres `TriggerStore`
// over `hook_deliveries` and `alert_events` (migration `20261208000000000_trg.sql`).
//
// - The replay ledger (`claimHookDelivery`): every key of a delivery or none, under a per-source
//   transaction lock, so two copies of one delivery cannot both be `new`. A source holding
//   `HOOK_LEDGER_MAX_PER_SOURCE` live rows refuses more (`full`): the intake then rejects, never
//   forgets a live row (fail closed). Expired rows are deleted by `purgeHookDeliveries` (and a
//   key's own expired row on its next claim).
// - `insertAlertRun`: in one transaction under the same lock, the `(source, delivery)` pair checked,
//   the caps re-counted (TRG-6; decision 78: per rule and sliding hour, per sliding hour, per UTC
//   day), the `alert` run inserted with class `security` (written at insert, never later; no item,
//   brief, branch or pull request: TRG-4), its `alert_events` row with `run_id` (C9) and the
//   `alert.received` log row (a field count, never a value). Capped and seen alerts write nothing.
// - No delivery body is ever stored: only the source name, the delivery ID or `alert_id`, and the
//   fixed-shape fields (TRG-1), each checked again here.
import {
  type Actor,
  ALERT_FIELD_NAME_RE,
  ALERT_FIELDS_MAX,
  type AlertFieldValue,
  AlertFieldValueSchema,
  type AlertRunFields,
  DeliveryIdSchema,
  HookSourceNameSchema,
  type TriggerStore,
} from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';
import { isUuid } from './items.js';
import { appendLog } from './log.js';

/** `pg_advisory_xact_lock(int, int)` namespace of the trigger tables, per source ('ASF\4'). */
const TRIGGER_NAMESPACE = 0x41534604;
/** Live ledger rows one source may hold *(ours)*; past it the ledger answers `full` (fail closed). */
export const HOOK_LEDGER_MAX_PER_SOURCE = 100_000;
/** Keys one claim may hold (a delivery ID and, for GitHub, a body digest). */
const KEYS_MAX = 4;
const LEDGER_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const APP_RE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
const RULE_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const HOUR_MS = 3_600_000;

function refuse(message: string): never {
  throw new StoreInputError('run', message);
}

function checkSource(source: string): void {
  if (!HookSourceNameSchema.safeParse(source).success) refuse('hook source name refused');
}

/** `pg_advisory_xact_lock(int, int)` namespace of the clock, per app and lane ('ASF\5'). */
const SCHEDULE_NAMESPACE = 0x41534605;
const LANE_RE = /^[a-z][a-z0-9-]{0,31}$/;

function checkLane(app: string, lane: string): void {
  if (typeof app !== 'string' || !APP_RE.test(app)) refuse('schedule app refused');
  if (typeof lane !== 'string' || !LANE_RE.test(lane)) refuse('schedule lane refused');
}

function validDate(d: Date): boolean {
  return d instanceof Date && Number.isFinite(d.getTime());
}

/** The fixed-shape fields as stored: declared names only, each value of an alert field kind (TRG-1). */
function checkFields(fields: Readonly<Record<string, AlertFieldValue>>): Record<string, AlertFieldValue> {
  if (typeof fields !== 'object' || fields === null || Array.isArray(fields)) refuse('alert fields refused');
  const entries = Object.entries(fields);
  if (entries.length > ALERT_FIELDS_MAX) refuse('too many alert fields');
  const out: Record<string, AlertFieldValue> = {};
  for (const [k, v] of entries) {
    if (!ALERT_FIELD_NAME_RE.test(k) || !AlertFieldValueSchema.safeParse(v).success) refuse('alert field refused');
    out[k] = v;
  }
  return out;
}

function checkCaps(c: { perRuleHour: number; perHour: number; perDay: number }): void {
  for (const v of [c?.perRuleHour, c?.perHour, c?.perDay]) {
    if (!Number.isSafeInteger(v) || (v as number) < 1) refuse('alert caps refused');
  }
}

interface Counts {
  ruleHour: number;
  hour: number;
  day: number;
}

/**
 * The alert runs of `source` at `now`: of `rule` in the sliding hour, of the source in the sliding
 * hour, and of the source in the UTC day of `now`. A source without a `rule` field counts as rule
 * `''`. Every `alert_events` row has its run (both are written in one transaction).
 */
async function countsAt(db: Db, source: string, rule: string, now: Date): Promise<Counts> {
  const hourAgo = new Date(now.getTime() - HOUR_MS);
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const rows = await db.query<{ rule_hour: string; hour: string; day: string }>(
    `SELECT count(*) FILTER (WHERE received_at > $3 AND COALESCE(fields ->> 'rule', '') = $2) AS rule_hour,
            count(*) FILTER (WHERE received_at > $3) AS hour,
            count(*) FILTER (WHERE received_at >= $4) AS day
     FROM alert_events
     WHERE source = $1 AND received_at >= LEAST($3::timestamptz, $4::timestamptz) AND received_at <= $5`,
    [source, rule, hourAgo, day, now],
  );
  const r = rows[0];
  return { ruleHour: Number(r?.rule_hour ?? 0), hour: Number(r?.hour ?? 0), day: Number(r?.day ?? 0) };
}

async function lockSource(t: Db, source: string): Promise<void> {
  await t.query('SELECT pg_advisory_xact_lock($1, hashtext($2))', [TRIGGER_NAMESPACE, source]);
}

/**
 * Beside the api's `TriggerStore` (request defence-fix §2): forgets the keys of a delivery that did
 * not wake (capped, rejected, ignored or failed; security review 3, correctness review 9), so the
 * ledger holds woken deliveries only and a failed delivery's retry is handled again.
 */
export interface HookLedgerRelease {
  releaseHookDelivery(i: { source: string; keys: readonly string[] }): Promise<void>;
}

export function triggerStore(db: Db): TriggerStore & HookLedgerRelease {
  return {
    async endAlertRun(runId) {
      if (!isUuid(runId)) return false;
      return db.atomic(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE runs SET state = 'done', expires_at = NULL, claimed_by = NULL, claimed_at = NULL
            WHERE id = $1 AND trigger IN ('alert', 'schedule') AND state = 'running' RETURNING id`,
          [runId],
        );
        if (!rows[0]) return false;
        await appendLog(t, {
          event: 'run.transition',
          data: { from: 'running', to: 'done', waitKind: null },
          workItemId: null,
          runId,
          stepId: null,
          decision: 'ok',
          reason: null,
          actor: 'service',
        });
        return true;
      });
    },

    async releaseHookDelivery({ source, keys }) {
      checkSource(source);
      if (!Array.isArray(keys) || keys.length === 0 || keys.length > KEYS_MAX) refuse('ledger keys refused');
      if (!keys.every((k) => typeof k === 'string' && LEDGER_KEY_RE.test(k))) refuse('ledger key refused');
      await db.atomic(async (t) => {
        await lockSource(t, source);
        await t.query('DELETE FROM hook_deliveries WHERE source = $1 AND key = ANY($2::text[])', [source, [...keys]]);
      });
    },

    async claimHookDelivery({ source, keys, expiresAt }) {
      checkSource(source);
      if (!Array.isArray(keys) || keys.length === 0 || keys.length > KEYS_MAX) refuse('ledger keys refused');
      if (!keys.every((k) => typeof k === 'string' && LEDGER_KEY_RE.test(k))) refuse('ledger key refused');
      if (new Set(keys).size !== keys.length) refuse('ledger keys repeat');
      if (!validDate(expiresAt)) refuse('ledger expiry refused');
      return db.atomic(async (t) => {
        await lockSource(t, source);
        // A key's own expired row goes first, so it can be claimed again (the primary key).
        await t.query(
          'DELETE FROM hook_deliveries WHERE source = $1 AND key = ANY($2::text[]) AND expires_at <= now()',
          [source, keys],
        );
        const seen = await t.query(
          'SELECT 1 FROM hook_deliveries WHERE source = $1 AND key = ANY($2::text[]) LIMIT 1',
          [source, keys],
        );
        if (seen.length > 0) return 'seen';
        const live = await t.query<{ n: string }>(
          'SELECT count(*) AS n FROM hook_deliveries WHERE source = $1 AND expires_at > now()',
          [source],
        );
        if (Number(live[0]?.n ?? 0) + keys.length > HOOK_LEDGER_MAX_PER_SOURCE) return 'full';
        await t.query(
          `INSERT INTO hook_deliveries (source, key, expires_at)
           SELECT $1, k, $3 FROM unnest($2::text[]) AS k`,
          [source, keys, expiresAt],
        );
        return 'new';
      });
    },

    async purgeHookDeliveries(now) {
      if (!validDate(now)) refuse('purge time refused');
      const rows = await db.query('DELETE FROM hook_deliveries WHERE expires_at <= $1 RETURNING 1', [now]);
      return rows.length;
    },

    // ---- v1.x TRG: the clock (`schedules`; wave 1 wiring) ----

    async scheduleFired(app, lane) {
      checkLane(app, lane);
      const rows = await db.query<{ at: Date }>(
        'SELECT last_fired_at AS at FROM schedules WHERE app = $1 AND lane = $2',
        [app, lane],
      );
      return rows[0]?.at ?? null;
    },

    async markScheduleFired(app, lane, at) {
      checkLane(app, lane);
      if (!validDate(at)) refuse('schedule time refused');
      await db.query(
        `INSERT INTO schedules (app, lane, last_fired_at) VALUES ($1, $2, $3)
         ON CONFLICT (app, lane) DO UPDATE SET last_fired_at = greatest(schedules.last_fired_at, EXCLUDED.last_fired_at)`,
        [app, lane, at],
      );
    },

    async fireSchedule(e) {
      checkLane(e.app, e.lane);
      if (!validDate(e.due)) refuse('schedule time refused');
      if (e.run !== null && e.run.app !== e.app) refuse('schedule run is for another app');
      if (e.run !== null && e.run.lane !== 'maintenance') refuse('a schedule run records the lane kind maintenance');
      return db.atomic(async (t) => {
        await t.query('SELECT pg_advisory_xact_lock($1, hashtext($2))', [SCHEDULE_NAMESPACE, `${e.app}/${e.lane}`]);
        const last = await t.query<{ at: Date }>(
          'SELECT last_fired_at AS at FROM schedules WHERE app = $1 AND lane = $2',
          [e.app, e.lane],
        );
        const at = last[0]?.at;
        if (at && (e.run === null || at.getTime() >= e.due.getTime())) return 'seen' as const;
        if (e.run !== null) {
          const live = await t.query(
            `SELECT 1 FROM schedules s JOIN runs r ON r.id = s.run_id
              WHERE s.app = $1 AND s.lane = $2 AND r.state IN ('queued', 'running')`,
            [e.app, e.lane],
          );
          if (live.length > 0) return 'live' as const;
        }
        await t.query(
          `INSERT INTO schedules (app, lane, last_fired_at) VALUES ($1, $2, $3)
           ON CONFLICT (app, lane) DO UPDATE SET last_fired_at = EXCLUDED.last_fired_at`,
          [e.app, e.lane, e.due],
        );
        if (e.run === null) return { runId: null };
        const run = e.run;
        const inserted = await t.query<{ id: string }>(
          `INSERT INTO runs (app, lane, agent, trigger, route, spend_note, isolation_delivered, egress_delivered,
             harness_type, harness_version, model_tier, model_id, factory_commit, app_commit, start_class)
           VALUES ($1, $2, $3, 'schedule', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'background')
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
          ],
        );
        const runId = String(inserted[0]?.id);
        await t.query('UPDATE schedules SET run_id = $3 WHERE app = $1 AND lane = $2', [e.app, e.lane, runId]);
        await appendLog(t, {
          event: 'schedule.fired',
          data: { lane: e.lane },
          workItemId: null,
          runId,
          stepId: null,
          decision: 'ok',
          reason: null,
          actor: e.actor as Actor,
        });
        return { runId };
      });
    },

    async scheduleOfRun(runId) {
      if (typeof runId !== 'string' || !isUuid(runId)) return null;
      const rows = await db.query<{ app: string; lane: string }>('SELECT app, lane FROM schedules WHERE run_id = $1', [
        runId,
      ]);
      return rows[0] ? { app: rows[0].app, lane: rows[0].lane } : null;
    },

    async alertCounts({ source, rule, now }) {
      checkSource(source);
      if (rule !== '' && !RULE_RE.test(rule)) refuse('alert rule refused');
      if (!validDate(now)) refuse('count time refused');
      return countsAt(db, source, rule, now);
    },

    async insertAlertRun(e) {
      checkSource(e.source);
      if (!DeliveryIdSchema.safeParse(e.deliveryId).success) refuse('alert delivery refused');
      if (typeof e.app !== 'string' || !APP_RE.test(e.app)) refuse('alert app refused');
      if (typeof e.rule !== 'string' || (e.rule !== '' && !RULE_RE.test(e.rule))) refuse('alert rule refused');
      const fields = checkFields(e.fields);
      // A log alert's rule is its own field: the caps count what is stored.
      if ((typeof fields.rule === 'string' ? fields.rule : '') !== e.rule) refuse('alert rule differs from its field');
      checkCaps(e.caps);
      const run: AlertRunFields = e.run;
      if (run?.app !== e.app) refuse('alert run is for another app');
      return db.atomic(async (t) => {
        await lockSource(t, e.source);
        const seen = await t.query('SELECT 1 FROM alert_events WHERE source = $1 AND delivery_id = $2', [
          e.source,
          e.deliveryId,
        ]);
        if (seen.length > 0) return 'seen' as const;
        const nowRows = await t.query<{ now: Date }>('SELECT now() AS now');
        const now = nowRows[0]?.now as Date;
        const c = await countsAt(t, e.source, e.rule, now);
        // A source with no `rule` field (the script monitor) has no rule to cap: only its hour and day
        // caps apply (correctness review 10; its every alert would otherwise share rule '').
        const ruleCapped = e.rule !== '' && c.ruleHour >= e.caps.perRuleHour;
        if (ruleCapped || c.hour >= e.caps.perHour || c.day >= e.caps.perDay) {
          return 'capped' as const;
        }
        const inserted = await t.query<{ id: string }>(
          `INSERT INTO runs (app, lane, agent, trigger, route, spend_note, isolation_delivered, egress_delivered,
             harness_type, harness_version, model_tier, model_id, factory_commit, app_commit, start_class)
           VALUES ($1, $2, $3, 'alert', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'security')
           RETURNING id`,
          [
            run.app,
            run.lane,
            run.agent,
            run.route,
            // As every insert: the note is `seat`'s only; a key route counts instead.
            run.route === 'seat' ? (run.spendNote ?? 'seat, uncounted') : null,
            run.isolationDelivered,
            run.egressDelivered,
            run.harnessType,
            run.harnessVersion,
            run.modelTier,
            run.modelId,
            run.factoryCommit,
            run.appCommit,
          ],
        );
        const runId = String(inserted[0]?.id);
        await t.query(
          `INSERT INTO alert_events (source, delivery_id, app, fields, received_at, run_id)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [e.source, e.deliveryId, e.app, JSON.stringify(fields), now, runId],
        );
        await appendLog(t, {
          event: 'alert.received',
          data: { source: e.source, fields: Object.keys(fields).length },
          workItemId: null,
          runId,
          stepId: null,
          decision: 'ok',
          reason: null,
          actor: e.actor as Actor,
        });
        return { runId };
      });
    },

    async alertOfRun(runId) {
      if (typeof runId !== 'string' || !isUuid(runId)) return null;
      const rows = await db.query<{ delivery_id: string; source: string; fields: Record<string, AlertFieldValue> }>(
        'SELECT delivery_id, source, fields FROM alert_events WHERE run_id = $1',
        [runId],
      );
      const r = rows[0];
      if (!r) return null;
      const fields: Record<string, AlertFieldValue> = Object.create(null);
      for (const [k, v] of Object.entries(r.fields)) fields[k] = v;
      return { deliveryId: r.delivery_id, source: r.source, fields: Object.freeze(fields) };
    },
  };
}
