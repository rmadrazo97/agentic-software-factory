// Golden step inputs and outputs (`golden/<kind>/<case>/`). Hand-written, not recorded: they pin
// what each skill is meant to return and must parse against the `api` shapes, so a shape change
// that breaks the skills' contract fails the pack lint.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  BuildInputSchema,
  FixInputSchema,
  OnboardInputSchema,
  type ReviewBrief,
  SpecInputSchema,
  STEP_KINDS,
  STEP_LIMITS,
  STEP_OUTPUT_SCHEMAS,
  type StepKind,
  type VerifyInput,
  VerifyInputSchema,
} from '@asf/api';
import type { z } from 'zod';
import { GOLDEN_DIR } from './layout.js';
import type { PackProblem } from './problems.js';
import { checkText } from './text-rules.js';

const INPUT_SCHEMAS: Readonly<Record<Exclude<StepKind, 'triage'>, z.ZodType>> = {
  build: BuildInputSchema,
  fix: FixInputSchema,
  verify: VerifyInputSchema,
  spec: SpecInputSchema,
  onboard: OnboardInputSchema,
};
/**
 * V3-0 placeholder (wave A): step kinds v0.3 added whose golden cases V3-4 writes. Until then a
 * missing case for them is not a problem; any case that exists is checked as usual.
 */
const GOLDEN_OPTIONAL_KINDS: readonly StepKind[] = ['spec', 'onboard'];
const REQUEST_FILE = 'request.txt';
const INPUT_FILE = 'input.json';
const OUTPUT_FILE = 'output.json';

function issues(e: z.ZodError): string {
  return e.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
}

function listDirs(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((n) => statSync(join(dir, n)).isDirectory())
      .sort();
  } catch {
    return [];
  }
}

/** The verify skill's own rules, applied to its golden pairs. */
function verifyConsistency(input: VerifyInput, output: ReviewBrief): string[] {
  const out: string[] = [];
  const want = input.brief.acceptance;
  const got = output.acceptance.map((a) => a.criterion);
  if (want.length !== got.length || want.some((c, i) => c !== got[i])) {
    out.push('acceptance must hold one entry per brief criterion, in order, with the text copied exactly');
  }
  if (output.verdict === 'pass') {
    if (output.acceptance.some((a) => a.met !== 'yes')) out.push('a pass needs every criterion met: yes');
    if (input.diffTruncated) out.push('a pass is impossible on a truncated diff');
    if (input.checks.some((c) => c.status !== 'success' && c.status !== 'neutral')) {
      out.push('a pass needs no failed or pending check');
    }
  }
  if (output.acceptance.some((a) => a.met === 'no') && output.verdict !== 'fail')
    out.push('a criterion met: no means fail');
  return out;
}

export function checkGolden(root: string): PackProblem[] {
  const problems: PackProblem[] = [];
  const add = (file: string, rule: PackProblem['rule'], message: string, line = 0) =>
    problems.push({ file, line, rule, message });
  const dir = join(root, GOLDEN_DIR);

  for (const name of listDirs(dir)) {
    if (!(STEP_KINDS as readonly string[]).includes(name))
      add(`${GOLDEN_DIR}/${name}`, 'golden-unknown', 'not a step kind');
  }

  for (const kind of STEP_KINDS) {
    const cases = listDirs(join(dir, kind));
    if (cases.length === 0 && !GOLDEN_OPTIONAL_KINDS.includes(kind))
      add(`${GOLDEN_DIR}/${kind}`, 'golden-missing', `no golden case for ${kind}`);
    for (const c of cases) {
      const base = `${GOLDEN_DIR}/${kind}/${c}`;
      const read = (file: string): string | null => {
        try {
          return readFileSync(join(root, base, file), 'utf8');
        } catch {
          add(`${base}/${file}`, 'golden-missing', 'the file is missing');
          return null;
        }
      };
      const json = (file: string, rule: 'golden-input' | 'golden-output'): unknown => {
        const text = read(file);
        if (text === null) return undefined;
        problems.push(
          ...checkText(`${base}/${file}`, text, { forgeNeutral: false }).filter((p) => p.rule !== 'vendor-name'),
        );
        try {
          return JSON.parse(text);
        } catch (e) {
          add(`${base}/${file}`, rule, `not valid JSON: ${(e as Error).message}`);
          return undefined;
        }
      };

      let input: unknown;
      if (kind === 'triage') {
        const request = read(REQUEST_FILE);
        if (request !== null && (request.trim() === '' || request.length > STEP_LIMITS.requestText)) {
          add(
            `${base}/${REQUEST_FILE}`,
            'golden-input',
            `the request must hold 1 to ${STEP_LIMITS.requestText} characters`,
          );
        }
      } else {
        input = json(INPUT_FILE, 'golden-input');
        if (input !== undefined) {
          const parsed = INPUT_SCHEMAS[kind].safeParse(input);
          if (!parsed.success)
            add(`${base}/${INPUT_FILE}`, 'golden-input', `fails the ${kind} input shape: ${issues(parsed.error)}`);
          else if ((parsed.data as { kind: string }).kind !== kind)
            add(`${base}/${INPUT_FILE}`, 'golden-input', `kind must be ${kind}`);
          else input = parsed.data;
        }
      }

      const output = json(OUTPUT_FILE, 'golden-output');
      if (output === undefined) continue;
      const parsed = STEP_OUTPUT_SCHEMAS[kind].safeParse(output);
      if (!parsed.success) {
        add(`${base}/${OUTPUT_FILE}`, 'golden-output', `fails the ${kind} output shape: ${issues(parsed.error)}`);
        continue;
      }
      if (kind === 'verify' && VerifyInputSchema.safeParse(input).success) {
        for (const m of verifyConsistency(input as VerifyInput, parsed.data as ReviewBrief)) {
          add(`${base}/${OUTPUT_FILE}`, 'golden-consistency', m);
        }
      }
    }
  }
  return problems;
}
