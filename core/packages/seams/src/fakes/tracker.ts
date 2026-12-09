// `FakeTracker` (plan v0.8 §5): an in-memory tracker with the same rules as the GitHub adapter, for
// service tests. Moved from `tracker-github/src/testing/fake-tracker.ts` (request ahead-v08-tracker
// 3); it passes `trackerContract`.
import {
  ADVISORY_SEVERITIES,
  type AuthorOf,
  type CreateItem,
  type EnsureLabelResult,
  EVENT_KINDS,
  type ItemComment,
  type ItemFacts,
  type ItemStatus,
  KEY_PREFIX_RE,
  mermaidBlockFor,
  PACKAGE_TOKEN_RE,
  type RawText,
  type SetMergedResult,
  type TrackerAcceptSignal,
  WORK_ITEM_KEY_RE,
} from '@asf/api';
import { type Tracker, TrackerError } from '../tracker.js';

export type FakeAuthor =
  | { kind: 'person'; forgeId: number }
  | { kind: 'bot' }
  | { kind: 'app-on-behalf'; forgeId: number }
  | { kind: 'deleted' };

interface FItem {
  n: number;
  trackerId: string;
  title: string;
  body: string;
  author: FakeAuthor | { kind: 'factory' };
  status: ItemStatus;
  /** Carries the "Merged" mark (a label on GitHub): a reopened item reads merged again. */
  merged: boolean;
  completedAt: Date | null;
  reopenedAt: Date[];
  updatedAt: number;
  labelled: boolean;
  /** App names of the item's `app:<name>` labels (proposed decision 84). */
  appLabels: string[];
  /** AU-2: comments on the item's issue, oldest first (people's, and the factory's own). */
  comments: { id: number; author: FakeAuthor | { kind: 'factory' }; createdAt: Date; body: string }[];
}

const EVENT_FIELDS = new Set([
  'kind',
  'commit',
  'checkRunId',
  'pullRequest',
  'advisory',
  'alertNumber',
  'severity',
  'package',
  'version',
]);

export class FakeTracker implements Tracker {
  readonly keyPrefix: string;
  private readonly webBaseUrl: string;
  private readonly items = new Map<number, FItem>();
  private next = 1;
  private nowMs = Date.UTC(2026, 10, 2, 9);
  /** Every write the factory made: `create`, `merged`, `comment`, with its text. */
  readonly written: { op: 'create' | 'merged' | 'comment'; key: string; text: string }[] = [];
  private authorFails = false;
  // AU-1: the accept signals on each item (`acceptSignals`), scripted by `signal`.
  private readonly signals = new Map<number, TrackerAcceptSignal[]>();
  private signalsFail = false;
  /** AU-2: first tracker ID minus one (two fakes in one test must not share IDs). */
  private readonly idBase: number;
  /** AU-2: the labels `create` set on each created item, by key (`app:<name>` included). */
  readonly createdLabels = new Map<string, string[]>();
  /** AU-2: the next `comment`/`comments` calls fail (`unavailable`). */
  commentsFail = false;
  private nextCommentId: number;

  constructor(o: { keyPrefix?: string; webBaseUrl?: string; idBase?: number } = {}) {
    this.keyPrefix = o.keyPrefix ?? 'GH';
    if (!KEY_PREFIX_RE.test(this.keyPrefix)) throw new TypeError('keyPrefix');
    this.webBaseUrl = o.webBaseUrl ?? 'https://github.com';
    this.idBase = o.idBase ?? 100_000;
    this.nextCommentId = this.idBase * 10 + 1;
  }

  // ---- AU-2: comments ----

  /** A comment on the item's issue by `author` (a person, a bot, an App), at the fake's clock. */
  addComment(key: string, author: FakeAuthor, body: string): number {
    const i = this.get(key);
    const id = this.nextCommentId++;
    i.comments.push({ id, author, createdAt: this.now(), body });
    i.updatedAt = this.nowMs;
    return id;
  }

  /** Every comment body on the item, the factory's included, oldest first (tests). */
  commentsOn(key: string): string[] {
    return this.get(key).comments.map((c) => c.body);
  }

  async comment(key: string, body: string): Promise<void> {
    if (this.commentsFail) throw new TrackerError('unavailable', 'tracker: comment');
    if (typeof body !== 'string' || body.trim() === '' || body.length > 65536) throw this.bad('comment');
    const i = this.items.get(this.num(key));
    if (!i) throw new TrackerError('not-found', 'tracker: no such item');
    i.comments.push({ id: this.nextCommentId++, author: { kind: 'factory' }, createdAt: this.now(), body });
    this.written.push({ op: 'comment', key, text: body });
  }

  async comments(key: string, since: Date): Promise<ItemComment[]> {
    if (this.commentsFail) throw new TrackerError('unavailable', 'tracker: comments');
    const i = this.items.get(this.num(key));
    if (!i) throw new TrackerError('not-found', 'tracker: no such item');
    return i.comments
      .filter((c) => c.createdAt.getTime() >= since.getTime())
      .map((c) => ({
        id: c.id,
        author: this.authorJudged(c.author),
        createdAt: new Date(c.createdAt),
        body: c.body,
        truncated: false,
      }));
  }

  // ---- scripting ----

  now(): Date {
    return new Date(this.nowMs);
  }

  advance(seconds = 1): void {
    this.nowMs += seconds * 1000;
  }

  /**
   * An item filed in the tracker directly (with the poll label unless `labelled: false`), with
   * `app:<name>` labels for each of `appLabels`.
   */
  fileAs(author: FakeAuthor, t: { title: string; body: string; labelled?: boolean; appLabels?: string[] }): string {
    const key = this.add(author, t.title, t.body, t.labelled ?? true);
    this.get(key).appLabels = [...(t.appLabels ?? [])];
    return key;
  }

  complete(key: string): void {
    this.close(key, 'completed');
  }

  cancel(key: string): void {
    this.close(key, 'cancelled');
  }

  reopen(key: string): void {
    const i = this.get(key);
    if (i.status !== 'completed' && i.status !== 'cancelled') return;
    i.status = i.merged ? 'merged' : 'open';
    i.completedAt = null;
    i.reopenedAt.push(this.now());
    i.updatedAt = this.nowMs;
  }

  /** The next `authorOf` calls see a forge error. */
  failAuthorOf(on = true): void {
    this.authorFails = on;
  }

  /**
   * AU-1: an accept signal on the item (a `/accept` comment or the `factory:accept` label) by
   * `actor` at the tracker's clock now (or `at`). A bot or App reads with no actor, as on GitHub.
   */
  signal(
    key: string,
    s: { kind: 'comment' | 'label'; actor: FakeAuthor | { kind: 'factory' }; login?: string; at?: Date },
  ): void {
    const n = this.num(key);
    const person = s.actor.kind === 'person' ? s.actor.forgeId : null;
    const list = this.signals.get(n) ?? [];
    list.push({
      kind: s.kind,
      actorId: person,
      actorLogin: person === null ? null : (s.login ?? null),
      at: s.at ?? this.now(),
    });
    this.signals.set(n, list);
  }

  /** AU-1: the next `acceptSignals` calls see a forge error. */
  failAcceptSignals(on = true): void {
    this.signalsFail = on;
  }

  // ---- seam ----

  url(key: string): string {
    return `${this.webBaseUrl}/tracker/issues/${this.num(key)}`;
  }

  async create(i: CreateItem): Promise<ItemFacts> {
    let title: string;
    let body: string;
    if (i?.kind === 'request') {
      if (typeof i.title !== 'string' || i.title.trim() === '' || i.title.length > 256) throw this.bad('title');
      if (typeof i.body !== 'string' || i.body.length > 65536) throw this.bad('body');
      title = i.title;
      body = i.body;
    } else if (i?.kind === 'event') {
      const f = i.event as unknown as Record<string, unknown>;
      if (typeof f !== 'object' || f === null) throw this.bad('event');
      for (const k of Object.keys(f)) if (!EVENT_FIELDS.has(k)) throw this.bad('unknown event field');
      if (!(EVENT_KINDS as readonly unknown[]).includes(f.kind)) throw this.bad('event kind');
      for (const k of ['checkRunId', 'pullRequest', 'alertNumber']) {
        if (f[k] !== undefined && !(Number.isSafeInteger(f[k]) && (f[k] as number) > 0)) throw this.bad(k);
      }
      if (f.commit !== undefined && !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(String(f.commit))) throw this.bad('sha');
      if (f.advisory !== undefined && !/^GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}$/.test(String(f.advisory))) {
        throw this.bad('advisory');
      }
      if (f.severity !== undefined && !(ADVISORY_SEVERITIES as readonly string[]).includes(String(f.severity))) {
        throw this.bad('severity');
      }
      // v0.8 agentic defence: a watch finding's package and version, as the real adapter checks them.
      for (const k of ['package', 'version']) {
        if (f[k] === undefined) continue;
        if (f.kind !== 'security-update' || typeof f[k] !== 'string' || !PACKAGE_TOKEN_RE.test(f[k] as string))
          throw this.bad(k);
      }
      title = `Factory event: ${String(f.kind)} in ${i.app}`;
      body = Object.entries(f)
        .map(([k, v]) => `${k}: ${String(v)}`)
        .join('\n');
    } else {
      throw this.bad('kind');
    }
    const key = this.add({ kind: 'factory' }, title, body, true);
    // AU-2: `appLabel` adds the `app:<name>` label (the poll reads it back as `appLabels`).
    const labels = ['factory'];
    if (i.kind === 'request' && i.appLabel === true) {
      this.get(key).appLabels = [i.app];
      labels.push(`app:${i.app}`);
    }
    this.createdLabels.set(key, labels);
    this.written.push({ op: 'create', key, text: `${title}\n${body}` });
    return this.factsOf(key, this.get(key));
  }

  async facts(keys: string[]): Promise<ItemFacts[]> {
    const nums = keys.map((k) => this.num(k));
    return nums.flatMap((n, idx) => {
      const i = this.items.get(n);
      return i ? [this.factsOf(keys[idx] as string, i)] : [];
    });
  }

  async changedSince(cursor: string | null): Promise<{ items: ItemFacts[]; cursor: string }> {
    let since = 0;
    if (cursor !== null) {
      const m = /^fake:(\d+)$/.exec(cursor);
      if (!m) throw this.bad('cursor');
      since = Number(m[1]);
    }
    const changed = [...this.items.values()]
      .filter((i) => i.labelled && i.updatedAt >= since)
      .sort((a, b) => a.updatedAt - b.updatedAt || a.n - b.n);
    const last = changed.at(-1)?.updatedAt ?? since;
    return {
      items: changed.map((i) => this.factsOf(`${this.keyPrefix}-${i.n}`, i)),
      cursor: `fake:${last}`,
    };
  }

  async rawText(key: string): Promise<RawText> {
    const i = this.items.get(this.num(key));
    if (!i) throw new TrackerError('not-found', 'tracker: no such item');
    return { title: i.title, body: i.body, truncated: false };
  }

  async setMerged(key: string, prUrl: string, opts?: { diagram?: boolean }): Promise<SetMergedResult> {
    const esc = this.webBaseUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!new RegExp(`^${esc}/[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}/pull/[1-9][0-9]{0,9}$`).test(prUrl)) {
      throw this.bad('not a pull request URL');
    }
    const i = this.items.get(this.num(key));
    if (!i) throw new TrackerError('not-found', 'tracker: no such item');
    if (i.status === 'completed' || i.status === 'cancelled') return 'closed';
    if (i.status === 'merged') return 'already';
    i.status = 'merged';
    i.merged = true;
    i.updatedAt = this.nowMs;
    this.written.push({ op: 'merged', key, text: 'factory:merged' });
    // Whole-release review Q-L: the folded status diagram, as the GitHub adapter adds it.
    const diagram = opts?.diagram
      ? `\n\n<details><summary>Details</summary>\n\n${mermaidBlockFor({ state: 'merged' })}\n\n</details>`
      : '';
    this.written.push({ op: 'comment', key, text: `Merged in pull request ${prUrl}.${diagram}` });
    return 'set';
  }

  async authorOf(key: string): Promise<AuthorOf> {
    let n: number;
    try {
      n = this.num(key);
    } catch {
      return { forgeId: null, reason: 'not-found' };
    }
    if (this.authorFails) return { forgeId: null, reason: 'unavailable' };
    const i = this.items.get(n);
    if (!i) return { forgeId: null, reason: 'not-found' };
    return this.authorJudged(i.author);
  }

  private authorJudged(a: FItem['author']): AuthorOf {
    if (a.kind === 'person') return { forgeId: a.forgeId, reason: 'user' };
    if (a.kind === 'app-on-behalf' || a.kind === 'factory') return { forgeId: null, reason: 'app' };
    if (a.kind === 'bot') return { forgeId: null, reason: 'bot' };
    return { forgeId: null, reason: 'missing' };
  }

  // ---- issue #35: the poll label ----

  /**
   * The poll label on the fake's repo: `present`, `absent` (`ensureLabel` creates it), `refused`
   * (absent, and the App may not create it) or `fail` (the forge is down).
   */
  pollLabel: 'present' | 'absent' | 'refused' | 'fail' = 'present';
  /** How many times `ensureLabel` created the label, and how many times it was called. */
  labelsCreated = 0;
  ensureLabelCalls = 0;

  async ensureLabel(): Promise<EnsureLabelResult> {
    this.ensureLabelCalls++;
    if (this.pollLabel === 'fail') throw new TrackerError('unavailable', 'tracker: the forge is down');
    if (this.pollLabel === 'refused') return 'refused';
    if (this.pollLabel === 'present') return 'exists';
    this.pollLabel = 'present';
    this.labelsCreated++;
    return 'created';
  }

  // AU-1
  async acceptSignals(key: string): Promise<TrackerAcceptSignal[]> {
    const n = this.num(key);
    if (this.signalsFail) throw new TrackerError('unavailable', 'tracker: the forge is down');
    if (!this.items.has(n)) throw new TrackerError('not-found', 'tracker: no such item');
    return (this.signals.get(n) ?? []).map((s) => ({ ...s, at: new Date(s.at) }));
  }

  // ---- internals ----

  private bad(what: string): TrackerError {
    return new TrackerError('bad-input', `tracker: ${what}`);
  }

  private num(key: string): number {
    if (typeof key !== 'string' || !WORK_ITEM_KEY_RE.test(key) || !key.startsWith(`${this.keyPrefix}-`)) {
      throw new TrackerError('bad-key', 'not a work-item key of this tracker');
    }
    return Number(key.slice(this.keyPrefix.length + 1));
  }

  private get(key: string): FItem {
    const i = this.items.get(this.num(key));
    if (!i) throw new Error('no such item');
    return i;
  }

  private add(author: FItem['author'], title: string, body: string, labelled: boolean): string {
    const n = this.next++;
    this.items.set(n, {
      n,
      trackerId: String(this.idBase + n),
      title,
      body,
      author,
      status: 'open',
      merged: false,
      completedAt: null,
      reopenedAt: [],
      updatedAt: this.nowMs,
      labelled,
      appLabels: [],
      comments: [],
    });
    return `${this.keyPrefix}-${n}`;
  }

  private close(key: string, status: 'completed' | 'cancelled'): void {
    const i = this.get(key);
    i.status = status;
    i.completedAt = this.now();
    i.updatedAt = this.nowMs;
  }

  private factsOf(key: string, i: FItem): ItemFacts {
    return {
      key,
      trackerId: i.trackerId,
      status: i.status,
      completedAt: i.completedAt,
      reopenedAt: [...i.reopenedAt],
      ...(i.appLabels.length > 0 ? { appLabels: [...i.appLabels] } : {}),
    };
  }
}
