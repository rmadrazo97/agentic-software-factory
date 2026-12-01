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
  KEY_BLOCK_DAYS,
  LOCKFILE_MAX_DEPTH,
  LOCKFILE_TABLE,
  type LockfileName,
  type Store,
} from '@asf/api';
import { forgeDepKey } from '@asf/release';
import type { DependencyScanner, DepRow, DepScan, LockfileRef, LockfileText } from '@asf/seams';
import type { DefencePorts, ServiceConfig } from '../context.js';
import {
  appBlocked,
  DEP_FIX_RUN_CAP,
  type EventsCtx,
  type EventsStore,
  eventStartClass,
  type OpenedEventItem,
  openEventItemOnly,
  startEventRun,
} from '../events/poll.js';
import { serialItems } from '../items/lock.js';
import { findingsOf, type WatchFinding, wakeupOf } from './findings.js';

/** Watch runs started per app and UTC day at most (decision 78) *(ours)*: forge alerts' runs count too. */
export const DEP_WATCH_RUN_CAP = DEP_FIX_RUN_CAP;
/** `depwatch_runs.not_watched` paths per row at most (the table's CHECK). */
export const NOT_WATCHED_MAX = 64;
/** A lockfile path the run row may hold (the table's CHECK): the rest show by their table name. */
const SAFE_PATH_RE = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;
/** A plain file name a not-watched lockfile may show by when its path is odd. */
const UNWATCHED_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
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
  /** Findings skipped: a person closed their item within `KEY_BLOCK_DAYS` (request VS-4 §4). */
  blocked: number;
  /**
   * Items a `MAL-` record marked this time (tracker keys), opened now or already open: each gets
   * the "possible compromise: rotate CI secrets" page (VS-6, `ops/pages.ts`; security review 2).
   */
  malicious: string[];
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
    blocked: 0,
    malicious: [],
  };
}

/**
 * The label a lockfile shows by in the run row: its path, or, if the path is odd, its table name
 * (review A11: a shown path is a fixed-table name or a plain path, never a repo's text).
 */
function shownPath(path: string): string {
  if (SAFE_PATH_RE.test(path) && path.length <= 512 && !path.split('/').some((s) => s === '..')) return path;
  const base = path.slice(path.lastIndexOf('/') + 1);
  return Object.hasOwn(LOCKFILE_TABLE, base) || UNWATCHED_NAME_RE.test(base) ? base : 'lockfile';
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
      // Not a table name, or deeper than the table's depth: a lockfile the watch cannot read, shown
      // as not watched (security review 9: never silently dropped).
      if (!Object.hasOwn(LOCKFILE_TABLE, base) || ref.path.split('/').length - 1 > LOCKFILE_MAX_DEPTH) {
        notWatched.add(shownPath(ref.path));
        continue;
      }
      // An ecosystem other than the table's, or an odd path: never read, shown as not watched (an
      // odd path by its table name, review A11).
      if (LOCKFILE_TABLE[base as LockfileName] !== ref.ecosystem || shownPath(ref.path) !== ref.path) {
        notWatched.add(shownPath(ref.path));
      } else readable.push(ref);
    }
    // The lockfiles the forge lists beside the table (too deep, or a format no scanner reads).
    const unwatched = (ctx.forge as { unwatchedLockfiles?: (r: unknown, ref: string) => Promise<string[]> })
      .unwatchedLockfiles;
    if (unwatched) for (const p of await unwatched.call(ctx.forge, repo, head.sha)) notWatched.add(shownPath(p));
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
    // Security review 2 (a): a `MAL-` record on an item already open (a forge alert's) makes it
    // private and records the flagged version, so the guard denies it and drops test credentials.
    if (f.malicious === true) {
      await markMalicious(ctx, depWatch, f, open);
      if (!report.malicious.includes(open.key)) report.malicious.push(open.key);
    }
    await depWatch.addDepOccurrence({ workItemId: open.workItemId, at: now, actor: 'service' });
    report.occurrences += 1;
    await startWaiting(ctx, depWatch, f, open, now, report);
    return;
  }
  // Request VS-4 §4: a finding whose item a person closed is blocked as an agent request's key is
  // (`KEY_BLOCK_DAYS[reason]`); a `MAL-` finding never is (inv-88: it pages and denies).
  if (f.malicious !== true && (await closedBlocked(depWatch, f, now))) {
    report.blocked += 1;
    return;
  }
  const opened = await serialItems(ctx.tracker, () =>
    openEventItemOnly(ctx, wakeupOf(f), now, async (ref) => {
      const item = await depWatch.markDepItem({
        workItemId: ref.workItemId,
        depKey: f.dedupKey,
        ecosystem: f.ecosystem,
        firstSeenAt: now,
        publishedAt: f.publishedAt,
        private: f.malicious === true,
        actor: 'service',
      });
      if (f.malicious === true) await markMalicious(ctx, depWatch, f, item);
    }),
  );
  if (!opened) return;
  report.opened.push(opened.key);
  if (f.malicious === true) report.malicious.push(opened.key);
  await startUnderCap(ctx, depWatch, f, opened, now, report);
}

/**
 * Records a `MAL-` record on an open item: private, and the flagged version kept for the guard.
 * Without the store's `MAL-` query (an older store) the item is still made private, and the guard
 * then fails closed for the app.
 */
async function markMalicious(
  ctx: WatchCtx,
  depWatch: NonNullable<DefencePorts['depWatch']>,
  f: WatchFinding,
  item: DepItem,
): Promise<void> {
  const mal = maliciousStore(depWatch);
  if (mal && f.package !== undefined && f.version !== undefined) {
    await mal.markDepMalicious({
      workItemId: item.workItemId,
      package: f.package,
      version: f.version,
      actor: 'service',
    });
    return;
  }
  ctx.log.warn('watch.malicious.unrecorded', { app: f.app });
  if (!item.private) {
    await depWatch.markDepItem({
      workItemId: item.workItemId,
      depKey: item.depKey,
      ecosystem: f.ecosystem,
      firstSeenAt: item.firstSeenAt,
      publishedAt: item.publishedAt,
      private: true,
      actor: 'service',
    });
  }
}

/** True while a person's close of the finding's item (by its own key) still blocks it. */
async function closedBlocked(
  depWatch: NonNullable<DefencePorts['depWatch']>,
  f: WatchFinding,
  now: Date,
): Promise<boolean> {
  if (typeof depWatch.closedDepItem !== 'function') return false;
  const c = await depWatch.closedDepItem(f.app, f.dedupKey);
  if (!c) return false;
  const days = KEY_BLOCK_DAYS[c.closeReason] ?? 0;
  return days > 0 && now.getTime() < c.closedAt.getTime() + days * DAY_MS;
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

/** One flagged version of an open `MAL-` item, as the store reads it (nulls: none recorded). */
export interface MaliciousDep {
  workItemId: string;
  depKey: string;
  ecosystem: DepRow['ecosystem'] | null;
  package: string | null;
  version: string | null;
}

/**
 * The store's `MAL-` queries (`@asf/store` `depwatch.ts`; security review 2), beside the api's
 * `DepWatchStore` until it carries them (request defence-fix §1).
 */
export interface MaliciousDepStore {
  markDepMalicious(i: { workItemId: string; package: string; version: string; actor: 'service' }): Promise<DepItem>;
  openMaliciousDeps(app: string): Promise<MaliciousDep[]>;
}

function maliciousStore(d: unknown): MaliciousDepStore | null {
  const m = d as Partial<MaliciousDepStore> | null | undefined;
  return m && typeof m.markDepMalicious === 'function' && typeof m.openMaliciousDeps === 'function'
    ? (m as MaliciousDepStore)
    : null;
}

/**
 * The app's open `MAL-` items' flagged versions, read by app from the store (security review 2,
 * correctness review 1-2: never a window of log rows). Throws when it cannot tell (the store is
 * down, lacks the query, or an open `MAL-` item has no version recorded): the caller then reads the
 * app as having one (no test credentials; fail closed). No watch store wired: none.
 */
export async function openMalicious(
  ctx: { defence?: Pick<DefencePorts, 'depWatch'> },
  app: string,
): Promise<DeniedVersion[]> {
  const depWatch = ctx.defence?.depWatch;
  if (!depWatch) return [];
  const mal = maliciousStore(depWatch);
  if (!mal) throw new Error('the watch store cannot read MAL- items');
  const found = new Map<string, DeniedVersion>();
  let unknown = false;
  for (const d of await mal.openMaliciousDeps(app)) {
    if (d.ecosystem === null || d.package === null || d.version === null) {
      unknown = true;
      continue;
    }
    found.set(`${d.ecosystem}\u0000${d.package}\u0000${d.version}`, {
      ecosystem: d.ecosystem,
      package: d.package,
      version: d.version,
    });
  }
  if (unknown) throw new MaliciousUnknown([...found.values()]);
  return [...found.values()];
}

/** An open `MAL-` item with no version recorded: the known versions are still denied. */
class MaliciousUnknown extends Error {
  override readonly name = 'MaliciousUnknown';
  constructor(readonly known: DeniedVersion[]) {
    super('an open MAL- item has no version recorded');
  }
}

/**
 * The run guard of inv-88 for one app (VS-6 applies it to every run of the app): no test
 * credentials and the reported versions denied while a `MAL-` item is open. Unreadable: no test
 * credentials, and every version it could read still denied.
 */
export async function maliciousRunGuard(
  ctx: { store?: Pick<Store, 'digestRows'>; defence?: Pick<DefencePorts, 'depWatch'>; log: WatchCtx['log'] },
  app: string,
): Promise<{ testCredentials: boolean; deny: DeniedVersion[] }> {
  try {
    const deny = await openMalicious(ctx, app);
    return { testCredentials: deny.length === 0, deny };
  } catch (e) {
    ctx.log.warn('watch.guard.unreadable', { app });
    return { testCredentials: false, deny: e instanceof MaliciousUnknown ? e.known : [] };
  }
}
