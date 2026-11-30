// Row ↔ record mapping. node-postgres returns bigint and numeric as strings, timestamptz as
// Date and jsonb as parsed JSON; the records of @asf/api want numbers and camelCase.
import type {
  Actor,
  AppCheck,
  Brief,
  DraftBrief,
  FactoryState,
  Repo,
  Run,
  RunLogEntry,
  RunStep,
  WorkItem,
} from '@asf/api';
import type { Row } from './db.js';

// ---- column codecs ----

/**
 * The migration's `actor` CHECK allows `kind[:login]` with `[A-Za-z0-9._-]` after the colon, so
 * the port's `owner:<id>@<door>` is stored as `owner:<id>.<door>`. Forge IDs are digits only, so
 * the mapping is reversible. The reader accepts both forms (a later migration may widen the CHECK).
 */
export function encodeActor(a: Actor): string {
  return a.replace(/^owner:([0-9]+)@(cli|slack)$/, 'owner:$1.$2');
}

export function decodeActor(s: string): Actor {
  return s.replace(/^owner:([0-9]+)\.(cli|slack)$/, 'owner:$1@$2') as Actor;
}

export function encodeRepo(r: Repo): string {
  return `${r.owner}/${r.name}`;
}

export function decodeRepo(s: string | null): Repo | null {
  if (s === null) return null;
  const slash = s.indexOf('/');
  if (slash < 1) return null;
  return { owner: s.slice(0, slash), name: s.slice(slash + 1) };
}

function num(v: unknown): number {
  return typeof v === 'number' ? v : Number(v);
}

function numOrNull(v: unknown): number | null {
  return v === null || v === undefined ? null : num(v);
}

function date(v: unknown): Date {
  return v instanceof Date ? v : new Date(String(v));
}

function dateOrNull(v: unknown): Date | null {
  return v === null || v === undefined ? null : date(v);
}

function str(v: unknown): string {
  return String(v);
}

function strOrNull(v: unknown): string | null {
  return v === null || v === undefined ? null : String(v);
}

// ---- records ----

export const ITEM_COLUMNS =
  'id, key, app, requester_id, requester_login, state, route, request_text_id, created_at, updated_at';

export function toWorkItem(r: Row): WorkItem {
  return {
    id: str(r.id),
    key: str(r.key),
    app: str(r.app),
    requesterId: num(r.requester_id),
    requesterLogin: str(r.requester_login),
    state: r.state as WorkItem['state'],
    route: (r.route ?? null) as WorkItem['route'],
    // The text row may have expired (ON DELETE SET NULL); '' reads as absent in getText.
    requestTextId: strOrNull(r.request_text_id) ?? '',
    createdAt: date(r.created_at),
    updatedAt: date(r.updated_at),
  };
}

export const BRIEF_COLUMNS =
  'id, work_item_id, version, status, body, sha256, accepted_by, accepted_at, expires_at, created_at';

export function toBrief(r: Row): Brief {
  return {
    id: str(r.id),
    workItemId: str(r.work_item_id),
    version: num(r.version),
    status: r.status as Brief['status'],
    body: r.body as DraftBrief,
    sha256: str(r.sha256),
    acceptedBy: numOrNull(r.accepted_by),
    acceptedAt: dateOrNull(r.accepted_at),
    expiresAt: date(r.expires_at),
  };
}

/**
 * Run columns, for a query over `runs r`. The migration's `trigger` CHECK has no `retry` (0c: a
 * retry run keeps `request`), so `retry` is derived: every run of an item after its first is a
 * retry, because the first run comes from `accept` (once per item) and every later one from
 * `createRetryRun`.
 */
export const RUN_COLUMNS = `r.id, r.work_item_id, r.brief_id, r.app, r.lane, r.agent,
  CASE WHEN EXISTS (SELECT 1 FROM runs p WHERE p.work_item_id = r.work_item_id
    AND (p.created_at, p.id) < (r.created_at, r.id)) THEN 'retry' ELSE r.trigger END AS trigger,
  r.state, r.wait_kind, r.reason, r.route, r.spend_note, r.isolation_delivered, r.egress_delivered,
  r.harness_type, r.harness_version, r.model_tier, r.model_id, r.factory_commit, r.app_commit, r.branch,
  r.head_sha, r.pr_number, r.tier, r.fix_steps, r.turns, r.wall_ms, r.claimed_by, r.claimed_at,
  r.expires_at, r.created_at`;

export function toRun(r: Row): Run {
  return {
    id: str(r.id),
    workItemId: str(r.work_item_id),
    briefId: str(r.brief_id),
    app: str(r.app),
    lane: r.lane as Run['lane'],
    agent: str(r.agent),
    trigger: r.trigger as Run['trigger'],
    state: r.state as Run['state'],
    waitKind: (r.wait_kind ?? null) as Run['waitKind'],
    reason: (r.reason ?? null) as Run['reason'],
    route: r.route as Run['route'],
    spendNote: str(r.spend_note),
    isolationDelivered: str(r.isolation_delivered),
    egressDelivered: str(r.egress_delivered),
    harnessType: str(r.harness_type),
    harnessVersion: str(r.harness_version),
    modelTier: str(r.model_tier),
    modelId: str(r.model_id),
    factoryCommit: str(r.factory_commit),
    appCommit: str(r.app_commit),
    branch: str(r.branch),
    headSha: strOrNull(r.head_sha),
    prNumber: numOrNull(r.pr_number),
    tier: (r.tier ?? null) as Run['tier'],
    fixSteps: num(r.fix_steps),
    turns: num(r.turns),
    wallMs: num(r.wall_ms),
    claimedBy: strOrNull(r.claimed_by),
    claimedAt: dateOrNull(r.claimed_at),
    expiresAt: dateOrNull(r.expires_at),
    createdAt: date(r.created_at),
  };
}

export const STEP_COLUMNS = `id, run_id, work_item_id, seq, kind, state, exit_code, turns, reported_cost_usd,
  commit_sha, mcp_token_hash, started_at, ended_at`;

export function toStep(r: Row): RunStep {
  return {
    id: str(r.id),
    runId: strOrNull(r.run_id),
    workItemId: str(r.work_item_id),
    seq: num(r.seq),
    kind: r.kind as RunStep['kind'],
    state: r.state as RunStep['state'],
    exitCode: numOrNull(r.exit_code),
    turns: numOrNull(r.turns),
    reportedCostUsd: numOrNull(r.reported_cost_usd),
    commitSha: strOrNull(r.commit_sha),
    mcpTokenHash: strOrNull(r.mcp_token_hash),
    startedAt: date(r.started_at),
    endedAt: dateOrNull(r.ended_at),
  };
}

export function toFactoryState(r: Row): FactoryState {
  return {
    controlRepo: decodeRepo(strOrNull(r.control_repo)),
    appliedCommit: strOrNull(r.applied_commit),
    lastFailedCommit: strOrNull(r.last_failed_commit),
    paused: r.paused === true,
    pauseReason: strOrNull(r.pause_reason),
    modelMap: (r.model_map ?? {}) as Record<string, string>,
  };
}

/** `app_checks.details` must be a JSON object (migration CHECK), so the list is wrapped. */
export function encodeCheckDetails(d: AppCheck['details']): { items: AppCheck['details'] } {
  return { items: d };
}

export function toAppCheck(r: Row): AppCheck {
  const details = r.details as { items?: AppCheck['details'] } | null;
  return {
    app: str(r.app),
    checkName: str(r.check_name),
    treeSha: str(r.tree_sha),
    result: r.result as AppCheck['result'],
    details: details?.items ?? [],
    at: date(r.at),
  };
}

export const LOG_COLUMNS = 'id, at, work_item_id, run_id, step_id, event, decision, reason, actor, data';

export function toLogEntry(r: Row): RunLogEntry {
  return {
    id: num(r.id),
    at: date(r.at),
    workItemId: strOrNull(r.work_item_id),
    runId: strOrNull(r.run_id),
    stepId: strOrNull(r.step_id),
    event: r.event,
    decision: r.decision,
    reason: r.reason ?? null,
    actor: decodeActor(str(r.actor)),
    data: r.data,
  } as RunLogEntry;
}
