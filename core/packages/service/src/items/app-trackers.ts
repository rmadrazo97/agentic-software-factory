// AU-2 (docs/poc/plan-autonomy.md §3; proposed decision 87): app trackers. An app whose
// `factory.yaml` entry says `tracker: issues` has its own tracker, its repository's GitHub issues
// with the deployment's tracker label, keyed `<APP>-<n>` (`appTrackerKeyPrefix`). The service keeps
// one `Tracker` (the context's): this one routes. Per key, by its prefix, to the app's tracker or the
// control tracker; `create` of an app's request to the app's tracker, anything else (event items
// always: an advisory never lands in an app's public issues) to the control tracker, with the
// `app:<name>` label while AU-2 is on (decision 84's open question 3); the poll reads every tracker
// and keeps one cursor per tracker inside the one stored cursor.
//
// Off (no app has `tracker`, no `tracker.updates`): every call goes to the control tracker
// unchanged, and the cursor keeps the control tracker's own format (X-1). A failing app tracker
// never stops the control tracker's poll: its cursor stays where it was (read again next poll).
// An app tracker is polled only while its app takes requests (`requestApp`): an item there could
// not be placed and would hold the poll's cursor (correctness review 9).
//
// Issue #35: before an app tracker's poll, its poll label is made sure of (`Tracker.ensureLabel`:
// created through the App when missing); a person cannot put a label that does not exist on an
// issue. The state is kept for `factory status` (`appLabels`). A refusal (the App holds no Issues
// write there) or a failure is checked again at the first poll 15 minutes on, a label that is there
// once an hour (someone may delete it). It never stops a poll.
import {
  type AppTrackerLabelState,
  appTrackerKeyPrefix,
  type CreateItem,
  type EffectiveConfig,
  type ItemComment,
  type ItemFacts,
  type Repo,
  WORK_ITEM_KEY_RE,
} from '@asf/api';
import { type Tracker, TrackerError } from '@asf/seams';
import { requestApp } from '../intake/common.js';

/** At most this many app trackers are polled; the rest are skipped with a warning (cursor size). */
export const MAX_APP_TRACKERS = 10;
/** The stored cursor holds 1 to 512 printable characters (`tracker_cursor`'s CHECK). */
const CURSOR_MAX = 512;
const TAG = 'at1';
/** Issue #35: how long a poll label's state stands before it is checked again. */
export const LABEL_RECHECK_MS = 15 * 60_000;
export const LABEL_OK_RECHECK_MS = 60 * 60_000;

export type AppTrackerWarning =
  | 'tracker.app-tracker-too-many'
  | 'tracker.app-tracker-poll-failed'
  // Issue #35: the poll label on an app tracker's repo, logged when its state changes.
  | 'tracker.app-tracker-label-created'
  | 'tracker.app-tracker-label-missing'
  | 'tracker.app-tracker-label-unchecked';

/** Issue #35: one app tracker's poll label, as `factory status` shows it. */
export interface AppTrackerLabelView {
  app: string;
  repo: Repo;
  state: AppTrackerLabelState;
}

export interface RoutedTrackerDeps {
  /** The control tracker (privacy-guarded, `privateTracker`). */
  base: Tracker;
  /** The control tracker's repository: an app on that same repository gets no second tracker. */
  baseRepo?: Repo;
  /** The applied config, read on every call. */
  config: () => EffectiveConfig | null;
  /** Builds the adapter of one app's tracker: the deployment's App, label and this repo and prefix. */
  make: (repo: Repo, keyPrefix: string) => Tracker;
  /** `DeployConfig.tracker.updates` is set (AU-2 on, even with no app tracker). */
  updatesOn?: boolean;
  /** Fixed-text warnings; `app` is a configured app name, never text from the tracker. */
  warn?: (event: AppTrackerWarning, data: { app?: string }) => void;
  /** Issue #35: the clock for the label re-check (ms). Default `Date.now`. */
  now?: () => number;
}

/** One app tracker as the config names it. */
export interface AppTrackerRef {
  app: string;
  repo: Repo;
  keyPrefix: string;
}

/**
 * The app trackers the config names, by app name: `tracker: issues` and a usable prefix that is not
 * the control tracker's. Two apps on one prefix are both left out (fail closed; validate refuses it).
 */
export function appTrackerRefs(config: EffectiveConfig | null, basePrefix: string, baseRepo?: Repo): AppTrackerRef[] {
  if (!config) return [];
  const same = (r: Repo): boolean =>
    baseRepo !== undefined &&
    r.owner.toLowerCase() === baseRepo.owner.toLowerCase() &&
    r.name.toLowerCase() === baseRepo.name.toLowerCase();
  const refs: AppTrackerRef[] = [];
  for (const [app, a] of Object.entries(config.apps).sort(([x], [y]) => x.localeCompare(y))) {
    // The control tracker's own repository is already polled (one issue, one item).
    if (a.tracker !== 'issues' || same(a.repo)) continue;
    const keyPrefix = appTrackerKeyPrefix(app);
    if (keyPrefix === null || keyPrefix === basePrefix) continue;
    refs.push({ app, repo: a.repo, keyPrefix });
  }
  const counts = new Map<string, number>();
  for (const r of refs) counts.set(r.keyPrefix, (counts.get(r.keyPrefix) ?? 0) + 1);
  return refs.filter((r) => counts.get(r.keyPrefix) === 1);
}

/** The app named by a key's prefix among `refs`; null for the control tracker's (or a legacy) key. */
function refOfKey(refs: readonly AppTrackerRef[], key: string): AppTrackerRef | null {
  if (typeof key !== 'string' || !WORK_ITEM_KEY_RE.test(key)) return null;
  const prefix = key.slice(0, key.lastIndexOf('-'));
  return refs.find((r) => r.keyPrefix === prefix) ?? null;
}

/** `at1|<control cursor>|<PREFIX>=<cursor>|…`; a plain cursor is the control tracker's alone. */
export function parseRoutedCursor(cursor: string | null): { base: string | null; apps: Map<string, string> } {
  const apps = new Map<string, string>();
  if (cursor === null || !cursor.startsWith(`${TAG}|`)) return { base: cursor, apps };
  const [, base, ...rest] = cursor.split('|');
  for (const part of rest) {
    const eq = part.indexOf('=');
    if (eq <= 0) throw new TrackerError('bad-input', 'tracker: cursor is not ours');
    apps.set(part.slice(0, eq), part.slice(eq + 1));
  }
  return { base: base === undefined || base === '' ? null : base, apps };
}

function formatRoutedCursor(base: string, apps: ReadonlyMap<string, string>): string {
  for (const c of [base, ...apps.values()]) {
    if (c.includes('|')) throw new TrackerError('bad-input', 'tracker: cursor is not ours');
  }
  const out = [TAG, base, ...[...apps].sort(([a], [b]) => a.localeCompare(b)).map(([p, c]) => `${p}=${c}`)].join('|');
  if (out.length > CURSOR_MAX) throw new TrackerError('bad-input', 'tracker: cursor too long');
  return out;
}

/** One `changedSince` answer. `unread`: key prefixes of app trackers that were not read (absent: none). */
export type RoutedPage = Awaited<ReturnType<Tracker['changedSince']>> & { unread?: readonly string[] };

/** The routing tracker (see the header). `forApp` answers the app's own tracker, or null. */
export function routedTracker(d: RoutedTrackerDeps): Tracker & {
  forApp(app: string): Tracker | null;
  /** Issue #35: each configured app tracker's poll label, by app name (empty: none configured). */
  appLabels(): AppTrackerLabelView[];
} {
  const made = new Map<string, Tracker>();
  // Issue #35: the poll label's state per app tracker (same key as `made`) and when it was checked;
  // absent: not checked yet.
  const labels = new Map<string, { state: AppTrackerLabelState; at: number }>();
  const now = d.now ?? Date.now;
  const refs = (): AppTrackerRef[] => appTrackerRefs(d.config(), d.base.keyPrefix, d.baseRepo);
  const idOf = (r: AppTrackerRef): string => `${r.app}|${r.repo.owner}/${r.repo.name}|${r.keyPrefix}`.toLowerCase();
  /** Issue #35: makes sure of the poll label, at most once per re-check interval. Never throws. */
  const ensureLabel = async (r: AppTrackerRef): Promise<void> => {
    const id = idOf(r);
    const prev = labels.get(id);
    const t = trackerOf(r);
    if (!t.ensureLabel) return;
    const at = now();
    if (prev && at - prev.at < (prev.state === 'ok' ? LABEL_OK_RECHECK_MS : LABEL_RECHECK_MS)) return;
    let next: AppTrackerLabelState;
    let created = false;
    try {
      const got = await t.ensureLabel();
      created = got === 'created';
      next = got === 'refused' ? 'missing' : 'ok';
    } catch {
      next = 'unknown';
    }
    labels.set(id, { state: next, at });
    if (created) d.warn?.('tracker.app-tracker-label-created', { app: r.app });
    else if (next !== prev?.state && next === 'missing') d.warn?.('tracker.app-tracker-label-missing', { app: r.app });
    else if (next !== prev?.state && next === 'unknown')
      d.warn?.('tracker.app-tracker-label-unchecked', { app: r.app });
  };
  const trackerOf = (r: AppTrackerRef): Tracker => {
    const id = idOf(r);
    let t = made.get(id);
    if (!t) {
      t = d.make(r.repo, r.keyPrefix);
      made.set(id, t);
    }
    return t;
  };
  const route = (key: string): Tracker => {
    const r = refOfKey(refs(), key);
    return r ? trackerOf(r) : d.base;
  };
  const on = (): boolean => d.updatesOn === true || refs().length > 0;

  return {
    get keyPrefix() {
      return d.base.keyPrefix;
    },
    forApp(app) {
      const r = refs().find((x) => x.app === app);
      return r ? trackerOf(r) : null;
    },
    appLabels() {
      return refs().map((r) => ({ app: r.app, repo: { ...r.repo }, state: labels.get(idOf(r))?.state ?? 'unknown' }));
    },
    async create(i: CreateItem) {
      if (i?.kind === 'request') {
        const r = refs().find((x) => x.app === i.app);
        if (r) return trackerOf(r).create(i);
        return d.base.create(on() ? { ...i, appLabel: true } : i);
      }
      // Event items stay in the control tracker (an advisory never lands in an app's issues).
      return d.base.create(i);
    },
    async facts(keys) {
      if (!Array.isArray(keys)) throw new TrackerError('bad-input', 'tracker: keys');
      const all = refs();
      if (all.length === 0) return d.base.facts(keys);
      const groups = new Map<Tracker, string[]>();
      for (const k of keys) {
        const r = refOfKey(all, k);
        const t = r ? trackerOf(r) : d.base;
        groups.set(t, [...(groups.get(t) ?? []), k]);
      }
      const byKey = new Map<string, ItemFacts>();
      for (const [t, ks] of groups) for (const f of await t.facts(ks)) byKey.set(f.key, f);
      return keys.flatMap((k) => {
        const f = byKey.get(k);
        return f ? [f] : [];
      });
    },
    async changedSince(cursor): Promise<RoutedPage> {
      const config = d.config();
      const polled = refs().filter((r) => requestApp(config, r.app).ok);
      const parsed = parseRoutedCursor(cursor);
      // Off: the control tracker's own call and cursor, unchanged (X-1).
      if (polled.length === 0 && parsed.apps.size === 0) return d.base.changedSince(parsed.base);
      if (polled.length > MAX_APP_TRACKERS) {
        for (const r of polled.slice(MAX_APP_TRACKERS)) d.warn?.('tracker.app-tracker-too-many', { app: r.app });
      }
      const base = await d.base.changedSince(parsed.base);
      const items: ItemFacts[] = [...base.items];
      const next = new Map<string, string>();
      // Cursors of app trackers not polled now (app off for a while) are kept, so nothing is re-read.
      for (const [p, c] of parsed.apps) next.set(p, c);
      const unread = polled.slice(MAX_APP_TRACKERS).map((r) => r.keyPrefix);
      for (const r of polled.slice(0, MAX_APP_TRACKERS)) {
        await ensureLabel(r);
        try {
          const got = await trackerOf(r).changedSince(parsed.apps.get(r.keyPrefix) ?? null);
          // The repository names the app: the item's own `app:` labels are not read.
          for (const f of got.items) items.push({ ...f, appLabels: [r.app] });
          next.set(r.keyPrefix, got.cursor);
        } catch {
          unread.push(r.keyPrefix);
          d.warn?.('tracker.app-tracker-poll-failed', { app: r.app });
        }
      }
      return {
        items,
        cursor: formatRoutedCursor(base.cursor, next),
        ...(unread.length > 0 ? { unread } : {}),
      };
    },
    // A pure forward, as `privateTracker`'s bind (inv-72: only `items/text.ts` asks for raw text).
    rawText: (key) => {
      const t = route(key);
      return t.rawText.call(t, key);
    },
    setMerged: (key, prUrl, opts) => (opts ? route(key).setMerged(key, prUrl, opts) : route(key).setMerged(key, prUrl)),
    authorOf: (key) => route(key).authorOf(key),
    url: (key) => route(key).url(key),
    async comment(key, body) {
      const t = route(key);
      if (!t.comment) throw new TrackerError('unavailable', 'tracker: comments are not supported');
      return t.comment(key, body);
    },
    async comments(key, since): Promise<ItemComment[]> {
      const t = route(key);
      if (!t.comments) throw new TrackerError('unavailable', 'tracker: comments are not supported');
      return t.comments(key, since);
    },
    // AU-1: `/accept` and the accept label are read from the item's own tracker.
    async acceptSignals(key) {
      const t = route(key);
      if (!t.acceptSignals) throw new TrackerError('unavailable', 'tracker: accept signals are not supported');
      return t.acceptSignals(key);
    },
  };
}
