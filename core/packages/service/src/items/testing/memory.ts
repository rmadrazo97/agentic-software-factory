// Test support for items and events (V8-4): an in-memory store with only the queries the poll,
// the event poll and the export use, with the store's rules that matter to them (`putItemRef`
// answers a recorded tracker ID unchanged and keeps `gated`; `insertDraftBrief` needs `created`).
// Every write is recorded, so a test can check that no text was stored (inv-70) and that no
// hostile field reached a row (inv-81). The Postgres store's own tests are V8-1's.
import type {
  Brief,
  DraftBrief,
  ExportCandidate,
  ItemRef,
  ItemState,
  LogEntryInput,
  LogEventName,
  PutItemRef,
  RunLogEntry,
  WorkItem,
} from '@asf/api';
import type { People } from '../../context.js';
import type { EventsStore } from '../../events/poll.js';
import type { ExportStore } from '../export.js';
import type { PollStore } from '../poll.js';

export class MemoryItems implements PollStore, EventsStore, ExportStore {
  cursor: string | null = null;
  readonly refs: ItemRef[] = [];
  readonly puts: PutItemRef[] = [];
  readonly log: RunLogEntry[] = [];
  readonly drafts: { workItemId: string; body: DraftBrief; sha256: string }[] = [];
  readonly items: WorkItem[] = [];
  /** Ring 0's stored request text by item id (the schema before V8-14's removal). */
  readonly requestTexts = new Map<string, string>();
  readonly briefs = new Map<string, Brief>();
  private seq = 0;

  async trackerCursor(): Promise<string | null> {
    return this.cursor;
  }
  async setTrackerCursor(c: string): Promise<void> {
    this.cursor = c;
  }
  async itemRefByTrackerId(trackerId: string): Promise<ItemRef | null> {
    return this.refs.find((r) => r.trackerId === trackerId) ?? null;
  }
  async putItemRef(i: PutItemRef): Promise<{ ref: ItemRef; created: boolean }> {
    this.puts.push({ ...i });
    const found = this.refs.find((r) => r.trackerId === i.trackerId || r.key === i.key);
    if (found) return { ref: { ...found }, created: false };
    this.seq += 1;
    const ref: ItemRef = {
      workItemId: `00000000-0000-4000-8000-${String(this.seq).padStart(12, '0')}`,
      key: i.key,
      trackerId: i.trackerId,
      trackerKey: null,
      app: i.app,
      gated: i.gated,
      eventKind: i.eventKind,
      requester: i.requester,
    };
    this.refs.push(ref);
    return { ref: { ...ref }, created: true };
  }
  async appendLog(e: LogEntryInput): Promise<number> {
    this.seq += 1;
    this.log.push({ ...e, id: this.seq, at: new Date() } as RunLogEntry);
    return this.seq;
  }
  async digestRows(i: {
    from: Date;
    to: Date;
    events?: readonly LogEventName[];
    limit?: number;
  }): Promise<RunLogEntry[]> {
    return this.log.filter((r) => !i.events || i.events.includes(r.event)).slice(0, i.limit ?? 50_000);
  }
  async insertDraftBrief(i: { workItemId: string; body: DraftBrief; sha256: string; expiresAt: Date }): Promise<Brief> {
    this.drafts.push({ workItemId: i.workItemId, body: i.body, sha256: i.sha256 });
    return { id: `brief-${this.drafts.length}`, workItemId: i.workItemId, version: 1 } as unknown as Brief;
  }
  async listWorkItems(f: { states?: readonly string[]; requester?: string; limit?: number }): Promise<WorkItem[]> {
    // Newest first, as the store answers.
    return [...this.items]
      .filter((w) => !f.states || f.states.includes(w.state))
      .filter((w) => f.requester === undefined || w.requester === f.requester)
      .reverse()
      .slice(0, f.limit ?? 1000);
  }
  async getLatestBrief(workItemId: string): Promise<Brief | null> {
    return this.briefs.get(workItemId) ?? null;
  }
  async exportCandidates(states: readonly ItemState[]): Promise<ExportCandidate[]> {
    // Oldest first, as the store answers.
    return this.items
      .filter((w) => states.includes(w.state))
      .map((w) => ({
        workItemId: w.id,
        key: w.key,
        app: w.app,
        origin: w.origin ?? 'person',
        requesterId: w.requesterId,
        private: w.raise?.private === true,
        trackerId: w.trackerId ?? null,
        requestText: this.requestTexts.get(w.id) ?? null,
      }));
  }

  /** Everything written, as one string: for "no text / no hostile field was stored" checks. */
  written(): string {
    return JSON.stringify({ puts: this.puts, log: this.log, drafts: this.drafts, cursor: this.cursor });
  }
}

/** A `People` whose levels are a table by forge ID; `down` makes every read unreadable. */
export class TablePeople implements Pick<People, 'authorize'> {
  down = false;
  throws = false;
  readonly calls: { forgeId: number; action: string }[] = [];
  constructor(readonly levels: Record<number, 'ship' | 'build' | 'propose'> = {}) {}
  async authorize(forgeId: number, action: string) {
    this.calls.push({ forgeId, action });
    if (this.throws) throw new Error('people exploded');
    if (this.down) return { ok: false as const, rule: 'level-unreadable' as const };
    const level = this.levels[forgeId];
    if (!level) return { ok: false as const, rule: 'not-a-member' as const };
    return {
      ok: true as const,
      person: { opaqueId: `11111111-1111-4111-8111-${String(forgeId).padStart(12, '0')}`, level },
    };
  }
}
