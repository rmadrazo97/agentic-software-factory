// `factory status [key] [--watch]`: health and open items, or one item with its log events.
// `--watch` pages forward with `sinceLogId` and stops when the item reaches an end state.
import {
  type ActionOutput,
  type ApiClient,
  ApiError,
  acceptedViaLine,
  defaultNoChangeNext,
  type ItemState,
  isBriefKind,
  isKeyRoute,
  isNoChangeKind,
  isRiskLevel,
  isRunFailCheck,
  NO_CHANGE_NEXT,
  type NoChangeKind,
  type NoChangeNext,
  noChangeLine,
  type OperationsView,
  RUN_FAIL_CHECK_LINES,
  type SlotsView,
  type VmToolchainsView,
} from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { line, renderEvent, renderFactoryStatus, renderItemHeader, renderPlain } from '../render.js';
import { renderMonth } from '../render-budget.js';
import { itemStatus } from './accept.js';
import { instanceStatusLine } from './instances.js';

type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;

const END_STATES: readonly ItemState[] = ['merged', 'failed', 'cancelled'];

export interface StatusOptions {
  watch?: boolean;
  json?: boolean;
}

/** What the header shows apart from elapsed time; it is printed again only when this changes. */
function headerKey(s: ItemStatus): string {
  const r = s.run;
  const st = s.step;
  return [
    s.item.state,
    s.item.reason,
    r?.id,
    r?.state,
    r?.waitKind,
    r?.prUrl,
    r?.tier,
    r?.headSha,
    r?.startFrom,
    r?.attempts,
    r?.questions?.length,
    r?.controlPr?.number,
    // v0.5: the auto-merge report and an agent item's evidence label and occurrences.
    r?.wouldAutoMerge ?? s.item.wouldAutoMerge,
    (r?.autoMergeBlockers ?? s.item.autoMergeBlockers)?.join(','),
    s.item.evidence,
    s.item.occurrences,
    // v0.6: the sandbox line (a new denial reprints the header with its count).
    r?.isolation ?? s.item.isolation,
    r?.egress ?? s.item.egress,
    r?.containment ?? s.item.containment,
    r?.deniedEgress ?? s.item.deniedEgress,
    // v0.7: the route, the mode and the caps. Spend and calls move with every model call, so they
    // do not reprint the header alone; the next reprint shows them.
    s.item.modelRoute,
    s.item.meterMode,
    s.item.budgetUsd,
    s.item.callCap,
    st?.kind,
    st?.seq,
    st?.state,
    s.brief?.status,
    s.knew?.commit,
    s.remembers?.count,
    s.remembers?.state,
    s.notesPutBack,
  ].join('|');
}

/**
 * v0.7 §1: the month's line beside a key-route run's spend (`config`'s budget block). Read once per
 * command (`--watch`: again only while it is missing); a refused or failed read leaves it out
 * rather than failing `status`.
 */
async function monthLine(client: ApiClient, s: ItemStatus): Promise<string | undefined> {
  if (!s.item.modelRoute || !isKeyRoute(s.item.modelRoute)) return undefined;
  try {
    const b = (await client.config({})).budget;
    return b ? renderMonth(b) : undefined;
  } catch (e) {
    if (e instanceof ApiError) return undefined;
    throw e;
  }
}

/**
 * AU-1: the line for the item's latest `brief.accepted` row when the service accepted on the owner's
 * behalf (`via` `rule` or `tracker`); undefined for a person's accept or none in these events.
 */
export function acceptedLine(events: ItemStatus['events']): string | undefined {
  const row = [...events].reverse().find((e) => e.event === 'brief.accepted');
  const d = row?.data as { via?: unknown; rule?: { index?: unknown; commit?: unknown } } | undefined;
  if (d?.via === 'tracker') return `accepted: ${acceptedViaLine('tracker')}`;
  if (d?.via === 'rule' && typeof d.rule?.index === 'number' && typeof d.rule.commit === 'string') {
    return `accepted: ${acceptedViaLine('rule', { index: d.rule.index, commit: d.rule.commit })}`;
  }
  return undefined;
}

/**
 * AU-7: the optional `vmToolchains` action's answer, or null when it is not served (not the PoC VM:
 * `not-found`) or cannot be read. Never fails the command it serves.
 */
export async function vmToolchainsOf(client: ApiClient): Promise<VmToolchainsView | null> {
  try {
    return (await client.vmToolchains?.({})) ?? null;
  } catch {
    return null;
  }
}

/**
 * Decision 93: the optional `slots` action's answer, or null when it is not served (one slot:
 * `not-found`) or cannot be read. Never fails the command it serves.
 */
export async function slotsOf(client: ApiClient): Promise<SlotsView | null> {
  try {
    return (await client.slots?.({})) ?? null;
  } catch {
    return null;
  }
}

/** plan-ofs WP7b: the optional `operations` action, read as advice beside another command. */
export type OperationsRead =
  | { kind: 'served'; view: OperationsView }
  /** `not-found` (or a client without the action): a legacy install. Nothing more is printed. */
  | { kind: 'legacy' }
  /** Any other error, or no answer within the timeout: said in one neutral line. */
  | { kind: 'unreadable' };

/** Review of #213: what a command prints when the advisory `operations` read fails (exit unchanged). */
export const OPERATIONS_UNREADABLE_LINE = 'operations could not be read; see `factory operations`';

/** How long a command waits for the advisory `operations` read. */
export const OPERATIONS_ADVICE_TIMEOUT_MS = 3000;

/**
 * plan-ofs WP7b: the `operations` answer beside `pause`, `kill`, `resume` and `status`. Only
 * `not-found` means legacy; any other failure, or no answer within `timeoutMs`, is `unreadable`.
 * Never throws.
 */
export async function readOperations(
  client: ApiClient,
  timeoutMs = OPERATIONS_ADVICE_TIMEOUT_MS,
): Promise<OperationsRead> {
  const read = client.operations;
  if (!read) return { kind: 'legacy' };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<OperationsRead>((resolve) => {
    timer = setTimeout(() => resolve({ kind: 'unreadable' }), timeoutMs);
    timer.unref?.();
  });
  const answer = read
    .call(client, {})
    .then((view): OperationsRead => ({ kind: 'served', view }))
    .catch(
      (e: unknown): OperationsRead =>
        e instanceof ApiError && e.code === 'not-found' ? { kind: 'legacy' } : { kind: 'unreadable' },
    );
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

// ---- AU-16 ----
/**
 * The item's latest `brief.classified` row as one line (kind, effective risk, the service's floor and
 * the sensitive classes), and the latest `merge.approval`; undefined when the brief is unclassified.
 */
export function riskLines(events: ItemStatus['events']): string[] {
  const out: string[] = [];
  const row = [...events].reverse().find((e) => e.event === 'brief.classified');
  const d = row?.data as
    | { kind?: unknown; modelRisk?: unknown; floor?: unknown; risk?: unknown; classes?: unknown }
    | undefined;
  if (d && isBriefKind(d.kind) && isRiskLevel(d.risk) && isRiskLevel(d.modelRisk) && isRiskLevel(d.floor)) {
    const classes = Array.isArray(d.classes) ? d.classes.filter((c): c is string => typeof c === 'string') : [];
    const why: string[] = [];
    if (d.modelRisk !== d.risk) why.push(`triage said ${d.modelRisk}`);
    if (classes.length > 0) why.push(`sensitive: ${classes.join(', ')}`);
    out.push(`risk: ${d.kind}, ${d.risk}${why.length > 0 ? ` (${why.join('; ')})` : ''}`);
  }
  const approval = [...events].reverse().find((e) => e.event === 'merge.approval');
  const a = approval?.data as { source?: unknown; headSha?: unknown } | undefined;
  if (a && (a.source === 'pr' || a.source === 'issue') && typeof a.headSha === 'string') {
    out.push(
      `merge approved: /approve on the ${a.source === 'pr' ? 'pull request' : 'issue'} for head ${a.headSha.slice(0, 12)}`,
    );
  }
  return out;
}
// ---- end AU-16 ----

/**
 * Issue #12: why the item's latest run failed, in fixed words: its reason, the service check that
 * failed it (`check` on that run's `run.transition` to `failed`) and the check's one line. Undefined
 * when the run did not fail, its row is not in `events`, or the row names no check (the header's
 * reason, or an event such as `publish.refused`, says it then).
 */
export function failureLine(s: ItemStatus, events: ItemStatus['events'] = s.events): string | undefined {
  const run = s.run;
  if (run?.state !== 'failed') return undefined;
  const row = failedRow(s, events);
  const check = (row?.data as { check?: unknown } | undefined)?.check;
  // GH-105: a build step that made no change says its outcome, its reason (or that it gave none)
  // and the next action, never `failed: harness`.
  const reason = row?.reason ?? run.reason;
  if (row && isNoChangeKind(reason)) return noChangeStatusLine(s, reason, events);
  if (!row || !isRunFailCheck(check)) return undefined;
  return `failed: ${row.reason ?? run.reason ?? 'unknown'} (${check}): ${RUN_FAIL_CHECK_LINES[check]}`;
}

/** GH-105: the no-change line from the run's latest `run.no_change` row; none there reads as missing. */
function noChangeStatusLine(s: ItemStatus, kind: NoChangeKind, events: ItemStatus['events']): string {
  const run = s.run;
  const row = [...events].reverse().find((e) => e.event === 'run.no_change' && e.runId === run?.id);
  const d = row?.data as { reason?: unknown; next?: unknown } | undefined;
  const reason = typeof d?.reason === 'string' && d.reason.length > 0 ? line(d.reason) : null;
  const next = (NO_CHANGE_NEXT as readonly unknown[]).includes(d?.next)
    ? (d?.next as NoChangeNext)
    : defaultNoChangeNext(kind, reason !== null);
  return `failed: ${noChangeLine(kind, reason, next, s.item.key)}`;
}

/** The latest run's `run.transition` to `failed` in `events`, if there. */
function failedRow(s: ItemStatus, events: ItemStatus['events']): ItemStatus['events'][number] | undefined {
  const run = s.run;
  if (run?.state !== 'failed') return undefined;
  return [...events]
    .reverse()
    .find((e) => e.event === 'run.transition' && e.runId === run.id && (e.data as { to?: unknown }).to === 'failed');
}

/** Pages read past the first to find a failed run's row (an item with a long log). */
const FAILURE_PAGES_MAX = 50;

/**
 * `failureLine` for a failed run whose row is past the first page of events (`status` serves the
 * oldest page first): reads later pages, never printed, until the row or the end. A failed run
 * whose row is on the first page costs no further read.
 */
export async function failureLineOf(client: ApiClient, key: string, s: ItemStatus): Promise<string | undefined> {
  if (s.run?.state !== 'failed' || failedRow(s, s.events) !== undefined) return failureLine(s);
  let since = s.lastLogId;
  let prev = s.events;
  for (let n = 0; n < FAILURE_PAGES_MAX; n += 1) {
    const page = await itemStatus(client, key, since);
    if (page.events.length === 0 || page.lastLogId <= since) return undefined;
    // GH-105: the page before too, for a `run.no_change` row just before a page break.
    if (failedRow(s, page.events) !== undefined) return failureLine(s, [...prev, ...page.events]);
    prev = page.events;
    since = page.lastLogId;
  }
  return undefined;
}

export async function statusCommand(
  deps: CliDeps,
  client: ApiClient,
  key: string | undefined,
  o: StatusOptions,
): Promise<ExitCode> {
  if (!key) {
    if (o.watch) throw new CliError('--watch needs a key: factory status <key> --watch');
    const s = await client.status({});
    if (s.kind !== 'factory') throw new CliError('the service answered status without health');
    // AU-11 (#18): with more than one instance, the first line names this one and its ports.
    const first = o.json ? null : await instanceStatusLine(deps);
    const ops: OperationsRead = o.json ? { kind: 'legacy' } : await readOperations(client);
    if (first) deps.io.out(first);
    // AU-7: the toolchain line, from the optional `vmToolchains` action (served only on the PoC VM;
    // the `--json` answer stays `status`'s own).
    // Decision 93: one line per slot, from the optional `slots` action (served only with more than one).
    deps.io.out(
      o.json
        ? JSON.stringify(s, null, 2)
        : renderFactoryStatus(
            s,
            (await vmToolchainsOf(client))?.check,
            await slotsOf(client),
            // plan-ofs WP7b: restart-needed, stops and drift, only while `operations` is served (OFS).
            ops.kind === 'served' ? ops.view : null,
          ),
    );
    if (!o.json && ops.kind === 'unreadable') deps.io.out(OPERATIONS_UNREADABLE_LINE);
    // Exit 0 even when a check is not ok: the checks are shown, and setup runs this as its last step.
    return EXIT.ok;
  }

  let s = await itemStatus(client, key);
  if (o.json && !o.watch) {
    deps.io.out(JSON.stringify(s, null, 2));
    return EXIT.ok;
  }
  let month = await monthLine(client, s);
  deps.io.out(renderItemHeader(s, deps.now(), month));
  // AU-1 (§4.7): an accept the service made for the owner is said in words, above the events.
  const accepted = acceptedLine(s.events);
  if (accepted) deps.io.out(accepted);
  // AU-16: the classification and a one-tap merge approval, in fixed words.
  for (const l of riskLines(s.events)) deps.io.out(l);
  // Issue #12: a failed run says which check failed it, in fixed words, above the events.
  const failed = await failureLineOf(client, key, s);
  if (failed) deps.io.out(failed);
  if (s.events.length > 0) {
    deps.io.out('events');
    for (const e of s.events) deps.io.out(renderEvent(e));
  }
  if (!o.watch) return EXIT.ok;

  let shown = headerKey(s);
  let said = renderPlain(s.item);
  let since = s.lastLogId;
  // The failure row of the run being watched, from whichever page brought it.
  const seen: ItemStatus['events'] = [];
  while (!END_STATES.includes(s.item.state)) {
    await deps.sleep(deps.pollMs);
    s = await itemStatus(client, key, since);
    const says = renderPlain(s.item);
    if (headerKey(s) !== shown) {
      deps.io.out('');
      // A run that took its route since the last read: read the month once more.
      month ??= await monthLine(client, s);
      deps.io.out(renderItemHeader(s, deps.now(), month));
      shown = headerKey(s);
    } else if (says && says !== said) {
      // V1 plan, item 8: why a queued run waits can change alone, and often; only its line is printed.
      deps.io.out(says);
    }
    said = says;
    for (const e of s.events) {
      if (e.id <= since) continue;
      deps.io.out(renderEvent(e));
      if (e.event === 'run.transition' || e.event === 'run.no_change') seen.push(e);
    }
    since = Math.max(since, s.lastLogId);
  }
  const ended = failureLine(s, seen);
  if (ended) deps.io.out(ended);
  return s.item.state === 'merged' ? EXIT.ok : EXIT.refused;
}
