// Fixed templates over fixed fields (plan §10 "What may be posted"): key, state, step kind,
// reason code, tier, counts, elapsed time, the capped title, links to the pull request or branch.
// Never code, diffs, brief intent or criteria, review or report text, log lines, harness output
// or a token. v0.3 (§3.7): never question or answer text either: a question notice is the key,
// a count and the command. v0.5 (inv-41): never raised text either. An agent-raised item is its
// key, app, the agent's name, its evidence label and counts; its title (triage wrote it from the
// raised text) is never posted, and a private raise is only ever a count. v0.6 (V6-10): never a
// denied host either (a destination a hostile run chose): denied egress is only ever a count, and
// the sandbox block of `config` posts its hosts as counts too. v0.7 (V7-8): never a key, a fragment
// of one or a secret's name: spend is route and mode codes, dollars and counts; price rows are a
// count (their model IDs stay on the CLI); notices are fixed text. V1 plan, item 8: the service's
// fixed sentence for a request and its percentage. Every variable string is masked,
// capped and escaped for Slack here, and the whole post is masked again in `post` (door.ts).
import {
  type AcceptHandover,
  AcceptHandoverSchema,
  type ActionOutput,
  type AskReply,
  type AutoMergeBlocker,
  acceptPageLink,
  alertsDigestLine,
  acceptCommand as apiAcceptCommand,
  type BriefView,
  BUDGET_QUEUE_DAYS,
  type ConfigView,
  type Containment,
  type DeliveredIsolation,
  DIGEST_FOOTER,
  type DigestView,
  type EGRESS_ORDER,
  type EvidenceState,
  type ExportHealth,
  HEARTBEAT_NUMBERS,
  type HeartbeatRow,
  type ItemOrigin,
  KEY_BLOCK_DAYS,
  localModeLine,
  MAX_ATTEMPTS,
  maskLine,
  NEEDS_YOU_RAISED_MAX,
  type NeedsYouRow,
  NO_ACCEPTED_BRIEF_RULE,
  type OpenItemRow,
  PERSON_CLOSE_REASONS,
  PLAIN_TEXT_MAX,
  type PlainWho,
  type RunReason,
  SESSION_HEAD_REFUSAL_RULES,
  type SessionLaneCount,
  type SessionRowState,
  STEP_LIMITS,
  type StepInput,
  securityDigestLine,
  type V05ActionErrorRule,
} from '@asf/api';
import { budgetConfig, budgetDigest, spendShort, spendText } from './budget.js';
import type { HelpProblem } from './commands.js';
import { killedApp, launchDigest, replayView, slackHeartbeats } from './launch.js';
import { escapeSlack, field, link, NAME_MAX } from './slack-text.js';

export type FactoryStatus = Extract<ActionOutput<'status'>, { kind: 'factory' }>;
export type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;
export type NeedsYou = ActionOutput<'needsYou'>;
export type KillResult = ActionOutput<'kill'>;
export type BriefRow = Extract<NeedsYouRow, { kind: 'brief' }>;
export type QuestionRow = Extract<NeedsYouRow, { kind: 'question' }>;
export type RaisedRow = Extract<NeedsYouRow, { kind: 'raised' }>;

export const TITLE_MAX = 80;

export { escapeSlack, field, link };

export function title(text: string | null): string {
  return text === null ? '(untitled)' : `“${field(text, TITLE_MAX)}”`;
}

/** v0.5 (inv-41): an agent-raised item's title is never posted; the CLI shows it, by choice. */
export const AGENT_TITLE = '(agent-raised: read it on the CLI)';

/** The title of an item: never an agent-raised item's (its brief title was written from raised text). */
function itemTitle(i: { title: string | null; origin?: ItemOrigin | undefined }): string {
  return i.origin === 'agent' ? AGENT_TITLE : title(i.title);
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

/** A command for the owner's terminal or this DM, in Slack code style. */
function code(command: string): string {
  return `\`${command}\``;
}

export function acceptCommand(key: string): string {
  return code(apiAcceptCommand(key));
}

/** The day of a timestamp (`YYYY-MM-DD`), or '' when it does not parse. */
function day(ts: string): string {
  const t = Date.parse(ts);
  return Number.isNaN(t) ? '' : new Date(t).toISOString().slice(0, 10);
}

function controlPrLink(pr: { number: number; url: string } | undefined): string {
  return pr ? link(pr.url, `control PR #${pr.number}`) : '';
}

// ---- replies to commands ----

export const HELP =
  'Commands: `request [--app <name>] <text>` · `status [key]` · `needs-you` · `whoami` · `history` · `digest [YYYY-Www]` · `brief <key>` · `answer <key> <n> "<text>" <n> --recommended` · `retry <key>` · `close <key> wrong|not-worth-it|duplicate|later` · `onboard <repo URL> --name <app>` · `config [--refresh]` · `replay --runner <name>` · `pause` · `resume` · `kill <key>` · `kill --app <name>` · `kill --all`. Accept stays on the CLI: `factory accept <key>`.';

const HELP_PROBLEM: Record<HelpProblem, string> = {
  unknown: 'Not a command.',
  'bad-key': 'That needs one item key, like ASF-12.',
  'empty-request': 'A request needs text: `request <text>`.',
  'request-too-long': 'That request is too long.',
  'bad-app': 'That needs an app name: `--app <name>`, or `--name <app>` for onboard.',
  'bad-arguments': 'That command does not take those arguments.',
  'bad-answers': `Answers are \`<n> "<text>"\` or \`<n> --recommended\`, each question once (1 to ${STEP_LIMITS.questionsMax}).`,
  'answer-too-long': `An answer is at most ${STEP_LIMITS.answer} characters.`,
  'bad-repo': 'That needs one repo URL: `https://github.com/<owner>/<repo>`.',
  'bad-reason': `Close needs one reason: \`close <key> <reason>\`, the reason one of ${PERSON_CLOSE_REASONS.join(', ')}.`,
};

export function help(problem: HelpProblem | null): string {
  return problem ? `${HELP_PROBLEM[problem]} ${HELP}` : HELP;
}

// ---- Inbox reads ----

/** How many finished requests `history` posts (the CLI pages through the rest). */
export const HISTORY_POST_MAX = 10;

export function whoami(w: ActionOutput<'whoami'>): string {
  return join([
    w.login === null ? 'Nobody signed in' : `${field(w.login)}${w.owner ? ' (the owner)' : ''}`,
    `level ${w.level ?? 'not read'}`,
    // `canDecide` is the owner's decision actions (CLI and console); answering your own item works here.
    `accept, adjust, cancel here: ${w.canDecide ? 'yes' : 'no'}`,
    `run control here: ${w.canAct ? 'yes' : 'no'}`,
    `decision doors: ${w.decisionDoors.join(', ')}`,
  ]);
}

export function history(h: ActionOutput<'history'>): string {
  if (h.items.length === 0) return 'Nothing finished yet.';
  const rows = h.items.map((r) =>
    join([
      `${r.key} ${r.state}${r.reason ? ` (${r.reason})` : ''}`,
      field(r.app),
      r.title ? title(r.title) : '',
      r.at,
      r.prUrl ? link(r.prUrl, 'pull request') : '',
    ]),
  );
  return [...rows, ...(h.next ? [`More on the CLI: ${code('factory history')}`] : [])].join('\n');
}

export function cliOnly(name: string): string {
  return `\`${name}\` runs on your own machine, not in Slack; use the CLI: \`factory ${name}\`.`;
}

// ---- the accept hand-over (plan-v0.3 §3.8; security 5, decision 24) ----

/**
 * The hand-over from a brief row: the fields the MCP `accept` tool returns (key, masked title
 * ≤ 80, route, the two counts, the CLI command). Null when the row makes no valid hand-over.
 */
export function handOverOf(r: BriefRow, acceptOrigin: string | null = null): AcceptHandover | null {
  const h = AcceptHandoverSchema.safeParse({
    key: r.key,
    title: maskLine(r.title, TITLE_MAX),
    route: r.route,
    criteria: r.acceptanceCount,
    questions: r.questionCount,
    command: apiAcceptCommand(r.key),
    // v1.x ACC: the page's link, while `slack.yaml` names the page (`acceptUrl`).
    ...(acceptOrigin ? { url: acceptPageLink(acceptOrigin, r.key) } : {}),
  });
  return h.success ? h.data : null;
}

/** A hand-over post: the summary line, then where and how to accept. */
export function handOver(h: AcceptHandover, head = `${h.key} brief`): string {
  const summary = join([
    head,
    title(h.title),
    `route ${h.route}`,
    plural(h.criteria, 'acceptance criterion', 'acceptance criteria'),
    plural(h.questions, 'question'),
  ]);
  // v1.x ACC: the page first (a person with no CLI), the terminal still works.
  if (h.url)
    return `${summary}\nRead the whole brief and accept it on the page: ${h.url} (or on the CLI: ${code(h.command)})`;
  return `${summary}\nRead the whole brief and accept it on the CLI: ${code(h.command)}`;
}

/**
 * `accept` typed in Slack: nothing is called. With the brief row the notifier last read, the full
 * hand-over; without it, the command (the summary is one `status <key>` away).
 */
export function acceptHandOver(key: string | null, h: AcceptHandover | null = null): string {
  const head = 'Slack cannot accept a brief.';
  if (key === null) return `${head} Read the whole brief and accept it on the CLI: \`factory accept <key>\``;
  if (h !== null && h.key === key) return `${head}\n${handOver(h)}`;
  return `${head} Read the whole brief and accept it on the CLI: ${acceptCommand(key)}`;
}

/** v1.x ASK: the service does not serve `ask`. */
export function askOff(): string {
  return 'ask is not enabled on this factory.';
}

/** v1.x ASK: the checked quotes (masked by the service), each with where it was read; or not found. */
export function askReply(r: AskReply): string {
  if (r.notFound || r.claims.length === 0) return "I don't know: the context files you can read do not answer that.";
  return r.claims
    .map((c, i) => {
      const age = [
        c.behind > 0 ? `${c.behind} ${c.behind === 1 ? 'change' : 'changes'} in the repo since this was written` : '',
        c.overdue ? 'past its review date' : '',
      ]
        .filter((s) => s !== '')
        .join('; ');
      return `${i + 1}. ${escapeSlack(maskLine(c.quote, 1000))}\n    Source: ${code(`${c.scope}/${c.path}`)} at ${c.commit.slice(0, 12)}${age ? ` (${age})` : ''}`;
    })
    .join('\n');
}

/** v0.8 (3.2): with a tracker wired, the item's link (never a title). */
export function requestCreated(key: string, url?: string): string {
  const tracker = url === undefined ? '' : link(url, `${key} in the tracker`);
  return `${key} created; triage started. I will post the brief summary here when it is ready.${tracker ? ` ${tracker}` : ''}`;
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

export type KillTarget = { key: string } | { app: string } | { all: true };

export function killed(r: KillResult, target: KillTarget): string {
  if ('app' in target) return killedApp(r, target.app);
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

/** What to do next after a refusal with a known rule (fixed text; the CLI prints the same advice). */
const REFUSAL_HINTS: Readonly<Record<string, string>> = {
  [SESSION_HEAD_REFUSAL_RULES['forbidden-path']]:
    'Your session pull request touches a forbidden path; nothing was started.',
  [SESSION_HEAD_REFUSAL_RULES['hidden-text']]: 'Your session pull request holds hidden text; nothing was started.',
  [SESSION_HEAD_REFUSAL_RULES.unreadable]:
    'Your session pull request could not be read; nothing was started: try again.',
  [NO_ACCEPTED_BRIEF_RULE]: 'This item has no accepted brief and earlier run to hand over: request it again.',
  'not-waiting': 'No run of this item is waiting for answers.',
  'answers-incomplete': 'Answer every open question exactly once (`factory status <key>` lists them).',
  'not-requester': 'Only the person who asked can answer.',
  'repo-not-installed': 'Install the GitHub App on that repo (in your account) first.',
  'not-enabled': 'ask is not enabled on this factory.',
  'factory-busy': 'The factory is busy; ask again in a few minutes.',
  'factory-paused': 'The factory is paused; ask again when it runs.',
  'app-exists': 'That app name is taken; choose another `--name`.',
  ...({
    'not-agent-raised': 'Only an agent-raised item can be closed; to stop your own item, `kill <key>`.',
    'already-decided': 'That item is already accepted, closed or expired.',
  } satisfies Record<V05ActionErrorRule, string>),
};

export function refused(code: string, rule: string | undefined): string {
  const line = `Refused (${field(code, 32)}${rule ? `: ${field(rule, 64)}` : ''}).`;
  const hint = rule !== undefined && Object.hasOwn(REFUSAL_HINTS, rule) ? REFUSAL_HINTS[rule] : undefined;
  return hint ? `${line} ${hint}` : line;
}

export function retried(r: ActionOutput<'retry'>): string {
  // GH-118: a failed triage runs again from the stored request text.
  if (r.state === 'created') return `${r.key}: triage runs again from the stored request.`;
  return `${r.key}: a new run is queued from the same accepted brief.`;
}

/** v0.5 3.3: the item is closed; its (never shown) dedupe key stays blocked for the reason's window. */
export function closed(r: ActionOutput<'close'>): string {
  return `${r.key}: closed (${r.reason}). The agent cannot raise the same finding again for ${KEY_BLOCK_DAYS[r.reason]} days.`;
}

/** v0.8 3.6: the replay's worst case first, then the set and the table; keys and counts only. */
export function replayed(r: ActionOutput<'replay'>): string {
  return replayView(r);
}

/** Never the answers themselves: how many were sent. */
export function answered(r: ActionOutput<'answer'>, count: number): string {
  return `${r.key}: ${plural(count, 'answer')} sent; the run is queued again on its branch.`;
}

export function onboardCreated(r: ActionOutput<'onboard'>, name: string): string {
  return `${r.key}: onboarding estimate for ${field(name)} is ready. Read it and accept it on the CLI: ${acceptCommand(r.key)}`;
}

/** `brief <key>`: the accepted brief's summary fields and the CLI command, never intent or criteria. */
export function briefAccepted(key: string, input: StepInput): string {
  if (input.kind !== 'session') return noAcceptedBrief(key);
  const b = input.brief;
  return join([
    `${key} accepted brief`,
    title(b.title),
    field(input.app),
    plural(b.acceptance.length, 'acceptance criterion', 'acceptance criteria'),
    `read it on the CLI: ${code(`factory brief ${key}`)}`,
  ]);
}

export function noAcceptedBrief(key: string): string {
  return `${key} has no accepted brief. \`status ${key}\` shows its draft.`;
}

/** `config`: the applied version, apps, pack and limits. Problems as a count (their text is the repo's). */
export function config(c: ConfigView, now: Date = new Date()): string {
  const short = (sha: string | null) => (sha === null ? 'none' : sha.slice(0, 12));
  const lines = [
    join([
      `Config ${field(`${c.controlRepo.owner}/${c.controlRepo.name}`)}`,
      `applied ${short(c.appliedCommit)}`,
      c.lastFailedCommit ? `last failed ${short(c.lastFailedCommit)} (${plural(c.problems.length, 'problem')})` : '',
    ]),
    join([
      c.paused ? 'paused' : 'running',
      `daily runs ${c.dailyRunCap}`,
      c.lanes ? `development lane ${c.lanes.development.maxOpenPRs}` : '',
      c.lanes?.attended ? `session review slots ${c.lanes.attended.maxOpenPRs}` : '',
      c.runner ? `harness ${field(c.runner.harnessVersion, 32)} · model ${field(c.runner.modelTier, 32)}` : '',
    ]),
  ];
  if (c.pack !== undefined) {
    lines.push(
      c.pack === null
        ? 'Pack: no valid lock applied; every run fails start check lock.'
        : `Pack ${field(c.pack.ref, 120)} · ${c.pack.commit.slice(0, 12)}`,
    );
  }
  const sandbox = sandboxConfig(c.sandbox);
  if (sandbox) lines.push(sandbox);
  // v0.7: route, mode, the month, the provider limit and tier, the price rows as a count.
  const budget = budgetConfig(c.budget, now);
  if (budget) lines.push(budget);
  lines.push(c.apps.length ? `Apps (${c.apps.length}):` : 'No app is configured yet.');
  for (const a of c.apps) {
    lines.push(
      `• ${join([
        link(a.url, maskLine(a.name, NAME_MAX)) || field(a.name),
        a.triggers ? `triggers ${a.triggers.length ? a.triggers.map((x) => field(x, 32)).join(', ') : 'none'}` : '',
      ])}`,
    );
  }
  lines.push(`Details on the CLI: ${code('factory config')}`);
  return lines.join('\n');
}

/**
 * v0.6 §5: the `config` sandbox block as fixed fields: the adapter, codes, and the lane's allowed
 * hosts and the mirrors as counts (their names stay on the CLI). '' from a service before v0.6.
 */
export function sandboxConfig(s: ConfigView['sandbox']): string {
  if (s === undefined) return '';
  if (s === null) return 'Sandbox: none configured; no run starts (isolation-unavailable).';
  const readOnly = s.mirrors.filter((m) => m.readOnly).length;
  return join([
    `Sandbox ${field(s.adapter, 40)}`,
    `delivers ${s.delivers.isolation}, egress ${s.delivers.egress}`,
    `containment ${s.containment}`,
    s.lane
      ? `lane ${s.lane.isolation}, egress ${s.lane.egress}, ${plural(s.lane.allowHosts.length, 'allowed host')}`
      : 'no lane sandbox applied',
    `${plural(s.mirrors.length, 'mirror')}${s.mirrors.length ? ` (${readOnly} read-only)` : ''}`,
    `injection ${s.injection}`,
  ]);
}

export function serviceDown(): string {
  return 'The factory service did not answer. Is it up (`factory up`)?';
}

// ---- status ----

function checkLine(name: string, c: { status: string; rule?: string | undefined }): string {
  return `${name} ${c.status}${c.rule ? ` (${field(c.rule, 64)})` : ''}`;
}

/** v0.5 3.2: an agent item's evidence label; null is a check that has not run yet. */
function evidenceText(e: EvidenceState | null | undefined): string {
  return `evidence ${e === null || e === undefined ? 'not checked yet' : e}`;
}

/** v0.5: an agent item's origin, label and occurrences ('' for a person's item or an older service). */
function originText(i: {
  origin?: ItemOrigin | undefined;
  evidence?: EvidenceState | null | undefined;
  occurrences?: number | undefined;
}): string {
  if (i.origin !== 'agent') return '';
  return join(['agent-raised', evidenceText(i.evidence), plural(i.occurrences ?? 1, 'occurrence')]);
}

/**
 * v0.5 3.6: the run's auto-merge report; '' before the tier was chosen or from an older service.
 * Report only (inv-43): the change still merges on the owner's approval.
 */
export function autoMergeText(
  would: boolean | null | undefined,
  blockers: readonly AutoMergeBlocker[] | null | undefined,
): string {
  if (would === null || would === undefined) return '';
  if (would) return 'would auto-merge: yes (report only; merges on your approval)';
  return `would auto-merge: no (${blockers?.length ? blockers.join(', ') : 'blockers not reported'})`;
}

/** v0.6: the four sandbox fields of a `status` row or run; each absent from an older service. */
export interface SandboxFields {
  isolation?: DeliveredIsolation | null | undefined;
  egress?: (typeof EGRESS_ORDER)[number] | null | undefined;
  containment?: Containment | null | undefined;
  deniedEgress?: number | null | undefined;
}

/**
 * v0.6 §1: `isolation vm · egress package-mirrors · containment candidate-a · denied egress 3`.
 * Codes and a count only: never a denied host. '' when no field is set (an older service, or a run
 * before v0.6).
 */
export function sandboxText(f: SandboxFields): string {
  const set = (v: unknown) => v !== null && v !== undefined;
  if (!set(f.isolation) && !set(f.egress) && !set(f.containment) && !set(f.deniedEgress)) return '';
  return join([
    set(f.isolation) ? `isolation ${f.isolation}` : 'isolation not delivered yet',
    set(f.egress) ? `egress ${f.egress}` : '',
    set(f.containment) ? `containment ${f.containment}` : '',
    `denied egress ${f.deniedEgress ?? 0}`,
  ]);
}

/**
 * v0.6 §3.5, §3.6 (call 9): what the two new fail reasons mean, fixed text. They reach the owner
 * through the state-change notice until v0.8's health pages.
 */
const REASON_NOTES: Partial<Record<RunReason, string>> = {
  'isolation-unavailable': 'no microVM isolation on this host; nothing started',
  'proxy-lost': "the run's egress proxy stopped and the restarts ran out",
  // v0.7 (3.3, 3.6): cancelled from the budget queue; a route the model map no longer selects.
  // Decision 59: only the provider's own spend-limit answer holds a run in that queue now.
  budget: `waited ${BUDGET_QUEUE_DAYS} days in the budget queue (the provider refused for its spend limit); raise the limit in the provider console, then retry`,
  'route-changed': 'the model route changed before it started; nothing ran',
};

/** `reason <code>`, with the fixed note of a v0.6 reason; '' for null. */
function reasonText(r: RunReason | null): string {
  if (r === null) return '';
  const note = REASON_NOTES[r];
  return `reason ${r}${note ? ` (${note})` : ''}`;
}

/** V1 plan, item 8: who acts next, in words; nobody once a request ended. */
const WHO_WORDS: Readonly<Record<PlainWho, string>> = {
  factory: 'the factory acts next',
  requester: 'the person who asked acts next',
  owner: 'the owner acts next',
  nobody: '',
};

/**
 * V1 plan, item 8: how far a request is, the service's sentence for it, who acts next and why work
 * went back, as the service sent them. '' without them: an older service.
 */
function plainText({ plain, progress }: Pick<OpenItemRow, 'plain' | 'progress'>): string {
  return join([
    progress ? `${progress.percent}%` : '',
    plain ? field(plain.text, PLAIN_TEXT_MAX) : '',
    plain ? WHO_WORDS[plain.who] : '',
    progress?.back ? field(progress.back, PLAIN_TEXT_MAX) : '',
  ]);
}

function itemLine(i: OpenItemRow): string {
  return join([
    `${i.key} ${i.state}`,
    plainText(i),
    i.runState ? `run ${i.runState}${i.waitKind ? ` (${i.waitKind})` : ''}` : '',
    i.reason ? `reason ${i.reason}` : '',
    i.tier ? `tier ${i.tier}` : '',
    i.origin === 'agent' ? `agent-raised, ${evidenceText(i.evidence)}` : '',
    i.wouldAutoMerge === true ? 'would auto-merge' : '',
    // v0.6: a run with denied requests shows the count (never a host).
    i.deniedEgress ? `denied egress ${i.deniedEgress}` : '',
    // v0.7: dollars against the run cap (usage mode) or calls against the call cap (count mode).
    spendShort(i),
    prLink(i.prUrl, i.prNumber),
    itemTitle(i),
  ]);
}

export function factoryStatus(s: FactoryStatus, now: Date): string {
  const h = s.health;
  const ci = h.ciCheck.map((c) => checkLine(`ci-check ${field(c.app)}`, c));
  const lines = [
    // Decision 80: local mode first, in capitals (absent in cloud mode and from an older service).
    ...(h.localMode ? [`*${localModeLine(h.localMode)}*`] : []),
    `Factory ${s.paused ? 'paused' : 'running'} · runs today ${s.dailyRuns.used}/${s.dailyRuns.cap}`,
    join([
      checkLine('postgres', h.postgres),
      checkLine('vm', h.vm),
      checkLine('harness', h.harnessPin),
      checkLine('config', h.config),
      ...ci,
      // v0.4 §1: export on|off and its backlog; absent from an older service.
      h.export ? exportStatus(h.export) : '',
    ]),
  ];
  if (s.liveStep) {
    const ms = now.getTime() - Date.parse(s.liveStep.startedAt);
    lines.push(`Live step: ${s.liveStep.key} ${s.liveStep.kind} · ${formatElapsed(ms)}`);
  }
  // Decisions 68 and 75: the switch and the review-optional repos; absent from an older service.
  if (s.autoMerge) lines.push(switchLine(s.autoMerge));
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
    b.status === 'draft'
      ? b.acceptable
        ? `accept on the CLI: ${acceptCommand(key)}`
        : 'this route cannot be accepted'
      : '',
  ]);
}

export function itemStatus(s: ItemStatus): string {
  const i = s.item;
  const lines = [`${i.key} ${itemTitle(i)}`];
  const plain = plainText(i);
  if (plain) lines.push(plain);
  lines.push(
    join([
      `state ${i.state}`,
      i.route ? `route ${i.route}` : '',
      reasonText(i.reason),
      i.tier ? `tier ${i.tier}` : '',
      // The run's report; the item's copy when the run object does not carry one.
      autoMergeText(s.run?.wouldAutoMerge ?? i.wouldAutoMerge, s.run?.autoMergeBlockers ?? i.autoMergeBlockers),
      i.parentKey ? `from ${i.parentKey}` : '',
      prLink(i.prUrl, i.prNumber),
    ]),
  );
  const origin = originText(i);
  if (origin) lines.push(origin);
  if (s.run) {
    const r = s.run;
    lines.push(
      join([
        `run ${r.state}${r.waitKind ? ` (${r.waitKind})` : ''}`,
        r.startFrom === 'session-head' ? 'from your session PR head' : '',
        r.reason ? `reason ${r.reason}` : '',
        `elapsed ${formatElapsed(r.elapsedMs)}`,
        plural(r.fixSteps, 'fix step'),
        r.attempts ? `restarted ${r.attempts} of ${MAX_ATTEMPTS}` : '',
        controlPrLink(r.controlPr),
      ]),
    );
    // The questions' count and the commands; their text is shown by the CLI and MCP only.
    if (r.questions?.length) lines.push(questionsLine(i.key, r.questions.length));
  }
  // v0.6 §1: the run's sandbox line; the item's copy when the run object does not carry it.
  const sandbox = sandboxText({
    isolation: s.run?.isolation ?? i.isolation,
    egress: s.run?.egress ?? i.egress,
    containment: s.run?.containment ?? i.containment,
    deniedEgress: s.run?.deniedEgress ?? i.deniedEgress,
  });
  if (sandbox) lines.push(sandbox);
  // v0.7 §1: route, meter mode, dollars or calls against the cap (the month: `config`).
  const spend = spendText(i);
  if (spend) lines.push(spend);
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

/**
 * Parked questions (plan-v0.3 §3.7): the key, the count and the commands. Never the question
 * text: the person reads it with `factory status <key>` and may answer here or on the CLI.
 */
function questionsLine(key: string, count: number, expiresAt: string | null = null): string {
  const expires = expiresAt === null ? '' : day(expiresAt);
  const example = [`answer ${key} 1 "<text>"`, count > 1 ? '2 --recommended' : '', count > 2 ? '…' : '']
    .filter((p) => p !== '')
    .join(' ');
  return join([
    `${plural(count, 'question')} parked`,
    expires ? `expires ${expires}` : '',
    `read them on the CLI: ${code(`factory status ${key}`)}`,
    `answer here: ${code(example)}`,
  ]);
}

function questionRow(r: QuestionRow): string {
  return `${r.key} ${questionsLine(r.key, r.count, r.expiresAt)}`;
}

/**
 * v0.5: an agent-raised item to decide. The key, app, the agent's name, the label and the count:
 * never a title, text or dedupe key (inv-41). The brief is read and accepted on the CLI.
 */
function raisedRow(r: RaisedRow): string {
  return join([
    `${r.key} raised by ${field(r.raisedBy)}`,
    field(r.app),
    'evidence checked',
    plural(r.occurrences, 'occurrence'),
    `read and accept on the CLI: ${acceptCommand(r.key)}`,
    `or close here: ${code(`close ${r.key} <reason>`)}`,
  ]);
}

/** V1 plan, item 4: the service's sentence (ready, or why it needs a decision); '' from an older service. */
function handOverText(r: Extract<NeedsYouRow, { kind: 'run-pr' | 'failed-run' }>): string {
  return r.handOver ? field(r.handOver.reason, PLAIN_TEXT_MAX) : '';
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
        r.acceptable ? acceptCommand(r.key) : 'cannot be accepted',
      ]);
    case 'run-pr':
      return join([
        `${r.key} pull request`,
        handOverText(r),
        // AU-12: a conflict with its base the service handed to a person; an older service has no sentence.
        r.needs === 'conflict' && !r.handOver ? 'needs you: conflict (merge the base branch and push)' : '',
        `tier ${r.tier}`,
        `run ${r.state}${r.waitKind ? ` (${r.waitKind})` : ''}`,
        title(r.title),
        prLink(r.prUrl, r.prNumber),
        controlPrLink(r.controlPr),
      ]);
    case 'failed-run':
      return join([
        `${r.key} failed`,
        handOverText(r),
        `reason ${r.reason}`,
        title(r.title),
        r.prNumber !== null ? prLink(r.prUrl, r.prNumber) : link(r.branchUrl, 'branch'),
        controlPrLink(r.controlPr),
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
    case 'question':
      return questionRow(r);
    case 'raised':
      return raisedRow(r);
    // GH-143: never the step's reason here (the service sends none to Slack); the way out is the CLI's kill.
    case 'blocked':
      return join([
        `${r.key} blocked`,
        `kind ${r.blocker.kind}`,
        // No title: a private or unaccepted agent item's (`status`'s rule).
        r.title === undefined ? AGENT_TITLE : title(r.title),
        `kill it on the CLI (${code(`factory kill ${r.key}`)}) or it expires ${r.expiresAt}`,
      ]);
    case 'level-wait':
      return join([
        `${r.key} waiting for a level`,
        `its person no longer holds ${r.levelNeeded}`,
        r.title === undefined ? AGENT_TITLE : title(r.title),
        `expires ${r.expiresAt}`,
      ]);
    // Context pull request split: a split run's notes that wait for a person.
    case 'context-pr':
      return join([
        r.state === 'lost' ? `${r.key} notes not held` : `${r.key} notes PR #${r.prNumber} waiting`,
        field(r.app),
        r.title === undefined ? AGENT_TITLE : title(r.title),
        r.state === 'lost' ? `since ${r.since}` : `open since ${r.since}: ${prLink(r.prUrl, r.prNumber)}`,
      ]);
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

/**
 * v0.5: agent-raised items that are no row: over the three, unverified, waiting for their check,
 * and private (whatever their evidence). Counts only; '' when there are none.
 */
export function raisedCounts(n: NeedsYou, shown: number): string {
  const more = (n.raisedTotal ?? 0) - shown;
  return join([
    more > 0 ? `${more} more agent-raised item(s) to decide` : '',
    n.raisedUnverified ? `${n.raisedUnverified} unverified` : '',
    n.raisedPending ? `${n.raisedPending} waiting for the evidence check` : '',
    n.raisedPrivate ? `${n.raisedPrivate} private` : '',
  ]);
}

/** Issue #65: brief rows in a Slack "Needs you" answer; the rest are counted ("N more brief(s)"). */
export const SLACK_BRIEF_ROWS = 3;

export function needsYou(n: NeedsYou): string {
  const lines: string[] = [];
  // At most NEEDS_YOU_RAISED_MAX raised rows, whatever the service sent (agent requests, "Routing" 2).
  // Issue #65: the service now sends every brief; this Slack answer still shows at most three (docs/03)
  // and counts the rest.
  let raised = 0;
  let briefs = 0;
  const rows = n.rows.filter(
    (r) =>
      (r.kind !== 'raised' || ++raised <= NEEDS_YOU_RAISED_MAX) && (r.kind !== 'brief' || ++briefs <= SLACK_BRIEF_ROWS),
  );
  lines.push(rows.length ? `Needs you (${rows.length}):` : 'Nothing needs you.');
  for (const r of rows) lines.push(`• ${needsYouRow(r)}`);
  const shown = rows.filter((r) => r.kind === 'brief').length;
  if (n.briefsTotal > shown)
    lines.push(`${n.briefsTotal - shown} more brief(s) waiting; \`factory needs-you\` lists them.`);
  const counts = raisedCounts(n, rows.filter((r) => r.kind === 'raised').length);
  if (counts) lines.push(`Agent-raised, not listed: ${counts}.`);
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

/**
 * A new brief row: the hand-over (§3.8). Also a changed-criteria version of a waiting run, an
 * onboarding estimate and each Program child (the service makes each a brief row).
 */
export function briefReady(r: BriefRow, acceptOrigin: string | null = null): string {
  const h = r.acceptable ? handOverOf(r, acceptOrigin) : null;
  if (h) return handOver(h, `${r.key} brief ready`);
  const head = join([
    `${r.key} brief ready`,
    title(r.title),
    `route ${r.route}`,
    plural(r.acceptanceCount, 'acceptance criterion', 'acceptance criteria'),
    plural(r.questionCount, 'question'),
  ]);
  return `${head}\n${r.acceptable ? `Read the whole brief and accept it on the CLI: ${acceptCommand(r.key)}` : 'This route cannot be accepted by this service.'}`;
}

/**
 * Row kinds the notifier posts. `session-review` is pull, not push (v0.2 §3.4): it is never
 * posted, so it has no added or cleared template.
 */
export type NotifiedRow = Exclude<NeedsYouRow, { kind: 'session-review' }>;

export function rowAdded(r: NotifiedRow, acceptOrigin: string | null = null): string {
  return r.kind === 'brief' ? briefReady(r, acceptOrigin) : `Needs you: ${needsYouRow(r)}`;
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
    case 'question':
      return `Cleared: ${r.key} questions (answered or expired).`;
    case 'raised':
      return `Cleared: ${r.key} raised item (accepted, closed or expired).`;
    case 'blocked':
      return `Cleared: ${r.key} blocked run (killed or expired).`;
    case 'level-wait':
      return `Cleared: ${r.key} level wait (the level is back, or it expired).`;
    case 'context-pr':
      return `Cleared: ${r.key} notes.`;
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
  plain?: OpenItemRow['plain'];
  progress?: OpenItemRow['progress'];
}

export function stateChanged(i: ItemSnapshot): string {
  return join([
    `${i.key} → ${i.state}`,
    i.runState ? `run ${i.runState}${i.waitKind ? ` (${i.waitKind})` : ''}` : '',
    reasonText(i.reason),
    i.tier ? `tier ${i.tier}` : '',
    prLink(i.prUrl, i.prNumber),
    plainText(i),
  ]);
}

export function noLongerOpen(key: string): string {
  return `${key} is no longer open.`;
}

// ---- the weekly digest (plan-v0.4 §3.2, invariants 31 and 36) ----
//
// Fixed fields only: the window, the heartbeat numbers with their counts and fixed notes, "Needs
// you" as key, app, kind and age (never a title), limit failures with their branch, refusals by
// check, `unverified` as a count, the export backlog and the footer; v0.6: denied egress as counts. Nothing per person: the view
// has no such field and these templates read none. Only the fields named here are read, so a
// field added to a view by mistake is never posted.

/** A number in its unit (`HEARTBEAT_NUMBERS[n].unit`). */
function heartbeatValue(r: HeartbeatRow, value: number): string {
  switch (HEARTBEAT_NUMBERS[r.n].unit) {
    case 'count':
      return String(Math.round(value));
    case 'hours':
      return `${Number(value.toFixed(1))} h`;
    case 'ratio':
      return `${Math.round(value * 100)}%`;
    case 'usd':
      return `$${value.toFixed(2)}`;
  }
}

/** One heartbeat number: its fixed label, value and count, and its fixed note. */
export function heartbeatLine(r: HeartbeatRow): string {
  const label = HEARTBEAT_NUMBERS[r.n].label;
  if (r.value === null && r.note === 'not measured') return `• ${r.n}. ${label}: not measured`;
  return `• ${r.n}. ${label}: ${join([
    r.value === null ? 'counts only' : heartbeatValue(r, r.value),
    plural(r.count, 'event'),
    r.note ?? '',
  ])}`;
}

function ageText(days: number): string {
  return days === 0 ? 'today' : plural(days, 'day');
}

function windowLine(w: DigestView['window'], head: string): string {
  const last = new Date(Date.parse(w.end) - 1).toISOString();
  return join([
    `${head} ${w.week}`,
    `${day(w.start)} to ${day(last)}`,
    w.early ? 'early weeks' : '',
    w.weeks === 4 ? 'heartbeat over 4 weeks (few events)' : '',
    w.countsOnly ? 'counts only' : '',
  ]);
}

/** The export backlog line, or '' when nothing waits. */
export function exportBacklog(e: ExportHealth): string {
  if (e.backlog === 0) return '';
  return join([
    `Export backlog: ${plural(e.backlog, 'row')}`,
    e.oldestAgeSeconds === null ? '' : `oldest ${formatElapsed(e.oldestAgeSeconds * 1000)}`,
    e.on ? 'export on' : 'export off',
  ]);
}

/** `status`'s export check: on or off, the rows not yet sent and the oldest one's age. */
export function exportStatus(e: ExportHealth): string {
  return join([
    `export ${e.on ? 'on' : 'off'}`,
    e.backlog ? `backlog ${e.backlog}` : '',
    e.backlog && e.oldestAgeSeconds !== null ? `oldest ${formatElapsed(e.oldestAgeSeconds * 1000)}` : '',
  ]);
}

/** v0.5: one agent's requests in the window. Counts only; a private raise is never listed. */
function raisedDigestLine(r: NonNullable<DigestView['raised']>[number]): string {
  const closed = PERSON_CLOSE_REASONS.filter((c) => r.closed[c] > 0).map((c) => `${c} ${r.closed[c]}`);
  return join([
    field(r.raisedBy),
    `raised ${r.raised}${r.private ? ` (${r.private} private)` : ''}`,
    `accepted ${r.accepted}`,
    `closed ${closed.length ? closed.join(', ') : '0'}`,
    `expired ${r.expired}`,
    `undecided ${r.undecided}`,
  ]);
}

/** v0.5 3.6: the auto-merge report block. Report only: nothing merged by it. */
function autoMergeDigest(a: NonNullable<DigestView['autoMerge']>): string[] {
  const lines = [
    join([
      `Would auto-merge (report only): ${a.would} of ${a.total}`,
      `later changed ${a.laterChanged}`,
      'every change merged on your approval',
    ]),
  ];
  if (a.byBlocker.length) lines.push(`Blockers: ${a.byBlocker.map((b) => `${b.blocker} ${b.count}`).join(' · ')}`);
  return lines;
}

/** Decisions 68 and 75: the switch and the review-optional repos, one line. */
function switchLine(v: NonNullable<FactoryStatus['autoMerge']>, extra = ''): string {
  const optional = v.apps.filter((a) => a.reviews === 'optional').map((a) => field(a.app));
  return join([
    `Auto-merge: ${v.mode === 'low-risk' ? 'low-risk (review-optional repos only)' : 'report-only'}`,
    `review-optional repos: ${optional.length ? optional.join(', ') : 'none'}`,
    extra,
  ]);
}

/** Decisions 68 and 75: the switch, the review-optional repos, then each `merge.auto` row. Codes only. */
function mergeAutoDigest(m: NonNullable<DigestView['mergeAuto']>): string[] {
  const merged = m.rows.filter((r) => r.merged).length;
  const lines = [switchLine(m.switch, `merge.auto ${m.rows.length + m.more} (${merged} merged)`)];
  for (const r of m.rows) {
    lines.push(`• ${field(r.key, 32)} ${field(r.app)} ${r.merged ? 'merged' : `refused ${r.refusals.join(', ')}`}`);
  }
  if (m.more) lines.push(`• ${m.more} more`);
  return lines;
}

/** v0.6: denied egress in the window: requests, of them internal, runs. Never a host. */
export function deniedDigest(d: NonNullable<DigestView['deniedEgress']>): string {
  if (d.total === 0) return 'Denied egress: none';
  return join([
    `Denied egress: ${plural(d.total, 'request')}`,
    `${d.internal} to an internal address`,
    `in ${plural(d.runs, 'run')}`,
  ]);
}

/** The digest of one week, as `digest [week]` answers it and the Monday post sends it. */
export function digest(v: DigestView, head = 'Digest'): string {
  const lines = [windowLine(v.window, head)];
  // Decision 80: local mode under the heading (absent in cloud mode and from an older service).
  if (v.localMode) lines.push(`*${localModeLine(v.localMode)}*`);
  // v0.8 (V8-13): the per-app blocks replace v0.4's one block when the service sends them.
  if (v.heartbeats) lines.push(...slackHeartbeats(v.heartbeats));
  else {
    lines.push(v.heartbeat.length ? 'Heartbeat:' : 'Heartbeat: no number this week.');
    for (const r of [...v.heartbeat].sort((a, b) => a.n - b.n)) lines.push(heartbeatLine(r));
  }

  const waiting = v.needsYou.length + v.needsYouMore;
  lines.push(waiting ? `Needs you (${waiting}):` : 'Nothing needs you.');
  for (const r of v.needsYou) {
    lines.push(`• ${join([r.key ?? '(no item)', field(r.app), r.kind, ageText(r.ageDays)])}`);
  }
  if (v.needsYouMore > 0) lines.push(`• ${v.needsYouMore} more: ${code('needs-you')} lists them`);

  if (v.limitFailures.length) {
    lines.push(`Failed at a limit (${v.limitFailures.length}):`);
    for (const f of v.limitFailures) {
      lines.push(
        `• ${join([f.key, field(f.app), f.branch === null ? 'no branch' : `branch ${field(f.branch, 120)}`])}`,
      );
    }
  }
  lines.push(
    v.refusals.length
      ? `Refusals: ${v.refusals.map((r) => `${field(r.check, 32)} ${r.count}`).join(' · ')}`
      : 'Refusals: none',
  );
  // v0.5: agent requests per agent and the auto-merge report; absent from an older service.
  if (v.raised?.length) {
    lines.push('Agent requests:');
    for (const r of v.raised) lines.push(`• ${raisedDigestLine(r)}`);
  }
  if (v.autoMerge) lines.push(...autoMergeDigest(v.autoMerge));
  // Decisions 68 and 75: the switch, the review-optional repos and every merge.auto row.
  if (v.mergeAuto) lines.push(...mergeAutoDigest(v.mergeAuto));
  // v0.6: denied egress in the window, counts only (absent from an older service).
  if (v.deniedEgress) lines.push(deniedDigest(v.deniedEgress));
  // v0.7: the month, the budget queue and the notices sent (absent before v0.7; null on `seat`).
  if (v.budget) lines.push(budgetDigest(v.budget));
  // v0.8: the no-owner line, the value note and host sessions (each absent from an older service).
  lines.push(...launchDigest(v));
  // v0.8 agentic defence: the watch's and the alerts' lines (absent while each is off).
  if (v.security) lines.push(securityDigestLine(v.security));
  if (v.alerts) lines.push(alertsDigestLine(v.alerts));
  lines.push(`unverified: ${v.unverified}`);
  const backlog = exportBacklog(v.export);
  if (backlog) lines.push(backlog);
  lines.push(DIGEST_FOOTER);
  return lines.join('\n');
}

/** The Monday post of the week that just ended (posted once, after `digest {claimPost}`). */
export function weeklyDigest(v: DigestView): string {
  return digest(v, 'Weekly digest');
}
