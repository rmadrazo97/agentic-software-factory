// v0.7 (plan-v0.7 3.5; inv-66, agents 2, security 7): a harness runs only as registered, by
// digest. `DeployConfig.harness.digests` maps `harness.version` to the binary's `sha256:<hex>` in
// the template. The `sandbox` host hashes the binary in the step's own microVM right after
// `create`, before any worktree byte arrives (nothing but the template has run there yet), and the
// step starts only on an exact match. Anything unreadable, missing or malformed refuses (closed).
import {
  type HarnessHost,
  type Refusal,
  type Sandbox,
  type SandboxHandle,
  STEP_DIRS,
  sandboxHarnessHost,
} from '@asf/seams';
import { HarnessDigestError } from './errors.js';
import type { ResolvedOptions } from './options.js';

/** Refusal rule of the digest check. */
export const HARNESS_DIGEST_RULE = 'harness-digest';

/** The hashing tool in the template (coreutils; `template/Dockerfile` installs it). */
export const DIGEST_TOOL = '/usr/bin/sha256sum';

/** The form of a recorded and of a read digest. */
export const HARNESS_DIGEST_RE = /^sha256:[0-9a-f]{64}$/;

const SUM_LINE_RE = /^([0-9a-f]{64}) [ *]/;

/**
 * Reads `sha256:<hex>` of the harness binary in the sandbox `h`: `sha256sum` on `binaryPath`, in the
 * closed environment, under the version timeout. A timeout destroys the sandbox (as a step's
 * timeout does) and throws `timed-out`; a failed or unparseable run throws `unreadable`.
 */
export async function readSandboxDigest(opts: ResolvedOptions, sb: Sandbox, h: SandboxHandle): Promise<string> {
  const res = await sb.exec(h, {
    argv: [DIGEST_TOOL, '--', opts.binaryPath],
    env: { PATH: opts.env.PATH ?? '/usr/bin:/bin', LANG: 'C', HOME: opts.env.HOME ?? '/' },
    cwdRel: STEP_DIRS.worktree,
    timeoutMs: opts.versionTimeoutMs,
  });
  if (res.timedOut) {
    await sb.destroy(h);
    throw new HarnessDigestError('timed-out', 'harness digest timed out');
  }
  const m = res.exitCode === 0 ? SUM_LINE_RE.exec(res.stdout) : null;
  if (!m) throw new HarnessDigestError('unreadable', 'harness digest could not be read');
  return `sha256:${m[1]}`;
}

/**
 * The `sandbox` harness host over one live microVM (v0.7 3.5): seams' in-sandbox bridge (`exec`
 * writes the harness files and runs the argv in the worktree; `kill` destroys the sandbox) plus
 * `digest`. It holds no login (`holdsLogin: false`): the harness there sees only a placeholder.
 */
export function claudeSandboxHost(opts: ResolvedOptions, sb: Sandbox, h: SandboxHandle): HarnessHost {
  const base = sandboxHarnessHost(sb, h, { holdsLogin: false });
  return {
    name: 'sandbox',
    holdsLogin: false,
    exec: base.exec,
    kill: base.kill,
    async digest(runId: string, stepId: string): Promise<string> {
      if (runId !== h.runId || stepId !== h.stepId) throw new TypeError('claudeSandboxHost: another run or step');
      return readSandboxDigest(opts, sb, h);
    },
  };
}

const refusal = (message: string): Refusal => ({ rule: HARNESS_DIGEST_RULE, message });

/**
 * Refusals of the digest check, given what the host read (null: unreadable or no `digest`), the
 * recorded `digests` (`DeployConfig.harness.digests`; absent: none) and the Runner's pinned
 * `version`. Empty only on an exact match with a well-formed recorded digest. Messages name the
 * version only: digests are not secret, but the owner needs nothing more to act.
 */
export function digestRefusals(
  reported: string | null,
  digests: Readonly<Record<string, string>> | undefined,
  version: string,
): Refusal[] {
  const want = digests && Object.hasOwn(digests, version) ? digests[version] : undefined;
  if (typeof want !== 'string') return [refusal(`no harness digest is recorded for version ${version}`)];
  if (!HARNESS_DIGEST_RE.test(want))
    return [refusal(`the harness digest recorded for version ${version} is malformed`)];
  if (reported === null) return [refusal('the harness digest could not be read')];
  if (reported !== want) return [refusal(`the harness binary does not match the digest of version ${version}`)];
  return [];
}

/**
 * Reads the digest on `host` and checks it (`digestRefusals`). A host without `digest` cannot prove
 * its binary: refused, so no key-route step starts there. Host failures other than a digest error
 * propagate (the step fails as for any host fault).
 */
export async function checkDigest(
  host: HarnessHost,
  runId: string,
  stepId: string,
  digests: Readonly<Record<string, string>> | undefined,
  version: string,
): Promise<Refusal[]> {
  if (typeof host.digest !== 'function') return [refusal('the harness host cannot prove its binary')];
  let reported: string | null;
  try {
    reported = await host.digest(runId, stepId);
  } catch (e) {
    if (!(e instanceof HarnessDigestError)) throw e;
    reported = null;
  }
  return digestRefusals(typeof reported === 'string' ? reported : null, digests, version);
}
