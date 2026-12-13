// The parked-question texts of plan-v0.3 §3.1 (invariant 21). Pure: no store, no forge.
// - The `question` text row (written by `Parked.park`, V3-10) is masked JSON: the questions in
//   order, `n` being the 1-based position. `{ questions: [...] }` is read the same way.
// - The `answer` text row (written here, read by a step's input and by the publisher's notes) is masked
//   JSON in `SpecInput.answers`' shape: `[{ n, question, answer }]`, a recommended answer resolved to
//   its text, so the step input needs no second lookup. An answer may also carry `remember`, which no
//   step input has.
import {
  type AnswerItem,
  MASK_RULES,
  type Mask,
  type ParkedAnswers as ParkedAnswersText,
  ParkedQuestionsSchema,
  type SpecQuestion,
  STEP_LIMITS,
  type StoredAnswers,
  StoredAnswersSchema,
} from '@asf/api';
import { z } from 'zod';

// The shared formats (api `ParkedQuestionsSchema`, `ParkedAnswersSchema`; request V3-9).
const ParkedTextSchema = z.union([ParkedQuestionsSchema, z.object({ questions: ParkedQuestionsSchema }).strict()]);

export type ParkedAnswers = ParkedAnswersText;

/** The parked questions of a `question` text row, or null when it is absent or not that shape. */
export function parseParkedQuestions(text: string | null): SpecQuestion[] | null {
  if (text === null) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const r = ParkedTextSchema.safeParse(raw);
  if (!r.success) return null;
  return Array.isArray(r.data) ? r.data : r.data.questions;
}

/** The answers of an `answer` text row with what to remember of them, or null when it is gone or not that shape. */
export function parseStoredAnswers(text: string | null): StoredAnswers | null {
  if (text === null) return null;
  try {
    return StoredAnswersSchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}

/** Masks and caps at `max` UTF-16 units (an ellipsis marks a cut); never empty. */
export function maskCapped(mask: Mask, text: string, max: number): string {
  let out = mask(text);
  if (out.length > max) {
    const cps = [...out];
    while (cps.length > 0 && cps.join('').length > max - 1) cps.pop();
    out = `${cps.join('')}…`;
  }
  return out.length > 0 ? out : '-';
}

/**
 * Every parked question answered exactly once (§3.1 step 3: all at once), else null: a missing,
 * repeated or out-of-range `n`. Texts are masked here; a recommended answer is the question's own
 * (already masked when parked, masked again).
 */
export function resolveAnswers(
  questions: readonly SpecQuestion[],
  answers: readonly AnswerItem[],
  mask: Mask,
): ParkedAnswers | null {
  if (answers.length !== questions.length) return null;
  const byN = new Map<number, AnswerItem>();
  for (const a of answers) {
    if (a.n < 1 || a.n > questions.length || byN.has(a.n)) return null;
    byN.set(a.n, a);
  }
  const out: ParkedAnswers = [];
  for (const [i, q] of questions.entries()) {
    const a = byN.get(i + 1);
    if (!a) return null;
    out.push({
      n: i + 1,
      question: maskCapped(mask, q.text, STEP_LIMITS.question),
      answer: maskCapped(mask, 'text' in a ? a.text : q.recommended, STEP_LIMITS.answer),
    });
  }
  return out;
}

/** The answer of a question that suggests none, when the owner accepts without answering it. */
export const NO_ANSWER = 'No answer given: use your judgement.';

/** What masking leaves in place of a value. Alone in the brackets it is no suggestion: the value is gone. */
const MASK_TOKENS: ReadonlySet<string> = new Set([
  ...MASK_RULES.flatMap((r) => (typeof r.replace === 'string' ? [r.replace] : [])),
  // The rules that replace by a function.
  '[card]',
  '[masked]',
]);

/**
 * The suggested answer of a draft's question: the text of its trailing `[...]`, or null. The same split
 * as the console's, so what a person saw as the suggestion is what the run gets.
 */
export function suggestedAnswer(question: string): string | null {
  const m = /^([\s\S]*?)\s*\[([^[\]]*)\]\s*$/.exec(question);
  const suggested = m?.[2]?.trim() ?? '';
  if (!m?.[1]?.trim() || suggested === '' || MASK_TOKENS.has(`[${suggested}]`)) return null;
  return suggested;
}

/** The answers of a plain accept, stored as an adjust's own are: each question with its suggestion. */
export function suggestedAnswers(questions: readonly string[], mask: Mask) {
  const parked: SpecQuestion[] = questions.map((q) => {
    const text = maskCapped(mask, q, STEP_LIMITS.question);
    return { text, recommended: suggestedAnswer(text) ?? NO_ANSWER };
  });
  const all = parked.map((_, i) => ({ n: i + 1, recommended: true as const }));
  const resolved = parked.length > 0 ? resolveAnswers(parked, all, mask) : null;
  if (!resolved) return null;
  return {
    maskedQuestionsJson: JSON.stringify(parked),
    maskedAnswersJson: JSON.stringify(resolved),
    count: resolved.length,
  };
}
