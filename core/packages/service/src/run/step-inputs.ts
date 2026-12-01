// What the MCP door's `get_step_input` serves (plan §10, invariant 6). A run step's input is held
// in memory against the SHA-256 of its run token for exactly as long as the executor runs the
// step, and is served only while the step row is `running`: never written to argv, env, a file
// or the database. A session input is the item's accepted brief, read from the store.
// v0.2 §3.3: a run-less `verify` step (a session review) is served the same way, and only while
// its row names the input's head (`commit_sha`) and item.
import {
  ACCEPTABLE_ROUTES,
  type SessionInput,
  type StepInput,
  type StepInputSource,
  type Store,
  TERMINAL_ITEM_STATES,
} from '@asf/api';

export type RunStepInput = Exclude<StepInput, SessionInput>;

export class StepInputs implements StepInputSource {
  private readonly byHash = new Map<string, RunStepInput>();

  constructor(private readonly store: () => Store) {}

  /** Held by the executor from step start until the step row ends. */
  hold(tokenHash: string, input: RunStepInput): void {
    this.byHash.set(tokenHash, input);
  }

  drop(tokenHash: string): void {
    this.byHash.delete(tokenHash);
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
    if (!(await store.getAcceptedBrief(item.id))) return null;
    return input;
  }

  async forSession(key: string): Promise<SessionInput | null> {
    const store = this.store();
    const item = await store.getWorkItemByKey(key);
    // Review m6: a merged, failed or cancelled item revokes every session token for it.
    if (!item || TERMINAL_ITEM_STATES.includes(item.state)) return null;
    const brief = await store.getAcceptedBrief(item.id);
    if (!brief || !ACCEPTABLE_ROUTES.includes(brief.body.route)) return null;
    return {
      kind: 'session',
      key: item.key,
      app: item.app,
      brief: { title: brief.body.title, intent: brief.body.intent, acceptance: [...brief.body.acceptance] },
    };
  }
}
