// An in-memory `ReplayStore` for tests: the semantics V8-0's replay store queries must have (V8-1 runs the same cases on Postgres) (one
// set per ID, one run row and one result per plan run, the first end reason kept), plus v0.7's
// `listRuns`, `getBrief`, `spendOf` and `withSandboxSlot` over plain maps.
import { randomUUID } from 'node:crypto';
import type { Brief, Run, RunState } from '@asf/api';
import type { ReplayPlan } from '@asf/release';
import type {
  NewReplayRun,
  ReplayCandidateRow,
  ReplayEndReason,
  ReplayStore,
  ServiceExclusion,
  StoredReplayResult,
  StoredReplaySet,
} from '../types.js';

export class MemoryReplayStore implements ReplayStore {
  readonly candidates: ReplayCandidateRow[] = [];
  readonly briefs = new Map<string, Brief>();
  /** Live (non-replay) runs: only `trigger` and `state` are read. */
  readonly liveRuns: { id: string; trigger: string; state: RunState }[] = [];
  readonly sets = new Map<
    string,
    { plan: ReplayPlan; serviceExcluded: ServiceExclusion[]; endedAt: Date | null; ended: ReplayEndReason | null }
  >();
  readonly runRows: (NewReplayRun & { runId: string; state: RunState })[] = [];
  readonly results: StoredReplayResult[] = [];
  /** Spend per replay run, micro-dollars (what the budget's ledger would hold). */
  readonly spend = new Map<string, bigint>();
  slotHeld = false;

  async replayCandidates(i: { since: Date; limit: number }): Promise<ReplayCandidateRow[]> {
    return this.candidates
      .filter((c) => c.mergedAt === null || c.mergedAt >= i.since)
      .sort((a, b) => (b.mergedAt?.getTime() ?? 0) - (a.mergedAt?.getTime() ?? 0))
      .slice(0, i.limit);
  }

  async putReplaySet(plan: ReplayPlan, serviceExcluded: readonly ServiceExclusion[]): Promise<{ created: boolean }> {
    if (this.sets.has(plan.setId)) return { created: false };
    this.sets.set(plan.setId, {
      plan: structuredClone(plan),
      serviceExcluded: [...serviceExcluded],
      endedAt: null,
      ended: null,
    });
    return { created: true };
  }

  async getReplaySet(setId: string): Promise<StoredReplaySet | null> {
    const s = this.sets.get(setId);
    return s ? structuredClone(s) : null;
  }

  async openReplaySets(): Promise<StoredReplaySet[]> {
    return [...this.sets.values()].filter((s) => s.ended === null).map((s) => structuredClone(s));
  }

  async endReplaySet(setId: string, reason: ReplayEndReason, at: Date): Promise<void> {
    const s = this.sets.get(setId);
    if (!s || s.ended) return;
    s.ended = reason;
    s.endedAt = at;
  }

  async createReplayRun(r: NewReplayRun): Promise<{ runId: string } | null> {
    if (this.runRows.some((x) => x.setId === r.setId && x.planRunId === r.planRunId)) return null;
    const runId = randomUUID();
    this.runRows.push({ ...r, runId, state: 'running' });
    return { runId };
  }

  async replayRunsOf(setId: string): Promise<{ planRunId: string; runId: string; state: RunState }[]> {
    return this.runRows
      .filter((r) => r.setId === setId)
      .map((r) => ({ planRunId: r.planRunId, runId: r.runId, state: r.state }));
  }

  async endReplayRun(runId: string, state: 'done' | 'failed'): Promise<void> {
    const r = this.runRows.find((x) => x.runId === runId);
    if (r && r.state === 'running') r.state = state;
  }

  async putReplayResult(r: StoredReplayResult): Promise<{ added: boolean }> {
    if (this.results.some((x) => x.setId === r.setId && x.planRunId === r.planRunId)) return { added: false };
    this.results.push({ ...r });
    return { added: true };
  }

  async replayResults(setId: string): Promise<StoredReplayResult[]> {
    return this.results.filter((r) => r.setId === setId).map((r) => ({ ...r }));
  }

  async listRuns(f: { states?: readonly RunState[]; limit?: number }): Promise<Run[]> {
    const replay = this.runRows.map((r) => ({ id: r.runId, trigger: 'replay', state: r.state }));
    return [...this.liveRuns, ...replay]
      .filter((r) => !f.states || f.states.includes(r.state))
      .slice(0, f.limit ?? 1000) as unknown as Run[];
  }

  async getBrief(id: string): Promise<Brief | null> {
    return this.briefs.get(id) ?? null;
  }

  async spendOf(of: { runId: string } | { stepId: string }): Promise<{ calls: number; micros: bigint }> {
    const micros = 'runId' in of ? (this.spend.get(of.runId) ?? 0n) : 0n;
    return { calls: micros > 0n ? 1 : 0, micros };
  }

  async withSandboxSlot<T>(
    fn: (slot: number) => Promise<T>,
    opts: { wait: boolean },
  ): Promise<{ acquired: true; value: T } | { acquired: false }> {
    if (this.slotHeld && !opts.wait) return { acquired: false };
    this.slotHeld = true;
    try {
      return { acquired: true, value: await fn(1) };
    } finally {
      this.slotHeld = false;
    }
  }
}
