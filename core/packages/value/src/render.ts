// Text the judgement owns: the d line of criteria.md, the criteria template the onboarding pull
// request opens, and one verdict line per judged number. The rest of the note (charts, facts, cost)
// is the heartbeat's renderer (V8-5); these lines are here because the void rule and the
// "never claimed" table (docs/value §6) depend on their exact text.

import { REQUIRED_CONSTANTS, TERM_CANNOT_TELL, TERM_NO_BETTER } from './criteria.js';
import type { DOutcome } from './simulate.js';
import { type JudgedNumber, NUMBER_NAMES, SINCE_INSTALL } from './types.js';

/** d in display units: points for number 3, percent of the wait for number 4. */
export function dDisplay(number: JudgedNumber, d: number): string {
  return number === 3
    ? `${(d * 100).toFixed(2)} points`
    : `${((1 - Math.exp(-d)) * 100).toFixed(1)}% (ln ${d.toFixed(3)})`;
}

/**
 * The "Smallest detectable change" value: per judged number, d at weeks 12 and 24. The judge
 * recomputes it from the pinned baseline; a different text means the line was typed or edited.
 */
export function renderDLine(outcomes: readonly DOutcome[]): string {
  if (outcomes.length === 0) return 'nothing judged';
  const byNumber = new Map<JudgedNumber, DOutcome[]>();
  for (const o of outcomes) byNumber.set(o.number, [...(byNumber.get(o.number) ?? []), o]);
  const parts: string[] = [];
  for (const number of [...byNumber.keys()].sort()) {
    const list = (byNumber.get(number) ?? []).sort((a, b) => a.horizon - b.horizon);
    if (list.some((o) => 'short' in o)) {
      parts.push(`number ${number}: not computable (the baseline is short)`);
      continue;
    }
    const items = list.map((o) => ('short' in o ? '' : `${dDisplay(number, o.d)} at week ${o.horizon}`));
    parts.push(`number ${number}: ${items.join(', ')}`);
  }
  return parts.join('; ');
}

export interface TemplateInput {
  app: string;
  judgedNumbers: string;
  dLine: string;
  excludedWeeks?: string;
}

/** criteria.md as the onboarding pull request opens it. People fill the blanks and merge it. */
export function renderCriteriaTemplate(input: TemplateInput): string {
  return [
    `# Value criteria: ${input.app}`,
    '',
    '<!-- The first three lines are pinned at install: editing any of them later voids the verdict. -->',
    'Outcome: <the business reason, in your words>',
    `Judged numbers: ${input.judgedNumbers}`,
    `Smallest detectable change: ${input.dLine}`,
    `Excluded weeks: ${input.excludedWeeks ?? 'none'}`,
    '',
    '<!-- Hires, re-organisations, big releases: dated, listed, never removed. -->',
    'Other changes:',
    '',
    'Terms:',
    `- ${TERM_NO_BETTER}: `,
    `- ${TERM_CANNOT_TELL}: `,
    '',
    '<!-- One per line: "reverts at most <n>", "monthly spend at most <p>% of reference", "exit checks done". -->',
    'Plain facts:',
    '',
    'Constants:',
    ...REQUIRED_CONSTANTS.map((c) => `- ${c}: `),
    '',
  ].join('\n');
}

export interface VerdictLineInput {
  number: JudgedNumber;
  word: string;
  worse: boolean;
  standing: 'binding' | 'provisional';
  forced: readonly string[];
  /** Display-unit estimate and interval, when computed. */
  estimate?: { value: number; lo: number; hi: number; unit: 'points' | '%' };
  counts: { judgedWeeks: number; judgedEvents: number; baselineWeeks: number; baselineEvents: number };
  d?: string;
}

function signed(x: number, digits: number): string {
  const s = x.toFixed(digits);
  return x > 0 ? `+${s}` : s;
}

/**
 * One line per judged number. Every figure carries its interval and counts (docs/value §6: never a
 * percentage without interval and count), and the line always says "since install".
 */
export function verdictLine(v: VerdictLineInput): string {
  const head =
    v.word === 'cannot tell' && v.forced.length > 0
      ? `cannot tell: ${v.forced.join('; ')}`
      : v.word === 'no better' && v.worse
        ? 'no better: worse'
        : v.word;
  const standing = v.standing === 'provisional' ? ' (provisional: "better" stands from week 24)' : '';
  const name = `number ${v.number}, ${NUMBER_NAMES[v.number]}${v.number === 4 ? ' (client-controlled)' : ''}`;
  const c = v.counts;
  const counts = `${c.judgedEvents} events in ${c.judgedWeeks} judged weeks against ${c.baselineEvents} in ${c.baselineWeeks} baseline weeks`;
  const est = v.estimate
    ? `${signed(v.estimate.value, 2)} ${v.estimate.unit} (95% interval ${signed(v.estimate.lo, 2)} to ${signed(v.estimate.hi, 2)})`
    : 'no estimate';
  const d = v.d ? `, d ${v.d}` : '';
  return `${name}: ${head}${standing}. ${est}, ${counts}${d}; ${SINCE_INSTALL}.`;
}
