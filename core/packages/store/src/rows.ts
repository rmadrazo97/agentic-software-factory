// Row ↔ record mapping. node-postgres returns bigint and numeric as strings, timestamptz as
// Date and jsonb as parsed JSON; the records of @asf/api want numbers and camelCase.
import type {
  Actor,
  AppCheck,
  Brief,
  BriefBody,
  FactoryState,
  Repo,
  Run,
  RunLogEntry,
  RunStep,
  WorkItem,
} from '@asf/api';
import type { Row } from './db.js';

// ---- column codecs ----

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

// v0.5 (migration 20261204000000000_gates, V5-0): origin and the raise columns.
// v0.8 (migration 20261207000000000_launch, V8-1): the tracker ID, the gate, the event kind, the opaque requester.
// v0.8 (migration 20261207000000002_request_text_out, V8-14; inv-70): no login and no request text;
// an onboarding item's repository.
export const ITEM_COLUMNS =
  'id, key, app, requester_id, state, route, reason, parent_id, created_at, updated_at, ' +
  'origin, raised_by, raised_run_id, private, evidence, occurrences, close_reason, closed_at, regression_of, ' +
  'tracker_id, gated, event_kind, requester, onboard_repo, ' +
  // AU-1 (migration 20261209000000000_accept): who asked.
  'requester_kind';

/**
 * v0.8's item columns, each present only when set (api: "Absent: read as null/false"), so a record
 * of an item made before v0.8, or by a v0.7 path, reads exactly as it did.
 */
function launchItemFields(r: Row): Pick<WorkItem, 'trackerId' | 'gated' | 'eventKind' | 'requester'> {
  return {
    ...(r.tracker_id === null || r.tracker_id === undefined ? {} : { trackerId: str(r.tracker_id) }),
    // A tracker item always reports its gate (the gates read an unreported flag as gated).
    ...(r.gated === true
      ? { gated: true }
      : r.tracker_id !== null && r.tracker_id !== undefined
        ? { gated: false }
        : {}),
    ...(r.event_kind === null || r.event_kind === undefined
      ? {}
      : { eventKind: r.event_kind as NonNullable<WorkItem['eventKind']> }),
    ...(r.requester === null || r.requester === undefined ? {} : { requester: str(r.requester) }),
  };
}

/** `onboard_repo` (`<owner>/<name>`), present only on an onboarding item that names one. */
function onboardRepoField(r: Row): Pick<WorkItem, 'onboardRepo'> {
  if (typeof r.onboard_repo !== 'string') return {};
  const [owner, name] = r.onboard_repo.split('/');
  return owner && name ? { onboardRepo: { owner, name } } : {};
}

export function toWorkItem(r: Row): WorkItem {
  return {
    id: str(r.id),
    key: str(r.key),
    app: str(r.app),
    // v0.5: null on an agent item until a person accepts it.
    requesterId: numOrNull(r.requester_id),
    state: r.state as WorkItem['state'],
    route: (r.route ?? null) as WorkItem['route'],
    ...onboardRepoField(r),
    reason: (r.reason ?? null) as WorkItem['reason'],
    // v0.3 (migration 20261202000000000_full_line): a Program child's parent item.
    parentId: strOrNull(r.parent_id),
    createdAt: date(r.created_at),
    updatedAt: date(r.updated_at),
    origin: r.origin === 'agent' ? 'agent' : 'person',
    raise:
      r.origin === 'agent'
        ? {
            raisedBy: str(r.raised_by),
            raisedRunId: str(r.raised_run_id),
            private: r.private === true,
            evidence: (r.evidence ?? null) as NonNullable<WorkItem['raise']>['evidence'],
            occurrences: num(r.occurrences),
            closeReason: (r.close_reason ?? null) as NonNullable<WorkItem['raise']>['closeReason'],
            closedAt: r.closed_at === null || r.closed_at === undefined ? null : date(r.closed_at),
            regressionOf: strOrNull(r.regression_of),
          }
        : null,
    ...launchItemFields(r),
    // AU-1: present only when recorded (an item made before AU-1 reads exactly as it did).
    ...(typeof r.requester_kind === 'string'
      ? { requestOrigin: r.requester_kind as NonNullable<WorkItem['requestOrigin']> }
      : {}),
  };
}

export const BRIEF_COLUMNS =
  'id, work_item_id, version, status, body, sha256, accepted_by, accepted_at, expires_at, created_at, redacted_at';

export function toBrief(r: Row): Brief {
  return {
    id: str(r.id),
    workItemId: str(r.work_item_id),
    version: num(r.version),
    status: r.status as Brief['status'],
    body: r.body as BriefBody,
    sha256: str(r.sha256),
    acceptedBy: numOrNull(r.accepted_by),
    acceptedAt: dateOrNull(r.accepted_at),
    expiresAt: date(r.expires_at),
    // v0.4 (§3.4 step 2): set only on a redacted brief, whose body is then `{}`, or only the `undo` of an accepted one.
    ...(r.redacted_at === null || r.redacted_at === undefined ? {} : { redactedAt: date(r.redacted_at) }),
    // AU-1: when the version was written (an accept signal on the issue counts only after it).
    ...(r.created_at === null || r.created_at === undefined ? {} : { createdAt: date(r.created_at) }),
  };
}

/** Run columns, for a query over `runs r`. */
export const RUN_COLUMNS = `r.id, r.work_item_id, r.brief_id, r.app, r.lane, r.agent, r.trigger, r.state, r.wait_kind, r.reason, r.route, r.spend_note, r.isolation_delivered, r.egress_delivered,
  r.harness_type, r.harness_version, r.model_tier, r.model_id, r.factory_commit, r.app_commit, r.branch,
  r.head_sha, r.pr_number, r.tier, r.fix_steps, r.turns, r.wall_ms, r.claimed_by, r.claimed_at,
  r.expires_at, r.attempts, r.question_text_id, r.answer_text_id, r.control_pr_number, r.specs_text_id,
  r.onboard_report_text_id, r.created_at, r.would_auto_merge, r.auto_merge_blockers, r.containment, r.egress_denied,
  r.meter_mode, r.start_class, r.budget_usd, r.call_cap, r.spend_usd, r.calls, r.reported_usd, r.budget_queued_at,
  r.replay_set_id, r.verify_incomplete, r.budget_from_ms, r.blocker_text_id`;

/** v0.8: a replay run has no item, brief or branch (`runs_replay_form`); api keeps them strings, read as ''. */
function strOrEmpty(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}

export function toRun(r: Row): Run {
  return {
    id: str(r.id),
    workItemId: strOrEmpty(r.work_item_id),
    briefId: strOrEmpty(r.brief_id),
    app: str(r.app),
    lane: r.lane as Run['lane'],
    agent: str(r.agent),
    trigger: r.trigger as Run['trigger'],
    state: r.state as Run['state'],
    waitKind: (r.wait_kind ?? null) as Run['waitKind'],
    reason: (r.reason ?? null) as Run['reason'],
    route: r.route as Run['route'],
    // v0.7: null on a key route (CHECK `runs_spend_note_seat`).
    spendNote: (r.spend_note ?? null) as Run['spendNote'],
    isolationDelivered: str(r.isolation_delivered),
    egressDelivered: str(r.egress_delivered),
    harnessType: str(r.harness_type),
    harnessVersion: str(r.harness_version),
    modelTier: str(r.model_tier),
    modelId: str(r.model_id),
    factoryCommit: str(r.factory_commit),
    appCommit: str(r.app_commit),
    branch: strOrEmpty(r.branch),
    headSha: strOrNull(r.head_sha),
    prNumber: numOrNull(r.pr_number),
    tier: (r.tier ?? null) as Run['tier'],
    fixSteps: num(r.fix_steps),
    turns: num(r.turns),
    wallMs: num(r.wall_ms),
    claimedBy: strOrNull(r.claimed_by),
    claimedAt: dateOrNull(r.claimed_at),
    expiresAt: dateOrNull(r.expires_at),
    // v0.3 (migration 20261202000000000_full_line).
    attempts: num(r.attempts),
    questionTextId: strOrNull(r.question_text_id),
    answerTextId: strOrNull(r.answer_text_id),
    controlPrNumber: numOrNull(r.control_pr_number),
    specsTextId: strOrNull(r.specs_text_id),
    onboardReportTextId: strOrNull(r.onboard_report_text_id),
    createdAt: date(r.created_at),
    // v0.5 (V5-0): the latest auto-merge report; null before the tier was chosen.
    wouldAutoMerge:
      r.would_auto_merge === null || r.would_auto_merge === undefined ? null : r.would_auto_merge === true,
    autoMergeBlockers: Array.isArray(r.auto_merge_blockers)
      ? (r.auto_merge_blockers as Run['autoMergeBlockers'])
      : null,
    // v0.6 (V6-0, migration 20261205000000000_sandbox).
    containment: (r.containment ?? null) as Run['containment'],
    egressDenied: num(r.egress_denied ?? 0),
    // v0.7 (V7-0, migration 20261206000000000_key_route): the meter facts, fixed at the run's start.
    meterMode: (r.meter_mode ?? null) as Run['meterMode'],
    startClass: (r.start_class ?? null) as Run['startClass'],
    budgetUsd: numOrNull(r.budget_usd),
    callCap: numOrNull(r.call_cap),
    spendUsd: num(r.spend_usd ?? 0),
    calls: num(r.calls ?? 0),
    reportedUsd: numOrNull(r.reported_usd),
    budgetQueuedAt: dateOrNull(r.budget_queued_at),
    // GH-104 (migration 20261212000000000_verify_incomplete).
    verifyIncomplete: (r.verify_incomplete ?? null) as Run['verifyIncomplete'],
    budgetFromMs: numOrNull(r.budget_from_ms),
    // v0.8 (V8-1): present only on a replay run (trigger `replay`).
    ...(r.replay_set_id === null || r.replay_set_id === undefined ? {} : { replaySetId: str(r.replay_set_id) }),
    // GH-143 (migration 20261213000002000_blocked): set only on a run that was parked `blocked`.
    ...(r.blocker_text_id === null || r.blocker_text_id === undefined ? {} : { blockerTextId: str(r.blocker_text_id) }),
  };
}

export const STEP_COLUMNS = `id, run_id, work_item_id, seq, kind, state, exit_code, turns, reported_cost_usd,
  commit_sha, mcp_token_hash, started_at, ended_at, seen_at, sandbox_id, proxy_id, adapter, slot, report_text_id`;

export function toStep(r: Row): RunStep {
  return {
    id: str(r.id),
    runId: strOrNull(r.run_id),
    // v0.8: a replay run's step has no item (`run_steps_item_or_run`); read as ''.
    workItemId: strOrEmpty(r.work_item_id),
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
    seenAt: dateOrNull(r.seen_at),
    // v0.6 (V6-0, migration 20261205000000000_sandbox).
    sandboxId: strOrNull(r.sandbox_id),
    proxyId: strOrNull(r.proxy_id),
    adapter: strOrNull(r.adapter),
    // Decision 93 (migration 20261210000000000_step_slots).
    slot: r.slot === undefined || r.slot === null ? 1 : num(r.slot),
    // Migration 20261213000005000_step_report: set only on a step with a stored report.
    ...(r.report_text_id === null || r.report_text_id === undefined ? {} : { reportTextId: str(r.report_text_id) }),
  };
}

export function toFactoryState(r: Row): FactoryState {
  const state: FactoryState = {
    controlRepo: decodeRepo(strOrNull(r.control_repo)),
    appliedCommit: strOrNull(r.applied_commit),
    lastFailedCommit: strOrNull(r.last_failed_commit),
    paused: r.paused === true,
    pauseReason: strOrNull(r.pause_reason),
    modelMap: (r.model_map ?? {}) as Record<string, string>,
    ...launchStateFields(r),
  };
  // plan-ofs WP7a (§7.4): an OFS install's effective pause. A legacy row has no `code_operations`
  // (NULL), so it returns above unchanged: `paused` is the flag alone.
  if (r.code_operations === null || r.code_operations === undefined) return state;
  const ops = operationsOf(r.code_operations);
  const emergency = state.paused;
  return {
    ...state,
    paused: emergency || ops.codePaused,
    pauseReason: emergency ? state.pauseReason : ops.codePaused ? 'code' : null,
    operations: { emergency, ...ops },
  };
}

/**
 * The applied code's stop (fail closed): `paused` is anything but absent or `false`; an operations
 * block that is not an object (never stored by apply) reads as paused.
 */
function operationsOf(raw: unknown): { codePaused: boolean; codePausedApps: string[] } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { codePaused: true, codePausedApps: [] };
  const o = raw as { paused?: unknown; pausedApps?: unknown };
  const codePaused = o.paused !== undefined && o.paused !== false;
  const apps = Array.isArray(o.pausedApps) ? o.pausedApps.filter((a): a is string => typeof a === 'string') : [];
  return {
    codePaused: codePaused || (o.pausedApps !== undefined && !Array.isArray(o.pausedApps)),
    codePausedApps: apps,
  };
}

/** `factory_state`'s v0.8 operations columns, each present only when set (api: "Absent: read as null"). */
function launchStateFields(r: Row): Partial<FactoryState> {
  const out: Partial<FactoryState> = {};
  if (r.restore_checked_at !== null && r.restore_checked_at !== undefined)
    out.restoreCheckedAt = date(r.restore_checked_at);
  if (r.last_dump_at !== null && r.last_dump_at !== undefined) {
    out.lastDumpAt = date(r.last_dump_at);
    out.lastDumpName = strOrNull(r.last_dump_name);
    out.lastDumpCounts = (r.last_dump_counts ?? null) as FactoryState['lastDumpCounts'];
  }
  if (r.last_offered_release !== null && r.last_offered_release !== undefined) {
    out.lastOfferedRelease = str(r.last_offered_release);
    out.offeredAt = dateOrNull(r.offered_at);
  }
  return out;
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
    actor: str(r.actor) as Actor,
    data: r.data,
  } as RunLogEntry;
}
