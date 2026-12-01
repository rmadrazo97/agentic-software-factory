// v0.8 (plan-v0.8 3.1, 3.4, 3.6; V8-13): the digest's new blocks (per-app heartbeats, the no-owner
// line, the value note, host sessions) and the `replay` view, as fixed Slack templates. Fixed fields
// only: keys, app names, codes, numbers, times and links. Nothing here names a person (a host
// session is an account class, never a login) or holds an item title; the two free strings the
// service sends (a heartbeat label and the table's bound sentence) are masked, capped and escaped.
import {
  type ActionOutput,
  type AppHeartbeat,
  type AppHeartbeatRow,
  type DigestView,
  type NoOwner,
  type OperatorSessionRow,
  OWNER_ACTIVE_WEEKS,
  type ReplayView,
} from '@asf/api';
import { field, link } from './slack-text.js';

function join(parts: string[]): string {
  return parts.filter((p) => p !== '').join(' · ');
}

function fixed(x: number, places: number): string {
  return x.toFixed(places);
}

function duration(hours: number): string {
  return hours < 48 ? `${fixed(hours, 1)} h` : `${fixed(hours / 24, 1)} d`;
}

/** A row's value in its unit, or the state's fixed words (the heartbeat package's wording). */
function rowValue(r: AppHeartbeatRow, v: number | null = r.value): string {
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
  const num = r.totals?.numerator ?? 0;
  const den = r.totals?.denominator ?? 0;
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

/** One number: `• 3. Change fail rate: 8.0% · 2 of 25 changes · 4 weeks · before 10.0% · <notes>`. */
export function heartbeatRowLine(r: AppHeartbeatRow): string {
  const bare = r.state === 'no-release-data' || r.state === 'not-measured';
  return `• ${r.n}. ${field(r.label, 60)}: ${join([
    rowValue(r),
    bare ? '' : rowCount(r),
    !bare && r.window === '4 weeks' ? '4 weeks' : '',
    r.before === null ? '' : `before ${rowValue({ ...r, state: 'value' }, r.before)}`,
    ...r.notes,
  ])}`;
}

export function missLine(m: AppHeartbeat['miss'][number]): string {
  const what = m.n === 3 ? 'Change fail rate' : 'Review wait';
  const lever = m.lever === 'maxOpenPRs' ? '`maxOpenPRs` lower' : '`mergeTiers.autoMerge` smaller';
  return `• Miss: ${what} worse than before for two windows. Lever: ${lever}, by pull request.`;
}

/** v0.8 (inv-74): one block per app the reader can read; at most eight rows, each with its count. */
export function slackHeartbeats(blocks: readonly AppHeartbeat[]): string[] {
  if (blocks.length === 0) return ['Heartbeat: no app to show.'];
  const lines: string[] = [];
  for (const b of blocks) {
    lines.push(
      b.rows.length
        ? `Heartbeat ${b.week}, ${field(b.app)}:`
        : `Heartbeat ${b.week}, ${field(b.app)}: no number this week.`,
    );
    for (const r of b.rows) lines.push(heartbeatRowLine(r));
    for (const m of b.miss) lines.push(missLine(m));
  }
  return lines;
}

export const NO_OWNER_TEXT: Readonly<Record<NoOwner['reason'], string>> = {
  'nobody-named': 'No owner: `CODEOWNERS` names no person for `.factory/**`. Every merge waits for a person.',
  inactive: `No owner: no owner of \`.factory/**\` has merged or accepted a brief for ${OWNER_ACTIVE_WEEKS} weeks. Every merge waits for a person; an owner's next merge lifts this.`,
};

/** v0.8 (value §4): the newest note's one line, linked to its pull request. */
export function valueNoteLine(v: NonNullable<DigestView['valueNote']>): string {
  return join([`Value, week ${v.week} of ${field(v.app)}: ${v.governing}`, link(v.prUrl, 'the note')]);
}

function minute(ts: string | null): string {
  return ts === null ? '?' : `${ts.slice(0, 16).replace('T', ' ')} UTC`;
}

/** v0.8 (inv-84, (cb)): one line per host session. An account class, never a login. */
export function operatorSessionLine(s: OperatorSessionRow): string {
  if (s.unreadable) return `• unreadable hook report at ${minute(s.openedAt ?? s.closedAt)}`;
  return `• ${join([
    `${s.account ?? 'unknown account'} via ${s.service ?? 'unknown service'}`,
    `opened ${minute(s.openedAt)}`,
    s.closedAt === null ? 'still open' : `closed ${minute(s.closedAt)}`,
    s.minutes === null ? '' : `${s.minutes} min`,
  ])}`;
}

/** v0.8 (inv-75, inv-84, value §4): the digest's new lines, each absent from an older service. */
export function launchDigest(v: DigestView): string[] {
  const lines: string[] = [];
  if (v.noOwner) lines.push(NO_OWNER_TEXT[v.noOwner.reason]);
  if (v.valueNote) lines.push(valueNoteLine(v.valueNote));
  if (v.operatorSessions) {
    lines.push(v.operatorSessions.length ? `Host sessions (${v.operatorSessions.length}):` : 'Host sessions: none');
    for (const s of v.operatorSessions) lines.push(operatorSessionLine(s));
  }
  return lines;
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
 * v0.8 3.6 (inv-80): the worst-case cost first, then the set, what waits, and the table once
 * scored. Keys and counts only; it publishes nothing.
 */
export function replayView(r: ActionOutput<'replay'>): string {
  const lines = [`Worst case ${money(r.worstCaseUsd)} (every run at its runner’s dollar limit).`];
  lines.push(
    join([
      `Replay ${field(r.runner, 32)} vs ${field(r.incumbent, 32)}: ${r.phase}`,
      `${r.items} items`,
      `${r.graded} of ${r.runs} runs graded`,
      'publishes nothing',
    ]),
  );
  if (r.excluded.length)
    lines.push(`Left out: ${r.excluded.map((e) => `${field(e.reason, 40)} ${e.count}`).join(' · ')}`);
  if (r.tooFewItems) lines.push('Too few items for a verdict: the table is advisory.');
  else if (r.advisory) lines.push('Advisory only.');
  if (r.waiting) lines.push(`Waiting: ${WAIT_TEXT[r.waiting]}.`);
  if (r.ended) lines.push(`Ended early: ${r.ended}.`);
  const t = r.table;
  if (t) {
    lines.push(`Table: ${t.itemsCompared} items compared.`);
    for (const [name, c] of Object.entries(t.columns)) {
      lines.push(
        `• ${join([
          field(name, 32),
          `passed 3/3 ${c.itemsPassed3of3}`,
          `${money(c.usdPerPassedRun)} per passed run`,
          `${money(c.usdOnFailedItems)} on failed items`,
          `highest passed run ${money(c.highestPassedRunUsd)}`,
          `infra ${c.infraFailures}`,
        ])}`,
      );
    }
    lines.push(`Regressions: ${t.regressions.length ? t.regressions.join(', ') : 'none'}`);
    if (t.incomplete.length) lines.push(`Incomplete: ${t.incomplete.join(', ')}`);
    lines.push(field(t.bound, 200));
    lines.push(
      `Recommendation: ${RECOMMENDATION_TEXT[t.recommendation]}. The table on the CLI: \`factory replay --runner ${field(r.runner, 32)}\``,
    );
  }
  return lines.join('\n');
}

/** v0.8 3.1 (inv-83): `kill --app <name>`: that app's claims are blocked; other apps run on. */
export function killedApp(r: ActionOutput<'kill'>, app: string): string {
  const cancelled = r.cancelled.map((c) => c.key);
  return join([
    `Killed app ${field(app)}: no run of it is claimed; other apps run on`,
    cancelled.length ? `cancelled ${cancelled.join(', ')}` : 'no active run',
    r.killedLiveStep ? 'live step ended' : '',
  ]);
}
