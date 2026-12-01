// v0.8 (plan-v0.8 3.1, 3.4, 3.6; V8-13): the digest's new blocks (per-app heartbeats, the no-owner
// line, the value note, host sessions) and the `replay` view, as the CLI prints them. Fixed fields
// only: keys, app names, codes, numbers, times and links. No field here names a person (an operator
// session is an account class, never a login) or holds an item title; the two free strings the
// service sends (a heartbeat label and the table's bound sentence) are masked and folded to one line.
import {
  type ActionOutput,
  type AppHeartbeat,
  type AppHeartbeatRow,
  type DigestView,
  maskLine,
  type NoOwner,
  type OperatorSessionRow,
  OWNER_ACTIVE_WEEKS,
  type ReplayView,
} from '@asf/api';
import { line } from './render.js';

const LABEL_MAX = 60;
const BOUND_MAX = 200;

function fixed(x: number, places: number): string {
  return x.toFixed(places);
}

function duration(hours: number): string {
  return hours < 48 ? `${fixed(hours, 1)} h` : `${fixed(hours / 24, 1)} d`;
}

/** A row's value in its unit, or the state's fixed words (heartbeat's own wording). */
export function heartbeatRowValue(r: AppHeartbeatRow, v: number | null = r.value): string {
  switch (r.state) {
    case 'no-release-data':
      return 'no release data';
    case 'not-measured':
      return 'not measured';
    case 'counts-only':
      return 'counts only';
    case 'no-data':
      return 'none in window';
    case 'value':
      break;
  }
  if (v === null) return '-';
  switch (r.unit) {
    case 'changes':
    case 'trips':
      return String(Math.round(v));
    case 'hours':
      return duration(v);
    case 'percent':
      return `${fixed(v, 1)}%`;
    case 'usd':
      return `$${fixed(v, 2)}`;
    case 'minutes':
      return `${fixed(v, 1)} min`;
  }
}

/** The count a number rests on, in its own words (every number shows its count, inv-74). */
function rowCount(r: AppHeartbeatRow): string {
  const t = r.totals;
  const num = t?.numerator ?? 0;
  const den = t?.denominator ?? 0;
  switch (r.n) {
    case 1:
    case 2:
      return `${r.count} items`;
    case 3:
      return `${num} of ${den} changes`;
    case 4:
      return `${r.count} pull requests`;
    case 5:
      return `${num} of ${den} pull requests`;
    case 6:
      return `$${fixed(num, 2)} over ${den} accepted changes`;
    case 7:
      return `${fixed(num, 1)} min over ${den} changes`;
    case 8:
      return `${num} of ${den} checks`;
  }
}

/** One row: `3. Change fail rate: 8.0% (2 of 25 changes, 4 weeks; before 10.0%) [notes]`. */
export function heartbeatRowLine(r: AppHeartbeatRow): string {
  const bare = r.state === 'no-release-data' || r.state === 'not-measured';
  const before = r.before === null ? '' : `; before ${heartbeatRowValue({ ...r, state: 'value' }, r.before)}`;
  const detail = bare ? '' : ` (${rowCount(r)}${r.window === '4 weeks' ? ', 4 weeks' : ''}${before})`;
  const notes = r.notes.length > 0 ? ` [${r.notes.join('; ')}]` : '';
  return `${r.n}. ${line(maskLine(r.label, LABEL_MAX))}: ${heartbeatRowValue(r)}${detail}${notes}`;
}

export function missLine(m: AppHeartbeat['miss'][number]): string {
  const what = m.n === 3 ? 'Change fail rate' : 'Review wait';
  const lever = m.lever === 'maxOpenPRs' ? 'lower maxOpenPRs' : 'shrink mergeTiers.autoMerge';
  return `Miss: ${what} worse than before for two windows. Lever: ${lever}, by pull request.`;
}

/** v0.8 (inv-74): one block per app the reader can read; at most eight rows, each with its count. */
export function renderHeartbeats(blocks: readonly AppHeartbeat[]): string[] {
  if (blocks.length === 0) return ['Heartbeat', '  no app to show'];
  const out: string[] = [];
  for (const b of blocks) {
    out.push(`Heartbeat ${b.week}: ${line(b.app)}`);
    if (b.rows.length === 0) out.push('  no number this week');
    for (const r of b.rows) out.push(`  ${heartbeatRowLine(r)}`);
    for (const m of b.miss) out.push(`  ${missLine(m)}`);
  }
  return out;
}

export const NO_OWNER_LINES: Readonly<Record<NoOwner['reason'], string>> = {
  'nobody-named': 'No owner: CODEOWNERS names no person for .factory/**. Every merge waits for a person.',
  inactive: `No owner: no owner of .factory/** has merged or accepted a brief for ${OWNER_ACTIVE_WEEKS} weeks. Every merge waits for a person; an owner's next merge lifts this.`,
};

/** v0.8 (value §4): the newest note's one line and its pull request. */
export function valueNoteLine(v: NonNullable<DigestView['valueNote']>): string {
  return `Value, week ${v.week} of ${line(v.app)}: ${v.governing}. Read the note: ${line(v.prUrl)}`;
}

function minute(ts: string | null): string {
  return ts === null ? '?' : `${ts.slice(0, 16).replace('T', ' ')} UTC`;
}

/** v0.8 (inv-84, (cb)): one line per host session. An account class, never a login. */
export function operatorSessionLine(s: OperatorSessionRow): string {
  if (s.unreadable) return `unreadable hook report at ${minute(s.openedAt ?? s.closedAt)}`;
  const who = `${s.account ?? 'unknown account'} via ${s.service ?? 'unknown service'}`;
  const closed = s.closedAt === null ? 'still open' : `closed ${minute(s.closedAt)}`;
  const minutes = s.minutes === null ? '' : `, ${s.minutes} min`;
  return `${who}: opened ${minute(s.openedAt)}, ${closed}${minutes}`;
}

export function renderOperatorSessions(rows: readonly OperatorSessionRow[]): string[] {
  if (rows.length === 0) return ['Host sessions: none'];
  return [`Host sessions (${rows.length})`, ...rows.map((r) => `  ${operatorSessionLine(r)}`)];
}

/** v0.8 (inv-74, inv-75, inv-84, value §4): the digest's new blocks, each absent from an older service. */
export function renderLaunchDigest(d: DigestView): string[] {
  const out: string[] = [];
  if (d.noOwner) out.push('', NO_OWNER_LINES[d.noOwner.reason]);
  if (d.valueNote) out.push('', valueNoteLine(d.valueNote));
  if (d.operatorSessions) out.push('', ...renderOperatorSessions(d.operatorSessions));
  return out;
}

function money(n: number | null): string {
  return n === null ? '-' : `$${n.toFixed(2)}`;
}

const WAIT_TEXT: Readonly<Record<NonNullable<ReplayView['waiting']>, string>> = {
  paused: 'the factory is paused',
  'live-work': 'live work goes first',
  budget: 'the month’s budget queue',
  'month-unknown': 'the month’s spend is unknown',
  unpriced: 'a runner has no price row',
  'runner-gone': 'the runner is no longer declared',
};

const RECOMMENDATION_TEXT: Readonly<Record<NonNullable<ReplayView['table']>['recommendation'], string>> = {
  promote: 'promote (a person promotes by merging the runner change)',
  keep: 'keep the pinned runner',
  'read-regressions': 'read each regression before deciding',
};

/**
 * `replay --runner <name>` (3.6, inv-80): the worst-case cost first, then the set, what waits, and
 * the table once scored. Keys and counts only: a regression is a key a person reads.
 */
export function renderReplay(r: ActionOutput<'replay'>): string {
  const out = [`Worst case: ${money(r.worstCaseUsd)} (every run at its runner’s dollar limit)`];
  out.push(`Replay ${line(r.runner)} vs ${line(r.incumbent)}: ${r.phase}. Set ${r.setId}, fixed ${minute(r.fixedAt)}.`);
  out.push(`  ${r.items} items, ${r.graded} of ${r.runs} runs graded. Publishes nothing.`);
  if (r.excluded.length > 0) out.push(`  left out: ${r.excluded.map((e) => `${e.reason} ${e.count}`).join(', ')}`);
  if (r.tooFewItems) out.push('  too few items for a verdict: the table is advisory');
  else if (r.advisory) out.push('  advisory only');
  if (r.waiting) out.push(`  waiting: ${WAIT_TEXT[r.waiting]}`);
  if (r.ended) out.push(`  ended early: ${r.ended}`);
  const t = r.table;
  if (t) {
    out.push('', `Table (${t.itemsCompared} items compared)`);
    const names = Object.keys(t.columns);
    const width = Math.max(6, ...names.map((n) => n.length));
    out.push(`  ${'runner'.padEnd(width)}  passed 3/3  $/passed run  $ on failed  highest passed run  infra`);
    for (const n of names) {
      const c = t.columns[n];
      if (!c) continue;
      out.push(
        `  ${line(n).padEnd(width)}  ${String(c.itemsPassed3of3).padStart(10)}  ${money(c.usdPerPassedRun).padStart(12)}  ${money(c.usdOnFailedItems).padStart(11)}  ${money(c.highestPassedRunUsd).padStart(18)}  ${String(c.infraFailures).padStart(5)}`,
      );
    }
    out.push(`  regressions: ${t.regressions.length ? t.regressions.join(', ') : 'none'}`);
    if (t.incomplete.length) out.push(`  incomplete: ${t.incomplete.join(', ')}`);
    out.push(`  ${line(maskLine(t.bound, BOUND_MAX))}`);
    out.push(`  recommendation: ${RECOMMENDATION_TEXT[t.recommendation]}`);
  }
  return out.join('\n');
}
