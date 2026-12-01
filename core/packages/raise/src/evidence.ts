// The evidence re-run (plan-v0.5 §3.2; inv-40). Evidence is never believed: a fixed check re-runs
// it and sets the label. These are the pure halves of the three checks; the service supplies the
// sandbox, the forge read and the run log. The raiser never learns the result.
//
// What each kind proves is small (§13 call 3): "runs and fails", "that run failed", "this text is
// in that file". The guards below are noise filters, not proofs (review F5): they turn away the
// cheapest payloads (a one-character quote, `exit 1`, the raiser's own run, a run whose only
// failure the agent could provoke), and a determined agent can still pass each of them. A person
// reads every brief, and the caps bound how many there are.
import {
  FORBIDDEN_PATHS,
  forbiddenClass,
  hasHiddenPathCodePoint,
  matchAny,
  pathSegments,
  takeoverFoldedPaths,
} from '@asf/api';
import {
  COMMAND_CHECK_TIMEOUT_MS,
  EVIDENCE_TRIES,
  type Evidence,
  type EvidenceState,
  RAISE_LIMITS,
} from './proposed-contract.js';

// ---- quote ----

/** (ours) A quote must hold this many letters or digits: 40 spaces or dashes match any file. */
export const QUOTE_MIN_ALNUM = 20;
/** (ours) ... and this many distinct non-space characters: `aaaa…` or `}\n}\n…` is not a quote. */
export const QUOTE_MIN_DISTINCT = 8;

export type QuoteWeakness = 'too-short' | 'too-long' | 'too-few-letters' | 'too-repetitive';

/**
 * Why a quote is too weak to count, or null. 40 to 1000 code points (plan); the 40 are counted
 * after runs of white space fold to one and the ends are trimmed, so padding does not count; then
 * enough letters or digits and enough distinct characters (ours). The review found a
 * one-character quote counted as checked; this is the fix and its tightening.
 */
export function quoteWeakness(quote: string): QuoteWeakness | null {
  const raw = [...quote].length;
  if (raw > RAISE_LIMITS.quoteMax) return 'too-long';
  const folded = [...quote.replace(/\s+/gu, ' ').trim()];
  if (folded.length < RAISE_LIMITS.quoteMin) return 'too-short';
  const alnum = folded.filter((c) => /[\p{L}\p{N}]/u.test(c)).length;
  if (alnum < QUOTE_MIN_ALNUM) return 'too-few-letters';
  const distinct = new Set(folded.filter((c) => c !== ' ')).size;
  if (distinct < QUOTE_MIN_DISTINCT) return 'too-repetitive';
  return null;
}

/**
 * The path guard, checked before anything is read, so a denied file is never fetched: a plain
 * repo path (`pathSegments`: no `..`, no absolute path, no backslash), no hidden code point, not
 * under `dataBoundaries.deny` nor a forbidden class. Case and Unicode variants are checked too
 * (`.GitHub/…`, `Secrets/…`): the guard fails closed (ours).
 */
export function quotePathAllowed(path: string, deny: readonly string[]): boolean {
  if (!pathSegments(path) || hasHiddenPathCodePoint(path)) return false;
  if (forbiddenClass(path, deny) !== null) return false;
  const folded = takeoverFoldedPaths(path);
  if (!folded) return false;
  const lowered = [...deny, ...Object.values(FORBIDDEN_PATHS).flat()].map((p) => p.toLowerCase());
  return !folded.some((f) => matchAny(lowered, f));
}

export type QuotePlan = { read: string } | { result: 'unverified' };

/** Step 1 of the quote check: what to read with `Forge.readProtected`, or `unverified` at once. */
export function planQuoteCheck(e: Extract<Evidence, { kind: 'quote' }>, deny: readonly string[]): QuotePlan {
  if (quoteWeakness(e.quote) !== null) return { result: 'unverified' };
  if (!quotePathAllowed(e.path, deny)) return { result: 'unverified' };
  return { read: e.path };
}

const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Step 2: the file at the protected head (`readProtected`'s value; null when missing). Checked
 * only when the quote is found verbatim: no normalisation, no case folding, no trimming. A file
 * that is not valid UTF-8 is `unverified` (ours: a lossy decode could invent the match).
 */
export function evaluateQuote(quote: string, file: Uint8Array | null): EvidenceState {
  if (file === null) return 'unverified';
  if (quoteWeakness(quote) !== null) return 'unverified';
  let text: string;
  try {
    text = STRICT_UTF8.decode(file);
  } catch {
    return 'unverified';
  }
  return text.includes(quote) ? 'checked' : 'unverified';
}

// ---- command ----

/**
 * How the service runs a script (3.2): a fresh sandbox at the app's protected head, `sh -e`, an
 * empty environment, no harness, no run token, no MCP config, output discarded. The script goes
 * on stdin, never on argv (inv-41: raised text is in no argv). `cwdRel` is the worktree
 * (`STEP_DIRS.worktree`); the service sets it.
 */
export interface CommandCheckPlan {
  argv: string[];
  env: Record<string, string>;
  stdin: string;
  timeoutMs: number;
}

const TRIVIAL_STATEMENT =
  /^(?:exit(?:\s+[0-9]+)?|return(?:\s+[0-9]+)?|false|true|:|!\s*(?:true|:)|set\s+-[a-z]+|\[\s*\]|test|kill(?:\s+-[0-9A-Z]+)?\s+\$\$)$/;

/**
 * (ours) A script that fails by itself, without touching the repo: only `exit N`, `false`,
 * `! true`, `[ ]`, `kill $$` and the like once comments and blank lines are gone. Such a script
 * proves nothing about the code, as a one-character quote proved nothing about a file. It is a
 * noise filter, not a proof: a script can always fail for a reason of its own (§13 call 3).
 */
export function isTrivialScript(script: string): boolean {
  const statements = script
    .split('\n')
    .map((l) => l.replace(/(^|\s)#.*$/, '').trim())
    .flatMap((l) => l.split(/;|&&|\|\|/))
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return statements.every((s) => TRIVIAL_STATEMENT.test(s));
}

export type CommandPlan = { run: CommandCheckPlan } | { result: 'unverified' };

export function planCommandCheck(e: Extract<Evidence, { kind: 'command' }>): CommandPlan {
  if (isTrivialScript(e.script)) return { result: 'unverified' };
  return { run: { argv: ['/bin/sh', '-e', '-s'], env: {}, stdin: e.script, timeoutMs: COMMAND_CHECK_TIMEOUT_MS } };
}

/**
 * The exec result: `checked` only for exit code 1 to 125 ("runs and fails"). `0`, `126` (not
 * executable), `127` (not found), 128 and above (a signal through the shell), a signal (null) or
 * a timeout is `unverified`.
 */
export function evaluateCommand(r: { exitCode: number | null; timedOut: boolean }): EvidenceState {
  if (r.timedOut || r.exitCode === null) return 'unverified';
  return Number.isInteger(r.exitCode) && r.exitCode >= 1 && r.exitCode <= 125 ? 'checked' : 'unverified';
}

// ---- run ----

/** What the run log says about the cited run; null when it does not exist. */
export interface CitedRun {
  app: string;
  /** The run holds a failed step or a red CI check (review F5: the service reads only those rows). */
  failedOrRefused: boolean;
}

/**
 * `checked` when the cited run exists, is not the raiser's own run, is a run of the same app
 * (ours: another app's failure says nothing about this one), and holds a failed or refused row.
 */
export function evaluateRun(
  e: Extract<Evidence, { kind: 'run' }>,
  raiser: { runId: string; app: string },
  cited: CitedRun | null,
): EvidenceState {
  if (cited === null) return 'unverified';
  if (e.runId.toLowerCase() === raiser.runId.toLowerCase()) return 'unverified';
  if (cited.app !== raiser.app) return 'unverified';
  return cited.failedOrRefused ? 'checked' : 'unverified';
}

// ---- tries ----

/**
 * After a check was cut short by pause, kill or the reaper: null to try again, or `unverified`
 * once `EVIDENCE_TRIES` attempts were cut short.
 */
export function evidenceAfterInterruption(triesSoFar: number): EvidenceState | null {
  return triesSoFar + 1 >= EVIDENCE_TRIES ? 'unverified' : null;
}
