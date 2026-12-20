// The context browser's two reads (api `context-files.ts`): an app's context files, and one of them.
// - Long and medium: the app's repo at the head of its protected branch, read as a planning step's
//   notes are (`readNotes`, `readAgentsFile`, the same 16-commit cache), then held to the same
//   guards: another app's paths (`outsideAppPaths`) are not listed, a refused path
//   (`contextRefusal` with the deny list and the review scope) is listed with why, never read.
// - Shared: the control repo's root `AGENTS.md` and `context/**` (not `context/recent/`), the same way,
//   less a deeper app's paths; skipped when the app's repo is the control repo at its root (no file twice).
// - Short: the app's unexpired build and fix reports, rendered by the service (`short.ts`).
// Nothing here is stored. A repo that cannot be read gives no rows and a null commit; the log gets
// the app, the part and counts, never a path or a word of a file.
import {
  ApiError,
  type AppStepReportText,
  CONTEXT_FILE,
  CONTEXT_FILES_LIMITS,
  type ContextFileInput,
  type ContextFileOutput,
  type ContextFileRow,
  type ContextFilesInput,
  type ContextFilesOutput,
  contextRefusal,
  isOverdue,
  parseRecentNotePath,
  type Repo,
  readFrontmatter,
  TEXT_TTL_DAYS,
} from '@asf/api';
import { commitsBehind } from '@asf/seams';
import { appRootOf, contextReviewScopeOf, denyFor, outsideAppPaths } from '../mounts.js';
import { cachedAgents, cachedNotes, type NotesCtx } from '../notes/index.js';
import { LIST_MAX, type NoteFile, readNoteFile } from '../notes/read.js';
import { type Dates, readDates } from './dates.js';
import { renderReport, shortFiles } from './short.js';

export type ContextFilesCtx = NotesCtx;

const DAY_MS = 86_400_000;

/** Where a git row's text is read again from. */
interface GitSource {
  scope: 'app' | 'shared';
  gitDir: string;
  commit: string;
  /** The real repo path (the row's `path` is masked). */
  path: string;
  recent: boolean;
}

/** One listed file and what is needed to search or read it. */
interface Entry {
  row: ContextFileRow;
  /** Masked text, when the file was read; null when it was not (left out, or short memory). */
  text: string | null;
  git?: GitSource;
  report?: AppStepReportText;
}

interface Listing {
  app: string;
  commits: ContextFilesOutput['commits'];
  entries: Entry[];
  truncated: boolean;
}

const sameRepo = (a: Repo, b: Repo): boolean =>
  a.owner.toLowerCase() === b.owner.toLowerCase() && a.name.toLowerCase() === b.name.toLowerCase();

const iso = (d: Date): string => d.toISOString();

/** `text` within `max` code points. */
function cutTo(text: string, max: number): string {
  const chars = [...text];
  return chars.length <= max ? text : chars.slice(0, max).join('');
}

/** The app's (or the control repo's) git rows, or null when the repo cannot be read. */
async function gitPart(
  ctx: ContextFilesCtx,
  app: string,
  i: { scope: 'app' | 'shared'; repo: Repo; root: string; apps: readonly string[] },
): Promise<{ commit: string; entries: Entry[]; truncated: boolean } | null> {
  const config = ctx.factory.current();
  if (!config) return null;
  let commit: string;
  let gitDir: string;
  let files: NoteFile[];
  try {
    commit = (await ctx.forge.defaultBranch(i.repo)).sha;
    gitDir = (await ctx.forge.mirrorCommit(i.repo, commit)).gitDir;
    const at = { repo: i.repo, commit, gitDir, root: i.root };
    const agents = await cachedAgents(ctx, at);
    files = [...(agents === null ? [] : [agents]), ...(await cachedNotes(ctx, at))];
  } catch (e) {
    ctx.log.warn('context.files.unreadable', { app, part: i.scope, error: e instanceof Error ? e.name : 'unknown' });
    return null;
  }
  // The control repo's recent answers are no one app's: not listed.
  if (i.scope === 'shared') files = files.filter((f) => !f.recent);
  const prefix = i.root === '' ? '' : `${i.root}/`;
  let dates: Dates | null = null;
  try {
    dates = await readDates(gitDir, commit, [`${prefix}${CONTEXT_FILE}`, `${prefix}context`]);
  } catch (e) {
    ctx.log.warn('context.files.dates-unreadable', {
      app,
      part: i.scope,
      error: e instanceof Error ? e.name : 'unknown',
    });
  }
  let notOurs: Set<string>;
  let deny: string[];
  let scope: string[];
  try {
    notOurs = new Set(
      outsideAppPaths(
        config,
        i.repo,
        i.apps,
        files.map((f) => f.path),
      ),
    );
    deny = denyFor(config, i.repo);
    scope = contextReviewScopeOf(config, i.repo);
  } catch (e) {
    // The guards could not be worked out: nothing from this repo (fail closed).
    ctx.log.warn('context.files.unreadable', { app, part: i.scope, error: e instanceof Error ? e.name : 'unknown' });
    return null;
  }
  const now = ctx.clock.now();
  let truncated = files.filter((f) => !f.recent).length >= LIST_MAX || files.filter((f) => f.recent).length >= LIST_MAX;
  const entries: Entry[] = [];
  for (const f of files) {
    if (notOurs.has(f.path)) continue;
    const kind = f.recent ? 'medium' : 'long';
    const refused = contextRefusal(f.path, deny, scope);
    let leftOut: ContextFileRow['leftOut'] = refused ?? ('leftOut' in f.content ? f.content.leftOut : undefined);
    if (leftOut === 'no-room') truncated = true;
    const text = leftOut === undefined && 'text' in f.content ? f.content.text : null;
    const d = dates?.of.get(f.path);
    if (d === undefined && dates?.capped !== false) truncated = true;
    const row: ContextFileRow = {
      kind,
      scope: i.scope,
      path: cutTo(ctx.mask(f.path), CONTEXT_FILES_LIMITS.path),
      modifiedAt: d?.modifiedAt ?? null,
      ...(d?.addedAt !== undefined ? { addedAt: d.addedAt } : {}),
      bytes: Math.max(0, f.bytes),
    };
    if (kind === 'medium') {
      const named = parseRecentNotePath(f.path, i.root);
      // A name that does not parse is never read, wherever the batch left it ('no-room' is read alone).
      if (named === null) {
        if (leftOut === undefined || leftOut === 'no-room') leftOut = 'other';
      } else {
        row.key = named.key;
        row.expiresAt = iso(new Date(Date.parse(`${named.date}T00:00:00Z`) + TEXT_TTL_DAYS * DAY_MS));
      }
    }
    if (kind === 'long' && text !== null) Object.assign(row, flagsOf(text, now));
    if (leftOut !== undefined) row.leftOut = leftOut;
    entries.push({
      row,
      text: leftOut === undefined ? text : null,
      git: { scope: i.scope, gitDir, commit, path: f.path, recent: f.recent },
    });
  }
  return { commit, entries, truncated };
}

/** The review flags of a long file's text: none without `stale_after`; unreadable is overdue. */
function flagsOf(text: string, now: Date): Pick<ContextFileRow, 'staleAfter' | 'overdue'> {
  const fm = readFrontmatter(text);
  if (fm.staleAfter.kind === 'absent') return {};
  return {
    staleAfter: fm.staleAfter.kind === 'at' ? iso(fm.staleAfter.at) : null,
    overdue: isOverdue(fm, now),
  };
}

/** Everything listed for `app`, before a search. Throws `not-found` for an app not in the applied config. */
async function listing(ctx: ContextFilesCtx, app: string): Promise<Listing> {
  const config = ctx.factory.current();
  const a = config && Object.hasOwn(config.apps, app) ? config.apps[app] : undefined;
  if (!config || !a) throw new ApiError('not-found', 'no such app');
  const repo: Repo = a.repo;
  const root = appRootOf(config, app);
  const control = ctx.config.controlRepo;
  const sharedSkipped = sameRepo(repo, control) && root === '';
  // Shared is the control repo's root files: a listed app at its root owns them too, so only a
  // deeper app's paths (or ones nobody can own) are left out of it.
  const controlRootApps = Object.keys(config.apps).filter(
    (n) => sameRepo(config.apps[n]?.repo as Repo, control) && appRootOf(config, n) === '',
  );
  const [own, shared, reports] = await Promise.all([
    gitPart(ctx, app, { scope: 'app', repo, root, apps: [app] }),
    sharedSkipped
      ? Promise.resolve(null)
      : gitPart(ctx, app, { scope: 'shared', repo: control, root: '', apps: controlRootApps }),
    ctx.store.listAppStepReports(app, { limit: CONTEXT_FILES_LIMITS.reports }).catch((e: unknown) => {
      ctx.log.warn('context.files.unreadable', { app, part: 'short', error: e instanceof Error ? e.name : 'unknown' });
      return [] as AppStepReportText[];
    }),
  ]);
  const short: Entry[] = shortFiles(reports).map(({ report, path }) => ({
    row: {
      kind: 'short',
      scope: 'app',
      path: cutTo(path, CONTEXT_FILES_LIMITS.path),
      step: report.stepId,
      key: report.key,
      modifiedAt: iso(report.createdAt),
      bytes: Buffer.byteLength(report.body),
      expiresAt: iso(report.expiresAt),
    },
    text: null,
    report,
  }));
  return {
    app,
    // Skipped as Shared: the control repo is the app's, read once at the app's commit.
    commits: { app: own?.commit ?? null, shared: sharedSkipped ? (own?.commit ?? null) : (shared?.commit ?? null) },
    entries: [...(own?.entries ?? []), ...(shared?.entries ?? []), ...short],
    truncated:
      (own?.truncated ?? false) || (shared?.truncated ?? false) || reports.length >= CONTEXT_FILES_LIMITS.reports,
  };
}

/** A short-memory row's text, rendered and masked. */
const reportText = (ctx: ContextFilesCtx, r: AppStepReportText): string => renderReport(r.kind, r.body, ctx.mask);

/** One masked line around the first match of `q` in `text`, at most `CONTEXT_FILES_LIMITS.snippet`. */
export function snippetOf(text: string, q: string, mask: (s: string) => string): string | null {
  const needle = q.toLowerCase();
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+/gu, ' ').trim();
    const at = line.toLowerCase().indexOf(needle);
    if (at < 0) continue;
    const chars = [...line];
    const max = CONTEXT_FILES_LIMITS.snippet;
    if (chars.length <= max) return cutTo(mask(line), max);
    // The hit's code-point index, then a window around it with an ellipsis on each cut side.
    const hit = [...line.slice(0, at)].length;
    const start = Math.max(0, Math.min(hit - Math.floor((max - 2) / 3), chars.length - (max - 2)));
    const end = Math.min(chars.length, start + max - 2);
    const out = `${start > 0 ? '…' : ''}${chars.slice(start, end).join('')}${end < chars.length ? '…' : ''}`;
    return cutTo(mask(out), max);
  }
  return null;
}

/** `contextFiles`: the listing, searched when `q` is given, within the row cap. */
export async function listContextFiles(ctx: ContextFilesCtx, input: ContextFilesInput): Promise<ContextFilesOutput> {
  const l = await listing(ctx, input.app);
  let rows: ContextFileRow[];
  if (input.q === undefined) rows = l.entries.map((e) => e.row);
  else {
    const q = input.q.toLowerCase();
    rows = [];
    for (const e of l.entries) {
      if (e.row.path.toLowerCase().includes(q)) {
        rows.push({ ...e.row, match: 'name' });
        continue;
      }
      // A left-out file matches by its name only.
      if (e.row.leftOut !== undefined) continue;
      const text = e.report !== undefined ? reportText(ctx, e.report) : e.text;
      const snippet = text === null ? null : snippetOf(text, input.q, ctx.mask);
      if (snippet !== null) rows.push({ ...e.row, match: 'text', snippet });
    }
  }
  const truncated = l.truncated || rows.length > CONTEXT_FILES_LIMITS.files;
  return {
    app: l.app,
    commits: l.commits,
    files: rows.slice(0, CONTEXT_FILES_LIMITS.files),
    truncated,
  };
}

/** `contextFile`: one listed, readable file's masked text; anything else is `not-found`. */
export async function readContextFile(ctx: ContextFilesCtx, input: ContextFileInput): Promise<ContextFileOutput> {
  const l = await listing(ctx, input.app);
  const notFound = () => new ApiError('not-found', 'no such file');
  if ('step' in input) {
    const e = l.entries.find((x) => x.report?.stepId === input.step);
    if (!e?.report) throw notFound();
    return {
      kind: 'short',
      scope: 'app',
      path: e.row.path,
      body: cutTo(reportText(ctx, e.report), CONTEXT_FILES_LIMITS.body),
      ...(e.row.expiresAt !== undefined ? { expiresAt: e.row.expiresAt } : {}),
      modifiedAt: e.row.modifiedAt,
    };
  }
  const e = l.entries.find((x) => x.git?.scope === input.scope && x.row.path === input.path);
  if (!e?.git) throw notFound();
  let text = e.text;
  let flags: Pick<ContextFileRow, 'staleAfter' | 'overdue'> = {
    ...(e.row.staleAfter !== undefined ? { staleAfter: e.row.staleAfter } : {}),
    ...(e.row.overdue !== undefined ? { overdue: e.row.overdue } : {}),
  };
  if (e.row.leftOut === 'no-room') {
    // Left out of the batch read for room only: read alone, with the same checks.
    const f = await readNoteFile({ ...e.git, mask: ctx.mask }).catch(() => null);
    if (f === null || !('text' in f.content)) throw notFound();
    text = f.content.text;
    if (e.row.kind === 'long') flags = flagsOf(text, ctx.clock.now());
  } else if (e.row.leftOut !== undefined) {
    throw notFound();
  }
  if (text === null) throw notFound();
  const behind = await commitsBehind({ gitDir: e.git.gitDir, commit: e.git.commit, path: e.git.path, text }).catch(
    () => undefined,
  );
  return {
    kind: e.row.kind,
    scope: e.row.scope,
    path: e.row.path,
    commit: e.git.commit,
    body: cutTo(text, CONTEXT_FILES_LIMITS.body),
    ...(behind !== undefined ? { behind } : {}),
    ...flags,
    ...(e.row.expiresAt !== undefined ? { expiresAt: e.row.expiresAt } : {}),
    modifiedAt: e.row.modifiedAt,
  };
}
