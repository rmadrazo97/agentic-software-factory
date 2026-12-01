// `preflight` (invariants 3 and 5): refuse a start when a clear-list variable is set on the host
// (one refusal each, naming the variable, never its value) or when harness config in the
// worktree (`.claude/**`, `.mcp.json`) differs from the protected head. Missing or malformed
// hashes count as different: fail closed.
import { PREFLIGHT_RULES, type PreflightInput, type Refusal } from '@asf/seams';
import { type StepKind, stepMayWrite } from './constants.js';

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

export function clearListRefusals(clearList: readonly string[], hostEnv: PreflightInput['hostEnv']): Refusal[] {
  return clearList
    .filter((name) => Object.hasOwn(hostEnv, name) && hostEnv[name] !== undefined)
    .map((name) => ({ rule: PREFLIGHT_RULES.clearList, message: `${name} is set; unset it before starting runs` }));
}

const PREFLIGHT_MESSAGE = 'harness config differs from the protected branch';

export function harnessConfigRefusals(
  protectedFiles: Map<string, string>,
  worktreeFiles: Map<string, string>,
  message: string = PREFLIGHT_MESSAGE,
): Refusal[] {
  const paths = [...new Set([...protectedFiles.keys(), ...worktreeFiles.keys()])].sort();
  const out: Refusal[] = [];
  for (const path of paths) {
    const want = protectedFiles.get(path);
    const have = worktreeFiles.get(path);
    const same =
      want !== undefined && have !== undefined && SHA256_HEX_RE.test(want) && want.toLowerCase() === have.toLowerCase();
    if (!same) {
      out.push({
        rule: PREFLIGHT_RULES.harnessConfig,
        message,
        path,
      });
    }
  }
  return out;
}

export function preflight(clearList: readonly string[], i: PreflightInput): Refusal[] {
  return [...clearListRefusals(clearList, i.hostEnv), ...harnessConfigRefusals(i.protectedFiles, i.worktreeFiles)];
}

/**
 * S3 question 1 (plan-v0.3 §12): the post-step byte compare. `checkoutFiles` are the harness
 * config hashes (`.claude/**`, `.mcp.json`; tracked, untracked and ignored) the step started
 * from, `afterFiles` the same set when it ended. While settings may load mid-run, any difference
 * after a step that can write refuses its publish (one refusal per path, missing or malformed
 * hashes count as different). With a recorded "no", or for a step with no writing tool, none.
 */
export function postStepRefusals(
  settingsMayLoadMidRun: boolean,
  kind: StepKind,
  checkoutFiles: Map<string, string>,
  afterFiles: Map<string, string>,
): Refusal[] {
  if (!settingsMayLoadMidRun || !stepMayWrite(kind)) return [];
  return harnessConfigRefusals(checkoutFiles, afterFiles, 'the step changed harness config in its worktree');
}
