// `undo` (V1 plan, item 7): takes back one merged change, or goes back to a version of an app. Git works
// the result out (`undo/prepare.ts`). When there is something to undo, a request is made with the
// service's fixed brief (`undoBrief`) and the caller is told what goes away. Nothing runs until a person
// accepts that brief on the CLI; the `undo` step (`run/worker.ts`) then works the same result out again
// and puts it on a pull request that a person approves. No agent is involved.
import {
  ApiError,
  type BriefUndo,
  briefSha256,
  ClassifiedDraftSchema,
  type EffectiveConfig,
  type Repo,
  ShaSchema,
  UNDO_ERRORS,
  UNDO_KEYS_MAX,
  UNDO_LIMITS,
  type UndoErrorRule,
  type UndoInput,
  type UndoOutput,
  undoBrief,
  undoIssueText,
  type WorkItem,
} from '@asf/api';
import { ForgeError, git } from '@asf/seams';
import type { Caller, ServiceContext } from '../context.js';
import { appExclusion, appRootsOf, denyFor } from '../mounts.js';
import { goBackTo, takeBack, type Undo } from '../undo/prepare.js';
import { displayLine } from './common.js';
import { requestInTracker, requestRepo } from './request.js';

const MESSAGES: Readonly<Record<UndoErrorRule, string>> = {
  'not-merged': 'that request has no merged change to take back',
  'no-merge-commit': 'the factory cannot tell which commit holds that whole change; go back to a version instead',
  'not-a-version': 'that is not a version of this app, or there is no version before it',
  'undo-private': 'this takes out, or may take out, the fix of a private problem; ask for it in a normal request',
  'undo-unreadable': 'the undo could not be worked out, or could not be published as it is; nothing was created',
};

const refused = (rule: UndoErrorRule) => new ApiError(UNDO_ERRORS[rule], MESSAGES[rule], rule);

/** The undo as git works it out now, by the publisher's own path rules for this app. */
export function prepareUndo(
  config: EffectiveConfig,
  i: { app: string; repo: Repo; gitDir: string },
  undo: Pick<BriefUndo, 'kind' | 'commit' | 'head'>,
): Promise<Undo> {
  const input = {
    gitDir: i.gitDir,
    head: undo.head,
    deny: denyFor(config, i.repo),
    exclude: appExclusion(config, i.repo, [i.app]),
    appRoots: appRootsOf(config, i.repo),
  };
  return undo.kind === 'take-back' ? takeBack(input, undo.commit) : goBackTo(input, undo.commit);
}

export async function handleUndo(ctx: ServiceContext, input: UndoInput, caller: Caller): Promise<UndoOutput> {
  const item = 'key' in input ? await ctx.store.getWorkItemByKey(input.key) : null;
  const app = 'key' in input ? item?.app : input.app;
  const config = ctx.factory.current();
  if (app === undefined) throw new ApiError('not-found', 'no such item');
  if (config && !Object.hasOwn(config.apps, app)) throw new ApiError('not-found', 'no such app', 'unknown-app');
  const repo = await requestRepo(ctx, app, caller);
  if (!config) throw new ApiError('refused', 'no valid .factory configuration is applied', 'config-invalid');

  const { commit, pr } = 'key' in input ? await mergedChange(ctx, item) : { commit: input.to, pr: null };
  let head: string;
  let gitDir: string;
  let prHead: string | null = null;
  try {
    // The head first, so the fetch brings that commit in.
    head = (await ctx.forge.defaultBranch(repo)).sha;
    ({ gitDir } = await ctx.forge.mirror(repo));
    if (pr !== null) {
      // The head that was merged, as the forge has it: its branch may be gone.
      prHead = (await ctx.forge.getPR(repo, pr)).headSha;
      await ctx.forge.mirrorCommit(repo, prHead);
    }
  } catch (e) {
    if (prHead !== null && e instanceof ForgeError && e.code === 'not-found') throw refused('no-merge-commit');
    throw new ApiError('unavailable', 'the forge could not be read; nothing was created');
  }
  const kind = item ? 'take-back' : 'go-back';
  const shown = (path: string) => shownPath(ctx, path);
  const u = await prepareUndo(config, { app, repo, gitDir }, { kind, commit, head });
  if (u.kind === 'not-a-version') throw refused('not-a-version');
  if (prHead !== null && (await isBranchCommit(gitDir, commit, prHead))) throw refused('no-merge-commit');
  if (u.kind === 'unreadable') throw refused('undo-unreadable');
  if (u.kind === 'depends') return { state: 'depends', app, paths: listOf(u.paths.map(shown)), goBackTo: u.goBackTo };
  const notUndone = listOf(u.notUndone.map((n) => ({ ...n, path: shown(n.path) })));
  if (u.kind === 'nothing') return { state: 'nothing', notUndone };

  let undo: BriefUndo;
  if (item) {
    undo = { kind: 'take-back', key: item.key, commit, head, tree: u.tree };
  } else {
    const at = (await git(['show', '-s', '--format=%cI', commit], { gitDir })).stdout.trim();
    if (await fixesPrivate(ctx, app, new Set(u.commits.map((c) => c.commit)), new Date(at))) {
      throw refused('undo-private');
    }
    const keys = await requestsOf(
      ctx,
      app,
      u.commits.map((c) => c.commit),
      new Date(at),
    );
    undo = {
      kind: 'go-back',
      commit,
      at,
      changes: u.commits.length,
      ...(keys.length > 0 ? { keys } : {}),
      head,
      tree: u.tree,
    };
  }
  const draft = ClassifiedDraftSchema.parse(undoBrief(undo));
  const made = await requestInTracker(ctx, { app, title: draft.title, body: undoIssueText(undo), draft }, caller);
  ctx.log.info('intake.undo.offered', { key: made.key, kind, files: u.files.length, notUndone: u.notUndone.length });
  return {
    state: 'triaged',
    ...made,
    sha256: briefSha256(draft),
    commits: listOf(u.commits.map((c) => ({ ...c, title: displayLine(c.title, UNDO_LIMITS.title) }))),
    files: listOf(u.files.map((f) => ({ ...f, path: shown(f.path) }))),
    notUndone,
    database: listOf(u.database.map(shown)),
  };
}

const listOf = <T>(rows: readonly T[]) => ({ total: rows.length, rows: rows.slice(0, UNDO_LIMITS.rows) });

/** A path as the caller may show it: masked, and fixed text for one that a terminal would not print as it is. */
function shownPath(ctx: ServiceContext, path: string): string {
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(path)) return '(a path with unusual characters)';
  return ctx.mask(path).slice(0, UNDO_LIMITS.path);
}

const mergeOf = (ctx: ServiceContext, item: WorkItem) =>
  ctx.store.latestItemLog({ workItemId: item.id, event: 'merge.decision', data: { check: 'merged' } });

/** The request's merge commit, as the log has it (none for an old merge by hand), and its pull request. */
async function mergedChange(ctx: ServiceContext, item: WorkItem | null): Promise<{ commit: string; pr: number }> {
  if (item?.state !== 'merged') throw refused('not-merged');
  if (item.raise?.private === true) throw refused('undo-private');
  const row = await mergeOf(ctx, item);
  const sha = ShaSchema.safeParse(row?.event === 'merge.decision' ? row.data.mergeSha : null);
  const run = row?.runId ? await ctx.store.getRun(row.runId) : null;
  if (!sha.success || !run?.prNumber) throw refused('no-merge-commit');
  return { commit: sha.data, pr: run.prNumber };
}

/**
 * Whether `commit` is one of the branch's own commits, so it may hold only part of the change. GitHub's
 * "Rebase and merge" puts each commit of the branch on the app's branch again, with its author, author
 * date and message, and names only the last one as the merge commit; a branch of one commit is whole. A
 * push of the branch itself names its last commit too: how many came with it cannot be told.
 */
async function isBranchCommit(gitDir: string, commit: string, prHead: string): Promise<boolean> {
  const log = async (...args: string[]) =>
    (await git(['log', '--format=%ae %at %s', ...args, '--'], { gitDir })).stdout.split('\n').filter(Boolean);
  const [own = ''] = await log('-1', commit);
  const branch = await log('--no-merges', prHead, `^${commit}^1`);
  return commit === prHead || (branch.length > 1 && branch.includes(own));
}

/** The requests whose merge is among `commits`, in that order: `status` then says who took them back. */
async function requestsOf(ctx: ServiceContext, app: string, commits: string[], versionAt: Date): Promise<string[]> {
  // A merge is logged after its commit; a day more on each side for two clocks that differ.
  const from = new Date(versionAt.getTime() - DAY_MS);
  const to = new Date(Math.max(ctx.clock.now().getTime(), Date.now()) + DAY_MS);
  const at = new Map(commits.map((c, i) => [c, i]));
  const items = new Map<string, number>();
  for (const row of await ctx.store.digestRows({ from, to, events: ['merge.decision'] })) {
    const sha = row.event === 'merge.decision' && row.data.check === 'merged' ? row.data.mergeSha : null;
    const n = sha === null ? undefined : at.get(sha);
    if (n !== undefined && row.workItemId !== null) items.set(row.workItemId, n);
  }
  const ids = [...items.keys()];
  const found: WorkItem[] = [];
  while (ids.length > 0) found.push(...(await ctx.store.getWorkItems(ids.splice(0, ITEMS_MAX))));
  return found
    .filter((i) => i.app === app)
    .sort((a, b) => (items.get(a.id) ?? 0) - (items.get(b.id) ?? 0) || a.key.localeCompare(b.key))
    .slice(0, UNDO_KEYS_MAX)
    .map((i) => i.key);
}

const DAY_MS = 86_400_000;

/** The most items the store gives in one read. */
const ITEMS_MAX = 1000;

/**
 * Whether a private request's change is among the `commits` that go away. One merged with no commit on
 * record counts when it is not older than the version: which commit is its own cannot be told. The
 * store gives at most the 1000 newest requests: with that many, an older one may be private.
 */
async function fixesPrivate(
  ctx: ServiceContext,
  app: string,
  commits: ReadonlySet<string>,
  versionAt: Date,
): Promise<boolean> {
  const merged = await ctx.store.listWorkItems({ states: ['merged'], app, limit: ITEMS_MAX });
  if (merged.length >= ITEMS_MAX) return true;
  for (const item of merged) {
    if (item.raise?.private !== true) continue;
    const row = await mergeOf(ctx, item);
    const sha = row?.event === 'merge.decision' ? row.data.mergeSha : null;
    if (sha ? commits.has(sha) : !row || row.at >= versionAt) return true;
  }
  return false;
}
