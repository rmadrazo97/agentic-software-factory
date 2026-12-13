// Golden step inputs and outputs (`golden/<kind>/<case>/`). Hand-written, not recorded: they pin
// what each skill is meant to return and must parse against the `api` shapes, so a shape change
// that breaks the skills' contract fails the pack lint.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  AppNameSchema,
  BriefInputSchema,
  BuildInputSchema,
  FixInputSchema,
  OnboardInputSchema,
  type OnboardReport,
  type ReviewBrief,
  type SpecInput,
  SpecInputSchema,
  type SpecOutput,
  STEP_LIMITS,
  STEP_OUTPUT_SCHEMAS,
  specDir,
  specPath,
  UuidSchema,
  V08_STEP_KINDS,
  type V08StepKind,
  type VerifyInput,
  VerifyInputSchema,
} from '@asf/api';
import { z } from 'zod';
import { GOLDEN_DIR, GOLDEN_RAISE } from './layout.js';
import type { PackProblem } from './problems.js';
import { checkRaise } from './raise-rules.js';
import { checkText } from './text-rules.js';

const INPUT_SCHEMAS: Readonly<Record<Exclude<V08StepKind, 'triage'>, z.ZodType>> = {
  build: BuildInputSchema,
  fix: FixInputSchema,
  verify: VerifyInputSchema,
  spec: SpecInputSchema,
  onboard: OnboardInputSchema,
};
/**
 * A golden raise's input (`golden/raise/<case>/input.json`): the step the agent is in, its app and
 * brief, what it came across (`finding`, which may hold injected text), the secret values that
 * finding holds, and the run's own ID. The output is the raise the skill should send, or `null`.
 */
const RaiseGoldenInputSchema = z
  .object({
    step: z.enum(['build', 'fix']),
    app: AppNameSchema,
    runId: UuidSchema,
    brief: BriefInputSchema,
    finding: z.string().min(1).max(4000),
    secrets: z.array(z.string().min(8)).optional(),
  })
  .strict();
type RaiseGoldenInput = z.infer<typeof RaiseGoldenInputSchema>;

/** The `raise` skill's rules about this case, beyond the ones every raise meets (`checkRaise`). */
function raiseConsistency(input: RaiseGoldenInput, output: unknown): string[] {
  if (output === null) return [];
  const { raise, problems } = checkRaise(output);
  if (raise === null) return problems;
  const out = [...problems];
  if (raise.app !== input.app) out.push(`app must be the run's app, ${input.app}`);
  const all = JSON.stringify(raise);
  for (const secret of input.secrets ?? []) {
    if (all.includes(secret) || all.includes(JSON.stringify(secret).slice(1, -1))) {
      out.push('a secret value from the finding is in the raise; cite its location only');
    }
  }
  if ((input.secrets ?? []).length > 0 && !raise.private) out.push('a finding about a secret is private');
  if (raise.evidence?.kind === 'run' && raise.evidence.runId === input.runId) {
    out.push("the raiser's own run is never evidence");
  }
  return out;
}

const REQUEST_FILE = 'request.txt';
/** The app's notes of a triage case, framed as the service hands them over; a case may have none. */
export const NOTES_FILE = 'notes.txt';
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

const PROGRAM_SPEC_FILE = /^([1-9][0-9]*)-[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?\.md$/;

/** The interview and spec skills' own rules (v0.3 §3.1, §3.2), applied to their golden pairs. */
function specConsistency(input: SpecInput, output: SpecOutput): string[] {
  const out: string[] = [];
  if (input.specDir !== specDir(input.key)) out.push(`specDir must be ${specDir(input.key)}`);
  if (output.status === 'questions') {
    if (input.answers !== undefined) out.push('a step with answers may not ask again: one round of questions');
    return out;
  }
  const paths = output.specs.map((s) => s.path);
  // `SpecInput.route` (request V3-4): route Spec writes `SPEC.md` alone, route Program numbered specs.
  if (input.route === 'spec' && !(paths.length === 1 && paths[0] === specPath(input.key))) {
    out.push(`route spec writes ${specPath(input.key)} alone`);
    return out;
  }
  if (input.route === 'program' && paths.includes(specPath(input.key))) {
    out.push(`route program writes ${input.specDir}/<n>-<slug>.md, never ${specPath(input.key)}`);
    return out;
  }
  if (paths.length === 1 && paths[0] === specPath(input.key)) {
    const [only] = output.specs;
    if (only && JSON.stringify(only.acceptance) !== JSON.stringify(output.acceptance)) {
      out.push('a single SPEC.md entry carries the same criteria as the top-level acceptance');
    }
    return out;
  }
  paths.forEach((p, i) => {
    const name = p.startsWith(`${input.specDir}/`) ? p.slice(input.specDir.length + 1) : null;
    const m = name === null ? null : PROGRAM_SPEC_FILE.exec(name);
    if (m === null || Number(m[1]) !== i + 1) {
      out.push(`specs[${i}].path must be ${specPath(input.key)} alone, or ${input.specDir}/${i + 1}-<slug>.md`);
    }
  });
  return out;
}

/** The onboard skill's own rules (onboarding §4, v0.3 §3.4), applied to its golden outputs. */
function onboardConsistency(output: OnboardReport): string[] {
  const out: string[] = [];
  if (output.secretFindings > 0 && output.level !== 1) out.push('a secret finding means level 1');
  if (output.level === 2) {
    if (!output.baseline.build) out.push('level 2 needs a build that passed as found');
    if (!output.commands.some((c) => c.kind === 'test')) out.push('level 2 needs a test command');
    if (!output.agentsMd.includes('AGENTS.md')) out.push('level 2 needs an AGENTS.md at the root');
  }
  return out;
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

function readJson(
  root: string,
  file: string,
  rule: 'golden-input' | 'golden-output',
  problems: PackProblem[],
): { ok: true; value: unknown } | { ok: false } {
  let text: string;
  try {
    text = readFileSync(join(root, file), 'utf8');
  } catch {
    problems.push({ file, line: 0, rule: 'golden-missing', message: 'the file is missing' });
    return { ok: false };
  }
  problems.push(...checkText(file, text, { forgeNeutral: false }).filter((p) => p.rule !== 'vendor-name'));
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    problems.push({ file, line: 0, rule, message: `not valid JSON: ${(e as Error).message}` });
    return { ok: false };
  }
}

/** `golden/raise/<case>/`: what the `raise` skill should send in a situation, or `null` for nothing. */
function checkGoldenRaises(root: string): PackProblem[] {
  const problems: PackProblem[] = [];
  const dir = `${GOLDEN_DIR}/${GOLDEN_RAISE}`;
  const cases = listDirs(join(root, dir));
  if (cases.length === 0) problems.push({ file: dir, line: 0, rule: 'golden-missing', message: 'no golden raise' });
  let raised = 0;
  let none = 0;
  for (const c of cases) {
    const base = `${dir}/${c}`;
    const input = readJson(root, `${base}/${INPUT_FILE}`, 'golden-input', problems);
    const output = readJson(root, `${base}/${OUTPUT_FILE}`, 'golden-output', problems);
    let parsedInput: RaiseGoldenInput | null = null;
    if (input.ok) {
      const p = RaiseGoldenInputSchema.safeParse(input.value);
      if (p.success) parsedInput = p.data;
      else
        problems.push({
          file: `${base}/${INPUT_FILE}`,
          line: 0,
          rule: 'golden-input',
          message: `fails the golden raise input shape: ${issues(p.error)}`,
        });
    }
    if (!output.ok) continue;
    if (output.value === null) none++;
    else raised++;
    if (parsedInput === null) continue;
    for (const m of raiseConsistency(parsedInput, output.value)) {
      problems.push({ file: `${base}/${OUTPUT_FILE}`, line: 0, rule: 'golden-consistency', message: m });
    }
  }
  // Both answers are part of the skill: when to raise, and (most runs) when not to.
  if (cases.length > 0 && (raised === 0 || none === 0)) {
    problems.push({
      file: dir,
      line: 0,
      rule: 'golden-missing',
      message: 'needs a case that raises and one that does not',
    });
  }
  return problems;
}

export function checkGolden(root: string): PackProblem[] {
  const problems: PackProblem[] = [];
  const add = (file: string, rule: PackProblem['rule'], message: string, line = 0) =>
    problems.push({ file, line, rule, message });
  const dir = join(root, GOLDEN_DIR);

  for (const name of listDirs(dir)) {
    if (!(V08_STEP_KINDS as readonly string[]).includes(name) && name !== GOLDEN_RAISE)
      add(`${GOLDEN_DIR}/${name}`, 'golden-unknown', 'not a step kind or raise');
  }
  problems.push(...checkGoldenRaises(root));

  for (const kind of V08_STEP_KINDS) {
    const cases = listDirs(join(dir, kind));
    if (cases.length === 0) add(`${GOLDEN_DIR}/${kind}`, 'golden-missing', `no golden case for ${kind}`);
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
        if (existsSync(join(root, base, NOTES_FILE))) {
          const notes = read(NOTES_FILE) ?? '';
          problems.push(...checkText(`${base}/${NOTES_FILE}`, notes, { forgeNeutral: false }));
          if (!/^----- (?:NOTE|RECENT ANSWERS) \S+ -----\n.+\n----- END OF NOTES -----\n$/su.test(notes)) {
            add(`${base}/${NOTES_FILE}`, 'golden-input', 'each note needs its line, and the notes their last line');
          }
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
      const consistency =
        kind === 'verify' && VerifyInputSchema.safeParse(input).success
          ? verifyConsistency(input as VerifyInput, parsed.data as ReviewBrief)
          : kind === 'spec' && SpecInputSchema.safeParse(input).success
            ? specConsistency(input as SpecInput, parsed.data as SpecOutput)
            : kind === 'onboard'
              ? onboardConsistency(parsed.data as OnboardReport)
              : [];
      for (const m of consistency) add(`${base}/${OUTPUT_FILE}`, 'golden-consistency', m);
    }
  }
  return problems;
}
