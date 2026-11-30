// `preflight` (invariants 3 and 5): refuse a start when a clear-list variable is set on the host
// (one refusal each, naming the variable, never its value) or when harness config in the
// worktree (`.claude/**`, `.mcp.json`) differs from the protected head. Missing or malformed
// hashes count as different: fail closed.
import { PREFLIGHT_RULES, type PreflightInput, type Refusal } from '@asf/seams';

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

export function clearListRefusals(clearList: readonly string[], hostEnv: PreflightInput['hostEnv']): Refusal[] {
  return clearList
    .filter((name) => Object.hasOwn(hostEnv, name) && hostEnv[name] !== undefined)
    .map((name) => ({ rule: PREFLIGHT_RULES.clearList, message: `${name} is set; unset it before starting runs` }));
}

export function harnessConfigRefusals(
  protectedFiles: Map<string, string>,
  worktreeFiles: Map<string, string>,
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
        message: 'harness config differs from the protected branch',
        path,
      });
    }
  }
  return out;
}

export function preflight(clearList: readonly string[], i: PreflightInput): Refusal[] {
  return [...clearListRefusals(clearList, i.hostEnv), ...harnessConfigRefusals(i.protectedFiles, i.worktreeFiles)];
}
