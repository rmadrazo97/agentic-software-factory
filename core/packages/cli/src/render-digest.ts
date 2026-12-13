// Plain-text views of v0.4's observation outputs: the weekly digest (plan-v0.4 §3.2) and the
// export line of `status` (3.1 step 8). The digest holds fixed fields only (no title, no person),
// but every string is still cleaned before it reaches the terminal.
import {
  type ActionOutput,
  alertsDigestLine,
  DIGEST_FOOTER,
  HEARTBEAT_NUMBERS,
  type HeartbeatRow,
  localModeLine,
  PERSON_CLOSE_REASONS,
  securityDigestLine,
} from '@asf/api';
import { formatAge, line } from './render.js';
import { renderMergeAutoDigest } from './render-auto-merge.js';
import { renderBudgetDigest } from './render-budget.js';
import { renderHeartbeats, renderLaunchDigest } from './render-launch.js';
import { renderDeniedDigest } from './render-sandbox.js';

type DigestOutput = ActionOutput<'digest'>;

/** A heartbeat value in its number's unit; null (not measured, or counts only) is `-`. */
export function formatHeartbeatValue(r: HeartbeatRow): string {
  if (r.value === null) return '-';
  switch (HEARTBEAT_NUMBERS[r.n].unit) {
    case 'count':
      return String(Math.round(r.value));
    case 'hours':
      return `${r.value.toFixed(1)} h`;
    case 'ratio':
      return `${Math.round(r.value * 100)}%`;
    case 'usd':
      return `$${r.value.toFixed(2)}`;
  }
}

function day(iso: string, offsetMs = 0): string {
  return new Date(Date.parse(iso) + offsetMs).toISOString().slice(0, 10);
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

type RaisedRow = NonNullable<DigestOutput['raised']>[number];

/** v0.5: one agent's requests in the window. Counts only; a private raise is never listed. */
function raisedLine(r: RaisedRow, width: number): string {
  const closed = PERSON_CLOSE_REASONS.filter((c) => r.closed[c] > 0)
    .map((c) => `${c} ${r.closed[c]}`)
    .join(', ');
  return [
    `  ${line(r.raisedBy).padEnd(width)}  raised ${r.raised}${r.private ? ` (${r.private} private)` : ''}`,
    `accepted ${r.accepted}`,
    `closed ${closed || '0'}`,
    `expired ${r.expired}`,
    `undecided ${r.undecided}`,
  ].join(' · ');
}

/** v0.5 3.6: the auto-merge report block (report only: nothing merged by it). */
function autoMergeLines(a: NonNullable<DigestOutput['autoMerge']>, switchOn = false): string[] {
  const out = [
    switchOn
      ? `Would auto-merge (the switch merges these on review-optional repos only): ${a.would} of ${a.total}`
      : `Would auto-merge (report only; every change merged on your approval): ${a.would} of ${a.total}`,
    `  later changed: ${a.laterChanged} (changes requested, a fix step or a revert after "would")`,
  ];
  if (a.byBlocker.length > 0) out.push(`  blockers: ${a.byBlocker.map((b) => `${b.blocker} ${b.count}`).join(', ')}`);
  return out;
}

/** V1 plan, item 9: the three numbers of the Results page; one that is missing says why, never 0. */
export function resultsLines(d: Pick<DigestOutput, 'results' | 'window'>): string[] {
  if (!d.results) return []; // an older service
  const { merged, timesNeeded, hoursToLive, waitingShare } = d.results;
  const why = merged === 0 ? 'no change was merged' : d.window.countsOnly ? 'too few merged changes' : 'not known';
  // The service hides the two about people under three reviewers and still sends the hours.
  const people = hoursToLive !== null && timesNeeded === null && waitingShare === null;
  const hidden = people ? 'shown only with three or more reviewers' : why;
  return [
    `times a person was needed, per change: ${timesNeeded ?? hidden}`,
    `from request to live, typical: ${hoursToLive === null ? why : `${hoursToLive} h`}`,
    `waiting for a person: ${waitingShare === null ? hidden : `${Math.round(waitingShare * 100)}% of that time`}`,
  ];
}

/** v0.4's single heartbeat block (an older service's answer, until V8-14 drops the field). */
function v04Heartbeat(rows: readonly HeartbeatRow[]): string[] {
  const out = ['Heartbeat'];
  if (rows.length === 0) out.push('  none');
  const labelWidth = Math.max(0, ...rows.map((r) => r.label.length));
  for (const r of rows) {
    const value = formatHeartbeatValue(r).padStart(8);
    const note = r.note ? `  ${r.note}` : '';
    out.push(`  ${r.n}  ${line(r.label).padEnd(labelWidth)}  ${value}  (${plural(r.count, 'event')})${note}`);
  }
  return out;
}

/**
 * The digest as the CLI prints it: the window, the heartbeat block (every number with its count),
 * "Needs you" (three rows at most, then a count), limit failures, refusals by check, agent requests
 * per agent and the auto-merge report (v0.5), denied egress as counts (v0.6), the month (v0.7), the
 * per-app heartbeat blocks, the no-owner line, the value note and host sessions (v0.8), `unverified`
 * as a count, the export backlog when it is not zero, and delivery's footer, always.
 */
export function renderDigest(d: DigestOutput): string {
  const w = d.window;
  const out: string[] = [];
  const flags = [
    w.weeks === 4 ? 'heartbeat over 4 weeks (few events this week)' : '',
    w.countsOnly ? 'counts only' : '',
    w.early ? 'early weeks' : '',
  ].filter(Boolean);
  // `end` is exclusive (the next Monday): the last day shown is the Sunday before it.
  out.push(`Digest ${w.week} (${day(w.start)} to ${day(w.end, -1)})${flags.length ? `: ${flags.join('; ')}` : ''}`);
  // Decision 80: local mode under the heading (absent in cloud mode and from an older service).
  if (d.localMode) out.push(localModeLine(d.localMode));
  out.push('');

  // v0.8 (V8-13): the per-app blocks replace v0.4's one block when the service sends them.
  if (d.heartbeats) out.push(...renderHeartbeats(d.heartbeats));
  else out.push(...v04Heartbeat(d.heartbeat));
  out.push('');

  const results = resultsLines(d).map((l) => `  ${l}`);
  if (d.results) out.push(`Results (${plural(d.results.merged, 'merged change')})`, ...results, '');
  out.push('Needs you');
  if (d.needsYou.length === 0) out.push('  nothing');
  for (const r of d.needsYou) {
    out.push(`  ${(r.key ?? '-').padEnd(9)} ${line(r.app)}  ${r.kind}  ${plural(r.ageDays, 'day')}`);
  }
  if (d.needsYouMore > 0) out.push(`  ${d.needsYouMore} more: factory needs-you`);

  if (d.limitFailures.length > 0) {
    out.push('', 'Runs failed at a limit');
    for (const f of d.limitFailures) {
      out.push(`  ${f.key.padEnd(9)} ${line(f.app)}  ${f.branch ? `branch ${line(f.branch)}` : 'no branch'}`);
    }
  }

  if (d.refusals.length > 0) {
    out.push('', 'Refusals by check');
    const width = Math.max(...d.refusals.map((r) => r.check.length));
    for (const r of d.refusals) out.push(`  ${r.check.padEnd(width)}  ${r.count}`);
  }

  // v0.5: agent requests per agent, and the auto-merge report. Absent from an older service.
  if (d.raised && d.raised.length > 0) {
    out.push('', 'Agent requests');
    const width = Math.max(...d.raised.map((r) => line(r.raisedBy).length));
    for (const r of d.raised) out.push(raisedLine(r, width));
  }
  if (d.autoMerge)
    out.push('', ...autoMergeLines(d.autoMerge, (d.mergeAuto?.switch.mode ?? 'report-only') !== 'report-only')); // autonomy AU-5
  // Decisions 68 and 75: the switch, the review-optional repos and every merge.auto row.
  if (d.mergeAuto) out.push('', ...renderMergeAutoDigest(d.mergeAuto));
  // v0.6: denied egress in the window, counts only (absent from an older service).
  if (d.deniedEgress) out.push('', renderDeniedDigest(d.deniedEgress));
  // v0.7: the month, the budget queue and the notices sent (absent before v0.7; null on `seat`).
  if (d.budget) out.push('', renderBudgetDigest(d.budget));
  // v0.8: the no-owner line, the value note and host sessions (each absent from an older service).
  out.push(...renderLaunchDigest(d));
  // v0.8 agentic defence: the watch's and the alerts' lines (absent while each is off).
  if (d.security) out.push('', securityDigestLine(d.security));
  if (d.alerts) out.push(...(d.security ? [] : ['']), alertsDigestLine(d.alerts));

  out.push('');
  out.push(`unverified: ${d.unverified}`);
  if (d.export.backlog > 0) {
    const oldest = d.export.oldestAgeSeconds === null ? '' : `, oldest unsent ${formatAge(d.export.oldestAgeSeconds)}`;
    out.push(`export backlog: ${plural(d.export.backlog, 'row')}${oldest}${d.export.on ? '' : ' (export off)'}`);
  }
  out.push('');
  out.push(DIGEST_FOOTER);
  return out.join('\n');
}
