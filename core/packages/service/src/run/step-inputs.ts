// What the MCP door's `get_step_input` serves (plan §10, invariant 6). A run step's input is held
// in memory against the SHA-256 of its run token for exactly as long as the executor runs the
// step, and is served only while the step row is `running`: never written to argv, env, a file
// or the database. A session input is the item's accepted brief, read from the store.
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
