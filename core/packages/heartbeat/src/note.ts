// The value note (plan-v0.8 3.4, value §4): `judge` is the thin call to `@asf/value`'s judgement
// (spike VA-1's package, owner call option a) over this script's committed series, and
// `renderNote` writes `.factory/value/week-NN.md`. No run calls either (inv-76): the service opens
// the note as a pull request, and the client's CI can rerun both on the committed files.
//
// The note's text is built from the judgement's fixed fields, the series' numbers and the files'
// own dates; the one outside string, the app name, must pass `AppNameSchema`. An edit's author is
// whatever the caller passes (the service passes a commit, never a person's name).

import {
  AppNameSchema,
  maskLine,
  VALUE_NOTE_EVERY_WEEKS,
  VALUE_NOTE_PATH_RE,
  type ValueNoteData,
  type ValueVerdict,
} from '@asf/api';
import { type Revision, type ValueNote, judge as valueJudge, verdictLine } from '@asf/value';
import { FOOTER } from './render.js';
import { LABELS } from './rules.js';
import { baselineForValue, toWeekRows } from './simulate.js';
import type { HeartbeatNumber, SeriesRow } from './types.js';

export type { Revision, ValueNote };

export interface NoteInput {
  app: string;
  /** 12, 24, then every 12. */
  judgingWeek: number;
  /** The app's first run row (ISO date-time): its week is week 0. */
  firstRunAt: string;
  /** The forge history of `.factory/value/criteria.md`. */
  criteria: readonly Revision[];
  /** The forge history of `.factory/value/baseline.csv`, as committed (this script's series). */
  baseline: readonly Revision[];
  /** The series since install (series mode, phase `install`), covering weeks 5 to the judging week. */
  since: readonly SeriesRow[];
  /** Distinct reviewers in the judged weeks; unknown is read as under three. */
  reviewersInWindow?: number;
  /** The note's date: revisions merged after it are ignored. */
  asOf?: string;
  seed?: number;
}

/** `judge`: value §3's judgement over this script's files. Throws only on a week that is not 12, 24, 36, … */
export function judgeNote(i: NoteInput): ValueNote {
  return valueJudge({
    judgingWeek: i.judgingWeek,
    firstRunAt: i.firstRunAt,
    criteria: i.criteria,
    baseline: i.baseline.map((r) => ({ ...r, text: baselineForValue(r.text, i.app) })),
    since: toWeekRows(i.since, i.app),
    ...(i.reviewersInWindow === undefined ? {} : { reviewersInWindow: i.reviewersInWindow }),
    ...(i.asOf === undefined ? {} : { asOf: i.asOf }),
    ...(i.seed === undefined ? {} : { seed: i.seed }),
  });
}

/** `.factory/value/week-NN.md` for a judging week. */
export function notePath(week: number): string {
  if (!Number.isInteger(week) || week < VALUE_NOTE_EVERY_WEEKS || week % VALUE_NOTE_EVERY_WEEKS !== 0) {
    throw new RangeError(`no note at week ${week}`);
  }
  const path = `.factory/value/week-${String(week).padStart(2, '0')}.md`;
  if (!VALUE_NOTE_PATH_RE.test(path)) throw new RangeError(`no note at week ${week}`);
  return path;
}

/** The `value.note` event's words: the governing word and each judged number's word and standing. */
export function noteWords(note: ValueNote): Pick<ValueNoteData, 'governing' | 'words'> {
  return {
    governing: note.governingWord as ValueVerdict,
    words: note.verdicts.map((v) => ({ number: v.number, word: v.word as ValueVerdict, standing: v.standing })),
  };
}

/** A note line's cap: a verdict line carries its estimate, interval, counts and d. */
export const NOTE_LINE_MAX = 600;

const FACT_NUMBERS: readonly HeartbeatNumber[] = [1, 2, 3, 4, 5, 6, 7, 8];

function cell(r: SeriesRow | undefined): string {
  if (!r) return '-';
  if (r.value === null) return `none (${r.count})`;
  return `${Math.round(r.value * 100) / 100} (${r.count})`;
}

/** The note as markdown. Every line is masked and capped; no person, title or free text. */
export function renderNote(note: ValueNote, o: { app: string; since: readonly SeriesRow[] }): string {
  if (!AppNameSchema.safeParse(o.app).success) throw new RangeError('not an app name');
  const lines: string[] = [];
  const push = (l = '') => lines.push(l);
  push(`# Value note, week ${note.judgingWeek}: ${o.app}`);
  push();
  push(`Week 0 is ${note.week0}; judged weeks ${note.judgedWeeks.from} to ${note.judgedWeeks.to}; ${note.wording}.`);
  push(`Governing word: ${note.governingWord}.${note.termsAgreed ? '' : ' No term agreed.'}`);
  if (note.forced.length > 0) push(`Forced for every number: ${note.forced.join('; ')}.`);
  if (note.seasonCaveat) push('The baseline is under 52 weeks: it cannot show a season.');
  push();
  push('## Verdicts');
  push();
  if (note.verdicts.length === 0) push('Nothing judged.');
  for (const v of note.verdicts) {
    push(
      `- ${verdictLine({
        number: v.number,
        word: v.word,
        worse: v.worse,
        standing: v.standing,
        forced: v.forced,
        ...(v.estimate ? { estimate: v.estimate } : {}),
        counts: v.counts,
        ...(v.d ? { d: `${v.d.d.toFixed(4)}` } : {}),
      })}`,
    );
    for (const d of v.detail) push(`  - ${d}`);
  }
  if (note.dLine) {
    push();
    push(`Smallest detectable change, as pinned: ${note.dLine.pinned}`);
    if (note.dLine.pinned !== note.dLine.expected)
      push(`Smallest detectable change, as computed: ${note.dLine.expected}`);
  }
  const edits = [
    ...note.criteriaEdits.map((e) => ({ file: 'criteria.md', ...e })),
    ...note.baselineEdits.map((e) => ({ file: 'baseline.csv', ...e })),
  ];
  if (edits.length > 0) {
    push();
    push('## Edits since install');
    push();
    for (const e of edits) {
      const changed = e.changedPinnedLines.length > 0 ? `: ${e.changedPinnedLines.join(', ')}` : '';
      push(`- ${e.file} on ${e.mergedAt} by ${e.author}${changed}${e.voids ? ' (voids the verdict)' : ''}`);
    }
  }
  if (note.findings.length > 0) {
    push();
    push('## Findings');
    push();
    for (const f of note.findings) push(`- ${f.severity}${f.line ? ` (line ${f.line})` : ''}: ${f.message}`);
  }
  // Facts since install (value §4, 2): the heartbeat's numbers as series, value and count per week.
  const weeks = [...new Set(o.since.filter((r) => r.app === o.app).map((r) => r.week))].sort();
  if (weeks.length > 0) {
    push();
    push('## Facts since install (value, count)');
    push();
    push(`| Week | ${FACT_NUMBERS.map((n) => `${n} ${LABELS[n]}`).join(' | ')} |`);
    push(`|---|${FACT_NUMBERS.map(() => '---').join('|')}|`);
    for (const w of weeks) {
      const of = (n: HeartbeatNumber) =>
        o.since.find((r) => r.app === o.app && r.week === w && r.n === n && r.variant === 'all');
      push(`| ${w} | ${FACT_NUMBERS.map((n) => cell(of(n))).join(' | ')} |`);
    }
  }
  push();
  push(FOOTER);
  // Masked and capped like the digest's lines, keeping a list item's indent.
  const out = lines.map((l) => (l === '' ? '' : (/^ */.exec(l)?.[0] ?? '') + maskLine(l, NOTE_LINE_MAX)));
  return `${out.join('\n')}\n`;
}
