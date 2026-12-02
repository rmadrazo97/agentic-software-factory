// The pitch's fixed lines and the screening the skill applies to them. A pitch is one page of
// `- <Line>: <answer>` list lines; an answer still written `<like this>` is an open question.
// The lint applies this to the template and to the golden pitches, so the skill's rules
// (questions before a pitch, regulated and mobile off the path, off-list stacks) are pinned.

/** The design's lines, in order (docs/new-product/README.md, "The pitch"). */
export const PITCH_LINES = [
  'Problem',
  'One user',
  'Appetite',
  'First slice',
  'Not in scope',
  'Stack',
  'Bought services',
  'Data region',
  'Regulated data',
  'Mobile app',
  'Repo',
  'Monthly hosting ceiling',
] as const;
export type PitchLine = (typeof PITCH_LINES)[number];

/** The two screening lines: a `yes` on either leaves the standard path and a person decides. */
export const SCREENING_LINES = { 'Regulated data': 'regulated-data', 'Mobile app': 'mobile-app' } as const;
export type ScreeningReason = (typeof SCREENING_LINES)[keyof typeof SCREENING_LINES];
export const OFF_LIST = 'off-list';

const CHOICES: Partial<Record<PitchLine, readonly string[]>> = {
  'Regulated data': ['yes', 'no'],
  'Mobile app': ['yes', 'no'],
  Repo: ['public', 'private'],
};

export type PitchScreen =
  /** The page is not a pitch: a fixed line is missing, repeated or unknown, or a choice is invalid. */
  | { readonly outcome: 'invalid'; readonly problems: readonly string[] }
  /** Regulated data or a mobile app: off the standard path; a person decides. */
  | { readonly outcome: 'off-path'; readonly reasons: readonly ScreeningReason[] }
  /** Lines the owner has not answered: the skill returns these as questions, not a pitch. */
  | { readonly outcome: 'questions'; readonly open: readonly PitchLine[] }
  /** No stack reference matches: a person scaffolds by hand; no fixed appetite is promised. */
  | { readonly outcome: 'off-list'; readonly stack: string }
  /** The standard path, with the reference file to load (relative to the skill folder). */
  | { readonly outcome: 'standard'; readonly reference: string };

const LINE = /^- ([A-Za-z][A-Za-z ]*?):(?:\s(.*))?$/;
const PROMPT = /^<[^<>]*>$/;

export interface ParsedPitch {
  /** Each fixed line's answer, trimmed; null when the line is still its `<prompt>` or empty. */
  readonly answers: Readonly<Partial<Record<PitchLine, string | null>>>;
  readonly problems: readonly string[];
}

export function parsePitch(text: string): ParsedPitch {
  const answers: Partial<Record<PitchLine, string | null>> = {};
  const problems: string[] = [];
  text.split('\n').forEach((raw, i) => {
    const m = LINE.exec(raw.trimEnd());
    if (!m) return;
    const label = m[1] as string;
    if (!(PITCH_LINES as readonly string[]).includes(label)) {
      problems.push(`line ${i + 1}: "${label}" is not a pitch line`);
      return;
    }
    const line = label as PitchLine;
    if (line in answers) {
      problems.push(`line ${i + 1}: "${line}" appears twice`);
      return;
    }
    const value = (m[2] ?? '').trim();
    answers[line] = value === '' || PROMPT.test(value) ? null : value;
  });
  for (const line of PITCH_LINES) if (!(line in answers)) problems.push(`"${line}" is missing`);
  return { answers, problems };
}

/** The first word of an answer, lower-cased, without trailing punctuation. */
export function firstWord(answer: string): string {
  return (answer.split(/\s+/)[0] as string).toLowerCase().replace(/[.,;:!?)]+$/, '');
}

/** Screens one pitch. `referenceIds` are the stack reference ids the pack ships. */
export function screenPitch(text: string, referenceIds: readonly string[]): PitchScreen {
  const { answers, problems } = parsePitch(text);
  const invalid = [...problems];
  for (const [line, choices] of Object.entries(CHOICES) as [PitchLine, readonly string[]][]) {
    const answer = answers[line];
    if (answer != null && !choices.includes(firstWord(answer))) {
      invalid.push(`"${line}" must be answered ${choices.join(' or ')}`);
    }
  }
  if (invalid.length > 0) return { outcome: 'invalid', problems: invalid };

  const reasons = (Object.entries(SCREENING_LINES) as [PitchLine, ScreeningReason][])
    .filter(([line]) => answers[line] != null && firstWord(answers[line] as string) === 'yes')
    .map(([, reason]) => reason);
  if (reasons.length > 0) return { outcome: 'off-path', reasons };

  const open = PITCH_LINES.filter((line) => answers[line] == null);
  if (open.length > 0) return { outcome: 'questions', open };

  const stack = firstWord(answers.Stack as string);
  if (stack === OFF_LIST || !referenceIds.includes(stack)) return { outcome: 'off-list', stack };
  return { outcome: 'standard', reference: `references/stack-${stack}.md` };
}
