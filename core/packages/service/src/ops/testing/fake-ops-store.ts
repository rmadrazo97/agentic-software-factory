// An in-memory stand-in for the store queries `ops/**` uses (tests only): the run log (every entry
// checked with `parseLogEntry`, as the store does), `factory_state` and the export cursor.
import { type FactoryState, type LogEntryInput, type OpsStatePatch, parseLogEntry, type RunLogEntry } from '@asf/api';

export class FakeOpsStore {
  log: RunLogEntry[] = [];
  state: FactoryState = {
    controlRepo: null,
    appliedCommit: null,
    lastFailedCommit: null,
    paused: false,
    pauseReason: null,
    modelMap: {},
    restoreCheckedAt: null,
    lastDumpAt: null,
    lastDumpName: null,
    lastDumpCounts: null,
    lastOfferedRelease: null,
    offeredAt: null,
  };
  exportCursor = 0;
  failAppend = false;
  constructor(private readonly now: () => Date = () => new Date()) {}

  async appendLog(e: LogEntryInput): Promise<number> {
    if (this.failAppend) throw new Error('store down');
    const parsed = parseLogEntry(e);
    const id = (this.log.at(-1)?.id ?? 0) + 1;
    this.log.push({ ...parsed, id, at: this.now() } as RunLogEntry);
    return id;
  }

  async listLog(f: { afterId?: number; limit?: number }): Promise<RunLogEntry[]> {
    return this.log.filter((r) => r.id > (f.afterId ?? 0)).slice(0, f.limit ?? 1000);
  }

  async digestRows(i: { from: Date; to: Date; events?: readonly string[]; limit?: number }): Promise<RunLogEntry[]> {
    return this.log
      .filter((r) => r.at >= i.from && r.at < i.to && (i.events === undefined || i.events.includes(r.event)))
      .slice(0, i.limit ?? 50_000);
  }

  async exportBacklog(): Promise<{ cursor: number; rows: number; oldestAt: Date | null }> {
    const rows = this.log.filter((r) => r.id > this.exportCursor);
    return { cursor: this.exportCursor, rows: rows.length, oldestAt: rows[0]?.at ?? null };
  }

  async getFactoryState(): Promise<FactoryState> {
    return { ...this.state };
  }

  async setOpsState(p: OpsStatePatch): Promise<void> {
    if (p.restoreCheckedAt) this.state.restoreCheckedAt = p.restoreCheckedAt;
    if (p.lastDump) {
      this.state.lastDumpAt = p.lastDump.at;
      this.state.lastDumpName = p.lastDump.name;
      this.state.lastDumpCounts = p.lastDump.counts;
    }
    if (p.lastOfferedRelease !== undefined) this.state.lastOfferedRelease = p.lastOfferedRelease;
    if (p.offeredAt !== undefined) this.state.offeredAt = p.offeredAt;
  }

  events<E extends RunLogEntry['event']>(event: E): Extract<RunLogEntry, { event: E }>[] {
    return this.log.filter((r) => r.event === event) as Extract<RunLogEntry, { event: E }>[];
  }
}

export const silentLog = { info() {}, warn() {}, error() {} };
