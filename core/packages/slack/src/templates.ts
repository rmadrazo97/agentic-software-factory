// Fixed templates over fixed fields (plan §10 "What may be posted"): key, state, step kind,
// reason code, tier, counts, elapsed time, the capped title, links to the pull request or branch.
// Never code, diffs, brief intent or criteria, review or report text, log lines, harness output
// or a token. Every variable string is masked, capped and escaped for Slack here, and the whole
// post is masked again in `post` (door.ts).
import {
  type ActionOutput,
  type BriefView,
  mask,
  maskLine,
  type NeedsYouRow,
  type OpenItemRow,
  type SessionLaneCount,
  type SessionRowState,
} from '@asf/api';
import type { HelpProblem } from './commands.js';

export type FactoryStatus = Extract<ActionOutput<'status'>, { kind: 'factory' }>;
export type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;
export type NeedsYou = ActionOutput<'needsYou'>;
export type KillResult = ActionOutput<'kill'>;

export const TITLE_MAX = 80;
const NAME_MAX = 80;

/** Slack's three control characters; with them escaped no text can form a link, mention or `<!channel>`. */
export function escapeSlack(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** A masked, one-line, capped, escaped field. */
export function field(text: string, max = NAME_MAX): string {
  return escapeSlack(maskLine(text, max));
}

export function title(text: string | null): string {
  return text === null ? '(untitled)' : `“${field(text, TITLE_MAX)}”`;
}

/** A link to the owner's pull request or branch. Only http(s) URLs; anything else is dropped. */
export function link(url: string | null, label: string): string {
  if (url === null) return '';
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return '';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
  const href = mask(u.toString())
    .replace(/[<>|\s]/g, encodeURIComponent)
    .replace(/&/g, '&amp;');
  return `<${href}|${escapeSlack(label)}>`;
}

export function prLink(url: string | null, n: number | null): string {
  return n === null ? '' : link(url, `PR #${n}`);
}

export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m${String(sec).padStart(2, '0')}s`;
  return `${sec}s`;
}

function join(parts: string[]): string {
  return parts.filter((p) => p !== '').join(' · ');
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function acceptCommand(key: string): string {
  return `\`factory accept ${key}\``;
}

// ---- replies to commands ----

export const HELP =
  'Commands: `request [--app <name>] <text>` · `status [key]` · `needs-you` · `pause` · `resume` · `kill <key>` · `kill --all`. Accept stays on the CLI: `factory accept <key>`.';

const HELP_PROBLEM: Record<HelpProblem, string> = {
  unknown: 'Not a command.',
  'bad-key': 'That needs one item key, like ASF-12.',
  'empty-request': 'A request needs text: `request <text>`.',
  'request-too-long': 'That request is too long.',
  'bad-app': 'That is not an app name.',
  'bad-arguments': 'That command takes no arguments.',
};

export function help(problem: HelpProblem | null): string {
  return problem ? `${HELP_PROBLEM[problem]} ${HELP}` : HELP;
}

export function cliOnly(name: string): string {
  return `\`${name}\` is not on Slack in v0.1; use the CLI: \`factory ${name}\`.`;
}

/** Accept typed in Slack: nothing is called. The whole brief and the accept are on the CLI only. */
export function acceptHandOver(key: string | null): string {
  const cmd = key ? acceptCommand(key) : '`factory accept <key>`';
  return `Slack cannot accept a brief. Read the whole brief and accept it on the CLI: ${cmd}`;
}

export function requestCreated(key: string): string {
  return `${key} created; triage started. I will post the brief summary here when it is ready.`;
}

export function chooseApp(apps: string[]): string {
  if (apps.length === 0) return 'No app is configured yet.';
  return `Several apps are configured (${apps.map((a) => field(a)).join(', ')}). Use \`request --app <name> <text>\`.`;
}

export function paused(): string {
  return 'Paused: no new run starts. A live step runs on (`kill --all` ends it).';
}

export function resumed(): string {
  return 'Resumed: runs start again.';
}

export function killed(r: KillResult, target: { key: string } | { all: true }): string {
  const cancelled = r.cancelled.map((c) => c.key);
  if ('all' in target) {
    return join([
      r.paused ? 'Paused' : 'Not paused',
      r.killedLiveStep ? 'live step ended' : 'no live step',
      cancelled.length ? `cancelled ${cancelled.join(', ')}` : '',
    ]);
  }
  return cancelled.length ? `Killed the run of ${target.key}.` : `${target.key} has no active run; nothing killed.`;
}

export function refused(code: string, rule: string | undefined): string {
  return `Refused (${field(code, 32)}${rule ? `: ${field(rule, 64)}` : ''}).`;
}

export function serviceDown(): string {
  return 'The factory service did not answer. Is it up (`factory up`)?';
}

// ---- status ----

function checkLine(name: string, c: { status: string; rule?: string | undefined }): string {
  return `${name} ${c.status}${c.rule ? ` (${field(c.rule, 64)})` : ''}`;
}

function itemLine(i: OpenItemRow): string {
  return join([
    `${i.key} ${i.state}`,
    i.runState ? `run ${i.runState}${i.waitKind ? ` (${i.waitKind})` : ''}` : '',
    i.reason ? `reason ${i.reason}` : '',
    i.tier ? `tier ${i.tier}` : '',
    prLink(i.prUrl, i.prNumber),
    title(i.title),
  ]);
}

export function factoryStatus(s: FactoryStatus, now: Date): string {
  const h = s.health;
  const ci = h.ciCheck.map((c) => checkLine(`ci-check ${field(c.app)}`, c));
  const lines = [
    `Factory ${s.paused ? 'paused' : 'running'} · runs today ${s.dailyRuns.used}/${s.dailyRuns.cap}`,
    join([
      checkLine('postgres', h.postgres),
      checkLine('vm', h.vm),
      checkLine('harness', h.harnessPin),
      checkLine('config', h.config),
      ...ci,
    ]),
  ];
  if (s.liveStep) {
    const ms = now.getTime() - Date.parse(s.liveStep.startedAt);
    lines.push(`Live step: ${s.liveStep.key} ${s.liveStep.kind} · ${formatElapsed(ms)}`);
  }
  lines.push(s.items.length ? `Open items (${s.items.length}):` : 'No open items.');
  for (const i of s.items) lines.push(`• ${itemLine(i)}`);
  return lines.join('\n');
}

function briefSummary(key: string, b: BriefView): string {
  return join([
    `Brief v${b.version} ${b.status}`,
    `route ${b.route}`,
    plural(b.acceptance.length, 'acceptance criterion', 'acceptance criteria'),
    plural(b.questions.length, 'question'),
    b.status === 'draft' ? (b.acceptable ? `accept on the CLI: ${acceptCommand(key)}` : 'this route needs v0.3') : '',
  ]);
}

export function itemStatus(s: ItemStatus): string {
  const i = s.item;
  const lines = [`${i.key} ${title(i.title)}`];
  lines.push(
    join([
      `state ${i.state}`,
      i.route ? `route ${i.route}` : '',
      i.reason ? `reason ${i.reason}` : '',
      i.tier ? `tier ${i.tier}` : '',
      prLink(i.prUrl, i.prNumber),
    ]),
  );
  if (s.run) {
    const r = s.run;
    lines.push(
      join([
        `run ${r.state}${r.waitKind ? ` (${r.waitKind})` : ''}`,
        r.startFrom === 'session-head' ? 'from your session PR head' : '',
        r.reason ? `reason ${r.reason}` : '',
        `elapsed ${formatElapsed(r.elapsedMs)}`,
        plural(r.fixSteps, 'fix step'),
      ]),
    );
  }
  if (s.step) lines.push(`step ${s.step.kind} #${s.step.seq} ${s.step.state}`);
  if (s.brief) lines.push(briefSummary(i.key, s.brief));
  return lines.join('\n');
}

// ---- needs-you ----

type SessionPrRow = Extract<NeedsYouRow, { kind: 'session-pr' }>;

/** `waiting_slot` with its place in the queue (v0.2 §3.2); other states as their name. */
function sessionState(st: SessionRowState, slot: SessionPrRow['slot']): string {
  if (st !== 'waiting_slot') return st;
  if (!slot) return 'waiting for a review slot';
  if (slot.max === 0) return 'waiting: no session lane number';
  return `waiting for a review slot (${slot.ahead} ahead, lane of ${slot.max})`;
}

function sessionStates(r: SessionPrRow): string {
  const states = r.states.map((st) => sessionState(st, r.slot));
  if (r.slot?.ahead === 0) states.push('review slot held');
  return states.length ? states.join(', ') : 'open';
}

/** One app's session lane: counts only (v0.2 §3.4). */
export function sessionLane(l: SessionLaneCount): string {
  return l.max === 0
    ? `Session lane ${field(l.app)}: no lane number, nothing is reviewed · ${l.waiting} waiting`
    : `Session lane ${field(l.app)}: ${l.held} of ${l.max} review slots held · ${l.waiting} waiting`;
}

export function needsYouRow(r: NeedsYouRow): string {
  switch (r.kind) {
    case 'brief':
      return join([
        `${r.key} brief v${r.version}`,
        `route ${r.route}`,
        plural(r.acceptanceCount, 'criterion', 'criteria'),
        plural(r.questionCount, 'question'),
        title(r.title),
        r.acceptable ? acceptCommand(r.key) : 'needs v0.3',
      ]);
    case 'run-pr':
      return join([
        `${r.key} pull request`,
        `tier ${r.tier}`,
        `run ${r.state}${r.waitKind ? ` (${r.waitKind})` : ''}`,
        title(r.title),
        prLink(r.prUrl, r.prNumber),
      ]);
    case 'failed-run':
      return join([
        `${r.key} failed`,
        `reason ${r.reason}`,
        title(r.title),
        r.prNumber !== null ? prLink(r.prUrl, r.prNumber) : link(r.branchUrl, 'branch'),
      ]);
    case 'failed-triage':
      return join([`${r.key} triage failed`, `reason ${r.reason}`, field(r.app)]);
    case 'session-pr':
      return join([
        `Session PR${r.key ? ` ${r.key}` : ''} ${field(r.app)}`,
        sessionStates(r),
        r.reviewBrief ? `review brief ${r.reviewBrief.verdict}` : '',
        r.sharedFiles.length ? `shares ${plural(r.sharedFiles.length, 'file')} with other PRs` : '',
        title(r.title),
        prLink(r.prUrl, r.prNumber),
        r.reviewBrief ? link(r.reviewBrief.url, 'brief') : '',
      ]);
    case 'session-branch':
      return join([
        `Session branch${r.key ? ` ${r.key}` : ''} ${field(r.app)}`,
        'no pull request',
        link(r.branchUrl, maskLine(r.branch, NAME_MAX)),
      ]);
    // V3-0 placeholder (wave A; V3-8 owns it): the key, the count and the command, never the
    // question text (plan-v0.3 §3.7).
    case 'question':
      return join([`${r.key} questions`, `${plural(r.count, 'question')} parked`, `factory answer ${r.key}`]);
    // The reviewer's row (v0.2 §3.4): shown on `needs-you`, never posted by the notifier.
    case 'session-review':
      return join([
        `Session review ${r.key} ${field(r.app)}`,
        `review brief ${r.reviewBrief.verdict}`,
        title(r.title),
        prLink(r.prUrl, r.prNumber),
        link(r.reviewBrief.url, 'brief'),
      ]);
  }
}

export function needsYou(n: NeedsYou): string {
  const lines: string[] = [];
  lines.push(n.rows.length ? `Needs you (${n.rows.length}):` : 'Nothing needs you.');
  for (const r of n.rows) lines.push(`• ${needsYouRow(r)}`);
  const shown = n.rows.filter((r) => r.kind === 'brief').length;
  if (n.briefsTotal > shown)
    lines.push(`${n.briefsTotal - shown} more brief(s) waiting; \`factory needs-you\` lists them.`);
  for (const l of n.sessionLane ?? []) lines.push(sessionLane(l));
  if (n.forgeUnavailable) lines.push('Session rows are missing: GitHub did not answer.');
  return lines.join('\n');
}

// ---- notifications ----

export function connected(serviceAnswered: boolean): string {
  return serviceAnswered
    ? 'Factory door connected. I will post changes here. Type `help` for commands.'
    : 'Factory door connected, but the factory service is not answering yet.';
}

export function serviceUnreachable(): string {
  return 'The factory service stopped answering. I will post again when it is back.';
}

export function serviceBack(): string {
  return 'The factory service is answering again.';
}

/** The accept hand-over (security 5, decision 24) for a new brief row. */
export function briefReady(r: Extract<NeedsYouRow, { kind: 'brief' }>): string {
  const head = join([
    `${r.key} brief ready`,
    title(r.title),
    `route ${r.route}`,
    plural(r.acceptanceCount, 'acceptance criterion', 'acceptance criteria'),
    plural(r.questionCount, 'question'),
  ]);
  const tail = r.acceptable
    ? `Read the whole brief and accept it on the CLI: ${acceptCommand(r.key)}`
    : 'This route needs v0.3 and cannot be accepted yet.';
  return `${head}\n${tail}`;
}

/**
 * Row kinds the notifier posts. `session-review` is pull, not push (v0.2 §3.4): it is never
 * posted, so it has no added or cleared template.
 */
export type NotifiedRow = Exclude<NeedsYouRow, { kind: 'session-review' }>;

export function rowAdded(r: NotifiedRow): string {
  return r.kind === 'brief' ? briefReady(r) : `Needs you: ${needsYouRow(r)}`;
}

export function rowCleared(r: NotifiedRow): string {
  switch (r.kind) {
    case 'brief':
      return `Cleared: ${r.key} brief v${r.version}.`;
    case 'run-pr':
      return `Cleared: ${r.key} PR #${r.prNumber} (tier ${r.tier}).`;
    case 'failed-run':
      return `Cleared: ${r.key} failed run.`;
    case 'failed-triage':
      return `Cleared: ${r.key} failed triage.`;
    case 'session-pr':
      return `Cleared: session PR #${r.prNumber} on ${field(r.app)}.`;
    case 'session-branch':
      return `Cleared: session branch on ${field(r.app)}.`;
    // V3-0 placeholder (wave A; V3-8 owns it).
    case 'question':
      return `Cleared: ${r.key} questions.`;
  }
}

export interface ItemSnapshot {
  key: string;
  state: OpenItemRow['state'];
  runState: OpenItemRow['runState'];
  waitKind: OpenItemRow['waitKind'];
  reason: OpenItemRow['reason'];
  tier: OpenItemRow['tier'];
  prNumber: number | null;
  prUrl: string | null;
}

export function stateChanged(i: ItemSnapshot): string {
  return join([
    `${i.key} → ${i.state}`,
    i.runState ? `run ${i.runState}${i.waitKind ? ` (${i.waitKind})` : ''}` : '',
    i.reason ? `reason ${i.reason}` : '',
    i.tier ? `tier ${i.tier}` : '',
    prLink(i.prUrl, i.prNumber),
  ]);
}

export function noLongerOpen(key: string): string {
  return `${key} is no longer open.`;
}
