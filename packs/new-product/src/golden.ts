// Golden pitches (`golden/pitch/<case>/{pitch.md,expected.json}`). Hand-written: each pins what
// the skill's screening returns for one page, so a change to the fixed lines, the screening
// order or the stack references that changes an outcome fails the pack lint.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { findHiddenText } from '@asf/api';
import { z } from 'zod';
import { GOLDEN_PITCH_DIR } from './layout.js';
import { PITCH_LINES, type PitchScreen, screenPitch } from './pitch.js';
import type { PackProblem } from './problems.js';

const PITCH_FILE = 'pitch.md';
const EXPECTED_FILE = 'expected.json';

/** The shape of `expected.json`: one `PitchScreen`. */
export const PitchScreenSchema: z.ZodType<PitchScreen> = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('invalid'), problems: z.array(z.string()).min(1) }).strict(),
  z
    .object({ outcome: z.literal('off-path'), reasons: z.array(z.enum(['regulated-data', 'mobile-app'])).min(1) })
    .strict(),
  z.object({ outcome: z.literal('questions'), open: z.array(z.enum(PITCH_LINES)).min(1) }).strict(),
  z.object({ outcome: z.literal('off-list'), stack: z.string().min(1) }).strict(),
  z.object({ outcome: z.literal('standard'), reference: z.string().min(1) }).strict(),
]);

function listDirs(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((n) => statSync(join(dir, n)).isDirectory())
      .sort();
  } catch {
    return [];
  }
}

export function checkGolden(root: string, referenceIds: readonly string[]): PackProblem[] {
  const problems: PackProblem[] = [];
  const add = (file: string, rule: PackProblem['rule'], message: string, line = 0) =>
    problems.push({ file, line, rule, message });
  const cases = listDirs(join(root, GOLDEN_PITCH_DIR));
  if (cases.length === 0) add(GOLDEN_PITCH_DIR, 'golden-missing', 'no golden pitch');
  const seen = new Set<string>();

  for (const c of cases) {
    const base = `${GOLDEN_PITCH_DIR}/${c}`;
    const read = (file: string): string | null => {
      try {
        return readFileSync(join(root, base, file), 'utf8');
      } catch {
        add(`${base}/${file}`, 'golden-missing', 'the file is missing');
        return null;
      }
    };
    const pitch = read(PITCH_FILE);
    const expectedText = read(EXPECTED_FILE);
    if (pitch === null || expectedText === null) continue;
    for (const hit of findHiddenText(pitch)) add(`${base}/${PITCH_FILE}`, 'hidden-text', `${hit.kind}`, hit.line);

    let expected: unknown;
    try {
      expected = JSON.parse(expectedText);
    } catch (e) {
      add(`${base}/${EXPECTED_FILE}`, 'golden-input', `not valid JSON: ${(e as Error).message}`);
      continue;
    }
    const parsed = PitchScreenSchema.safeParse(expected);
    if (!parsed.success) {
      add(`${base}/${EXPECTED_FILE}`, 'golden-input', `not a pitch screening: ${parsed.error.issues[0]?.message}`);
      continue;
    }
    seen.add(parsed.data.outcome);
    const actual = screenPitch(pitch, referenceIds);
    if (!isDeepStrictEqual(actual, parsed.data)) {
      add(`${base}/${EXPECTED_FILE}`, 'golden-output', `screening returned ${JSON.stringify(actual)}`);
    }
  }
  for (const outcome of ['standard', 'questions', 'off-path', 'off-list', 'invalid'] as const) {
    if (cases.length > 0 && !seen.has(outcome))
      add(GOLDEN_PITCH_DIR, 'golden-missing', `no golden case for ${outcome}`);
  }
  return problems;
}
