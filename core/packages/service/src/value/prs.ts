// The value pull requests (plan-v0.8 3.4, value §1, §4; inv-76). The service, never a run, opens
// them on the control repo, on `factory/value/*` branches; people merge them (`.factory/**` is an
// always-human path) and the service never calls the forge's merge for one.
// - The baseline pull request, once the app's onboarding is merged and before its first run row
//   (an app configured by hand gets none: its notes read "no baseline agreed"): `criteria.md` (the template, its d
//   line computed by `simulate`) and `baseline.csv` (series mode over the last year's history).
//   Opened once: an existing branch or merged files are left as they are.
// - The note pull request, at week 12, 24, then every 12 after week 0: `week-NN.md` from
//   `judgeNote` over the files as merged and the series since install, with one `value.note` row
//   (the digest's line). Opened once per week: the row is the record.
// Every read fails closed: nothing unreadable is opened, and the next tick tries again.
import {
  isoWeekOf as apiIsoWeekOf,
  type EffectiveConfig,
  type Repo,
  type ValueNoteData,
  ValueNoteDataSchema,
} from '@asf/api';
import {
  addWeeks,
  isoWeekOf,
  judgeNote,
  notePath,
  noteSchedule,
  noteWords,
  renderNote,
  series,
  seriesToCsv,
  simulate,
  weekIndex,
  weekStart,
} from '@asf/heartbeat';
import { commitFiles, ForgeError } from '@asf/seams';
import { parseJudgedNumbers, renderCriteriaTemplate } from '@asf/value';
import type { ServiceContext } from '../context.js';
import { prUrl } from '../intake/common.js';
import { createScratch } from '../publish/git-objects.js';
import { firstRunAt, gatherFacts } from './facts.js';
import { BASELINE_PATH, CRITERIA_PATH, fileHistory, valueApp } from './files.js';

const WEEK_MS = 7 * 86_400_000;
/** The history the baseline covers *(ours: a year shows a season where it exists, value §3)*. */
export const BASELINE_WEEKS = 52;
/** The judged numbers the template proposes *(ours; value "Defaults per size": 3, guarded)*. */
export const DEFAULT_JUDGED_NUMBERS = 'primary 3 down; guard 3 margin 2 points';
export const BASELINE_BRANCH = 'factory/value/baseline';

export type ValuePrDeps = Pick<ServiceContext, 'forge' | 'store' | 'tracker' | 'config' | 'clock' | 'log' | 'factory'>;

export function noteBranch(week: number): string {
  return `factory/value/week-${String(week).padStart(2, '0')}`;
}

/** Commits `files` on the control repo's protected head and opens the pull request; an existing branch is reused, never moved. */
async function openOnControl(
  ctx: ValuePrDeps,
  i: { branch: string; files: Record<string, string>; title: string; body: string; message: string },
): Promise<number> {
  const control = ctx.config.controlRepo;
  const existing = (await ctx.forge.listBranches(control)).find((b) => b.name === i.branch);
  if (!existing) {
    const base = await ctx.forge.readProtected(control, Object.keys(i.files));
    const { gitDir } = await ctx.forge.mirror(control);
    const scratch = await createScratch(gitDir);
    try {
      const commit = await commitFiles(scratch.gitDir, { parent: base.commit, files: i.files, message: i.message });
      await ctx.forge.push(control, scratch.gitDir, commit, i.branch, null);
    } finally {
      await scratch.cleanup();
    }
  }
  const pr = await ctx.forge.openOrUpdatePR(control, { branch: i.branch, title: i.title, body: i.body });
  return pr.number;
}

/** The baseline series of one app: series mode over the history before `now`, phase `baseline`. */
export async function baselineSeries(ctx: ValuePrDeps, config: EffectiveConfig, target: { app: string; repo: Repo }) {
  const now = ctx.clock.now();
  const to = addWeeks(isoWeekOf(now), -1);
  const from = addWeeks(to, -(BASELINE_WEEKS - 1));
  const { input } = await gatherFacts(ctx, {
    config,
    apps: [target],
    from: weekStart(from),
    asOf: now,
    phase: 'baseline',
  });
  return series(input, { from, to, asOf: now, phase: 'baseline', apps: [target.app] });
}

/**
 * Opens the baseline pull request when it is due: one app, onboarded (its onboarding item merged),
 * no first run row yet, the files not both merged, no branch yet. Returns the pull request
 * number, or null when nothing was due.
 */
export async function openBaselinePr(ctx: ValuePrDeps): Promise<number | null> {
  const config = ctx.factory.current();
  if (!config) return null;
  const target = valueApp(config);
  if (!target) return null;
  // "At onboarding" (3.4): only an app a person onboarded through the factory gets one.
  const onboarded = await ctx.store.listWorkItems({ states: ['merged'], app: target.app, limit: 1000 });
  if (!onboarded.some((i) => i.route === 'onboard')) return null;
  const control = ctx.config.controlRepo;
  const merged = await ctx.forge.readProtected(control, [CRITERIA_PATH, BASELINE_PATH]);
  if (merged.files.get(CRITERIA_PATH) && merged.files.get(BASELINE_PATH)) return null;
  if ((await ctx.forge.listBranches(control)).some((b) => b.name === BASELINE_BRANCH)) return null;
  // After the first run row a baseline can no longer be agreed (value §1): nothing to open.
  if ((await firstRunAt(ctx, [target.app], ctx.clock.now())).get(target.app)) return null;
  const rows = await baselineSeries(ctx, config, target);
  const judged = parseJudgedNumbers(DEFAULT_JUDGED_NUMBERS);
  if (typeof judged === 'string') throw new Error(judged);
  const criteria = renderCriteriaTemplate({
    app: target.app,
    judgedNumbers: DEFAULT_JUDGED_NUMBERS,
    dLine: simulate(rows, target.app, judged),
  });
  const n = await openOnControl(ctx, {
    branch: BASELINE_BRANCH,
    files: { [CRITERIA_PATH]: criteria, [BASELINE_PATH]: seriesToCsv(rows) },
    title: `Value criteria and baseline: ${target.app}`,
    message: `Value criteria and baseline for ${target.app}`,
    body: [
      `The value criteria and the baseline series for \`${target.app}\` (value §1).`,
      '',
      '- `baseline.csv` is the heartbeat script’s weekly series over the history before install, with counts.',
      '- `criteria.md` is a template: write the outcome, the terms and the constants, and merge it before the first run.',
      '- The smallest detectable change line is computed from the baseline: do not type it. Changing the judged numbers changes it; ask for a new one.',
      '- After the first run, an edit to the first three lines voids every verdict.',
      '',
      'The factory never merges this pull request. Without it merged before the first run, every note reads "cannot tell: no baseline agreed before install".',
    ].join('\n'),
  });
  ctx.log.info('value.baseline_opened', { app: target.app, pr: n });
  return n;
}

/**
 * The note due now, if any: the highest note week (12, 24, 36, ...) at or below the last whole
 * week's index from week 0, judged as of that week's end. v0.8 correctness review 10: it stays due
 * until the next note week, so an outage or a forge failure across week 12 delays the note rather
 * than losing it (`openNotePr` opens it once: its `value.note` row).
 */
export function dueNote(first: Date | null, now: Date): { week: number; lastWeek: string } | null {
  const current = addWeeks(isoWeekOf(now), -1);
  const index = weekIndex(current, first);
  if (index === null) return null;
  for (let week = index; week >= 0 && week > index - NOTE_STEP_WEEKS; week -= 1) {
    if (noteSchedule(week).due) return { week, lastWeek: addWeeks(current, week - index) };
  }
  return null;
}

/** Note weeks are this far apart (heartbeat's `noteSchedule`: 12, 24, then every 12). */
const NOTE_STEP_WEEKS = 12;

/** Opens the week's note pull request and writes its `value.note` row, once per week. Returns the row's data or null. */
export async function openNotePr(ctx: ValuePrDeps): Promise<ValueNoteData | null> {
  const config = ctx.factory.current();
  if (!config) return null;
  const target = valueApp(config);
  if (!target) return null;
  const now = ctx.clock.now();
  const first = (await firstRunAt(ctx, [target.app], now)).get(target.app) ?? null;
  const due = dueNote(first, now);
  if (!due || !first) return null;
  const done = await ctx.store.digestRows({
    from: new Date(0),
    to: new Date(now.getTime() + 60_000),
    events: ['value.note'],
    limit: 50_000,
  });
  if (done.some((r) => r.event === 'value.note' && r.data.app === target.app && r.data.week === due.week)) return null;

  const week0 = apiIsoWeekOf(first);
  const asOf = new Date(weekStart(due.lastWeek).getTime() + WEEK_MS);
  const gathered = await gatherFacts(ctx, {
    config,
    apps: [target],
    from: weekStart(week0),
    asOf,
    phase: 'install',
  });
  const since = series(gathered.input, { from: week0, to: due.lastWeek, asOf, phase: 'install', apps: [target.app] });
  const control = ctx.config.controlRepo;
  const note = judgeNote({
    app: target.app,
    judgingWeek: due.week,
    firstRunAt: first.toISOString(),
    criteria: await fileHistory(ctx.forge, control, CRITERIA_PATH),
    baseline: await fileHistory(ctx.forge, control, BASELINE_PATH),
    since,
    reviewersInWindow: gathered.reviewersBetween(weekStart(addWeeks(week0, 5)), asOf),
    asOf: asOf.toISOString(),
  });
  const path = notePath(due.week);
  const n = await openOnControl(ctx, {
    branch: noteBranch(due.week),
    files: { [path]: renderNote(note, { app: target.app, since }) },
    title: `Value note, week ${due.week}: ${target.app} (${note.governingWord})`,
    message: `Value note for ${target.app}, week ${due.week}`,
    body: [
      `The value note for \`${target.app}\` at week ${due.week} (value §4), computed by the service from the files as merged and the series since install.`,
      '',
      `Governing word: **${note.governingWord}**. Every word carries its interval and counts in the file.`,
      '',
      'The factory never merges this pull request; the client can rerun the script on the committed files.',
    ].join('\n'),
  });
  const data = ValueNoteDataSchema.parse({
    app: target.app,
    week: due.week,
    path,
    prUrl: prUrl(control, n),
    ...noteWords(note),
  });
  await ctx.store.appendLog({
    event: 'value.note',
    data,
    workItemId: null,
    runId: null,
    stepId: null,
    decision: 'info',
    reason: null,
    actor: 'service',
  });
  ctx.log.info('value.note_opened', { app: target.app, week: due.week, pr: n, governing: data.governing });
  return data;
}

/** True for a forge refusal the next tick may not cure by itself (logged as such). */
export function isForgeRefusal(e: unknown): boolean {
  return e instanceof ForgeError && ['refused-branch', 'head-moved', 'not-fast-forward'].includes(e.code);
}
