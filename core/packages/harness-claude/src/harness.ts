// The `claude-code` harness adapter (C4, plan §4 and §6): the unmodified `claude` CLI in
// print mode, with the closed argv, a closed environment, preflight and the pin check.
import type { Harness, HarnessHost, HarnessResult, LaunchInput, LaunchPlan, PreflightInput, Refusal } from '@asf/seams';
import { CLAUDE_CLEAR_LIST, CLAUDE_HARNESS_TYPE, type StepKind } from './constants.js';
import { buildLaunchPlan } from './launch.js';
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

  /** Throws `HarnessLaunchError` on input it will not run. */
  launch(i: LaunchInput): LaunchPlan {
    return buildLaunchPlan(this.opts, i);
  }

  parseResult(stdout: string): HarnessResult {
    return parseClaudeResult(stdout);
  }
}
