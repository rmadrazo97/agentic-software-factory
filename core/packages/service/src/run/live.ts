// The live step tracker shared by the executor and RunControl. The sandbox slot allows one live
// step at a time, but entries are registered before the slot is taken, so a kill that arrives
// while a step waits for the slot (or before its sandbox exists) still reaches it.
// v0.6: an entry also holds the step's proxy and harness host, so a kill reaches all three.
import type { ProxyHandle, SandboxHandle } from '@asf/seams';
import type { LiveHarness, StepPlaces } from './places.js';

export interface LiveStep extends StepPlaces {
  /** Null for triage (no run row). */
  readonly runId: string | null;
  readonly workItemId: string;
  /**
   * A step that takes, or is about to take, a sandbox slot. False for a run held live between its
   * steps and for a publish held live: neither holds a slot.
   */
  readonly step: boolean;
  /** A question's step: ended when anything else wants its slot (`Executor.endAsks`). */
  readonly ask: boolean;
  /** Set once the step row exists. */
  stepId: string | null;
  /** Set once the sandbox exists; cleared when it is destroyed. */
  handle: SandboxHandle | null;
  /** v0.6: set once the run's proxy is started; cleared when it is stopped. */
  proxy: ProxyHandle | null;
  /** v0.6: set once the harness host is chosen (before its first exec). */
  harness: LiveHarness | null;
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

/** A question's step found no slot free (or the factory paused): no step row exists, nothing was spent. */
export class NoAskSlot extends Error {
  override readonly name = 'NoAskSlot';
  constructor() {
    super('no sandbox slot for a question');
  }
}

export class LiveSteps {
  private readonly entries = new Set<LiveEntry>();

  register(i: { runId: string | null; workItemId: string; stepId?: string; step?: boolean; ask?: boolean }): LiveEntry {
    let settle: () => void = () => {};
    const done = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const abort = new AbortController();
    const entry: LiveEntry = {
      runId: i.runId,
      workItemId: i.workItemId,
      step: i.step === true,
      ask: i.ask === true,
      stepId: i.stepId ?? null,
      handle: null,
      proxy: null,
      harness: null,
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

  /** The entries that hold a sandbox slot, or are about to. */
  steps(): LiveEntry[] {
    return [...this.entries].filter((e) => e.step);
  }

  all(): LiveEntry[] {
    return [...this.entries];
  }
}
