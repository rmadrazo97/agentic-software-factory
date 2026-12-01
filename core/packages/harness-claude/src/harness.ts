// The `claude-code` harness adapter (C4, plan §4 and §6): the unmodified `claude` CLI in
// print mode, with the closed argv, a closed environment, preflight and the pin check.
import type {
  Harness,
  HarnessHost,
  HarnessResult,
  LaunchPlan,
  PreflightInput,
  Refusal,
  Sandbox,
  SandboxHandle,
} from '@asf/seams';
import { CLAUDE_CLEAR_LIST, CLAUDE_HARNESS_TYPE, type StepKind } from './constants.js';
import { checkDigest, claudeSandboxHost, digestRefusals } from './digest.js';
import { buildLaunchPlan, type ClaudeLaunchInput } from './launch.js';
import { type ClaudeHarnessOptions, type ResolvedOptions, resolveOptions } from './options.js';
import { parseClaudeResult } from './parse.js';
import { postStepRefusals, preflight } from './preflight.js';
import { checkPin, pinRefusals, readVersion } from './version.js';

export class ClaudeHarness implements Harness {
  readonly type = CLAUDE_HARNESS_TYPE;
  readonly clearList: readonly string[] = CLAUDE_CLEAR_LIST;
  private readonly opts: ResolvedOptions;

  /** Throws `HarnessConfigError` on a bad option (never `bypassPermissions`). */
  constructor(options: ClaudeHarnessOptions) {
    this.opts = resolveOptions(options);
  }

  /** The resolved settings (for `health` and the run log: no secrets in here). */
  get settings(): Readonly<ResolvedOptions> {
    return this.opts;
  }

  /**
   * Throws `HarnessVersionError` when `--version` fails or prints no version. v0.6 (V6-0): runs on
   * the `HarnessHost` (was the `Sandbox`).
   */
  version(host: HarnessHost, runId: string, stepId: string): Promise<string> {
    return readVersion(this.opts, host, runId, stepId);
  }

  /** Refusals (rule `harness-version`) unless the host's binary is exactly `pin`. */
  checkPin(host: HarnessHost, runId: string, stepId: string, pin: string): Promise<Refusal[]> {
    return checkPin(this.opts, host, runId, stepId, pin);
  }

  /** The pin check on an already-read version (null: unreadable). */
  pinRefusals(reported: string | null, pin: string): Refusal[] {
    return pinRefusals(this.opts, reported, pin);
  }

  preflight(i: PreflightInput): Refusal[] {
    return preflight(this.clearList, i);
  }

  /**
   * S3 question 1: refusals when a step that can write changed harness config (`.claude/**`,
   * `.mcp.json`) between its checkout and its end, while `settingsMayLoadMidRun` is true.
   * Maps are path → sha256 hex, as for `preflight`.
   */
  postStepRefusals(kind: StepKind, checkoutFiles: Map<string, string>, afterFiles: Map<string, string>): Refusal[] {
    return postStepRefusals(this.opts.settingsMayLoadMidRun, kind, checkoutFiles, afterFiles);
  }

  /**
   * Throws `HarnessLaunchError` on input it will not run. v0.7: `i.route` makes it a key-route
   * launch in the microVM (`ClaudeLaunchInput`).
   */
  launch(i: ClaudeLaunchInput): LaunchPlan {
    return buildLaunchPlan(this.opts, i);
  }

  /**
   * v0.7 (3.5): the `sandbox` harness host over one live microVM, with `digest` (`sha256sum` of
   * this adapter's binary in that microVM). The run module asks for the digest right after
   * `create`, before `putFiles` brings any worktree byte in.
   */
  sandboxHost(sb: Sandbox, h: SandboxHandle): HarnessHost {
    return claudeSandboxHost(this.opts, sb, h);
  }

  /**
   * v0.7 (inv-66): refusals (rule `harness-digest`) unless the host's binary is exactly the digest
   * recorded for `version` in `digests` (`DeployConfig.harness.digests`). A host without `digest`
   * is refused.
   */
  checkDigest(
    host: HarnessHost,
    runId: string,
    stepId: string,
    digests: Readonly<Record<string, string>> | undefined,
    version: string,
  ): Promise<Refusal[]> {
    return checkDigest(host, runId, stepId, digests, version);
  }

  /** The digest check on an already-read digest (null: unreadable). */
  digestRefusals(
    reported: string | null,
    digests: Readonly<Record<string, string>> | undefined,
    version: string,
  ): Refusal[] {
    return digestRefusals(reported, digests, version);
  }

  parseResult(stdout: string): HarnessResult {
    return parseClaudeResult(stdout);
  }
}
