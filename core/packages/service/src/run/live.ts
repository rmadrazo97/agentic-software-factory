// The live step tracker shared by the executor and RunControl. The sandbox slot allows one live
// step at a time, but entries are registered before the slot is taken, so a kill that arrives
// while a step waits for the slot (or before its sandbox exists) still reaches it.
import type { SandboxHandle } from '@asf/seams';

export interface LiveStep {
  /** Null for triage (no run row). */
  readonly runId: string | null;
  readonly workItemId: string;
  /** Set once the step row exists. */
  stepId: string | null;
  /** Set once the sandbox exists; cleared when it is destroyed. */
  handle: SandboxHandle | null;
  /** Set by `kill`/`pause(killLive)`: the executor stops at its next stage and publishes nothing. */
  killed: boolean;
  /** Settles when the executor has finished the step (row ended, sandbox destroyed). */
  readonly done: Promise<void>;
  /** Aborted together with `killed` (a publish held live reads it). */
  readonly signal: AbortSignal;
}

export interface LiveEntry extends LiveStep {
  /** Called by the executor when it is finished with the step. */
  settle(): void;
  /** Sets `killed` and aborts `signal` (RunControl). */
  kill(): void;
}

export class LiveSteps {
  private readonly entries = new Set<LiveEntry>();

  register(i: { runId: string | null; workItemId: string; stepId?: string }): LiveEntry {
    let settle: () => void = () => {};
    const done = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const abort = new AbortController();
    const entry: LiveEntry = {
      runId: i.runId,
      workItemId: i.workItemId,
      stepId: i.stepId ?? null,
      handle: null,
      killed: false,
      done,
      signal: abort.signal,
      settle: () => {
        this.entries.delete(entry);
        settle();
      },
      kill: () => {
        entry.killed = true;
        abort.abort();
      },
    };
    this.entries.add(entry);
    return entry;
  }

  /** Entries of one run (normally at most one). */
  ofRun(runId: string): LiveEntry[] {
    return [...this.entries].filter((e) => e.runId === runId);
  }

  all(): LiveEntry[] {
    return [...this.entries];
  }
}
