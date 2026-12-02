// The outcome check (design, "Pipeline" step 5 and "Validation before autonomy" step 1).
//
// An end-state test, run by the client's CI in its existing suite: it checks what the task leaves
// behind, never how a person did it. Here it is data (file assertions), an evaluator for the
// self-test, and a POSIX sh rendering the client's suite can run. The self-test is the first gate:
// the recorded end state must pass, an untouched state must fail.

import { z } from 'zod';

const repoPath = z
  .string()
  .min(1)
  .max(300)
  .regex(/^[A-Za-z0-9_.][A-Za-z0-9_./ -]*$/, 'a relative repo path')
  .refine((p) => !p.split('/').some((s) => s === '..' || s === ''), 'no empty or .. segments');
const needle = z
  .string()
  .min(1)
  .max(500)
  .refine((s) => !/[\0\n\r]/.test(s), 'one line');

export const OutcomeAssertionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('file-exists'), path: repoPath }),
  z.strictObject({ kind: z.literal('file-absent'), path: repoPath }),
  z.strictObject({ kind: z.literal('file-contains'), path: repoPath, text: needle }),
  z.strictObject({ kind: z.literal('file-lacks'), path: repoPath, text: needle }),
]);
export type OutcomeAssertion = z.infer<typeof OutcomeAssertionSchema>;

export const OutcomeCheckSchema = z.strictObject({
  /** What the end state proves, in one line. */
  summary: z.string().trim().min(1).max(200),
  assertions: z.array(OutcomeAssertionSchema).min(1).max(100),
});
export type OutcomeCheck = z.infer<typeof OutcomeCheckSchema>;

/** A repo state for the self-test: path to content; an absent key is an absent file. */
export type RepoState = Readonly<Record<string, string>>;

export interface CheckResult {
  readonly pass: boolean;
  /** Indexes of the assertions that failed. */
  readonly failed: readonly number[];
}

export function evaluateOutcomeCheck(check: OutcomeCheck, state: RepoState): CheckResult {
  const failed: number[] = [];
  check.assertions.forEach((a, i) => {
    const body = Object.hasOwn(state, a.path) ? state[a.path] : undefined;
    let ok: boolean;
    switch (a.kind) {
      case 'file-exists':
        ok = body !== undefined;
        break;
      case 'file-absent':
        ok = body === undefined;
        break;
      case 'file-contains':
        ok = body?.includes(a.text) === true;
        break;
      case 'file-lacks':
        ok = body !== undefined && !body.includes(a.text);
        break;
    }
    if (!ok) failed.push(i);
  });
  return { pass: failed.length === 0, failed };
}

export interface SelfTestResult {
  readonly ok: boolean;
  readonly recordedPasses: boolean;
  readonly untouchedFails: boolean;
}

/** The check self-test: passes on the recorded end state, fails on an untouched one. */
export function selfTestOutcomeCheck(check: OutcomeCheck, recorded: RepoState, untouched: RepoState): SelfTestResult {
  const recordedPasses = evaluateOutcomeCheck(check, recorded).pass;
  const untouchedFails = !evaluateOutcomeCheck(check, untouched).pass;
  return { ok: recordedPasses && untouchedFails, recordedPasses, untouchedFails };
}

function shQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * Renders the check as a POSIX sh test run from the repo root (exit 0 pass, 1 fail). Every value
 * is single-quoted; `grep -F` matches text literally.
 */
export function renderOutcomeCheckScript(check: OutcomeCheck, title: string): string {
  const lines = [
    '#!/bin/sh',
    `# Outcome check: ${title.replace(/[\r\n]/g, ' ')}`,
    `# ${check.summary.replace(/[\r\n]/g, ' ')}`,
    '# Drafted by shadowing; certified by two people at merge. Checks the end state only.',
    'set -u',
    'fail=0',
  ];
  for (const a of check.assertions) {
    const p = shQuote(a.path);
    switch (a.kind) {
      case 'file-exists':
        lines.push(`[ -f ${p} ] || { echo "missing: "${p}; fail=1; }`);
        break;
      case 'file-absent':
        lines.push(`[ ! -e ${p} ] || { echo "present: "${p}; fail=1; }`);
        break;
      case 'file-contains':
        lines.push(`[ -f ${p} ] && grep -qF -- ${shQuote(a.text)} ${p} || { echo "lacks text: "${p}; fail=1; }`);
        break;
      case 'file-lacks':
        lines.push(`[ -f ${p} ] && ! grep -qF -- ${shQuote(a.text)} ${p} || { echo "has text: "${p}; fail=1; }`);
        break;
    }
  }
  lines.push('exit "$fail"', '');
  return lines.join('\n');
}
