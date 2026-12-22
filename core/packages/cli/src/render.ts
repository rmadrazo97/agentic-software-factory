// Plain-text views of action outputs. Text the service returns is already masked, but brief and
// title text comes from a model reading untrusted request text, so every string is cleaned of
// terminal control and invisible characters before it reaches the terminal.
import {
  type ActionOutput,
  type AppToolchains,
  type AutoMergeBlocker,
  acceptCommand,
  type BriefView,
  type ConfigView,
  type EvidenceState,
  type ExportHealth,
  type ItemOrigin,
  isNoChangeKind,
  type LocalModeView,
  localModeLine,
  MAX_ATTEMPTS,
  NEEDS_YOU_RAISED_MAX,
  type NeedsYouRow,
  NotesGivenSchema,
  type NotesRelated,
  noChangeLine,
  notesPutBackLine,
  type OpenItemRow,
  type OperationsView,
  PERSON_CLOSE_REASONS,
  type PlainWho,
  type RunLogEntryWire,
  type RunReason,
  type SessionInput,
  type SessionLaneCount,
  type SessionRowState,
  type SlotsView,
  type ToolchainsCheck,
  terminalClean,
  terminalLine,
} from '@asf/api';
import { answerRunCommand, draftNext, draftQuestions } from './answer-command.js';
import { renderAutoMergeSwitch } from './render-auto-merge.js';
import { BUDGET_REASON_NOTES, renderBudgetConfig, renderSpend, spendMarker } from './render-budget.js';
import { operationsStatusLines } from './render-operations.js';
import { deniedMarker, renderSandbox, renderSandboxConfig, SANDBOX_REASON_NOTES } from './render-sandbox.js';

/** Fixed notes beside a reason code: v0.6's sandbox reasons and v0.7's budget reasons. */
const REASON_NOTES: Partial<Record<RunReason, string>> = { ...SANDBOX_REASON_NOTES, ...BUDGET_REASON_NOTES };

/** Escapes terminal control and invisible characters (shared with the launcher: `@asf/api`). */
export const clean: (text: string) => string = terminalClean;

/** One line: newlines folded too (titles, codes, URLs). */
export const line: (text: string) => string = terminalLine;

export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m${String(sec).padStart(2, '0')}s`;
  return `${sec}s`;
}

/** An age in whole seconds: `3d04h` from a day on, else as `formatElapsed` (`2h05m`, `40s`). */
export function formatAge(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const days = Math.floor(s / 86_400);
  if (days > 0) return `${days}d${String(Math.floor((s % 86_400) / 3600)).padStart(2, '0')}h`;
  return formatElapsed(s * 1000);
}

/** `export: on|off`, the backlog and the oldest unsent row's age; absent from an older service: unknown. */
export function renderExportHealth(e: ExportHealth | undefined): string {
  if (!e) return 'unknown';
  if (!e.on) return 'off';
  const rows = `backlog ${e.backlog} row${e.backlog === 1 ? '' : 's'}`;
  const oldest = e.oldestAgeSeconds === null ? '' : `, oldest unsent ${formatAge(e.oldestAgeSeconds)}`;
  return `on, ${rows}${oldest}`;
}

/** `1 assumption`, `3 assumptions`. */
export const assumptionCount = (n: number): string => `${n} assumption${n === 1 ? '' : 's'}`;

export function renderBrief(key: string, b: BriefView): string {
  const out: string[] = [];
  out.push(`${key}  ${line(b.title)}`);
  out.push(`route: ${b.route}   version: ${b.version}   status: ${b.status}   expires: ${b.expiresAt}`);
  out.push(`sha256: ${b.sha256}`);
  out.push('');
  out.push('Intent');
  for (const l of clean(b.intent).split('\n')) out.push(`  ${l}`);
  out.push('');
  out.push(`Acceptance criteria (${b.acceptance.length})`);
  b.acceptance.forEach((c, i) => {
    out.push(`  ${i + 1}. ${line(c)}`);
  });
  out.push('');
  out.push(`Questions (${b.questions.length})`);
  if (b.questions.length === 0) out.push('  none');
  b.questions.forEach((q, i) => {
    out.push(`  ${i + 1}. ${line(q)}`);
  });
  if (b.assumptions) out.push('', ...assumptionLines(b.assumptions));
  // GH-121 spec 2: the outside sources the work reads, so the person accepts them knowingly.
  if (b.network) out.push('', ...networkLines(b.network));
  if (b.undo) out.push('', ...undoLines(b.undo));
  if (b.onboardApp) out.push('', ...onboardAppLines(b.onboardApp));
  return out.join('\n');
}

/** What an onboarding also writes into the new app's entry: its colour and related apps. */
function onboardAppLines(o: NonNullable<BriefView['onboardApp']>): string[] {
  return [
    'The new app also gets',
    ...(o.display?.color !== undefined ? [`  colour: ${o.display.color}`] : []),
    ...(o.related?.length ? [`  related apps: ${o.related.map(line).join(', ')}`] : []),
  ];
}

/** What the plan took for granted instead of asking, as its own block. */
function assumptionLines(assumptions: readonly string[]): string[] {
  return [`It assumes (${assumptions.length})`, ...assumptions.map((a, i) => `  ${i + 1}. ${line(a)}`)];
}

/** GH-121 spec 2: a brief's network sources as fixed text: the mark, then each URL and pin. */
export function networkLines(n: { sources: readonly { url: string; pin: string }[] }): string[] {
  return [
    `Needs a network read (${n.sources.length} source${n.sources.length === 1 ? '' : 's'})`,
    ...n.sources.map((s, i) => `  ${i + 1}. ${line(s.url)}  pin: ${line(s.pin)}`),
  ];
}

/** A moment as an undo's brief words it (`undoBrief`), so a person can compare the two. */
export const utcMinute = (at: string): string => `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/**
 * V1 plan, item 7: what an undo's brief carries beside its words. The accepted hash covers it, so all
 * of it is shown.
 */
export function undoLines(u: NonNullable<BriefView['undo']>): string[] {
  return [
    `Undo (by git, on commit ${u.head})`,
    u.kind === 'take-back'
      ? `  takes back ${u.key}: commit ${u.commit}`
      : `  goes back to commit ${u.commit} of ${utcMinute(u.at)} (${u.at}): ${u.changes} change${u.changes === 1 ? '' : 's'} out`,
    ...(u.kind === 'go-back' && u.keys ? [`  takes back ${u.keys.join(', ')}`] : []),
    `  result: git tree ${u.tree}`,
  ];
}

type FactoryStatus = Extract<ActionOutput<'status'>, { kind: 'factory' }>;
type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;
type QuestionView = NonNullable<NonNullable<ItemStatus['run']>['questions']>[number];

/**
 * v0.3 §3.1: a parked run's questions with the step's recommended answers. Text a model wrote
 * from untrusted input: cleaned, one line each. Only the CLI and MCP show it (never Slack).
 */
export function renderQuestions(key: string, questions: readonly QuestionView[]): string {
  const out: string[] = [`${key}: ${questions.length} question${questions.length === 1 ? '' : 's'} to answer`];
  for (const q of questions) {
    out.push(`  ${q.n}. ${line(q.text)}`);
    out.push(`     recommended: ${line(q.recommended)}`);
  }
  out.push(`Answer all at once: ${answerRunCommand(key)} <n> "<text>" | <n> --recommended ...`);
  return out.join('\n');
}

/** v0.3 `factory brief <key>`: the item's accepted brief, as a session would get it. */
export function renderAcceptedBrief(i: SessionInput): string {
  const out: string[] = [`${i.key}  ${line(i.app)}  ${line(i.brief.title)}  (accepted brief)`, '', 'Intent'];
  for (const l of clean(i.brief.intent).split('\n')) out.push(`  ${l}`);
  out.push('', `Acceptance criteria (${i.brief.acceptance.length})`);
  i.brief.acceptance.forEach((c, n) => {
    out.push(`  ${n + 1}. ${line(c)}`);
  });
  if (i.brief.assumptions) out.push('', ...assumptionLines(i.brief.assumptions));
  if (i.brief.network) out.push('', ...networkLines(i.brief.network));
  return out.join('\n');
}

/**
 * v0.5 3.6: the auto-merge report of an item's run. '' before the tier was chosen (null) or from
 * an older service (absent). Report only (inv-43): the change still merges on the owner's approval.
 */
export function renderAutoMerge(
  would: boolean | null | undefined,
  blockers: readonly AutoMergeBlocker[] | null | undefined,
): string {
  if (would === null || would === undefined) return '';
  if (would) return 'would auto-merge: yes (report only: it merges on your approval)';
  return `would auto-merge: no (${blockers?.length ? blockers.join(', ') : 'blockers not reported'})`;
}

/** v0.5 3.2: an agent item's evidence label; null is a check that has not run yet. */
function evidenceText(e: EvidenceState | null | undefined): string {
  return e === null || e === undefined ? 'not checked yet' : e;
}

/**
 * v0.5: an agent-raised item's origin, evidence label and occurrences ('' for a person's item or
 * an older service). Codes and counts only: never the raised title, text or dedupe key (inv-41).
 */
export function renderOrigin(i: {
  origin?: ItemOrigin | undefined;
  evidence?: EvidenceState | null | undefined;
  occurrences?: number | undefined;
}): string {
  if (i.origin !== 'agent') return '';
  const n = i.occurrences ?? 1;
  return `raised by an agent   evidence: ${evidenceText(i.evidence)}   occurrences: ${n}`;
}

/** V1 plan, item 8: who acts next, in words (`next:` is the command's); nobody once a request ended. */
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
export function renderPlain(i: Pick<OpenItemRow, 'plain' | 'progress'>): string {
  const { plain, progress } = i;
  return [
    progress ? `${progress.percent}%` : '',
    plain ? line(plain.text) : '',
    plain ? WHO_WORDS[plain.who] : '',
    progress?.back ? line(progress.back) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

function check(name: string, c: { status: string; rule?: string | undefined }, extra = ''): string {
  return `${name.padEnd(12)} ${c.status}${c.rule ? ` (${c.rule})` : ''}${extra}`;
}

/**
 * P-H1: the one line for a locked core pack without the review agent's kit (`core:review`): the
 * agent cannot run, so agent-reviewed auto-merge merges nothing. The ref moves first: install alone
 * rewrites nothing while it names the old pack.
 */
export const REVIEW_KIT_MISSING_LINE =
  "can't run: update the core pack (new packs.core.ref in .factory/factory.yaml, then `factory install --update`, merge; guide 08 §2)";

type AppTrackerLabelRow = NonNullable<FactoryStatus['appTrackers']>[number];

/**
 * Issue #35: one app tracker's poll label, and the fix when the App may not create it (a person
 * can only put a label that exists on an issue, and GitHub's mobile app cannot make one).
 */
export function appTrackerLabelLine(t: AppTrackerLabelRow): string {
  const repo = `${line(t.repo.owner)}/${line(t.repo.name)}`;
  const label = line(t.label);
  if (t.state === 'ok') return `${line(t.app)}: label ${label} on ${repo} ok`;
  if (t.state === 'missing') {
    return `${line(t.app)}: label ${label} missing on ${repo}, and the App may not create it: give the App Issues "Read and write" on ${repo}, or run \`gh label create ${label} -R ${repo}\``;
  }
  return `${line(t.app)}: label ${label} on ${repo} not checked yet, or the check failed (tried before each poll of the app's issues while it takes requests)`;
}

/**
 * Decision 93: a slot's line: its VM's last probe, toolchains, seat login and live step. A broken
 * login names the owner's fallback command (run on the Mac; it prints nothing of the login).
 */
export function renderSlot(sl: SlotsView['slots'][number]): string {
  const vm = sl.vm === 'fail' ? `FAIL${sl.rule ? ` (${line(sl.rule)})` : ''}` : sl.vm;
  const tools =
    sl.toolchains === null ? 'unread' : sl.toolchains.length === 0 ? 'none' : sl.toolchains.map(line).join(', ');
  const login = sl.login === 'broken' ? `BROKEN: sign in again with scripts/poc.sh login ${sl.slot}` : sl.login;
  const live = sl.liveStep ? `${sl.liveStep.key} ${sl.liveStep.kind}` : 'none';
  return `${`slot ${sl.slot}`.padEnd(13)}vm ${vm}; toolchains ${tools}; login ${login}; live step ${live}`;
}

// AU-7: `toolchains`, the optional `vmToolchains` action's check (served only on the PoC VM).
// Decision 93: `slots`, the optional `slots` action's answer (served only with more than one slot).
// plan-ofs WP7b: `operations`, the optional `operations` action's answer (served only on an OFS install).
export function renderFactoryStatus(
  s: FactoryStatus,
  toolchains?: ToolchainsCheck | null,
  slots?: SlotsView | null,
  operations?: OperationsView | null,
): string {
  const h = s.health;
  const out: string[] = [];
  // Decision 80: local mode first (absent in cloud mode and from an older service).
  if (h.localMode) out.push(`mode         ${localModeLine(h.localMode)}`);
  out.push(check('postgres', h.postgres));
  out.push(check('vm', h.vm));
  out.push(
    check('harness pin', h.harnessPin, `  pinned ${h.harnessPin.pinned ?? '-'}, found ${h.harnessPin.found ?? '-'}`),
  );
  // AU-7: only while some app declares toolchains on the PoC VM (absent: unchanged).
  if (toolchains) out.push(renderToolchainsCheck(toolchains));
  out.push(
    check(
      'config',
      h.config,
      `  applied ${h.config.appliedCommit?.slice(0, 12) ?? '-'}${h.config.lastFailedCommit ? `, last failed ${h.config.lastFailedCommit.slice(0, 12)}` : ''}`,
    ),
  );
  if (h.ciCheck.length === 0) out.push(check('ci check', { status: 'unknown' }, '  no app'));
  for (const c of h.ciCheck) {
    out.push(check('ci check', c, `  ${line(c.app)}`));
    for (const f of c.failures) out.push(`  ${line(f.file)}:${f.line ?? 0} ${line(f.rule)} ${line(f.fix)}`);
  }
  out.push(
    `extra usage  ${h.extraUsageOffConfirmedAt ? `off, confirmed ${h.extraUsageOffConfirmedAt}` : 'NOT confirmed off'}`,
  );
  // v0.4 §3.1 step 8: export on|off, backlog rows, the oldest unsent row's age.
  out.push(`export       ${renderExportHealth(h.export)}`);
  out.push(`factory      ${s.paused ? `paused${s.pauseReason ? ` (${line(s.pauseReason)})` : ''}` : 'running'}`);
  // plan-ofs WP7b: restart-needed, stops not in code, resume PRs and blocking drift (OFS only).
  if (operations) out.push(...operationsStatusLines(operations));
  out.push(`daily runs   ${s.dailyRuns.used}/${s.dailyRuns.cap}`);
  out.push(
    `live step    ${s.liveStep ? `${s.liveStep.key} ${s.liveStep.kind} since ${s.liveStep.startedAt}` : 'none'}`,
  );
  // Decision 93: one line per slot VM (present only with more than one slot).
  for (const sl of slots?.slots ?? []) out.push(renderSlot(sl));
  // Decisions 68 and 75: the switch and the review-optional repos (absent from an older service).
  if (s.autoMerge) out.push(`auto-merge   ${renderAutoMergeSwitch(s.autoMerge)}`);
  // P-H1: the review agent's kit, while the agent is on (absent from an older service).
  if (s.reviewAgent) out.push(`review agent ${s.reviewAgent.kit === 'ok' ? 'ok' : REVIEW_KIT_MISSING_LINE}`);
  // Issue #35: each app tracker's poll label (absent: no app tracker, or an older service).
  for (const t of s.appTrackers ?? []) out.push(`app tracker  ${appTrackerLabelLine(t)}`);
  // GH-115 part 1: the doors the owner decides on (absent from an older service).
  if (s.decisionDoors) out.push(`Decision doors: ${s.decisionDoors.join(', ')}`);
  out.push('');
  if (s.items.length === 0) {
    out.push('No open items.');
  } else {
    out.push('Open items');
    for (const i of s.items) {
      const run = i.runState ? ` run ${i.runState}${i.waitKind ? ` (${i.waitKind})` : ''}` : '';
      const pr = i.prUrl ? `  ${line(i.prUrl)}` : '';
      // v0.5: an agent item's label (evidence) and the run's auto-merge report, as codes.
      const raised = i.origin === 'agent' ? ` [agent-raised, evidence ${evidenceText(i.evidence)}]` : '';
      const would = i.wouldAutoMerge === true ? ' [would auto-merge]' : '';
      // v0.6: the run's denied requests, as a count (never a host).
      const denied = deniedMarker(i.deniedEgress);
      // v0.7: the run's dollars against its cap (usage mode) or its calls against the call cap (count mode).
      const spend = spendMarker(i);
      // GH-104: a run parked in full review because verify did not finish.
      const incomplete = verifyIncompleteMarker(i.verifyIncomplete);
      out.push(
        `  ${i.key.padEnd(9)} ${line(i.app)}  ${i.state}${i.reason ? ` (${i.reason})` : ''}${run}${i.tier ? ` ${i.tier}` : ''}${incomplete}${raised}${would}${denied}${spend}  ${line(i.title ?? '(triage running)')}${pr}`,
      );
      const plain = renderPlain(i);
      if (plain) out.push(`  ${''.padEnd(9)} ${plain}`);
    }
  }
  const live = lastMerged(s);
  if (live.length > 0) out.push('', 'Live');
  for (const i of live) {
    out.push(`  ${i.key.padEnd(9)} ${line(i.app)}  ${mergedWhat(i)}  ${line(i.title ?? '(no title)')}`);
  }
  return out.join('\n');
}

/** How many merged requests `factory status` shows. */
const LIVE_MAX = 3;

/** The last merged requests, newest first; none from an older service. */
export const lastMerged = (s: FactoryStatus): OpenItemRow[] => (s.merged ?? []).slice(0, LIVE_MAX);

/** The day a request was merged (nothing moves it after that), and the service's sentence once it was taken back. */
export function mergedWhat(i: OpenItemRow): string {
  const on = `merged ${i.updatedAt.slice(0, 10)}`;
  return i.takenBackBy ? `${on} · ${renderPlain(i)}` : on;
}

/** GH-104: the status words of a verify that did not finish; null when it did (or no run). */
export function verifyIncompleteText(cause: 'max-turns' | 'time-limit' | null | undefined): string | null {
  if (cause === 'max-turns') return 'verify incomplete (max-turns)';
  if (cause === 'time-limit') return 'verify incomplete (time limit)';
  return null;
}

function verifyIncompleteMarker(cause: 'max-turns' | 'time-limit' | null | undefined): string {
  const text = verifyIncompleteText(cause);
  return text ? ` [${text}]` : '';
}

/** What the plan was made with, in one line: how many notes, at which commit, and why some were left out. */
export function renderKnew(k: NonNullable<ItemStatus['knew']>): string {
  const notes = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
  const out = Object.entries(k.leftOut ?? {}).map(([why, n]) => `${n} ${why}`);
  return `knew: ${notes(k.notes, 'note')} and ${notes(k.recent, 'recent one')} at ${k.commit.slice(0, 12)}${out.length > 0 ? ` (left out: ${out.join(', ')})` : ''}`;
}

const NOTES_OFF_WORDS = {
  withheld: 'withheld (public issue repo)',
  'no-place': 'off (the pinned pack has no place for them)',
  unreadable: 'unreadable',
} as const;

/**
 * What the app's notes did for the item's newest plan, in one line, from its newest `notes.given` row
 * among `events`: how many were given (whole, with how many recent), how many summarised, or plainly
 * why there were none. Null when the events hold no such row (an older service, or a later page), or
 * one `knew` says is not the newest plan's.
 */
export function notesLine(events: readonly RunLogEntryWire[], knew: ItemStatus['knew']): string | null {
  const row = events.findLast((e) => e.event === 'notes.given');
  const parsed = row === undefined ? undefined : NotesGivenSchema.safeParse(row.data);
  if (!parsed?.success) return null;
  const d = parsed.data;
  // Only a row that is the newest plan's, as far as `knew` can tell: the events are one page of them.
  if ('off' in d) return knew === undefined ? `notes: ${NOTES_OFF_WORDS[d.off]}` : null;
  if (knew === undefined || knew.commit !== d.commit || knew.notes !== d.given || knew.recent !== d.recent) {
    return null;
  }
  const out = Object.entries(d.leftOut ?? {}).map(([why, n]) => `${n} ${why}`);
  const left = out.length > 0 ? ` (left out: ${out.join(', ')})` : '';
  const summarised = d.summarised ?? 0;
  const linked = linkedNotesWords(d.related);
  if (d.given + d.recent + summarised === 0) {
    if (linked !== '') return `notes: none of this app's${linked} at ${d.commit.slice(0, 12)}${left}`;
    return out.length > 0 ? `notes: none given at ${d.commit.slice(0, 12)}${left}` : 'notes: none in this app yet';
  }
  const parts = [
    `${d.given + d.recent} given (${d.recent} recent)`,
    ...(summarised > 0 ? [`${summarised} summarised`] : []),
  ];
  return `notes: ${parts.join(', ')}${linked} at ${d.commit.slice(0, 12)}${left}`;
}

/**
 * ` + 2 from linked apps`: the notes the linked apps gave, whole or summarised (an `AGENTS.md` is one);
 * empty when none gave any. Those that gave none for a reason are named after it.
 */
function linkedNotesWords(related: readonly NotesRelated[] | undefined): string {
  if (related === undefined) return '';
  let n = 0;
  const off: string[] = [];
  for (const r of related) {
    if ('off' in r) off.push(`${r.app} ${r.off}`);
    else n += r.given + (r.summarised ?? 0);
  }
  const given = n > 0 ? ` + ${n} from linked apps` : '';
  return off.length > 0 ? `${given} (linked: ${off.join(', ')})` : given;
}

/** What became of the answers the owner asked to remember, in one line. */
export function renderRemembers(r: NonNullable<ItemStatus['remembers']>): string {
  const what = r.count === 1 ? '1 answer' : `${r.count} answers`;
  if (r.state === 'remembered') return `remembered: ${what}`;
  if (r.state === 'waiting') return `will remember: ${what}, when its notes pull request is merged`;
  return r.state === 'when-merged' ? `will remember: ${what}, when the change is merged` : `not remembered: ${what}`;
}

/**
 * Parity with the console's deploy line (Ship v1, F2): what the factory read of the check named
 * `deploy` on a merged item's merge commit (`status {key}.deploy`). Display only, as on the console:
 * the factory reports the repo's own check and never tests the live site; an unknown read is never a
 * pass. Absent (not merged, no merge SHA, an older service): no line.
 */
export function renderDeploy(d: ItemStatus['deploy']): string | null {
  if (!d) return null;
  const sha = d.sha.slice(0, 7);
  switch (d.state) {
    case 'passed':
      return `deploy: passed on ${sha} (the repo's \`deploy\` check; the factory does not test the live site)`;
    case 'failed':
      return `deploy: failed or cancelled on ${sha} (the merge stands; see the run on GitHub)`;
    case 'pending':
      return `deploy: running on ${sha}`;
    case 'skipped':
      return `deploy: skipped on ${sha} (nothing was deployed)`;
    case 'none':
      return 'deploy: none (no check named `deploy` on this commit)';
    case 'unknown':
      return 'deploy: unknown (GitHub did not answer; check the run on GitHub)';
  }
}

/**
 * The item header. `month` (v0.7): the month's line from `config`, appended to the spend line of a
 * key-route run as plan-v0.7 §1 shows it; absent when the service did not give it.
 */
export function renderItemHeader(s: ItemStatus, now: Date, month?: string): string {
  const i = s.item;
  const out: string[] = [];
  out.push(`${i.key}  ${line(i.app)}  ${line(i.title ?? '(triage running)')}`);
  const plain = renderPlain(i);
  if (plain) out.push(plain);
  out.push(
    `state: ${i.state}${i.reason ? ` (${i.reason})` : ''}${i.route ? `   route: ${i.route}` : ''}${i.parentKey ? `   from: ${i.parentKey}` : ''}`,
  );
  const origin = renderOrigin(i);
  if (origin) out.push(origin);
  // v0.6, v0.7: what the new reasons mean (the item's reason, else the run's).
  const reason = i.reason ?? s.run?.reason ?? null;
  const note = reason === null ? undefined : REASON_NOTES[reason];
  if (note) out.push(`  ${note}`);
  if (s.run) {
    const r = s.run;
    out.push(
      `run: ${r.state}${r.waitKind ? ` (${r.waitKind})` : ''}${r.reason ? ` (${r.reason})` : ''}   elapsed: ${formatElapsed(r.elapsedMs)}   fix steps: ${r.fixSteps}   turns: ${r.turns}`,
    );
    out.push(
      `branch: ${line(r.branch)}${r.prUrl ? `   pr: ${line(r.prUrl)}` : ''}${r.tier ? `   tier: ${r.tier}` : ''}`,
    );
    // GH-104: the run's own cause; the item's copy when the run object does not carry one.
    const incomplete = verifyIncompleteText(r.verifyIncomplete ?? i.verifyIncomplete);
    if (incomplete) out.push(`${incomplete}: review by hand`);
    // v0.5 3.6: the run's report; the item's copy when the run object does not carry one.
    const would = renderAutoMerge(r.wouldAutoMerge ?? i.wouldAutoMerge, r.autoMergeBlockers ?? i.autoMergeBlockers);
    if (would) out.push(would);
    // v0.6 §1: isolation and egress delivered, containment, the denied count; the item's copy
    // when the run object does not carry them.
    const sandbox = renderSandbox({
      isolation: r.isolation ?? i.isolation,
      egress: r.egress ?? i.egress,
      containment: r.containment ?? i.containment,
      deniedEgress: r.deniedEgress ?? i.deniedEgress,
    });
    if (sandbox) out.push(sandbox);
    // v0.7 §1: route, meter mode, dollars or calls against the cap, and the month.
    const spend = renderSpend(i);
    if (spend) out.push(month ? `${spend} · ${month}` : spend);
    // v0.2: where the run started and the commit it last published (the takeover opens only that one).
    const from = r.startFrom === 'session-head' ? 'your session pull request head' : r.startFrom;
    const head = r.headSha === undefined ? undefined : (r.headSha ?? 'none published yet');
    if (from || head) {
      out.push([from ? `started from: ${from}` : '', head ? `head: ${head}` : ''].filter(Boolean).join('   '));
    }
    // v0.3 §3.3: crash requeues of this run; §3.4: the onboarding run's control-repo pull request.
    if (r.attempts) out.push(`requeued after a crash: ${r.attempts} of ${MAX_ATTEMPTS}`);
    if (r.controlPr) out.push(`control pr: #${r.controlPr.number} ${line(r.controlPr.url)}`);
    if (r.state === 'waiting' && r.waitKind === 'answer') {
      out.push(
        r.questions?.length ? renderQuestions(i.key, r.questions) : `questions parked: ${answerRunCommand(i.key)}`,
      );
    }
    // GH-143: the step's blocker (masked reason); the ways out are `factory kill` or the expiry.
    if (r.state === 'waiting' && r.waitKind === 'blocked') {
      out.push(
        r.blocker
          ? `blocked (${r.blocker.kind}): ${line(r.blocker.reason)}`
          : `blocked: a step reported a blocker (factory kill ${i.key}, or it expires)`,
      );
    }
  }
  const deploy = renderDeploy(s.deploy);
  if (deploy) out.push(deploy);
  if (s.step) {
    const st = s.step;
    const end = st.endedAt ? Date.parse(st.endedAt) : now.getTime();
    // GH-118: why the step's harness stopped (a failed triage's `max-turns`), when it said.
    const why = st.errorCode ? ` (${st.errorCode})` : '';
    out.push(`step: ${st.kind} #${st.seq} ${st.state}${why}   ${formatElapsed(end - Date.parse(st.startedAt))}`);
  }
  // The newest plan's notes row says the most (summaries, or why there were none); `knew` otherwise.
  const notes = notesLine(s.events, s.knew);
  if (notes) out.push(notes);
  else if (s.knew) out.push(renderKnew(s.knew));
  if (s.remembers) out.push(renderRemembers(s.remembers));
  if (s.notesPutBack) out.push(`notes: ${notesPutBackLine(s.notesPutBack)}`);
  if (s.brief && s.brief.status === 'draft') {
    const n = s.brief.assumptions?.length ?? 0;
    const assumes = n > 0 ? ` (it makes ${assumptionCount(n)})` : '';
    out.push(
      `brief: draft v${s.brief.version}${assumes}, waiting for you: ${draftNext(i.key, draftQuestions(s)).next}`,
    );
  }
  return out.join('\n');
}

export function renderEvent(e: RunLogEntryWire): string {
  const data = Object.entries(e.data)
    .map(([k, v]) => `${line(k)}=${line(typeof v === 'string' ? v : JSON.stringify(v))}`)
    .join(' ');
  return `  ${e.at}  ${e.event}  ${e.decision}${e.reason ? ` (${e.reason})` : ''}${data ? `  ${data}` : ''}`;
}

type Slot = Extract<NeedsYouRow, { kind: 'session-pr' }>['slot'];

/** v0.3 §3.4: an onboarding run's control-repo pull request (both need the owner's merge). */
function controlPr(pr: { number: number; url: string } | undefined): string {
  return pr ? `  control #${pr.number} ${line(pr.url)}` : '';
}

/** `waiting_slot` with its place in the queue (v0.2 §3.2); other states as their name. */
function sessionState(st: SessionRowState, slot: Slot): string {
  if (st !== 'waiting_slot') return st;
  if (!slot) return 'waiting for a review slot';
  if (slot.max === 0) return 'waiting: no session lane number, nothing is reviewed';
  return `waiting for a review slot (${slot.ahead} ahead, lane of ${slot.max})`;
}

/** One app's session lane, as the launcher prints it (v0.2 §3.4). */
export function renderSessionLane(l: SessionLaneCount): string {
  if (l.max === 0) {
    return `  ${line(l.app).padEnd(16)} no session lane number: nothing is reviewed (${l.waiting} waiting)`;
  }
  return `  ${line(l.app).padEnd(16)} review slots ${l.held} of ${l.max} held · waiting for a slot: ${l.waiting}`;
}

/**
 * GH-136: a failed triage still has its request text to triage again, unless it failed because
 * that text expired or is hidden (`retry` then refuses, `no-accepted-brief`).
 */
export function triageHasText(reason: string): boolean {
  return reason !== 'expired' && reason !== 'hidden-text';
}

/** V1 plan, item 4: the service's sentence (ready, or why it needs a decision); '' from an older service. */
function said(r: Extract<NeedsYouRow, { kind: 'run-pr' | 'failed-run' }>): string {
  return r.handOver ? `  ${line(r.handOver.reason)}` : '';
}

/** A failed run whose pull request was merged on the forge all the same. */
function prMerged(r: Extract<NeedsYouRow, { kind: 'failed-run' }>): string {
  return r.prMerged ? ' (PR merged)' : '';
}

function needsYouRow(r: NeedsYouRow): string {
  switch (r.kind) {
    // v0.5: never a title or text, only the agent's name, codes and counts (inv-41). The person
    // reads the brief on the accept screen, by choice.
    case 'raised':
      return `  ${r.key.padEnd(9)} ${line(r.app)}  raised by ${line(r.raisedBy)}  [evidence checked, ${r.occurrences} occurrence${r.occurrences === 1 ? '' : 's'}]  ${acceptCommand(r.key)} | factory close ${r.key} --reason <${PERSON_CLOSE_REASONS.join('|')}>`;
    case 'brief':
      return `  ${r.key.padEnd(9)} ${line(r.app)}  ${line(r.title)}  [${r.route}, ${r.acceptanceCount} criteria, ${r.questionCount} questions${r.assumptionCount ? `, ${assumptionCount(r.assumptionCount)}` : ''}]  ${r.acceptable ? draftNext(r.key, r.questionCount).next : 'this service cannot accept its route'}`;
    case 'run-pr':
      // AU-12: `needs you: conflict` when the service handed a conflict with the base to the owner.
      return `  ${r.key.padEnd(9)} ${line(r.app)}  ${line(r.title)}  ${r.state}${r.waitKind ? ` (${r.waitKind})` : ''}${r.tierReasons.length ? ` [${r.tierReasons.join(', ')}]` : ''}${r.needs === 'conflict' && !r.handOver ? '  needs you: conflict (merge the base branch and push)' : ''}${said(r)}  ${line(r.prUrl)}${controlPr(r.controlPr)}`;
    case 'failed-run':
      // GH-105: a no-change run says its reason (or that it is missing) and its one next action.
      // Its pull request was merged all the same: the row says so.
      if (r.noChange && isNoChangeKind(r.reason)) {
        return `  ${r.key.padEnd(9)} ${line(r.app)}  ${line(r.title)}${prMerged(r)}  ${line(noChangeLine(r.reason, r.noChange.reason, r.noChange.next, r.key))}`;
      }
      return `  ${r.key.padEnd(9)} ${line(r.app)}  ${line(r.title)}  failed (${r.reason})${said(r)}${r.branch ? `  branch ${line(r.branch)}` : ''}${r.prUrl ? `  ${line(r.prUrl)}` : ''}${prMerged(r)}${controlPr(r.controlPr)}  factory retry ${r.key}`;
    case 'failed-triage':
      // GH-118: `retry` triages the stored request text again (refused when none is stored). An
      // agent-raised one is closed instead (v0.5 review F1); the row does not say which it is.
      // GH-136: no retry hint when the request text expired or is hidden (retry would be refused).
      return `  ${r.key.padEnd(9)} ${line(r.app)}  triage failed (${r.reason})  factory status ${r.key}; ${triageHasText(r.reason) ? `factory retry ${r.key}, or ` : ''}(agent-raised) factory close ${r.key} --reason <reason>`;
    case 'session-pr': {
      const shared = r.sharedFiles.map((f) => `${line(f.path)} (#${f.prNumbers.join(', #')})`).join(', ');
      const states = r.states.map((st) => sessionState(st, r.slot)).join(', ') || 'open';
      const held = r.slot?.ahead === 0 ? ', review slot held' : '';
      const brief = r.reviewBrief
        ? `\n             review brief: ${r.reviewBrief.verdict}  ${line(r.reviewBrief.url)}`
        : '';
      return `  ${(r.key ?? '-').padEnd(9)} ${line(r.app)}  #${r.prNumber} ${line(r.title)}  ${states}${held}  ${line(r.prUrl)}${brief}${shared ? `\n             shares: ${shared}` : ''}`;
    }
    case 'session-branch':
      return `  ${(r.key ?? '-').padEnd(9)} ${line(r.app)}  branch ${line(r.branch)} has no pull request  ${line(r.branchUrl)}`;
    case 'session-review':
      return `  ${r.key.padEnd(9)} ${line(r.app)}  #${r.prNumber} ${line(r.title)}  review brief: ${r.reviewBrief.verdict} on ${r.headSha.slice(0, 12)}  ${line(r.reviewBrief.url)}`;
    // v0.3 §3.1: never the question text here; `factory answer <key>` shows it to the requester.
    case 'question':
      return `  ${r.key.padEnd(9)} ${line(r.app)}  ${r.title ? `${line(r.title)}  ` : ''}question  ${r.count} parked until ${r.expiresAt}  ${answerRunCommand(r.key)}`;
    // GH-143: the ways out of a blocked run are `factory kill` or its expiry.
    case 'blocked':
      return `  ${r.key.padEnd(9)} ${line(r.app)}  ${r.title ? `${line(r.title)}  ` : ''}blocked (${r.blocker.kind})${r.blocker.reason ? `: ${line(r.blocker.reason)}` : ''}  until ${r.expiresAt}  factory kill ${r.key}`;
    case 'level-wait':
      return `  ${r.key.padEnd(9)} ${line(r.app)}  ${r.title ? `${line(r.title)}  ` : ''}waiting: its person no longer holds ${r.levelNeeded}  until ${r.expiresAt}`;
    // Context pull request split: a split run's notes that wait for a person.
    case 'context-pr':
      return `  ${r.key.padEnd(9)} ${line(r.app)}  ${r.title ? `${line(r.title)}  ` : ''}${contextPrWhat(r)}`;
  }
}

/** A `context-pr` row's state in words, with its link when it has one. */
function contextPrWhat(r: Extract<NeedsYouRow, { kind: 'context-pr' }>): string {
  if (r.state === 'lost') return `notes not held since ${r.since}: not remembered  factory status ${r.key}`;
  return `notes #${r.prNumber} open since ${r.since}: review and merge them  ${line(r.prUrl ?? '')}`;
}

const SECTIONS: { title: string; tierOrKind: (r: NeedsYouRow) => boolean }[] = [
  { title: 'Briefs to accept', tierOrKind: (r) => r.kind === 'brief' },
  { title: 'Questions to answer', tierOrKind: (r) => r.kind === 'question' },
  { title: 'Agent-raised items to decide', tierOrKind: (r) => r.kind === 'raised' },
  { title: 'Blocked runs', tierOrKind: (r) => r.kind === 'blocked' },
  { title: 'Runs waiting for a level', tierOrKind: (r) => r.kind === 'level-wait' },
  { title: 'Notes waiting for you', tierOrKind: (r) => r.kind === 'context-pr' },
  { title: 'Run pull requests: full review', tierOrKind: (r) => r.kind === 'run-pr' && r.tier === 'full-review' },
  { title: 'Run pull requests: approve-merge', tierOrKind: (r) => r.kind === 'run-pr' && r.tier === 'approve-merge' },
  { title: 'Failed runs', tierOrKind: (r) => r.kind === 'failed-run' },
  { title: 'Failed triage', tierOrKind: (r) => r.kind === 'failed-triage' },
  { title: 'Session pull requests to review', tierOrKind: (r) => r.kind === 'session-review' },
  { title: 'Your session pull requests', tierOrKind: (r) => r.kind === 'session-pr' },
  { title: 'Your pushed branches with no pull request', tierOrKind: (r) => r.kind === 'session-branch' },
];

/** The "(shown of total)" suffix of a capped section, or ''. */
function moreOf(shown: number, total: number | undefined): string {
  return total !== undefined && total > shown ? ` (${shown} of ${total})` : '';
}

/**
 * v0.5: the agent-raised counts beside the rows: unverified, waiting for their check, private.
 * Counts only: those items are never rows (3.2) and a private one is never listed.
 */
export function renderRaisedCounts(n: ActionOutput<'needsYou'>): string {
  const parts = [
    n.raisedUnverified ? `${n.raisedUnverified} unverified` : '',
    n.raisedPending ? `${n.raisedPending} waiting for the evidence check` : '',
    n.raisedPrivate ? `${n.raisedPrivate} private` : '',
  ].filter(Boolean);
  return parts.length ? `Agent-raised, not listed: ${parts.join(', ')}` : '';
}

export function renderNeedsYou(n: ActionOutput<'needsYou'>): string {
  const out: string[] = [];
  // At most NEEDS_YOU_RAISED_MAX raised rows, whatever the service sent (agent requests, "Routing" 2).
  let raised = 0;
  const rows = n.rows.filter((r) => r.kind !== 'raised' || ++raised <= NEEDS_YOU_RAISED_MAX);
  const raisedCounts = renderRaisedCounts(n);
  if (rows.length === 0 && n.briefsTotal === 0 && !n.raisedTotal && !n.budget?.length)
    out.push('Nothing needs you.', '');
  for (const s of SECTIONS) {
    const section = rows.filter(s.tierOrKind);
    const more =
      s.title === 'Briefs to accept'
        ? moreOf(section.length, n.briefsTotal)
        : s.title === 'Agent-raised items to decide'
          ? moreOf(section.length, n.raisedTotal)
          : '';
    if (section.length === 0 && !more) continue;
    out.push(`${s.title}${more}`);
    for (const r of section) out.push(needsYouRow(r));
    out.push('');
  }
  if (raisedCounts) out.push(raisedCounts, '');
  // v0.7 review fix C10: the provider check's lines (plan 3.4).
  if (n.budget && n.budget.length > 0) {
    out.push('Model spend');
    for (const l of n.budget) out.push(`  ${line(l)}`);
    out.push('');
  }
  const lanes = n.sessionLane ?? [];
  if (lanes.length > 0) {
    out.push('Session lane');
    for (const l of lanes) out.push(renderSessionLane(l));
    out.push('');
  }
  if (n.forgeUnavailable) {
    out.push('GitHub could not be read: your session pull requests and branches are missing from this list.');
  }
  return out.join('\n').trimEnd();
}

/**
 * AU-7, AU-9 (issue #7): `local`, what the CLI read beside the config view (never a field of it,
 * inv-X-1): `status`'s local-mode view and the optional `vmToolchains` action's declared apps.
 */
export interface ConfigExtras {
  localMode?: LocalModeView | null;
  /** AU-11: the instance the CLI talks to (its VM is named after it). */
  instance?: string;
  toolchainApps?: readonly { name: string; toolchains: AppToolchains }[];
}

export function renderConfig(c: ConfigView, now: Date = new Date(), local: ConfigExtras = {}): string {
  const out: string[] = [];
  out.push(`control repo   ${c.controlRepo.owner}/${c.controlRepo.name}`);
  out.push(`owner          ${line(c.owner.login)} (${c.owner.id})`);
  out.push(`applied        ${c.appliedCommit ?? 'none'}`);
  if (c.lastFailedCommit) out.push(`last failed    ${c.lastFailedCommit}`);
  for (const p of c.problems) out.push(`  ${line(p.file)}:${p.line ?? 0} ${p.rule} ${line(p.message)} ${line(p.fix)}`);
  if (c.pack !== undefined) {
    out.push(
      `pack core      ${c.pack ? `${line(c.pack.ref)} at ${c.pack.commit}, ${c.pack.contentHash}` : 'NO valid lock applied: every run fails start check lock'}`,
    );
  }
  if (c.oauth !== undefined) out.push(`mcp sign-in    ${c.oauth ? line(c.oauth.issuer) : 'off'}`);
  out.push(`paused         ${c.paused ? 'yes' : 'no'}`);
  out.push(`daily run cap  ${c.dailyRunCap}`);
  // GH-115 part 1: the decision doors and their origin (absent from an older service).
  if (c.decisionDoors) {
    out.push(`decision doors ${c.decisionDoors.doors.join(', ')} (${c.decisionDoors.origin})`);
  }
  // Context auto-merge: who merges the curator's context pull requests (absent from an older service).
  if (c.context) {
    out.push(
      `context merge  ${c.context.autoMerge ? 'the factory, when every guard holds (context.autoMerge)' : 'a person'}`,
    );
  }
  // Remote MCP door P6: the public listener's switches (absent from an older service).
  if (c.remoteMcp) {
    out.push(
      `remote mcp     text ${c.remoteMcp.text ? 'on' : 'off'}, write ${c.remoteMcp.write ? 'on' : 'off'} (remoteMcp)`,
    );
  }
  if (c.runner) {
    const r = c.runner;
    out.push(
      `runner         ${r.harnessType} ${line(r.harnessVersion)}, ${line(r.modelTier)} = ${line(r.modelId ?? '?')}, ${r.maxTurns} turns, ${r.timeoutMinutes} min`,
    );
  }
  if (c.lanes) {
    out.push(
      `lanes          development maxOpenPRs ${c.lanes.development.maxOpenPRs}${c.lanes.attended ? `, attended maxOpenPRs ${c.lanes.attended.maxOpenPRs} (session review slots)` : ', no attended lane (no session review slots)'}`,
    );
  }
  // v0.6 §5: the sandbox block (absent from an older service).
  out.push(...renderSandboxConfig(c.sandbox, local.localMode, local.instance));
  // v0.7 §5: the route, the month, the provider limit and tier, the price rows (absent before v0.7).
  out.push(...renderBudgetConfig(c.budget, now));
  out.push('apps');
  if (c.apps.length === 0) out.push('  none');
  for (const a of c.apps) {
    const triggers = a.triggers ? `  triggers: ${a.triggers.map(line).join(', ') || 'none'}` : '';
    out.push(`  ${line(a.name).padEnd(16)} ${a.repo.owner}/${a.repo.name}  ${line(a.url)}${triggers}`);
    // The app's name for people, its colour and its related apps (both ways), when set.
    if (a.display?.name !== undefined || a.display?.color !== undefined || a.related?.length) {
      const parts = [
        ...(a.display?.name !== undefined ? [`name: ${line(a.display.name)}`] : []),
        ...(a.display?.color !== undefined ? [`colour: ${a.display.color}`] : []),
        ...(a.related?.length ? [`related: ${a.related.map(line).join(', ')}`] : []),
      ];
      out.push(`  ${''.padEnd(16)} ${parts.join('  ')}`);
    }
    // AU-7: the app's declared VM toolchains (absent: none declared, or not the PoC VM).
    const t = local.toolchainApps?.find((x) => x.name === a.name)?.toolchains;
    if (t) out.push(`  ${''.padEnd(16)} toolchains: ${renderToolchains(t)}`);
  }
  return out.join('\n');
}

/** AU-7: an app's declared toolchains on one line (values the schema already bounds). */
export function renderToolchains(t: AppToolchains): string {
  const parts: string[] = [];
  if (t.node !== undefined) parts.push(`node ${t.node}`);
  if (t.rust !== undefined) {
    parts.push(`rust ${line(t.rust)}${t.rustComponents?.length ? ` (${t.rustComponents.join(', ')})` : ''}`);
  }
  if (t.postgres !== undefined) parts.push(`postgres ${t.postgres}`);
  if (t.packages?.length) parts.push(`packages ${t.packages.map(line).join(' ')}`);
  return parts.join(', ') || 'none';
}

/** AU-7: `factory status`'s toolchain line, wanted against found in the VM. */
export function renderToolchainsCheck(c: ToolchainsCheck): string {
  const wanted = `node ${c.wanted.node}${c.wanted.rust ? `, rust ${line(c.wanted.rust)}` : ''}`;
  const found = c.found
    ? `node ${line(c.found.node ?? '-')}${c.wanted.rust || c.found.rust ? `, rust ${line(c.found.rust ?? '-')}` : ''}`
    : '-';
  const fix = c.status === 'fail' && c.rule === 'toolchain-missing' ? '  run: factory vm toolchain sync' : '';
  return check('toolchains', c, `  wanted ${wanted}; found ${found}${fix}`);
}
