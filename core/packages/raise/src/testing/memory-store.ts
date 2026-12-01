// An in-memory reference implementation of the proposed `RaiseStore` port, for tests (the service
// module's, before V5-1's Postgres store exists) and as the reference the contract suite runs on.
// A promise-chain mutex stands for `RAISE_LOCK`; the read and the write are split by a real event
// loop turn, so a store that skipped the lock would race exactly as Postgres would.
import { type Actor, type ItemState, StoreConflictError } from '@asf/api';
import { DAY_MS, utcDayStart } from '../admission.js';
import { type CloseError, closeCheck, isOpen } from '../lifecycle.js';
import {
  type AdmitRaiseInput,
  type AdmitRaiseResult,
  type CloseReason,
  EVIDENCE_TRIES,
  type Evidence,
  type EvidenceState,
  type ItemOrigin,
  isUndecidedItem,
  type PendingEvidence,
  type PersonCloseReason,
  type RaisedItemView,
  type RaiseRefusal,
  type RaiseSnapshot,
  type RaiseStore,
} from '../proposed-contract.js';
import { admissionLogRows, raisedRequestText } from '../render.js';

export interface MemItem {
  itemId: string;
  key: string;
  app: string;
  origin: ItemOrigin;
  raisedBy: string | null;
  raisedRunId: string | null;
  dedupeKey: string | null;
  private: boolean;
  state: ItemState;
  evidence: EvidenceState | null;
  evidenceSpec: Evidence | null;
  tries: number;
  occurrences: number;
  createdAt: Date;
  closeReason: CloseReason | null;
  closedAt: Date | null;
  regressionOf: string | null;
  accepted: boolean;
}

export interface MemLogRow {
  event: string;
  data: Record<string, unknown>;
  runId: string | null;
  itemId: string | null;
  actor?: Actor;
}

export interface MemoryRaiseStoreOptions {
  /** false: no `RAISE_LOCK` (to show the contract catches it). Default true. */
  lock?: boolean;
  /** false: no unique-index backstops. Default true. */
  backstops?: boolean;
}

export class MemoryRaiseStore implements RaiseStore {
  readonly items = new Map<string, MemItem>();
  readonly occurrences: { itemId: string; runId: string }[] = [];
  readonly log: MemLogRow[] = [];
  /** `run_text` kind `raised`, per raiser's run: the only place title, text and evidence live. */
  readonly runText = new Map<string, { title: string; text: string; evidence: Evidence | null }>();
  private readonly refusals = new Set<string>();
  private chain: Promise<unknown> = Promise.resolve();
  private seq = 0;
  private readonly lock: boolean;
  private readonly backstops: boolean;

  constructor(o: MemoryRaiseStoreOptions = {}) {
    this.lock = o.lock ?? true;
    this.backstops = o.backstops ?? true;
  }

  private withLock<T>(fn: () => Promise<T>): Promise<T> {
    if (!this.lock) return fn();
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private newId(): string {
    this.seq += 1;
    return `00000000-0000-4000-8000-${this.seq.toString(16).padStart(12, '0')}`;
  }

  private snapshot(i: AdmitRaiseInput): RaiseSnapshot {
    const all = [...this.items.values()].filter((x) => x.origin === 'agent');
    const dayStart = utcDayStart(i.now).getTime();
    return {
      runAdmitted: all.some((x) => x.raisedRunId === i.runId) || this.occurrences.some((o) => o.runId === i.runId),
      refusalsLogged: [...this.refusals]
        .filter((r) => r.startsWith(`${i.runId}\n`))
        .map((r) => r.slice(i.runId.length + 1) as RaiseRefusal),
      matches: all
        .filter(
          (x) =>
            x.app === i.raise.app &&
            x.dedupeKey === i.raise.dedupeKey &&
            // Review F7: a person's close on either flag blocks both.
            (x.private === i.raise.private || (x.state === 'cancelled' && x.closeReason !== null)),
        )
        .map((x) => ({
          itemId: x.itemId,
          key: x.key,
          state: x.state,
          closeReason: x.closeReason,
          closedAt: x.closedAt,
          createdAt: x.createdAt,
        })),
      admittedToday: all.filter(
        (x) =>
          x.raisedBy === i.raisedBy &&
          x.private === i.raise.private &&
          x.createdAt.getTime() >= dayStart &&
          x.createdAt.getTime() < dayStart + DAY_MS,
      ).length,
      undecided: all.filter((x) => x.private === i.raise.private && isUndecidedItem(x)).length,
    };
  }

  admitRaise(i: AdmitRaiseInput): Promise<AdmitRaiseResult> {
    return this.withLock(async () => {
      const snap = this.snapshot(i);
      // A real turn of the event loop between the read and the write, as a database round trip.
      await new Promise((r) => setImmediate(r));
      const d = i.decide(snap);
      const logRows = admissionLogRows(d, i.raise);
      if (d.kind === 'refuse') {
        if (d.log) this.refusals.add(`${i.runId}\n${d.code}`);
        for (const r of logRows) this.log.push({ ...r, runId: i.runId, itemId: null });
        return { refused: d.code, cap: d.cap, logged: d.log };
      }
      const runTaken = () =>
        [...this.items.values()].some((x) => x.raisedRunId === i.runId) ||
        this.occurrences.some((o) => o.runId === i.runId);
      if (this.backstops && runTaken()) return { refused: 'one-per-run', cap: null, logged: false };
      if (d.kind === 'occurrence') {
        const item = this.items.get(d.itemId);
        if (!item) throw new StoreConflictError('not-found', 'occurrence on a missing item');
        this.occurrences.push({ itemId: d.itemId, runId: i.runId });
        item.occurrences += 1;
        for (const r of logRows) this.log.push({ ...r, runId: i.runId, itemId: item.itemId });
        return { admitted: 'occurrence', key: item.key, itemId: item.itemId };
      }
      if (
        this.backstops &&
        [...this.items.values()].some(
          (x) =>
            x.app === i.raise.app &&
            x.private === i.raise.private &&
            x.dedupeKey === i.raise.dedupeKey &&
            isOpen(x.state),
        )
      ) {
        throw new StoreConflictError('unique', 'an open item holds this key');
      }
      const itemId = this.newId();
      const key = `ASF-${this.items.size + 1}`;
      this.items.set(itemId, {
        itemId,
        key,
        app: i.raise.app,
        origin: 'agent',
        raisedBy: i.raisedBy,
        raisedRunId: i.runId,
        dedupeKey: i.raise.dedupeKey,
        private: i.raise.private,
        state: 'created',
        evidence: i.raise.initialEvidence,
        evidenceSpec: i.raise.evidence,
        tries: 0,
        occurrences: 1,
        createdAt: i.now,
        closeReason: null,
        closedAt: null,
        regressionOf: d.regressionOf,
        accepted: false,
      });
      this.runText.set(i.runId, { title: i.raise.title, text: i.raise.text, evidence: i.raise.evidence });
      for (const r of logRows) this.log.push({ ...r, runId: i.runId, itemId });
      return { admitted: 'new', key, itemId, regressionOf: d.regressionOf };
    });
  }

  /** v0.8 (inv-70): the agent item's triage text from its `raised` row; null otherwise. */
  async raisedTriageText(itemId: string): Promise<string | null> {
    const item = this.items.get(itemId);
    if (item?.origin !== 'agent' || !item.raisedRunId) return null;
    const row = this.runText.get(item.raisedRunId);
    return row ? raisedRequestText(row) : null;
  }

  async pendingEvidence(limit: number): Promise<PendingEvidence[]> {
    return [...this.items.values()]
      .filter((x) => x.origin === 'agent' && x.evidence === null && x.evidenceSpec && x.tries < EVIDENCE_TRIES)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, limit)
      .map((x) => ({
        itemId: x.itemId,
        app: x.app,
        raisedRunId: x.raisedRunId as string,
        evidence: x.evidenceSpec as Evidence,
        tries: x.tries,
      }));
  }

  async evidenceInterrupted(itemId: string): Promise<{ tries: number }> {
    const x = this.items.get(itemId);
    if (!x) throw new StoreConflictError('not-found', 'no such item');
    if (x.evidence !== null) throw new StoreConflictError('state', 'evidence already set');
    x.tries += 1;
    return { tries: x.tries };
  }

  async setEvidence(itemId: string, state: EvidenceState): Promise<void> {
    const x = this.items.get(itemId);
    if (!x) throw new StoreConflictError('not-found', 'no such item');
    if (x.origin !== 'agent' || x.evidence !== null) throw new StoreConflictError('state', 'evidence already set');
    x.evidence = state;
    this.log.push({
      event: 'evidence.checked',
      data: { kind: x.evidenceSpec?.kind ?? 'none', result: state },
      runId: x.raisedRunId,
      itemId,
    });
  }

  closeRaised(i: {
    key: string;
    reason: PersonCloseReason;
    now: Date;
    actor: Actor;
  }): Promise<{ ok: true } | { ok: false; error: CloseError }> {
    return this.withLock(async () => {
      const x = [...this.items.values()].find((v) => v.key === i.key) ?? null;
      const c = closeCheck(x, i.reason);
      if (!c.ok) return { ok: false, error: c.error };
      const item = x as MemItem;
      item.state = 'cancelled';
      item.closeReason = c.reason;
      item.closedAt = i.now;
      this.log.push({
        event: 'raise.closed',
        data: { reason: c.reason },
        runId: null,
        itemId: item.itemId,
        actor: i.actor,
      });
      return { ok: true };
    });
  }

  expireRaised(i: { cutoff: Date; now: Date }): Promise<{ expired: number }> {
    return this.withLock(async () => {
      let expired = 0;
      for (const x of this.items.values()) {
        const due = x.origin === 'agent' && !x.private && isUndecidedItem(x);
        if (!due || x.createdAt.getTime() > i.cutoff.getTime()) continue;
        x.state = 'cancelled';
        x.closeReason = 'expired';
        x.closedAt = i.now;
        expired += 1;
        this.log.push({ event: 'raise.closed', data: { reason: 'expired' }, runId: null, itemId: x.itemId });
      }
      return { expired };
    });
  }

  async raisedItems(): Promise<RaisedItemView[]> {
    return [...this.items.values()]
      .filter((x) => x.origin === 'agent')
      .map((x) => ({
        itemId: x.itemId,
        key: x.key,
        app: x.app,
        raisedBy: x.raisedBy as string,
        raisedRunId: x.raisedRunId as string,
        private: x.private,
        state: x.state,
        evidence: x.evidence,
        occurrences: x.occurrences,
        createdAt: x.createdAt,
        closeReason: x.closeReason,
        closedAt: x.closedAt,
        accepted: x.accepted,
      }));
  }

  // ---- test hooks (what other store methods do in the real store) ----

  /** A person's item (the `request` action). */
  addPersonItem(app: string, now: Date): string {
    const itemId = this.newId();
    const key = `ASF-${this.items.size + 1}`;
    this.items.set(itemId, {
      itemId,
      key,
      app,
      origin: 'person',
      raisedBy: null,
      raisedRunId: null,
      dedupeKey: null,
      private: false,
      state: 'created',
      evidence: null,
      evidenceSpec: null,
      tries: 0,
      occurrences: 1,
      createdAt: now,
      closeReason: null,
      closedAt: null,
      regressionOf: null,
      accepted: false,
    });
    return key;
  }

  /** Moves an item as accept, kill or merge would; `cancelled` here has no reason (a kill). */
  moveItem(key: string, state: ItemState, o: { accepted?: boolean } = {}): void {
    const x = [...this.items.values()].find((v) => v.key === key);
    if (!x) throw new StoreConflictError('not-found', 'no such item');
    x.state = state;
    if (o.accepted) x.accepted = true;
  }

  /** `private` never goes true to false (the database trigger). */
  setPrivate(key: string, value: boolean): void {
    const x = [...this.items.values()].find((v) => v.key === key);
    if (!x) throw new StoreConflictError('not-found', 'no such item');
    if (x.private && !value) throw new StoreConflictError('state', 'private is one-way');
    x.private = value;
  }
}
