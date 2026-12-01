// The daily dependency watch (plan-v0.8-security §3, §5 VS-4; inv-87, inv-88): fixed service code
// with no model, no run and no sandbox of its own (the scanner's sandbox has no model and no egress).
// For each app whose merged Policy `triggers` list `security-update`, once a day:
//  1. `Forge.lockfiles` at the protected head (paths from the fixed table only) and their bytes.
//  2. `DependencyScanner` turns them into shape-checked rows. A lockfile it cannot parse, one whose
//     path fails the path shape (shown by its table name) and one with a rejected row are "not
//     watched"; a lockfile the forge could not read too.
//  3. Only public-registry rows outside `depWatch.privatePrefixes` go to the `AdvisorySource`
//     (`api.osv.dev`, review A9); the rest are "not checked". `depWatch.osv: false` (no source
//     wired): every row is "not checked" and only the forge poll remains.
//  4. Each finding (`findingsOf`) adds an occurrence to its open item (by `depKey`, or by a GHSA
//     alias the forge poll keyed it with), else opens one `security-update` item from fixed fields.
//     A `MAL-` finding's item is private.
//  5. Runs start most urgent first, at most `DEP_WATCH_RUN_CAP` watch runs per app and UTC day
//     (decision 78); the rest wait for the next day's watch ("waiting").
// A failed read or query is recorded as failed ("not checked today", never "clean"), and nothing is
// opened, closed or changed for that app. The run row (`depwatch_runs`) holds counts and paths only.
import {
  DEP_WATCH_DEFAULTS,
  type DepItem,
  type DepWatchConfig,
  ECOSYSTEM_NAMES,
  GHSA_ID_RE,
  LOCKFILE_TABLE,
  type LockfileName,
  type RunLogEntry,
  type Store,
} from '@asf/api';
import { forgeDepKey } from '@asf/release';
import type { DependencyScanner, DepRow, DepScan, LockfileRef, LockfileText } from '@asf/seams';
import type { DefencePorts, ServiceConfig } from '../context.js';
import {
  appBlocked,
  type EventsCtx,
  type EventsStore,
  eventStartClass,
  type OpenedEventItem,
  openEventItemOnly,
  startEventRun,
} from '../events/poll.js';
import { serialItems } from '../items/lock.js';
import { findingsOf, type WatchFinding, wakeupOf } from './findings.js';

/** Watch runs started per app and UTC day at most (decision 78) *(ours)*. */
export const DEP_WATCH_RUN_CAP = 3;
/** `depwatch_runs.not_watched` paths per row at most (the table's CHECK). */
export const NOT_WATCHED_MAX = 64;
/** `event.item_opened` rows the watch reads (for the `MAL-` guard) at most. */
const OPENED_ROWS_MAX = 20_000;
/** A lockfile path the run row may hold (the table's CHECK): the rest show by their table name. */
const SAFE_PATH_RE = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export type WatchStore = EventsStore & Partial<Pick<Store, 'getLatestBrief' | 'getActiveRun'>>;

export type WatchCtx = Omit<EventsCtx, 'store' | 'defence'> & {
  store: WatchStore;
  config: { deploy?: { depWatch?: DepWatchConfig } } | Pick<ServiceConfig, 'deploy'>;
  defence?: DefencePorts;
};

/** One app's watch run, as the caller (`factory-admin depwatch`, the digest) sees it. Counts only. */
export interface DepWatchAppReport {
  app: string;
  failed: boolean;
  packages: number;
  notWatched: number;
  notChecked: number;
  /** Items opened (tracker keys). */
  opened: string[];
  /** Sightings added to open items. */
  occurrences: number;
  /** Runs started this time. */
  started: number;
  /** Findings whose run waits for the next day (the per-app cap). */
  waiting: number;
}

/** True when the watch can run at all: its store and scanner are wired (VS-6), so it is on. */
export function depWatchOn(ctx: Pick<WatchCtx, 'defence'>): boolean {
  return ctx.defence?.depWatch !== undefined && ctx.defence.dependencyScanner !== undefined;
}

function depWatchConfig(ctx: Pick<WatchCtx, 'config'>): DepWatchConfig {
  return ctx.config.deploy?.depWatch ?? DEP_WATCH_DEFAULTS;
}

function utcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/** The apps whose merged Policy lists `security-update`, in config order. */
function watchedApps(ctx: Pick<WatchCtx, 'factory'>): { app: string; repo: { owner: string; name: string } }[] {
  const config = ctx.factory.current();
  if (!config) return [];
  return Object.entries(config.apps)
    .filter(([app]) => {
      const policy = Object.hasOwn(config.policy.apps, app) ? config.policy.apps[app] : undefined;
      return (policy?.triggers ?? []).includes('security-update');
    })
    .map(([app, entry]) => ({ app, repo: entry.repo }));
}

/**
 * The daily timer's tick (VS-6 calls it from the loop): runs the watch for each watched app that
 * has no run row yet today, once the UTC hour has reached `depWatch.hourUtc`. Off: nothing.
 */
export async function tickDepWatch(ctx: WatchCtx): Promise<DepWatchAppReport[]> {
  const ports = ctx.defence;
  if (!depWatchOn(ctx) || !ports?.depWatch) return [];
  const now = ctx.clock.now();
  if (now.getUTCHours() < depWatchConfig(ctx).hourUtc) return [];
  const day = utcDay(now);
  const ran = new Set(
    (await ports.depWatch.depWatchRuns({ from: day, to: new Date(day.getTime() + DAY_MS) })).map((r) => r.app),
  );
  const due = watchedApps(ctx)
    .map((a) => a.app)
    .filter((a) => !ran.has(a));
  return due.length ? runDepWatch(ctx, { apps: due }) : [];
}

/** One watch run now (`factory-admin depwatch --app <app>`; all watched apps when `apps` is absent). */
export async function runDepWatch(ctx: WatchCtx, o: { apps?: readonly string[] } = {}): Promise<DepWatchAppReport[]> {
  const reports: DepWatchAppReport[] = [];
  if (!depWatchOn(ctx) || !ctx.factory.current() || (await ctx.control.paused())) return reports;
  for (const { app, repo } of watchedApps(ctx)) {
    if (o.apps && !o.apps.includes(app)) continue;
    // v0.8 (inv-83): a killed app is not read, opens nothing and starts nothing.
    if (await appBlocked(ctx, app)) continue;
    reports.push(await watchApp(ctx, app, repo));
  }
  return reports;
}

function emptyReport(app: string): DepWatchAppReport {
  return {
    app,
    failed: false,
    packages: 0,
    notWatched: 0,
    notChecked: 0,
    opened: [],
    occurrences: 0,
    started: 0,
    waiting: 0,
  };
}

/**
 * The label a lockfile shows by in the run row: its path, or, if the path is odd, its table name
 * (review A11: a shown path is a fixed-table name or a plain path, never a repo's text).
 */
function shownPath(path: string): string {
  if (SAFE_PATH_RE.test(path) && path.length <= 512 && !path.split('/').some((s) => s === '..')) return path;
  const base = path.slice(path.lastIndexOf('/') + 1);
  return Object.hasOwn(LOCKFILE_TABLE, base) ? base : 'lockfile';
}

async function watchApp(ctx: WatchCtx, app: string, repo: { owner: string; name: string }): Promise<DepWatchAppReport> {
  const ports = ctx.defence as Required<Pick<DefencePorts, 'depWatch' | 'dependencyScanner'>> & DefencePorts;
  const cfg = depWatchConfig(ctx);
  const report = emptyReport(app);
  const notWatched = new Set<string>();
  const now = ctx.clock.now();

  const record = async (r: { failed: boolean; packages: number; notChecked: number }): Promise<void> => {
    Object.assign(report, r, { notWatched: notWatched.size });
    try {
      await ports.depWatch.recordDepWatchRun({
        app,
        ranAt: now,
        packages: r.packages,
        failed: r.failed,
        notWatched: [...notWatched].sort().slice(0, NOT_WATCHED_MAX),
        notChecked: r.notChecked,
      });
    } catch {
      ctx.log.warn('watch.record.unavailable', { app });
    }
  };

  // 1. The lockfiles at the protected head, and their bytes at that commit.
  let files: LockfileText[];
  try {
    const head = await ctx.forge.defaultBranch(repo);
    const refs = await ctx.forge.lockfiles(repo, head.sha);
    const readable: LockfileRef[] = [];
    for (const ref of refs) {
      const base = ref.path.slice(ref.path.lastIndexOf('/') + 1);
      // Not a table name: not a lockfile the watch reads (the forge lists table names only).
      if (!Object.hasOwn(LOCKFILE_TABLE, base)) continue;
      // An ecosystem other than the table's, or an odd path: never read, shown as not watched (an
      // odd path by its table name, review A11).
      if (LOCKFILE_TABLE[base as LockfileName] !== ref.ecosystem || shownPath(ref.path) !== ref.path) {
        notWatched.add(shownPath(ref.path));
      } else readable.push(ref);
    }
    const read = readable.length
      ? await ctx.forge.readProtected(
          repo,
          readable.map((r) => r.path),
        )
      : null;
    files = [];
    for (const ref of readable) {
      const text = read?.commit === head.sha ? read.files.get(ref.path) : undefined;
      if (text) files.push({ ...ref, text });
      else notWatched.add(ref.path);
    }
  } catch {
    ctx.log.warn('watch.forge.unavailable', { app });
    await record({ failed: true, packages: 0, notChecked: 0 });
    return report;
  }

  // 2. Rows, from OSV-Scanner in its sandbox.
  let scan: DepScan;
  try {
    scan = files.length ? await ports.dependencyScanner.scan(files) : { rows: [], rejected: 0, unparsed: [] };
    for (const p of scan.unparsed) notWatched.add(shownPath(p));
    if (scan.rejected > 0) for (const p of await rejectedIn(ports.dependencyScanner, files)) notWatched.add(p);
  } catch {
    ctx.log.warn('watch.scanner.unavailable', { app });
    await record({ failed: true, packages: 0, notChecked: 0 });
    return report;
  }

  // 3. Public rows outside the private prefixes go to the advisory source; the rest are not checked.
  const rows = scan.rows;
  const sent = rows.filter(
    (r) =>
      r.publicRegistry &&
      ECOSYSTEM_NAMES[r.ecosystem].osv !== null &&
      !cfg.privatePrefixes.some((p) => r.name.startsWith(p)),
  );
  if (!cfg.osv || !ports.advisories) {
    await record({ failed: false, packages: rows.length, notChecked: rows.length });
    return report;
  }
  let hits: Awaited<ReturnType<NonNullable<DefencePorts['advisories']>['query']>>;
  try {
    hits = await ports.advisories.query(sent);
  } catch {
    // With the source down nothing opens or closes, and every row shows "not checked".
    ctx.log.warn('watch.advisories.unavailable', { app });
    await record({ failed: true, packages: rows.length, notChecked: rows.length });
    return report;
  }
  await record({ failed: false, packages: rows.length, notChecked: rows.length - sent.length });

  // 4 and 5. One item per package version; runs most urgent first, under the per-app cap.
  const { findings } = findingsOf(app, hits, sent);
  for (const f of findings) {
    try {
      await handleFinding(ctx, ports.depWatch, f, now, report);
    } catch {
      ctx.log.warn('watch.finding.unavailable', { app });
    }
  }
  return report;
}

/** The lockfiles (shown paths) holding a rejected row: each scanned again on its own. */
async function rejectedIn(scanner: DependencyScanner, files: readonly LockfileText[]): Promise<string[]> {
  const out: string[] = [];
  for (const f of files) {
    try {
      if ((await scanner.scan([f])).rejected > 0) out.push(shownPath(f.path));
    } catch {
      out.push(shownPath(f.path));
    }
  }
  return out;
}

/** The open item a finding belongs to: its own key, else a forge alert's item keyed by a GHSA alias. */
async function itemOf(depWatch: NonNullable<DefencePorts['depWatch']>, f: WatchFinding): Promise<DepItem | null> {
  const own = await depWatch.openDepItem(f.app, f.dedupKey);
  if (own) return own;
  for (const id of [f.advisory, ...(f.aliases ?? [])]) {
    if (id === undefined || !GHSA_ID_RE.test(id) || f.package === undefined) continue;
    const k = forgeDepKey(f.ecosystem, f.package, id);
    const forge = k === null ? null : await depWatch.openDepItem(f.app, k);
    if (forge) return forge;
  }
  return null;
}

async function handleFinding(
  ctx: WatchCtx,
  depWatch: NonNullable<DefencePorts['depWatch']>,
  f: WatchFinding,
  now: Date,
  report: DepWatchAppReport,
): Promise<void> {
  const open = await itemOf(depWatch, f);
  if (open) {
    if (f.malicious === true && !open.private) {
      await depWatch.markDepItem({
        workItemId: open.workItemId,
        depKey: open.depKey,
        ecosystem: f.ecosystem,
        firstSeenAt: open.firstSeenAt,
        publishedAt: f.publishedAt,
        private: true,
        actor: 'service',
      });
    }
    await depWatch.addDepOccurrence({ workItemId: open.workItemId, at: now, actor: 'service' });
    report.occurrences += 1;
    await startWaiting(ctx, depWatch, f, open, now, report);
    return;
  }
  const opened = await serialItems(ctx.tracker, () =>
    openEventItemOnly(ctx, wakeupOf(f), now, async (ref) => {
      await depWatch.markDepItem({
        workItemId: ref.workItemId,
        depKey: f.dedupKey,
        ecosystem: f.ecosystem,
        firstSeenAt: now,
        publishedAt: f.publishedAt,
        private: f.malicious === true,
        actor: 'service',
      });
    }),
  );
  if (!opened) return;
  report.opened.push(opened.key);
  await startUnderCap(ctx, depWatch, f, opened, now, report);
}

/** A sighting of an item still `triaged` with its service draft: its run may start now. */
async function startWaiting(
  ctx: WatchCtx,
  depWatch: NonNullable<DefencePorts['depWatch']>,
  f: WatchFinding,
  item: DepItem,
  now: Date,
  report: DepWatchAppReport,
): Promise<void> {
  const latest = ctx.store.getLatestBrief;
  if (!latest) return;
  if (ctx.store.getActiveRun && (await ctx.store.getActiveRun.call(ctx.store, item.workItemId))) return;
  const brief = await latest.call(ctx.store, item.workItemId);
  if (brief?.status !== 'draft' || brief.redactedAt || brief.expiresAt.getTime() <= now.getTime()) return;
  await startUnderCap(
    ctx,
    depWatch,
    f,
    { workItemId: item.workItemId, key: item.key, app: item.app, briefId: brief.id, sha256: brief.sha256 },
    now,
    report,
  );
}

async function startUnderCap(
  ctx: WatchCtx,
  depWatch: NonNullable<DefencePorts['depWatch']>,
  f: WatchFinding,
  item: OpenedEventItem,
  now: Date,
  report: DepWatchAppReport,
): Promise<void> {
  if ((await depWatch.depFixRunsOn(f.app, now)) >= DEP_WATCH_RUN_CAP) {
    report.waiting += 1;
    return;
  }
  if (await startEventRun(ctx, item, now, eventStartClass(wakeupOf(f)))) report.started += 1;
}

// ---- the `MAL-` guard (inv-88): what every run of the app is denied while such an item is open ----

/** One reported version every run of the app must not install. */
export interface DeniedVersion {
  ecosystem: DepRow['ecosystem'];
  package: string;
  version: string;
}

/**
 * The app's open `MAL-` items' package versions (`event.item_opened` rows of the watch, `MAL-`,
 * whose item is still open). Throws when it cannot tell: the caller then reads the app as having
 * one (no test credentials; fail closed).
 */
export async function openMalicious(
  ctx: { store: Pick<Store, 'digestRows'>; defence?: Pick<DefencePorts, 'depWatch'> },
  app: string,
): Promise<DeniedVersion[]> {
  const rows: RunLogEntry[] = await ctx.store.digestRows({
    from: new Date(0),
    to: new Date(Date.UTC(9999, 0, 1)),
    events: ['event.item_opened'],
    limit: OPENED_ROWS_MAX,
  });
  const found = new Map<string, DeniedVersion>();
  for (const r of rows) {
    const w = r.data as Partial<WatchFinding> & { kind?: string };
    if (
      r.decision !== 'ok' ||
      w.kind !== 'security-update' ||
      w.source !== 'osv' ||
      w.malicious !== true ||
      w.app !== app ||
      w.package === undefined ||
      w.version === undefined ||
      w.ecosystem === undefined ||
      typeof w.dedupKey !== 'string'
    ) {
      continue;
    }
    found.set(w.dedupKey, { ecosystem: w.ecosystem, package: w.package, version: w.version });
  }
  if (found.size === 0) return [];
  const depWatch = ctx.defence?.depWatch;
  // The watch's store is gone but its `MAL-` rows remain: every one counts as open (fail closed).
  if (!depWatch) return [...found.values()];
  const open: DeniedVersion[] = [];
  for (const [key, v] of found) if (await depWatch.openDepItem(app, key)) open.push(v);
  return open;
}

/**
 * The run guard of inv-88 for one app (VS-6 applies it to every run of the app): no test
 * credentials and the reported versions denied while a `MAL-` item is open. Unreadable: no test
 * credentials (the deny list is then unknown, so empty).
 */
export async function maliciousRunGuard(
  ctx: { store: Pick<Store, 'digestRows'>; defence?: Pick<DefencePorts, 'depWatch'>; log: WatchCtx['log'] },
  app: string,
): Promise<{ testCredentials: boolean; deny: DeniedVersion[] }> {
  try {
    const deny = await openMalicious(ctx, app);
    return { testCredentials: deny.length === 0, deny };
  } catch {
    ctx.log.warn('watch.guard.unreadable', { app });
    return { testCredentials: false, deny: [] };
  }
}
