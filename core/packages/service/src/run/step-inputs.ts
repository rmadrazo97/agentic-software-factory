// What the MCP door's `get_step_input` serves (plan §10, invariant 6). A run step's input is held
// in memory against the SHA-256 of its run token for exactly as long as the executor runs the
// step, and is served only while the step row is `running`: never written to argv, env, a file
// or the database. A session input is the item's accepted brief, read from the store.
// v0.2 §3.3: a run-less `verify` step (a session review) is served the same way, and only while
// its row names the input's head (`commit_sha`) and item.
// v0.2 close-out (review M1, owner call): a takeover session token is served the brief of a
// `failed` or `cancelled` item, only while the run it took over is still the item's latest run.
import {
  ApiError,
  isAcceptableRoute,
  type SessionInput,
  type StepInput,
  type StepInputSource,
  type Store,
  TERMINAL_ITEM_STATES,
  V04_ACTION_ERRORS,
} from '@asf/api';

export type RunStepInput = Exclude<StepInput, SessionInput>;

export class StepInputs implements StepInputSource {
  private readonly byHash = new Map<string, RunStepInput>();
  /** Issue #12: the step row each held token belongs to, to name it in the door's call log. */
  private readonly stepIds = new Map<string, string>();

  constructor(private readonly store: () => Store) {}

  /** Held by the executor from step start until the step row ends. */
  hold(tokenHash: string, input: RunStepInput, stepId?: string): void {
    this.byHash.set(tokenHash, input);
    if (stepId !== undefined) this.stepIds.set(tokenHash, stepId);
  }

  drop(tokenHash: string): void {
    this.byHash.delete(tokenHash);
    this.stepIds.delete(tokenHash);
  }

  /** Issue #12: the held step's ID (from memory: logging only, never an authorization). */
  stepIdFor(tokenHash: string): string | null {
    return this.stepIds.get(tokenHash) ?? null;
  }

  async forRunToken(tokenHash: string): Promise<RunStepInput | null> {
    const input = this.byHash.get(tokenHash);
    if (!input) return null;
    // The row is the authority: an ended (or killed) step serves nothing, even if memory lags.
    const step = await this.store().findRunningStepByTokenHash(tokenHash);
    if (!step || step.kind !== input.kind) return null;
    if (step.runId === null) return this.sessionVerifyInput(step, input);
    return input;
  }

  /**
   * v0.2 §3.3: a run-less `verify` step (a session review). Served only while its row says what
   * the input says: a verify step on the head in `commit_sha`, for this item, whose accepted brief
   * still exists. The reviewer built the input from that brief and the head's merge base.
   */
  private async sessionVerifyInput(
    step: { workItemId: string; kind: string; commitSha: string | null },
    input: RunStepInput,
  ): Promise<RunStepInput | null> {
    if (input.kind !== 'verify' || step.commitSha === null || step.commitSha !== input.headSha) return null;
    const store = this.store();
    const item = await store.getWorkItem(step.workItemId);
    if (!item || item.key !== input.key) return null;
    // v0.4 §3.4: a redacted brief serves nothing, whatever the reviewer built from it earlier.
    const brief = await store.getAcceptedBrief(item.id);
    if (!brief || brief.redactedAt) return null;
    return input;
  }

  /**
   * The item's accepted brief as a session input, or null. v0.4 §3.4 step 3: a brief the expiry
   * sweep redacted throws `ApiError` rule `text-expired` (fails closed, never an empty brief).
   */
  async forSession(key: string, o: { takeoverRunId?: string | null } = {}): Promise<SessionInput | null> {
    const store = this.store();
    const item = await store.getWorkItemByKey(key);
    if (!item) return null;
    const takeoverRunId = o.takeoverRunId ?? null;
    if (takeoverRunId === null) {
      // Review m6: a merged, failed or cancelled item revokes every plain session token for it.
      if (TERMINAL_ITEM_STATES.includes(item.state)) return null;
    } else if (!(await this.takeoverStillOpen(item, takeoverRunId))) {
      return null;
    }
    const brief = await store.getAcceptedBrief(item.id);
    if (brief?.redactedAt) throw textExpired();
    if (!brief || !isAcceptableRoute(brief.body.route)) return null;
    return {
      kind: 'session',
      key: item.key,
      app: item.app,
      brief: { title: brief.body.title, intent: brief.body.intent, acceptance: [...brief.body.acceptance] },
    };
  }

  /**
   * A takeover token serves only what `factory start` took over: the item is `failed` or
   * `cancelled` (never `merged`, never live again), and the token's run is the item's latest run
   * and itself `failed` or `cancelled`. A retry (a new run) or a merge revokes it for good.
   */
  private async takeoverStillOpen(item: { id: string; state: string }, runId: string): Promise<boolean> {
    if (!TAKEOVER_ITEM_STATES.includes(item.state)) return false;
    const [latest] = await this.store().listRuns({ workItemId: item.id, limit: 1 });
    return latest !== undefined && latest.id === runId && TAKEOVER_RUN_STATES.includes(latest.state);
  }
}

/** Item and run states a takeover session token is served in (v0.2 §3.6: a failed or cancelled run). */
const TAKEOVER_ITEM_STATES: readonly string[] = ['failed', 'cancelled'];
const TAKEOVER_RUN_STATES: readonly string[] = ['failed', 'cancelled'];

/** v0.4 §3.4 step 3: the refusal of every reader of expired text (`brief`, `get_step_input`, `retry`). */
export function textExpired(): ApiError {
  return new ApiError(V04_ACTION_ERRORS['text-expired'], 'the brief text has expired', 'text-expired');
}
