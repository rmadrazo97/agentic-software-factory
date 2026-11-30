// `version` and the pin check (invariant 4, decision D1): a run starts only if the binary's
// `--version` equals the Runner's pin at the protected head, and the configured binary sits in
// that pin's root-owned folder.
import { type Refusal, type Sandbox, type SandboxHandle, STEP_DIRS } from '@asf/seams';
import { HARNESS_VERSION_RULE, parseClaudeVersion } from './constants.js';
import { HarnessVersionError } from './errors.js';
import type { ResolvedOptions } from './options.js';

const SEMVER_RE = /^\d+\.\d+\.\d+$/;

export async function readVersion(opts: ResolvedOptions, sb: Sandbox, h: SandboxHandle): Promise<string> {
  const res = await sb.exec(h, {
    argv: [opts.binaryPath, '--version'],
    env: { ...opts.env },
    cwdRel: STEP_DIRS.worktree,
    timeoutMs: opts.versionTimeoutMs,
  });
  if (res.timedOut) throw new HarnessVersionError('timed-out', 'harness --version timed out');
  const v = res.exitCode === 0 ? parseClaudeVersion(res.stdout) : null;
  if (!v) throw new HarnessVersionError('unreadable', 'harness --version printed no version');
  return v;
}

const refusal = (message: string): Refusal => ({ rule: HARNESS_VERSION_RULE, message });

/**
 * Refusals of the pin check, given what `--version` reported (null: unreadable). Empty when the
 * pin is a plain semver, the reported version equals it, and (with a pinned root) the binary is
 * `<root>/<pin>/…`. Messages name versions only: they are not secret and the owner needs them.
 */
export function pinRefusals(opts: ResolvedOptions, reported: string | null, pin: string): Refusal[] {
  if (typeof pin !== 'string' || !SEMVER_RE.test(pin)) return [refusal('the harness pin is not a version')];
  const out: Refusal[] = [];
  if (opts.pinnedRoot !== null && !opts.binaryPath.startsWith(`${opts.pinnedRoot}/${pin}/`)) {
    out.push(refusal(`the harness binary is not in the folder of pin ${pin}`));
  }
  if (reported === null) out.push(refusal('the harness version could not be read'));
  else if (reported !== pin) out.push(refusal(`harness version ${reported} does not equal pin ${pin}`));
  return out;
}

/** Reads `--version` in the sandbox and checks it against `pin`. Sandbox failures propagate. */
export async function checkPin(opts: ResolvedOptions, sb: Sandbox, h: SandboxHandle, pin: string): Promise<Refusal[]> {
  let reported: string | null;
  try {
    reported = await readVersion(opts, sb, h);
  } catch (e) {
    if (!(e instanceof HarnessVersionError)) throw e;
    reported = null;
  }
  return pinRefusals(opts, reported, pin);
}
