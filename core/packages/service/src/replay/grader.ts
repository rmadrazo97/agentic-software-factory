// The replay grader (plan-v0.8 3.6; agents "Scoring: replay" Grade, invariant 4; inv-80). Only the
// service grades: the agent's own report can fail a run (as on live work) but never pass one.
//
// In a fresh microVM with no model, no harness and a run proxy that allows nothing (`egress:
// none`, the evidence check's closed plan), the service puts the candidate's worktree, deletes the
// merged change's test files that the merge deleted, adds the ones it kept from the merge commit
// (read from the mirror by `Publisher.checkout`, minus the set's deny list), and runs the locked
// pack's onboarding steps on that tree as onboarding step 2 ran them (decision 61): `detect` picks
// the commands, `baseline` runs install, build and the test command once. No command is stored or
// configured. The tests were never in the candidate's checkout, and the sandbox cannot reach the
// forge (so an install that needs the network fails there and the tests run on what the tree and the
// image hold). The service never parses the candidate's worktree: the sandbox extracts it, and
// refuses an entry below a symlink (a planted link at a test path's folder fails the run).
//
// Outcomes: the test phase exits 0 → `passed`; a non-zero exit, a timeout or a refused tar entry →
// `failed`; no test command found, a script that could not run, or a sandbox, proxy or put failure
// that is not the candidate's doing → `infra` (shown apart).
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { ReplayRun } from '@asf/release';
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
import type { ReplayCheckout, ReplayOutcome, ReplayScripts, ReplayStore } from './types.js';

/** Each baseline command's limit (ours: install, build and the tests each; 15 minutes). */
export const REPLAY_TEST_TIMEOUT_MS = 15 * 60_000;

/** Where the grader puts the locked pack's scripts in the sandbox: beside the worktree, never in it. */
export const REPLAY_KIT_DIR = 'replay-kit';

/**
 * Decision 61: the grader's test step, `sh -c` from the worktree. `detect` and `baseline` keep their
 * state outside the tree (`ASF_ONBOARD_STATE`); output is thrown away; the exit code alone speaks:
 * 0 the test phase passed, 1 it failed (a timed-out test included), 90/91 a script could not run,
 * 92 no test command was found.
 */
export const GRADE_SCRIPT = [
  `bash ../${REPLAY_KIT_DIR}/detect >/dev/null 2>&1 || exit 90`,
  `bash ../${REPLAY_KIT_DIR}/baseline install build test-1 >/dev/null 2>&1 || exit 91`,
  'code=$(cat "$ASF_ONBOARD_STATE/baseline/test-1.exit" 2>/dev/null) || exit 91',
  'case $code in 0) exit 0 ;; none) exit 92 ;; *) exit 1 ;; esac',
].join('\n');

/** The graded tree as one commit, as `detect` reads a checkout (tracked files only). */
export const PREPARE_SCRIPT = [
  'set -e',
  '[ -d .git ] || git init -q',
  'git add -A',
  'git -c user.name=replay -c user.email=replay@localhost -c commit.gpgsign=false commit -q --allow-empty --no-verify -m replay',
].join('\n');

/** Grade-script exit codes that say nothing about the code: the grade is `infra`. */
const NOT_GRADED_CODES: ReadonlySet<number> = new Set([90, 91, 92]);

/** The locked pack's `detect` and `baseline` from its onboarding scripts; throws when either is missing. */
export function replayScriptsOf(pack: {
  readonly onboardScripts: readonly { pathRel: string; content: string }[];
}): ReplayScripts {
  const of = (name: string): string => {
    const f = pack.onboardScripts.find((s) => s.pathRel === name);
    if (!f) throw new Error(`replay: the locked pack has no ${name} script`);
    return f.content;
  };
  return { detect: of('detect'), baseline: of('baseline') };
}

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
  /** Decision 61: the locked pack's `detect` and `baseline` (onboarding step 2), run on the graded tree. */
  readonly scripts: ReplayScripts;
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
    // The pack's scripts beside the worktree (the candidate's tree cannot replace them).
    await this.putKit(h, i.scripts);
    if (lost.yes) return 'infra';
    const prep = await d.sandbox.exec(h, this.req(['sh', '-c', PREPARE_SCRIPT], 120_000));
    if (prep.exitCode !== 0) return 'infra';
    const seconds = Math.max(1, Math.ceil(this.testTimeoutMs / 1000));
    const res = await d.sandbox.exec(h, {
      ...this.req(['bash', '-c', GRADE_SCRIPT], 3 * this.testTimeoutMs + 60_000),
      env: { ...GRADER_ENV, ASF_ONBOARD_STATE: '../replay-state', ASF_BASELINE_TIMEOUT: String(seconds) },
    });
    // A sandbox destroyed under the grade (the reaper, a lost proxy) says nothing about the code.
    if (lost.yes) return 'infra';
    // Output is discarded: neither stdout nor stderr is read, stored or logged.
    if (res.timedOut) return 'failed';
    if (res.exitCode === 0) return 'passed';
    if (res.exitCode === null || NOT_GRADED_CODES.has(res.exitCode)) return 'infra';
    return 'failed';
  }

  /** The two scripts, executable, in their own folder; a failure here is never the candidate's. */
  private async putKit(h: SandboxHandle, s: ReplayScripts): Promise<void> {
    const entries: TarEntry[] = [
      { path: 'detect', type: 'file', content: Buffer.from(s.detect, 'utf8'), mode: 0o755 },
      { path: 'baseline', type: 'file', content: Buffer.from(s.baseline, 'utf8'), mode: 0o755 },
    ];
    try {
      await this.deps.sandbox.putFiles(h, tarFromEntries(entries), REPLAY_KIT_DIR);
    } catch {
      throw new Graded('infra');
    }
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
