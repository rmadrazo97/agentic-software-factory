// AU-14 (plan-autonomy §3): the top-down views. Each command's summary is a one-line verdict
// (`<word> · <what>`) and at most six lines, built from what the command's own calls answered (the
// records `topdown.ts` keeps), never from a second rendering of its text. A summary that does not
// recognise its records answers null, and the command's full output is printed instead. Text a
// model wrote (titles, intents) is cleaned and folded to one line, as everywhere in the CLI.
import {
  type ActionOutput,
  type ApiClient,
  acceptCommand,
  type ExplainRow,
  formatSpecProblem,
  isNoChangeKind,
  localModeLine,
  NEEDS_YOU_RAISED_MAX,
  type NeedsYouRow,
  noChangeLine,
  type SessionInput,
} from '@asf/api';
import { answerDraftCommand, answerRunCommand, draftNext, draftQuestions } from './answer-command.js';
import { diffExplainRows, formatExplainValue } from './commands/explain.js';
import { type InstanceRow, listInstances } from './commands/instances.js';
import { acceptedLine, failureLine } from './commands/status.js';
import type { SpecExplain, SpecValidate } from './deps.js';
import type { ExitCode } from './errors.js';
import {
  appTrackerLabelLine,
  assumptionCount,
  formatElapsed,
  lastMerged,
  line,
  mergedWhat,
  REVIEW_KIT_MISSING_LINE,
  renderPlain,
  triageHasText,
} from './render.js';
import { DIGEST_AUDIENCES, type DigestAudience, renderDigestDepth } from './render-digest-depths.js';

/** Lines under the verdict, the pointer to the rest included. */
export const SUMMARY_MAX_LINES = 6;

/** One call the command's API client made, with what it answered (recorded by `topdown.ts`). */
export interface ApiCall {
  name: string;
  input: unknown;
  output: unknown;
}

export interface SummaryInput {
  command: string;
  /** The command's positional arguments that are single strings (a key, a path, a target). */
  positional: readonly string[];
  opts: Readonly<Record<string, unknown>>;
  code: ExitCode;
  calls: readonly ApiCall[];
  reports: readonly ReturnType<SpecValidate>[];
  explains: readonly ReturnType<SpecExplain>[];
  /** What the command printed, one entry per line. */
  lines: readonly string[];
  /** The unrecorded client, for a summary that reads one more view (the digest's depths). */
  client: ApiClient | null;
  now: Date;
  /** AU-11: the home folder, the instance this CLI talks to, and what each port probe answered. */
  homeDir: string;
  instance: string;
  probes: ReadonlyMap<number, boolean>;
}

/** The verdict and summary lines, or null: print the command's full output instead. */
export type Summary = (i: SummaryInput) => Promise<string[] | null>;

type FactoryStatus = Extract<ActionOutput<'status'>, { kind: 'factory' }>;
type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;
type OpenItem = FactoryStatus['items'][number];

// ---- shared shapes ----

/** AU-17: how many rule suggestions the command's `learnSuggestions` read returned (0: none, or not served). */
function suggestionCount(i: SummaryInput): number {
  const r = lastOutput(
    i,
    'learnSuggestions',
    (v): v is { suggestions: unknown[] } =>
      typeof v === 'object' && v !== null && Array.isArray((v as { suggestions?: unknown }).suggestions),
  );
  return r?.suggestions.length ?? 0;
}

/** AU-17: the summary line for rule suggestions (the policy lines themselves are in `--detail`). */
export function suggestionsLine(n: number, more: string): string {
  return `${n === 1 ? '1 rule suggestion' : `${n} rule suggestions`} (not applied): ${more}`;
}

export function verdict(word: string, what: string): string {
  return `${word} · ${what}`;
}

/** A free text cut to `max` characters on one line. */
export function short(text: string, max: number): string {
  const l = line(text);
  return l.length <= max ? l : `${l.slice(0, max - 1).trimEnd()}…`;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * The verdict, then at most `SUMMARY_MAX_LINES` lines. When `more` is given the last line points
 * to it (`--detail`), saying how many summary lines were left out.
 */
export function topDown(head: string, body: readonly string[], more: string | null): string[] {
  const room = more === null ? SUMMARY_MAX_LINES : SUMMARY_MAX_LINES - 1;
  if (body.length <= room) return [head, ...body, ...(more === null ? [] : [`more: ${more}`])];
  const cut = more === null ? room - 1 : room;
  const left = body.length - cut;
  return [head, ...body.slice(0, cut), `+${left} more: ${more ?? 'add --detail'}`];
}

function detailCommand(i: SummaryInput, extra = ''): string {
  const pos = i.positional.length > 0 ? ` ${i.positional.map(line).join(' ')}` : '';
  return `factory ${i.command}${pos}${extra} --detail`;
}

function lastOutput<T>(i: SummaryInput, name: string, ok: (v: unknown) => v is T): T | null {
  for (let n = i.calls.length - 1; n >= 0; n -= 1) {
    const c = i.calls[n];
    if (c && c.name === name && ok(c.output)) return c.output;
  }
  return null;
}

function isKind<K extends string>(kind: K) {
  return (v: unknown): v is { kind: K } =>
    typeof v === 'object' && v !== null && (v as { kind?: unknown }).kind === kind;
}

function itemLine(key: string, app: string, title: string | null, what: string): string {
  return `  ${key.padEnd(9)} ${short(app, 16)}  ${short(title ?? '(triage running)', 44)}  → ${what}`;
}

// ---- status ----

interface Need {
  what: string;
  next: string;
}

const needText = (n: Need): string => `${n.what}: ${n.next}`;

/** What an item waits for from a person, or null when it does not wait for anyone. */
export function needOf(i: {
  key: string;
  state: string;
  runState: string | null;
  waitKind: string | null;
  prUrl: string | null;
  plain?: OpenItem['plain'];
  questionCount?: number | undefined;
}): Need | null {
  // V1 plan, item 8: the service says the factory acts next (it still checks the change): nobody waits.
  if (i.plain?.who === 'factory') return null;
  if (i.state === 'triaged') {
    // An older service gives no number of questions; that there are some shows in who acts next.
    const asks = i.questionCount === undefined && i.plain?.who === 'requester';
    return asks
      ? { what: 'answer and accept', next: answerDraftCommand(i.key) }
      : draftNext(i.key, i.questionCount ?? 0);
  }
  if (i.runState !== 'waiting') return null;
  // The factory waits for the tests itself, unless it handed the change over meanwhile (a conflict).
  const handed = i.waitKind === 'ci' && i.plain?.who === 'owner';
  switch (handed ? 'review' : i.waitKind) {
    case 'answer':
      return { what: 'answer', next: answerRunCommand(i.key) };
    case 'accept':
      return { what: 'accept', next: acceptCommand(i.key) };
    case 'review':
      return { what: 'review', next: i.prUrl ? line(i.prUrl) : `factory status ${i.key}` };
    case 'level':
      return { what: 'a higher level', next: `factory status ${i.key}` };
    // GH-143: a step reported a blocker; the owner reads it in status, then kills or lets it expire.
    case 'blocked':
      return { what: 'a blocker cleared', next: `factory status ${i.key}` };
    default:
      return null;
  }
}

function healthNotes(s: FactoryStatus): { failing: string[]; unknown: string[] } {
  const h = s.health;
  const failing: string[] = [];
  const unknown: string[] = [];
  const add = (name: string, c: { status: string; rule?: string | undefined }) => {
    const text = `${name}${c.rule ? ` (${c.rule})` : ''}`;
    if (c.status === 'fail') failing.push(text);
    else if (c.status !== 'ok') unknown.push(text);
  };
  add('postgres', h.postgres);
  add('vm', h.vm);
  add('harness pin', h.harnessPin);
  add('config', h.config);
  for (const c of h.ciCheck) add(`ci check ${line(c.app)}`, c);
  if (!h.extraUsageOffConfirmedAt) failing.push('extra usage not confirmed off');
  return { failing, unknown };
}

const RUNNING_WORDS: Readonly<Record<string, string>> = {
  created: 'triage running',
  queued: 'queued',
  running: 'building',
  in_review: 'in review',
};

function runningWhat(i: OpenItem): string {
  const plain = renderPlain(i);
  if (plain) return plain;
  const what = RUNNING_WORDS[i.state] ?? i.state;
  return i.waitKind === 'ci' ? `${what}, CI running` : what;
}

export function summarizeFactoryStatus(s: FactoryStatus, more: string): string[] {
  const { failing, unknown } = healthNotes(s);
  const needs: { i: OpenItem; n: Need }[] = [];
  const failed: OpenItem[] = [];
  const running: OpenItem[] = [];
  for (const i of s.items) {
    const n = needOf(i);
    if (n) needs.push({ i, n });
    else if (i.state === 'failed') failed.push(i);
    else if (i.state !== 'cancelled' && i.state !== 'merged') running.push(i);
  }
  const parts: string[] = [];
  if (running.length > 0) parts.push(`${running.length} running`);
  if (needs.length > 0) {
    const first = needs
      .slice(0, 2)
      .map(({ i, n }) => `${i.key} ${n.what}`)
      .join(', ');
    parts.push(
      `${needs.length} need${needs.length === 1 ? 's' : ''} you (${first}${needs.length > 2 ? `, +${needs.length - 2}` : ''})`,
    );
  }
  if (failed.length > 0) parts.push(`${failed.length} failed`);
  // P-H1: a review agent that cannot run needs attention too (its own line says what to do).
  const kitMissing = s.reviewAgent?.kit === 'missing';
  // Issue #35: an app tracker whose label the App may not create: nobody can file work there.
  const labelsMissing = (s.appTrackers ?? []).filter((t) => t.state === 'missing');
  const word = failing.length > 0 || kitMissing || labelsMissing.length > 0 ? 'attention' : s.paused ? 'paused' : 'ok';
  const head = verdict(word, parts.length > 0 ? parts.join(', ') : 'no open items');

  const body: string[] = [];
  // P-H1: first, as the one thing to do; the review agent otherwise fails only in the log.
  if (kitMissing) body.push(`Review agent ${REVIEW_KIT_MISSING_LINE}`);
  for (const t of labelsMissing) body.push(`App tracker ${appTrackerLabelLine(t)}`);
  if (failing.length > 0) body.push(`fix: ${failing.join(', ')}`);
  if (unknown.length > 0) body.push(`not checked: ${unknown.join(', ')}`);
  const live = s.liveStep ? `live step ${s.liveStep.key} ${s.liveStep.kind}` : 'no live step';
  const paused = s.paused ? `paused${s.pauseReason ? ` (${short(s.pauseReason, 40)})` : ''}: factory resume · ` : '';
  body.push(`${paused}runs today ${s.dailyRuns.used}/${s.dailyRuns.cap} · ${live}`);
  for (const { i, n } of needs) {
    const plain = renderPlain(i);
    body.push(itemLine(i.key, i.app, i.title, `${plain ? `${plain} · ` : ''}${n.what}: ${n.next}`));
  }
  for (const i of failed) {
    const plain = renderPlain(i);
    const what = plain ? `${plain} · ` : `failed${i.reason ? ` (${i.reason})` : ''}: `;
    body.push(itemLine(i.key, i.app, i.title, `${what}factory retry ${i.key}`));
  }
  for (const i of running) body.push(itemLine(i.key, i.app, i.title, runningWhat(i)));
  // Only in the lines that are left, so it never hides a request that is still open.
  const merged = lastMerged(s).slice(0, Math.max(0, SUMMARY_MAX_LINES - 2 - body.length));
  if (merged.length > 0) body.push('Live');
  for (const i of merged) body.push(itemLine(i.key, i.app, i.title ?? '(no title)', mergedWhat(i)));
  // Decision 80: in local mode the mode line comes first, above the verdict (protections are off;
  // absent in cloud mode and from an older service).
  const lines = topDown(head, body, more);
  return s.health.localMode ? [`mode ${localModeLine(s.health.localMode)}`, ...lines] : lines;
}

const STATE_WORDS: Readonly<Record<string, string>> = {
  created: 'triage',
  triaged: 'triaged',
  queued: 'queued',
  running: 'running',
  in_review: 'in review',
  merged: 'merged',
  failed: 'failed',
  cancelled: 'cancelled',
};

export function summarizeItemStatus(s: ItemStatus, now: Date, more: string): string[] {
  const i = s.item;
  const r = s.run;
  const need =
    s.brief?.status === 'draft'
      ? draftNext(i.key, draftQuestions(s))
      : needOf({
          key: i.key,
          state: i.state,
          runState: r?.state ?? i.runState,
          waitKind: r?.waitKind ?? i.waitKind,
          prUrl: r?.prUrl ?? i.prUrl,
          plain: i.plain,
        });
  const reason = i.reason ?? r?.reason ?? null;
  const word = need
    ? 'needs you'
    : `${STATE_WORDS[i.state] ?? i.state}${i.state === 'failed' && reason ? ` (${reason})` : ''}`;
  const head = verdict(word, `${i.key} ${line(i.app)}: ${short(i.title ?? '(triage running)', 72)}`);

  const body: string[] = [];
  const plain = renderPlain(i);
  if (plain) body.push(plain);
  if (r) {
    const step = s.step
      ? ` · step ${s.step.kind} #${s.step.seq} ${s.step.state} ${formatElapsed((s.step.endedAt ? Date.parse(s.step.endedAt) : now.getTime()) - Date.parse(s.step.startedAt))}`
      : '';
    body.push(
      `run ${r.state}${r.waitKind ? ` (${r.waitKind})` : ''} · ${formatElapsed(r.elapsedMs)} · fix steps ${r.fixSteps}${step}`,
    );
    if (r.prUrl) body.push(`pr ${line(r.prUrl)}${r.tier ? ` (${r.tier})` : ''}`);
    // The sentence says it waits for answers; a line more could cut the next action off.
    if (r.questions?.length && !plain) body.push(`${plural(r.questions.length, 'question')} parked`);
  }
  // AU-1: an accept the service made for the owner is said in words.
  const accepted = acceptedLine(s.events);
  if (accepted) body.push(accepted);
  // GH-105: a run that made no change says why (or that the reason is missing) and its one next action.
  const noChange = i.state === 'failed' && isNoChangeKind(reason) ? failureLine(s) : undefined;
  if (need) body.push(`next: ${need.what}: ${need.next}`);
  else if (noChange) body.push(noChange);
  else if (i.state === 'failed') {
    // GH-136: a failed triage (no run, no brief) whose request text expired or is hidden gets no
    // retry hint; `retry` would refuse it.
    const failedTriage = !r && !s.brief;
    if (!failedTriage || !reason || triageHasText(reason)) body.push(`next: factory retry ${i.key}`);
  } else if (i.state !== 'merged' && i.state !== 'cancelled') body.push(`follow: factory status ${i.key} --watch`);
  const last = s.events.at(-1);
  if (last) body.push(`last: ${last.at} ${last.event} ${last.decision}${last.reason ? ` (${last.reason})` : ''}`);
  return topDown(head, body, `${more}${s.events.length ? ` (${plural(s.events.length, 'event')})` : ''}`);
}

const statusSummary: Summary = async (i) => {
  const key = i.positional[0];
  if (key) {
    const s = lastOutput(i, 'status', isKind('item')) as ItemStatus | null;
    return s && s.item.key === key ? summarizeItemStatus(s, i.now, detailCommand(i)) : null;
  }
  const s = lastOutput(i, 'status', isKind('factory')) as FactoryStatus | null;
  if (!s) return null;
  // AU-11: with more than one instance, `status` names this one on its first line; it stays first.
  const first = i.lines[0];
  const instance = first?.startsWith('instance ') ? [first.replace(/^instance +/, 'instance ')] : [];
  return [...instance, ...summarizeFactoryStatus(s, detailCommand(i))];
};

// ---- instances (AU-11) ----

function instanceState(r: InstanceRow, probes: ReadonlyMap<number, boolean>): string {
  if (r.problem) return 'broken';
  if (r.api === null) return 'no config';
  const up = probes.get(r.api);
  return up === undefined ? 'unknown' : up ? 'running' : 'stopped';
}

const instancesSummary: Summary = async (i) => {
  const rows = await listInstances(i.homeDir);
  if (rows.length === 0) {
    return [
      verdict('none', 'no factory instance on this machine'),
      'set up: scripts/poc-setup.sh (add --instance <name> for another)',
    ];
  }
  const states = rows.map((r) => ({ r, state: instanceState(r, i.probes) }));
  const running = states.filter((x) => x.state === 'running').length;
  const broken = states.filter((x) => x.state === 'broken').length;
  const head = verdict(
    broken > 0 ? 'attention' : 'ok',
    `${rows.length} instance${rows.length === 1 ? '' : 's'}, ${running} running${broken > 0 ? `, ${broken} broken` : ''} · this one: ${i.instance}`,
  );
  const width = Math.max(...rows.map((r) => r.name.length));
  const body = states.map(
    ({ r, state }) =>
      `${r.name === i.instance ? '*' : ' '} ${r.name.padEnd(width)}  ${state}${r.api === null ? '' : `  api ${r.api}`}${r.problem ? ` (${short(r.problem, 40)})` : ''}`,
  );
  return topDown(head, body, detailCommand(i));
};

// ---- needs-you ----

type NeedsYou = ActionOutput<'needsYou'>;

const NEED_LABELS: Readonly<Record<NeedsYouRow['kind'], [string, string]>> = {
  brief: ['brief to accept', 'briefs to accept'],
  question: ['question to answer', 'questions to answer'],
  raised: ['agent-raised item to decide', 'agent-raised items to decide'],
  'run-pr': ['pull request to review', 'pull requests to review'],
  'failed-run': ['failed run', 'failed runs'],
  'failed-triage': ['failed triage', 'failed triages'],
  'session-review': ['session review', 'session reviews'],
  'session-pr': ['session pull request', 'session pull requests'],
  'session-branch': ['branch without a pull request', 'branches without a pull request'],
  blocked: ['blocked run', 'blocked runs'],
  'level-wait': ['run waiting for a level', 'runs waiting for a level'],
  'context-pr': ['notes pull request waiting', 'notes pull requests waiting'],
};

/** V1 plan, item 4: the service's sentence (ready, or why it needs a decision); '' from an older service. */
function said(r: Extract<NeedsYouRow, { kind: 'run-pr' | 'failed-run' }>): string {
  return r.handOver ? `${line(r.handOver.reason)} · ` : '';
}

/** A failed run whose pull request was merged on the forge all the same. */
function merged(r: Extract<NeedsYouRow, { kind: 'failed-run' }>): string {
  return r.prMerged ? '(PR merged) ' : '';
}

function needsYouRowLine(r: NeedsYouRow): string {
  switch (r.kind) {
    case 'brief':
      return itemLine(
        r.key,
        r.app,
        r.title,
        r.acceptable ? needText(draftNext(r.key, r.questionCount)) : 'not acceptable here',
      );
    case 'question':
      return itemLine(r.key, r.app, r.title ?? `${plural(r.count, 'question')}`, `answer: ${answerRunCommand(r.key)}`);
    case 'blocked':
      return itemLine(
        r.key,
        r.app,
        r.title ?? 'blocked run',
        `blocked (${r.blocker.kind}): factory kill ${r.key}, or it expires`,
      );
    case 'level-wait':
      return itemLine(
        r.key,
        r.app,
        r.title ?? 'run waiting for a level',
        `waiting: its person no longer holds ${r.levelNeeded}`,
      );
    case 'raised':
      return itemLine(r.key, r.app, `raised by ${r.raisedBy}`, `decide: ${acceptCommand(r.key)} or factory close`);
    case 'run-pr':
      // AU-12: a conflict with the base was handed to the owner.
      return itemLine(
        r.key,
        r.app,
        r.title,
        said(r) +
          (r.needs === 'conflict' && !r.handOver
            ? `conflict: merge the base branch and push (${line(r.prUrl)})`
            : `review: ${line(r.prUrl)}`),
      );
    case 'failed-run':
      // GH-105: a no-change run says its reason (or that it is missing) and its one next action.
      // Its pull request was merged all the same: the row says so.
      if (r.noChange && isNoChangeKind(r.reason)) {
        return itemLine(
          r.key,
          r.app,
          r.title,
          `${merged(r)}${line(noChangeLine(r.reason, r.noChange.reason, r.noChange.next, r.key))}`,
        );
      }
      return itemLine(
        r.key,
        r.app,
        r.title,
        `${merged(r)}${said(r) || `failed (${r.reason}): `}factory retry ${r.key}`,
      );
    case 'failed-triage':
      return itemLine(r.key, r.app, null, `triage failed (${r.reason}): request again`);
    case 'session-review':
      return itemLine(r.key, r.app, r.title, `review: ${line(r.reviewBrief.url)}`);
    case 'session-pr':
      return itemLine(r.key ?? '-', r.app, r.title, line(r.prUrl));
    case 'session-branch':
      return itemLine(r.key ?? '-', r.app, `branch ${r.branch}`, `open a pull request: ${line(r.branchUrl)}`);
    // Context pull request split: a merged run's notes that wait for a person.
    case 'context-pr':
      return itemLine(
        r.key,
        r.app,
        r.title ?? 'notes',
        r.state === 'lost' ? 'notes not held: not remembered' : `merge the notes: ${line(r.prUrl ?? '')}`,
      );
  }
}

export function summarizeNeedsYou(n: NeedsYou, more: string, suggestions = 0): string[] {
  let raised = 0;
  const rows = n.rows.filter((r) => r.kind !== 'raised' || ++raised <= NEEDS_YOU_RAISED_MAX);
  const counts = new Map<NeedsYouRow['kind'], number>();
  for (const r of rows) counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1);
  // The capped kinds count their totals, not the rows shown.
  if (n.briefsTotal > (counts.get('brief') ?? 0)) counts.set('brief', n.briefsTotal);
  if ((n.raisedTotal ?? 0) > (counts.get('raised') ?? 0)) counts.set('raised', n.raisedTotal ?? 0);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const parts = [...counts].map(([k, c]) => `${c} ${(NEED_LABELS[k] ?? [k, k])[c === 1 ? 0 : 1]}`);
  const head = total === 0 ? verdict('ok', 'nothing needs you') : verdict('needs you', `${total}: ${parts.join(', ')}`);
  const body = rows.map(needsYouRowLine);
  if (n.forgeUnavailable) body.unshift('GitHub could not be read: session pull requests and branches are missing');
  if (n.budget?.length) body.push(`model spend: ${plural(n.budget.length, 'line')} (--detail)`);
  if (suggestions > 0) body.push(suggestionsLine(suggestions, more));
  return topDown(head, body, total === 0 && body.length === 0 ? null : more);
}

const needsYouSummary: Summary = async (i) => {
  const n = lastOutput(i, 'needsYou', (v): v is NeedsYou => typeof v === 'object' && v !== null && 'rows' in v);
  return n ? summarizeNeedsYou(n, detailCommand(i), suggestionCount(i)) : null;
};

// ---- config ----

type ConfigOut = ActionOutput<'config'>;

export function summarizeConfig(c: ConfigOut, more: string): string[] {
  const problems = c.problems.length;
  const noLock = c.pack === null;
  const word = problems > 0 || noLock ? 'attention' : c.paused ? 'paused' : 'ok';
  const apps = c.apps.map((a) => line(a.name));
  const what =
    problems > 0
      ? `${plural(problems, 'problem')} in .factory/${c.lastFailedCommit ? ` (last failed ${c.lastFailedCommit.slice(0, 12)})` : ''}`
      : `applied ${c.appliedCommit?.slice(0, 12) ?? 'none'}, ${plural(apps.length, 'app')}${apps.length ? ` (${apps.slice(0, 4).join(', ')}${apps.length > 4 ? ', …' : ''})` : ''}`;
  const body: string[] = [];
  for (const p of c.problems.slice(0, 3))
    body.push(`  ${line(p.file)}:${p.line ?? 0} ${p.rule} ${short(p.message, 60)}`);
  if (noLock) body.push('pack core: NO valid lock applied, so every run fails its start check');
  body.push(`control repo ${c.controlRepo.owner}/${c.controlRepo.name} · owner ${line(c.owner.login)}`);
  if (c.runner) {
    body.push(
      `runner ${c.runner.harnessType} ${line(c.runner.harnessVersion)}, ${line(c.runner.modelId ?? c.runner.modelTier)}, ${c.runner.maxTurns} turns, ${c.runner.timeoutMinutes} min`,
    );
  }
  body.push(
    `daily run cap ${c.dailyRunCap}${c.lanes ? ` · open PRs ${c.lanes.development.maxOpenPRs}` : ''} · ${c.paused ? 'paused' : 'running'}`,
  );
  return topDown(verdict(word, what), body, more);
}

const configSummary: Summary = async (i) => {
  const c = lastOutput(i, 'config', (v): v is ConfigOut => typeof v === 'object' && v !== null && 'apps' in v);
  return c ? summarizeConfig(c, detailCommand(i)) : null;
};

// ---- brief ----

function briefLines(body: {
  intent: string;
  acceptance: readonly string[];
  network?: { sources: readonly unknown[] } | undefined;
  assumptions?: readonly string[] | undefined;
}): string[] {
  const intent = body.intent.split('\n').find((l) => l.trim() !== '') ?? '';
  const n = body.network?.sources.length ?? 0;
  const out = [
    // GH-121 spec 2: the mark first, so a cut summary still shows it; `--detail` lists each URL and pin.
    ...(body.network ? [`needs a network read: ${plural(n, 'source')} (each URL and pin: --detail)`] : []),
    ...(body.assumptions ? [`it makes ${assumptionCount(body.assumptions.length)} (each: --detail)`] : []),
    `intent: ${short(intent, 90)}`,
    `${plural(body.acceptance.length, 'acceptance criterion', 'acceptance criteria')}:`,
  ];
  for (const [n, c] of body.acceptance.entries()) out.push(`  ${n + 1}. ${short(c, 88)}`);
  return out;
}

const briefSummary: Summary = async (i) => {
  const s = lastOutput(i, 'getStepInput', isKind('session')) as SessionInput | null;
  if (s) {
    const head = verdict('accepted', `${s.key} ${line(s.app)}: ${short(s.brief.title, 72)}`);
    return topDown(head, briefLines(s.brief), detailCommand(i));
  }
  // A draft brief (read with `status`), when `brief` shows one.
  const st = lastOutput(i, 'status', isKind('item')) as ItemStatus | null;
  if (st?.brief) {
    const b = st.brief;
    const head = verdict(
      b.status === 'draft' ? 'draft' : b.status,
      `${st.item.key} ${line(st.item.app)}: ${short(b.title, 72)}`,
    );
    const body = briefLines(b);
    if (b.status === 'draft') body.unshift(needText(draftNext(st.item.key, draftQuestions(st))));
    return topDown(head, body, detailCommand(i));
  }
  return null;
};

// ---- request ----

const requestSummary: Summary = async (i) => {
  const r = lastOutput(
    i,
    'request',
    (v): v is { key: string; url?: string | null } => typeof v === 'object' && v !== null && 'key' in v,
  );
  const call = i.calls.findLast((c) => c.name === 'request');
  const app = (call?.input as { app?: unknown } | undefined)?.app;
  if (!r || typeof app !== 'string') return null;
  const body: string[] = [];
  if (r.url) body.push(`tracker: ${line(r.url)}`);
  body.push(`next: factory status ${r.key} --watch (or wait for its brief: factory needs-you)`);
  return topDown(verdict('ok', `${r.key} created for ${line(app)}; triage is running`), body, null);
};

// ---- validate ----

const validateSummary: Summary = async (i) => {
  const r = i.reports.at(-1);
  if (!r) return null;
  const valid = i.lines.at(-1) ?? '';
  if (r.problems.length === 0) {
    // The command's last line is its verdict (`<root>: valid (...)`); the notices are the detail.
    const m = /: valid \((.*)\)$/.exec(valid);
    const head = verdict('valid', m?.[1] ?? 'no problems');
    const body = r.notices.length ? [`${plural(r.notices.length, 'notice')} (not problems)`] : [];
    return topDown(head, body, r.notices.length ? detailCommand(i) : null);
  }
  const head = verdict('refused', `${plural(r.problems.length, 'problem')}; fix each, then validate again`);
  const body = r.problems.map((p) => `  ${short(formatSpecProblem(p), 110)}`);
  if (r.notices.length) body.push(`${plural(r.notices.length, 'notice')} (not problems)`);
  return topDown(head, body, detailCommand(i));
};

// ---- explain ----

function rowsOf(r: ReturnType<SpecExplain> | undefined): ExplainRow[] | null {
  return r?.ok ? r.rows : null;
}

const explainSummary: Summary = async (i) => {
  // AU-1: `--would-accept` prints its one-line verdict already.
  if (i.opts.wouldAccept !== undefined) return null;
  const last = i.explains.at(-1);
  if (!last) return null;
  if (!last.ok) {
    const head = verdict('refused', `${plural(last.problems.length, 'problem')} in .factory/`);
    return topDown(
      head,
      last.problems.map((p) => `  ${short(formatSpecProblem(p), 110)}`),
      detailCommand(i),
    );
  }
  if (typeof i.opts.diff === 'string') {
    const after = rowsOf(last) ?? [];
    const before = i.explains.length > 1 ? (rowsOf(i.explains.at(-2)) ?? []) : [];
    const changes = diffExplainRows(before, after);
    const head = verdict(
      changes.length ? 'changed' : 'ok',
      `${changes.length ? plural(changes.length, 'changed value') : 'no effective value changed'} against ${line(i.opts.diff)}`,
    );
    const v = (r: ExplainRow | null) => (r ? formatExplainValue(r.value) : '(absent)');
    const body = changes.map((c) => `  ${short(c.path, 48)}: ${short(v(c.before), 24)} → ${short(v(c.after), 24)}`);
    return topDown(head, body, changes.length ? detailCommand(i, ` --diff ${line(i.opts.diff)}`) : null);
  }
  const rows = last.rows;
  const mine = rows.filter((r) => typeof r.origin !== 'string');
  const groups = new Map<string, number>();
  for (const r of rows) {
    const g = r.path.split(/[./]/)[0] ?? r.path;
    groups.set(g, (groups.get(g) ?? 0) + 1);
  }
  const head = verdict(
    'ok',
    `${plural(rows.length, 'effective value')}: ${mine.length} set in .factory/, ${rows.length - mine.length} built-in or from the pack`,
  );
  const body = [
    `areas: ${[...groups].map(([g, n]) => `${line(g)} ${n}`).join(', ')}`,
    ...mine.map(
      (r) =>
        `  ${short(r.path, 48)} = ${short(formatExplainValue(r.value), 24)}  ${typeof r.origin === 'string' ? r.origin : `${line(r.origin.file)}:${r.origin.line}`}`,
    ),
  ];
  return topDown(head, body, `factory explain <area>, or ${detailCommand(i)}`);
};

// ---- replay ----

type Replay = ActionOutput<'replay'>;

const replaySummary: Summary = async (i) => {
  const r = lastOutput(i, 'replay', (v): v is Replay => typeof v === 'object' && v !== null && 'phase' in v);
  if (!r) return null;
  const t = r.table;
  const what = t
    ? `${line(r.runner)} vs ${line(r.incumbent)}: ${t.recommendation}, ${plural(t.regressions.length, 'regression')}`
    : `${line(r.runner)} vs ${line(r.incumbent)}: ${r.graded} of ${r.runs} runs graded`;
  const body = [
    `worst case $${r.worstCaseUsd === null ? '-' : r.worstCaseUsd.toFixed(2)} · ${r.items} items · publishes nothing`,
  ];
  if (r.waiting) body.push(`waiting: ${r.waiting}`);
  if (t?.regressions.length) body.push(`regressions: ${t.regressions.join(', ')}`);
  return topDown(verdict(r.phase, what), body, detailCommand(i));
};

// ---- digest ----

type Digest = ActionOutput<'digest'>;

const digestSummary: Summary = async (i) => {
  const d = lastOutput(i, 'digest', (v): v is Digest => typeof v === 'object' && v !== null && 'window' in v);
  if (!d) return null;
  // The digest holds no titles (Slack posts it); the product depth reads open items' titles from
  // `status`, on this door only. A refused or failed read leaves them out.
  let status: FactoryStatus | null = null;
  try {
    const s = await i.client?.status({});
    if (s?.kind === 'factory') status = s;
  } catch {
    status = null;
  }
  const audience = (DIGEST_AUDIENCES as readonly string[]).includes(String(i.opts.for))
    ? (i.opts.for as DigestAudience)
    : null;
  const week = d.window.week;
  // AU-17: rule suggestions get a line of their own (their policy lines are in --detail).
  return renderDigestDepth(d, status, audience, `factory digest${i.opts.week ? ` --week ${week}` : ''} --detail`, {
    suggestions: suggestionCount(i),
  });
};

/** Every command with a top-down view (the rest print short answers already). */
export const SUMMARIES: Readonly<Record<string, Summary>> = {
  status: statusSummary,
  'needs-you': needsYouSummary,
  config: configSummary,
  brief: briefSummary,
  request: requestSummary,
  validate: validateSummary,
  explain: explainSummary,
  replay: replaySummary,
  digest: digestSummary,
  instances: instancesSummary, // AU-11
};
