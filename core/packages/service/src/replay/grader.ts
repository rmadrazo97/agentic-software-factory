// The replay grader (plan-v0.8 3.6; agents "Scoring: replay" Grade, invariant 4; inv-80). Only the
// service grades: the agent's own report can fail a run (as on live work) but never pass one.
//
// In a fresh microVM with no model, no harness and a run proxy that allows nothing (`egress:
// none`, the evidence check's closed plan), the service puts the candidate's worktree, deletes the
// merged change's test files that the merge deleted, adds the ones it kept from the merge commit
// (read from the mirror by `Publisher.checkout`, minus the set's deny list), and runs the app's
// baseline test command. The tests were never in the candidate's checkout, and the sandbox cannot
// reach the forge. The service never parses the candidate's worktree: the sandbox extracts it, and
// refuses an entry below a symlink (a planted link at a test path's folder fails the run).
//
// Outcomes: exit 0 → `passed`; a non-zero exit, a timeout or a refused tar entry → `failed`; a
// sandbox, proxy or put failure that is not the candidate's doing → `infra` (shown apart).
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import {
  type ExecReq,
  type ProxyHandle,
  type Proxy as ProxySeam,
  readTar,
  type Sandbox,
  SandboxError,
  type SandboxHandle,
  STEP_DIRS,
  type TarEntry,
  tarFromEntries,
} from '@asf/seams';
import type { ServiceLogger } from '../context.js';
import { closedEgressPlan } from '../raise/evidence.js';
import type { ReplayCheckout, ReplayOutcome, ReplayStore } from './proposed-contract.js';
import type { ReplayRun } from './release-replay.js';

/** The test command's limit (ours: the baseline's tests, not a build; 15 minutes). */
export const REPLAY_TEST_TIMEOUT_MS = 15 * 60_000;

/**
 * The test command's whole environment: no secret, no token, no proxy variable. `CI` makes common
 * runners non-interactive.
 */
export const GRADER_ENV: Readonly<Record<string, string>> = {
  PATH: '/usr/local/bin:/usr/bin:/bin',
  HOME: '/tmp',
  CI: '1',
};

export interface GraderDeps {
  sandbox: Sandbox;
  proxy: Pick<ProxySeam, 'start' | 'stop' | 'onExit'>;
  checkout: ReplayCheckout;
  store: Pick<ReplayStore, 'withSandboxSlot'>;
  log: ServiceLogger;
}

export interface GradeInput {
  /** The planned run (its `grade` literals: no model, `egress: none`). */
  readonly run: ReplayRun;
  /** The `runs` row the grader's sandbox is named by (no step row is made). */
  readonly runId: string;
  readonly repo: { readonly owner: string; readonly name: string };
  /** The app's baseline test command (onboarding step 2), run with `sh -c`. */
  readonly testCommand: string;
  /** The candidate's worktree tar (hostile data: only the sandbox reads it). */
  readonly worktree: Readable;
}

export interface GraderOptions {
  testTimeoutMs?: number;
  newId?: () => string;
}

/** Thrown inside the grade to end it with an outcome. */
class Graded extends Error {
  constructor(readonly outcome: ReplayOutcome) {
    super(outcome);
  }
}

/** The held-out files: what the merge commit has at each test path, and the paths it deleted. */
export async function heldOutFiles(
  checkout: ReplayCheckout,
  i: { repo: GradeInput['repo']; run: ReplayRun },
): Promise<{ add: TarEntry[]; remove: string[] }> {
  const want = new Set(i.run.grade.addFiles);
  const entries = await readTar(await checkout({ repo: i.repo, commit: i.run.grade.fromCommit, deny: i.run.deny }));
  const add = entries.filter((e) => want.has(e.path) && (e.type === 'file' || e.type === 'symlink'));
  const have = new Set(add.map((e) => e.path));
  const remove = [...want].filter((p) => !have.has(p)).sort();
  return { add, remove };
}

export class ReplayGrader {
  private readonly testTimeoutMs: number;
  private readonly newId: () => string;

  constructor(
    private readonly deps: GraderDeps,
    opts: GraderOptions = {},
  ) {
    this.testTimeoutMs = opts.testTimeoutMs ?? REPLAY_TEST_TIMEOUT_MS;
    this.newId = opts.newId ?? randomUUID;
  }

  /** Grades one replay run. Never throws: an unexpected error is `infra`. */
  async grade(i: GradeInput): Promise<ReplayOutcome> {
    // The planned literals are the read-only rule (inv-80): anything else is not graded.
    if (i.run.grade.model !== null || i.run.grade.egress !== 'none') return 'infra';
    let held: { add: TarEntry[]; remove: string[] };
    try {
      held = await heldOutFiles(this.deps.checkout, i);
    } catch {
      this.deps.log.error('replay.grade_checkout_failed', { runId: i.runId });
      return 'infra';
    }
    try {
      const slot = await this.deps.store.withSandboxSlot(() => this.inSandbox(i, held), { wait: true });
      return slot.acquired ? slot.value : 'infra';
    } catch {
      this.deps.log.error('replay.grade_failed', { runId: i.runId });
      return 'infra';
    }
  }

  private async inSandbox(i: GradeInput, held: { add: TarEntry[]; remove: string[] }): Promise<ReplayOutcome> {
    const d = this.deps;
    const proxy: ProxyHandle = await d.proxy.start(closedEgressPlan(i.runId), {});
    const lost = { yes: false, handle: null as SandboxHandle | null };
    let gone = true;
    try {
      d.proxy.onExit(proxy, () => {
        lost.yes = true;
        if (lost.handle) d.sandbox.destroy(lost.handle).catch(() => undefined);
      });
      const handle = await d.sandbox.create(i.runId, this.newId(), { proxy: proxy.sandbox });
      lost.handle = handle;
      try {
        return await this.steps(handle, i, held, lost);
      } catch (err) {
        if (err instanceof Graded) return err.outcome;
        return 'infra';
      } finally {
        gone = await this.destroyConfirmed(handle);
      }
    } finally {
      if (gone) await d.proxy.stop(proxy).catch(() => d.log.error('replay.grade_proxy_stop_failed', {}));
      else d.log.error('replay.grade_proxy_kept', {});
    }
  }

  private async steps(
    h: SandboxHandle,
    i: GradeInput,
    held: { add: TarEntry[]; remove: string[] },
    lost: { yes: boolean },
  ): Promise<ReplayOutcome> {
    const d = this.deps;
    await this.put(h, i.worktree);
    if (held.remove.length > 0) {
      const rm = await d.sandbox.exec(h, this.req(['rm', '-rf', '--', ...held.remove], 60_000));
      if (rm.exitCode !== 0) throw new Graded('infra');
    }
    // A second put into the worktree: the held-out files win over whatever the candidate wrote there.
    if (held.add.length > 0) await this.put(h, tarFromEntries(held.add));
    if (lost.yes) return 'infra';
    const res = await d.sandbox.exec(h, this.req(['sh', '-c', i.testCommand], this.testTimeoutMs));
    // A sandbox destroyed under the grade (the reaper, a lost proxy) says nothing about the code.
    if (lost.yes) return 'infra';
    // Output is discarded: neither stdout nor stderr is read, stored or logged.
    if (res.timedOut) return 'failed';
    if (res.exitCode === 0) return 'passed';
    return res.exitCode === null ? 'infra' : 'failed';
  }

  /** A refused tar entry is the candidate's doing (`failed`); any other put error is `infra`. */
  private async put(h: SandboxHandle, tar: Readable): Promise<void> {
    try {
      await this.deps.sandbox.putFiles(h, tar, STEP_DIRS.worktree);
    } catch (err) {
      throw new Graded(err instanceof SandboxError && err.code === 'bad-tar' ? 'failed' : 'infra');
    }
  }

  private req(argv: string[], timeoutMs: number): ExecReq {
    return { argv, env: { ...GRADER_ENV }, cwdRel: STEP_DIRS.worktree, timeoutMs };
  }

  /** `destroy`, then a `list` when it failed: true only when the sandbox is confirmed gone. */
  private async destroyConfirmed(h: SandboxHandle): Promise<boolean> {
    const d = this.deps;
    try {
      await d.sandbox.destroy(h);
      return true;
    } catch {
      // Not confirmed yet.
    }
    try {
      if (!(await d.sandbox.list(h.runId)).some((x) => x.id === h.id)) return true;
    } catch {
      // Unlisted: not confirmed (fail closed).
    }
    d.log.error('replay.grade_sandbox_quarantined', {});
    return false;
  }
}
