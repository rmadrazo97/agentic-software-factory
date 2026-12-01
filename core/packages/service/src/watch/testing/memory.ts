// Test support for the watch (VS-4): the event store with the queries the watch and the event poll
// use (briefs kept whole, runs queued with their start class), and an in-memory `DepWatchStore`
// with the Postgres store's rules (one open item per app and key, `private` one way, occurrences
// only grow, the per-app cap counts the UTC day's runs of watch items). The Postgres store's own
// tests are `store/src/depwatch.test.ts`.
import type {
  Brief,
  CloseReason,
  DepItem,
  DepWatchRun,
  DepWatchStore,
  DraftBrief,
  NewRun,
  Run,
  RunStart,
  StartClass,
} from '@asf/api';
import { StoreConflictError } from '@asf/api';
import { MemoryItems } from '../../items/testing/memory.js';
import type { MaliciousDep, MaliciousDepStore } from '../watch.js';

export interface MemoryRun {
  id: string;
  workItemId: string;
  startClass: StartClass;
  at: Date;
  state: 'queued' | 'done';
}

export class WatchMemory extends MemoryItems {
  readonly runs: MemoryRun[] = [];
  readonly fullBriefs: Brief[] = [];
  /** The time runs are stamped with (the test's clock). */
  constructor(private readonly now: () => Date) {
    super();
  }

  override async insertDraftBrief(i: {
    workItemId: string;
    body: DraftBrief;
    sha256: string;
    expiresAt: Date;
  }): Promise<Brief> {
    await super.insertDraftBrief(i);
    const b = {
      id: `brief-${this.drafts.length}`,
      workItemId: i.workItemId,
      version: 1,
      status: 'draft',
      body: i.body,
      sha256: i.sha256,
      acceptedBy: null,
      acceptedAt: null,
      expiresAt: i.expiresAt,
    } as Brief;
    this.fullBriefs.push(b);
    return { ...b };
  }

  override async getLatestBrief(workItemId: string): Promise<Brief | null> {
    const b = [...this.fullBriefs].reverse().find((x) => x.workItemId === workItemId);
    return b ? { ...b } : null;
  }

  async getActiveRun(workItemId: string): Promise<Run | null> {
    const r = this.runs.find((x) => x.workItemId === workItemId && x.state === 'queued');
    return r ? ({ id: r.id, workItemId } as Run) : null;
  }

  async acceptEventBrief(
    i: {
      briefId: string;
      sha256: string;
      at: Date;
      run: Omit<NewRun, 'briefId' | 'trigger'>;
      actor: string;
    } & RunStart,
  ): Promise<{ brief: Brief; run: Run }> {
    const b = this.fullBriefs.find((x) => x.id === i.briefId);
    if (b?.status !== 'draft' || b.sha256 !== i.sha256) throw new StoreConflictError('state', 'not the draft');
    b.status = 'accepted';
    const run: MemoryRun = {
      id: `run-${this.runs.length + 1}`,
      workItemId: i.run.workItemId,
      startClass: i.run.startClass,
      at: this.now(),
      state: 'queued',
    };
    this.runs.push(run);
    return { brief: { ...b }, run: { id: run.id, workItemId: run.workItemId } as Run };
  }

  async updateRun(id: string): Promise<Run> {
    return { id } as Run;
  }
}

interface MemoryDepItem extends DepItem {
  open: boolean;
  closed?: { reason: CloseReason; at: Date };
  /** `dep_denied`: the flagged versions (`package\u0000version`), insert-only (security review 2). */
  denied: string[];
}

export class MemoryDepWatch implements DepWatchStore, MaliciousDepStore {
  readonly runRows: DepWatchRun[] = [];
  readonly items = new Map<string, MemoryDepItem>();
  down = false;
  /** Test switch: the guard's read fails (the store is down for it alone). */
  guardDown = false;

  constructor(
    private readonly store: WatchMemory,
    private readonly keyOf: (workItemId: string) => string,
  ) {}

  private check(): void {
    if (this.down) throw new Error('store down');
  }

  async recordDepWatchRun(r: DepWatchRun): Promise<void> {
    this.check();
    this.runRows.push({ ...r, notWatched: [...r.notWatched] });
  }

  async depWatchRuns(i: { from: Date; to: Date }): Promise<DepWatchRun[]> {
    this.check();
    return this.runRows.filter((r) => r.ranAt >= i.from && r.ranAt < i.to).map((r) => ({ ...r }));
  }

  async openDepItem(app: string, depKey: string): Promise<DepItem | null> {
    this.check();
    const it = [...this.items.values()].find((x) => x.open && x.app === app && x.depKey === depKey);
    return it ? this.view(it) : null;
  }

  async depItemOf(workItemId: string): Promise<DepItem | null> {
    this.check();
    const it = this.items.get(workItemId);
    return it ? this.view(it) : null;
  }

  /** Items a person closed with a reason (`close(id, reason, at)`). */
  async closedDepItem(app: string, depKey: string): Promise<{ closeReason: CloseReason; closedAt: Date } | null> {
    this.check();
    const closed = [...this.items.values()]
      .filter((x) => !x.open && x.app === app && x.depKey === depKey && x.closed)
      .sort((a, b) => (b.closed?.at.getTime() ?? 0) - (a.closed?.at.getTime() ?? 0));
    const c = closed[0]?.closed;
    return c ? { closeReason: c.reason, closedAt: c.at } : null;
  }

  async markDepItem(i: Parameters<DepWatchStore['markDepItem']>[0]): Promise<DepItem> {
    this.check();
    const ref = this.store.refs.find((r) => r.workItemId === i.workItemId);
    if (ref?.eventKind !== 'security-update') throw new StoreConflictError('state', 'not a security item');
    const had = this.items.get(i.workItemId);
    if (had && (had.depKey !== i.depKey || !had.open)) throw new StoreConflictError('state', 'key set once');
    const twin = [...this.items.values()].find(
      (x) => x.open && x.app === ref.app && x.depKey === i.depKey && x.workItemId !== i.workItemId,
    );
    if (twin) throw new StoreConflictError('state', 'an open item holds this key already');
    const it: MemoryDepItem = had ?? {
      workItemId: i.workItemId,
      key: this.keyOf(i.workItemId),
      app: ref.app,
      depKey: i.depKey,
      private: false,
      firstSeenAt: i.firstSeenAt,
      publishedAt: i.publishedAt,
      occurrences: 1,
      open: true,
      denied: [],
    };
    it.private ||= i.private;
    it.publishedAt ??= i.publishedAt;
    this.items.set(i.workItemId, it);
    return this.view(it);
  }

  async addDepOccurrence(i: { workItemId: string; at: Date }): Promise<DepItem> {
    this.check();
    const it = this.items.get(i.workItemId);
    if (!it?.open) throw new StoreConflictError('state', 'not an open watch item');
    it.occurrences += 1;
    return this.view(it);
  }

  async depFixRunsOn(app: string, day: Date): Promise<number> {
    this.check();
    const start = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
    return this.store.runs.filter((r) => {
      const it = this.items.get(r.workItemId);
      return it?.app === app && r.at.getTime() >= start && r.at.getTime() < start + 86_400_000;
    }).length;
  }

  async markDepMalicious(i: { workItemId: string; package: string; version: string }): Promise<DepItem> {
    this.check();
    const it = this.items.get(i.workItemId);
    if (!it?.open) throw new StoreConflictError('state', 'not an open watch item');
    it.private = true;
    const k = `${i.package}\u0000${i.version}`;
    if (!it.denied.includes(k)) it.denied.push(k);
    return this.view(it);
  }

  async openMaliciousDeps(app: string): Promise<MaliciousDep[]> {
    this.check();
    if (this.guardDown) throw new Error('store down');
    const out: MaliciousDep[] = [];
    for (const it of this.items.values()) {
      if (!it.open || !it.private || it.app !== app) continue;
      const ecosystem = /^security-update:([a-z]+):/.exec(it.depKey)?.[1] as MaliciousDep['ecosystem'];
      if (it.denied.length === 0)
        out.push({ workItemId: it.workItemId, depKey: it.depKey, ecosystem, package: null, version: null });
      for (const d of it.denied) {
        const [pkg, version] = d.split('\u0000');
        out.push({
          workItemId: it.workItemId,
          depKey: it.depKey,
          ecosystem,
          package: pkg ?? null,
          version: version ?? null,
        });
      }
    }
    return out;
  }

  /** Test helper: the item closes (its fix merged, or a person cancelled it). */
  close(workItemId: string, by?: { reason: CloseReason; at: Date }): void {
    const it = this.items.get(workItemId);
    if (it) {
      it.open = false;
      if (by) it.closed = { ...by };
    }
  }

  private view(it: MemoryDepItem): DepItem {
    const { open: _o, denied: _d, ...d } = it;
    return { ...d };
  }
}
