// The Publisher (plan §7, `context.ts`): the checkout tar for a step, and export and publish of
// the step's worktree. The service, never the sandbox, builds the commit, pushes and opens the
// pull request through the forge seam. Writes `head_sha`, `pr_number`, the step's `commit_sha`
// and the `publish.*` log rows itself; run and item state moves stay with the caller (WP-12).
// v0.3: a `spec` or `onboard` step publishes only inside its write scope (`scope.ts`); an
// `onboard` run publishes to the repo its item names; a republish after a crash pushes and opens
// nothing twice (the push carries the expected head; the pull request is found by its branch).
import {
  type Brief,
  type BriefBody,
  type EffectiveConfig,
  isFactoryBranch,
  isRecentNotePath,
  isReservedNotePath,
  type Mask,
  type PublishCheck,
  type Repo,
  type Run,
  recentNotePath,
  type Store,
  type StoreQueries,
  splitFindings,
  type WorkItem,
} from '@asf/api';
import { type Forge, ForgeError, git } from '@asf/seams';
import { splitSettingOn } from '../context/split-facts.js';
import type {
  AppliedConfig,
  DefencePorts,
  PublishExtras,
  Publisher,
  PublishResult,
  ServiceLogger,
} from '../context.js';
import { type LockedVersion, managerOfLockfile } from '../egress/pm-config.js';
import { parseStoredAnswers } from '../intake/parked.js';
import { appExclusion, appRootsOf, denyFor, outsideAppPaths } from '../mounts.js';
import { addedSecrets, collectSecrets, type KnownSecrets, repoFixtures, scanContent } from '../onboard/secrets.js';
import { maliciousRunGuard } from '../watch/watch.js';
import { checkoutTar } from './checkout.js';
import { type ExportResult, exportTree } from './export.js';
import { hasGitSegment, isDenied } from './fold.js';
import {
  BlobReader,
  commitExists,
  commitTree,
  createScratch,
  MODE_GITLINK,
  type TreeChange,
  treeOf,
} from './git-objects.js';
import { type ChangedLockfile, cooldownNote, lockfileRefusals } from './lockfile-check.js';
import {
  decisionsOf,
  learnedLeftOut,
  learnedLines,
  mergedInto,
  type NotePlace,
  placeDecisions,
  putBackNotes,
  recentNote,
  withNotes,
} from './memory.js';
import { blobAt, commitWithParents, hasConflictMarkers, prepareMerge } from './merge.js'; // AU-12
import { commitMessage, prBody, prTitle } from './message.js';
import { classifyParent, type ParentView, type PathExclusion } from './parent.js';
import { seedExisting, writeScopeFor } from './scope.js';
import { DEFAULT_TAR_LIMITS, readWorktreeTar, type TarLimits, type WorktreeEntry } from './tar-reader.js';

/** The store calls the publisher makes (a narrow view of `Store`, so tests can stub it). */
export type PublisherStore = Pick<
  StoreQueries,
  'getRun' | 'getWorkItem' | 'getBrief' | 'getStep' | 'updateRun' | 'recordPushedCommit' | 'appendLog'
> &
  Partial<Pick<StoreQueries, 'cooldownVersion' | 'listLog' | 'digestRows' | 'getText' | 'latestRunLog'>>;

export interface PublisherDeps {
  store: PublisherStore;
  forge: Forge;
  factory: Pick<AppliedConfig, 'current'>;
  mask: Mask;
  log?: ServiceLogger;
  limits?: Partial<TarLimits>;
  /** Where scratch repos are made (default: the OS temp folder). */
  scratchRoot?: string;
  /**
   * v0.8 agentic defence (inv-86, inv-88): the post-install lockfile check's facts. The service's
   * context has them (`defence.registry`, the clock); without a registry every new version's age
   * is unknown, so a run that adds one is refused (fail closed).
   */
  defence?: Pick<DefencePorts, 'registry' | 'depWatch'>;
  clock?: { now(): Date };
  /** The app's open `MAL-` versions (the run guard); absent: none known. */
  deniedVersions?: (app: string) => Promise<readonly LockedVersion[]>;
}

/** What `publishStep` cannot decide on: the caller fails the run (`interrupted`/`sandbox`) or retries. */
export class PublishError extends Error {
  override readonly name = 'PublishError';
  constructor(
    readonly code:
      | 'unknown-run'
      | 'unknown-step'
      | 'no-config'
      | 'unknown-app'
      | 'bad-branch'
      | 'parent-missing'
      | 'forge-unavailable'
      /** The run left `running` (a kill or `pause --kill`) while the step was being published. */
      | 'run-ended',
    /** For `forge-unavailable` and `run-ended` after the push: the commit now at the branch head. */
    readonly pushedCommit: string | null = null,
    /** Issue #73: the forge's fixed error code behind `forge-unavailable` or `bad-branch` (never its text). */
    readonly forgeCode: ForgeError['code'] | null = null,
  ) {
    super(`publish failed: ${code}`);
  }
}

export type { PublishExtras };

/** The context's `Publisher` (kept as a name for WP-13's callers and tests). */
export type FactoryPublisher = Publisher;

const MAX_REPORTED_PATHS = 50;

type Exported = Extract<ExportResult, { ok: true }>;

/**
 * A note of the app: a Markdown file under `context/` at the repo root or at an app root, as
 * `isReservedNotePath` reads roots (case folded), never a `context/` folder deeper in the code.
 */
export function isAppNotePath(path: string, appRoots: readonly string[]): boolean {
  if (!/\.md$/iu.test(path)) return false;
  const segs = path.split('/').map((s) => s.toLowerCase());
  return ['', ...appRoots].some((raw) => {
    const root = raw
      .split('/')
      .filter((s) => s !== '')
      .map((s) => s.toLowerCase());
    return root.every((s, i) => segs[i] === s) && segs[root.length] === 'context' && segs.length > root.length + 1;
  });
}

/** The paths that differ between a commit and a tree, in git's order; none when git cannot say. */
async function changedBetween(gitDir: string, from: string, to: string): Promise<string[]> {
  const r = await git(['diff-tree', '-r', '-z', '--no-renames', '--name-only', from, to], { gitDir, check: false });
  return r.code === 0 ? r.stdout.split('\0').filter((p) => p !== '') : [];
}

/** GitHub owner and repo names are case-insensitive. */
function sameRepo(a: Repo, b: Repo): boolean {
  return a.owner.toLowerCase() === b.owner.toLowerCase() && a.name.toLowerCase() === b.name.toLowerCase();
}

/**
 * The repo a run publishes to. An `onboard` run's app is not listed yet (§3.4): its repo is the
 * one its item was created for (the item's `onboardRepo`, `createOnboardItem`), and if the app is
 * listed meanwhile it must be that same repo. Anything unreadable fails closed (`unknown-app`).
 */
async function repoOf(_store: PublisherStore, config: EffectiveConfig, run: Run, item: WorkItem): Promise<Repo> {
  const listed = config.apps[run.app]?.repo ?? null;
  if (item.route !== 'onboard') {
    if (!listed) throw new PublishError('unknown-app');
    return listed;
  }
  const repo = item.onboardRepo ?? null;
  if (!repo || (listed && !sameRepo(listed, repo))) throw new PublishError('unknown-app');
  return repo;
}
const DENY_MEMORY = 64;

/** The context split's module (`split.ts`), loaded only by a dynamic import (inv-X-2). */
type SplitModule = typeof import('./split.js');

/**
 * Changed paths that would publish a likely secret (paths only, never values). `whole` (onboarding)
 * judges the full content of each file; otherwise only what the step adds counts (a secret moved from
 * one changed file to another is not new), and a finding in the repo's declared fixtures does not
 * block (`Policy.onboarding.secretScan`).
 */
async function secretsIn(
  changes: readonly TreeChange[],
  entries: readonly WorktreeEntry[],
  reader: BlobReader,
  o: { whole: boolean; fixtures: readonly string[] },
): Promise<string[]> {
  const content = new Map<string, Buffer>();
  for (const e of entries) if (e.kind === 'file') content.set(e.path, e.content);
  const isNew = (c: TreeChange) => c.status === 'A' || c.oldMode === MODE_GITLINK;
  const known: KnownSecrets = new Map();
  if (!o.whole) for (const c of changes) if (!isNew(c)) collectSecrets(await reader.read(c.oldId), known);
  const hits: string[] = [];
  for (const c of changes) {
    if (c.status === 'D' || c.path === null || c.newMode === MODE_GITLINK) continue;
    const after = content.get(c.path) ?? (await reader.read(c.newId));
    const found = o.whole ? scanContent(c.path, after) : addedSecrets(c.path, known, isNew(c), after);
    if ((o.whole ? found : splitFindings(found, o.fixtures).blocking).length > 0) hits.push(c.path);
  }
  return hits;
}

/** inv-88: the app's open `MAL-` versions by the run guard (unreadable: a throw, none denied by name). */
async function guardDenied(deps: PublisherDeps, app: string): Promise<LockedVersion[]> {
  const store = deps.store as Partial<Pick<Store, 'digestRows'>>;
  if (typeof store.digestRows !== 'function') return [];
  const g = await maliciousRunGuard(
    {
      store: store as Pick<Store, 'digestRows'>,
      ...(deps.defence ? { defence: deps.defence } : {}),
      log: deps.log ?? SILENT,
    },
    app,
  );
  return g.deny.map((d) => ({ name: d.package, version: d.version }));
}

const SILENT: ServiceLogger = { info: () => undefined, warn: () => undefined, error: () => undefined };

export function createPublisher(deps: PublisherDeps): FactoryPublisher {
  const limits: TarLimits = { ...DEFAULT_TAR_LIMITS, ...deps.limits };
  // The deny list each checkout used, so a list that changed in between can only widen what
  // export keeps: a path left out of the checkout is never read as deleted (invariant 10).
  const denyUsed = new Map<string, readonly string[]>();
  const denyKey = (r: Repo, commit: string): string => `${r.owner}/${r.name}@${commit}`;
  // v1.x MAP: the app view each checkout used, kept like the deny list: a path another app's root
  // held out of the checkout stays kept at export even if the view changed in between.
  const viewUsed = new Map<string, PathExclusion>();
  const viewOf = (repo: Repo, commit: string, apps: readonly string[]): PathExclusion | null => {
    const now = appExclusion(deps.factory.current(), repo, apps);
    const then = viewUsed.get(denyKey(repo, commit)) ?? null;
    if (!now) return then;
    return then ? (p: string) => now(p) || then(p) : now;
  };

  async function refuse(
    ids: { runId: string; stepId: string; workItemId: string },
    check: PublishCheck,
    paths: readonly string[],
    /** Issue #73: the tar reader's fixed rule and, for a size cap, the count and the cap (service log only). */
    detail: { rule?: string; size?: { got: number; limit: number } } = {},
  ): Promise<PublishResult> {
    await deps.store.appendLog({
      event: 'publish.refused',
      data: { check, paths: paths.length },
      workItemId: ids.workItemId,
      runId: ids.runId,
      stepId: ids.stepId,
      decision: 'refused',
      reason: null,
      actor: 'service',
    });
    deps.log?.warn('publish.refused', {
      runId: ids.runId,
      check,
      paths: paths.length,
      ...(detail.rule ? { rule: detail.rule } : {}),
      ...(detail.size ? { size: detail.size.got, limit: detail.size.limit } : {}),
    });
    const shown = paths.slice(0, MAX_REPORTED_PATHS).map((p) => deps.mask(p).slice(0, 300));
    return { kind: 'refused', check, paths: shown };
  }

  // A kill that lands after the step ended aborts the caller's signal (the publish is held live,
  // so the kill waits for it) and cancels the run. Both are read again right before each outside
  // effect: nothing is pushed, and no pull request is opened or updated, for a killed run.
  async function stillRunning(runId: string, pushed: string | null, signal: AbortSignal | undefined): Promise<void> {
    if (signal?.aborted) throw new PublishError('run-ended', pushed);
    const now = await deps.store.getRun(runId);
    if (now?.state !== 'running' || signal?.aborted) throw new PublishError('run-ended', pushed);
  }

  /**
   * Opens or updates the run's one pull request for a pushed `commit`. `openOrUpdatePR` finds
   * the open pull request by its branch, so a republish updates it and never opens a second.
   */
  async function openPr(
    ids: { runId: string; stepId: string; workItemId: string },
    repo: Repo,
    i: { branch: string; title: string; body: string; commit: string },
    changedPaths: string[],
    signal: AbortSignal | undefined,
    remember: { kept: number; lost: number } | null,
    putBack: { notesPutBack?: number },
  ): Promise<PublishResult> {
    await stillRunning(ids.runId, i.commit, signal);
    let prNumber: number;
    try {
      prNumber = (await deps.forge.openOrUpdatePR(repo, { branch: i.branch, title: i.title, body: i.body })).number;
    } catch (err) {
      if (err instanceof ForgeError) throw new PublishError('forge-unavailable', i.commit, err.code);
      throw err;
    }
    await deps.store.updateRun(ids.runId, { prNumber });
    await deps.store.appendLog({
      event: 'publish.done',
      data: { commit: i.commit, changedPaths: changedPaths.length, prNumber, ...(remember ? { remember } : {}) },
      workItemId: ids.workItemId,
      runId: ids.runId,
      stepId: ids.stepId,
      decision: 'ok',
      reason: null,
      actor: 'service',
    });
    return { kind: 'published', commit: i.commit, changedPaths, prNumber, branch: i.branch, ...putBack };
  }

  /**
   * What the run is to leave in the app's notes, from its accepted brief and stored answers; null when it
   * is nothing, when the answers' text is gone (what is on the branch stays) or cannot be read.
   */
  async function notesFor(
    run: Run,
    accepted: Brief,
    at: Omit<NotePlace, 'bases'> & { merged: string | null },
    learned: readonly string[],
  ) {
    const brief = accepted.body;
    if (accepted.redactedAt || !accepted.acceptedAt || brief.undo) return null;
    try {
      const text = run.answerTextId === null ? null : ((await deps.store.getText?.(run.answerTextId)) ?? null);
      const answers = parseStoredAnswers(text);
      if (run.answerTextId !== null && answers === null) {
        deps.log?.warn('publish.answers_gone', { runId: run.id });
        return null;
      }
      const { merged, ...rest } = at;
      const bases = await mergedInto(at.gitDir, at.start, at.parentCommit);
      const place: NotePlace = { ...rest, bases: merged === null ? bases : [...bases, merged] };
      const content = recentNote(at.key, brief, answers, deps.mask, learned);
      const base = learned.length > 0 ? recentNote(at.key, brief, answers, deps.mask) : content;
      const date = accepted.acceptedAt.toISOString().slice(0, 10);
      return {
        place,
        decisions: await placeDecisions(decisionsOf(answers ?? [], deps.mask), place),
        recent: content === null ? null : { date, content, base },
        recentPath: recentNotePath(date, at.key, at.appRoot),
      };
    } catch (err) {
      deps.log?.warn('publish.notes_failed', { runId: run.id, error: err instanceof Error ? err.name : 'unknown' });
      return null;
    }
  }

  /** Read at each publish that needs it. Only an answer that says so is private. */
  async function isPrivate(repo: Repo): Promise<boolean> {
    try {
      return (await deps.forge.installation(repo)).private === true;
    } catch {
      deps.log?.warn('publish.visibility_unread', { repo: `${repo.owner}/${repo.name}` });
      return false;
    }
  }

  /**
   * Context split (WP5, 3.1): the split module when this run is split, else null. The run's stored
   * decision is followed whatever the setting says now; without one, the setting off loads nothing,
   * writes nothing and calls no forge (inv-X-2), and a run that already pushed its first head is
   * never split. With it on, the first publish decides and stores the decision.
   */
  async function splitFor(
    ids: { runId: string; stepId: string; workItemId: string },
    i: { run: Run; config: EffectiveConfig; repo: Repo; undo: boolean },
  ): Promise<SplitModule | null> {
    const store = deps.store;
    if (typeof store.latestRunLog !== 'function') return null;
    const decided = await store.latestRunLog({ runId: ids.runId, event: 'context.split_decided' });
    if (decided?.event === 'context.split_decided') return decided.data.split ? await import('./split.js') : null;
    if (!splitSettingOn(i.config) || i.run.headSha !== null) return null;
    const split = await import('./split.js');
    const on = await split.decideSplit({ store, forge: deps.forge, ...(deps.log ? { log: deps.log } : {}) }, ids, {
      config: i.config,
      repo: i.repo,
      app: i.run.app,
      undo: i.undo,
    });
    return on ? split : null;
  }

  return {
    async checkout(i) {
      // v1.x MAP (fix round, security review w23 finding 1): with app roots, deny is read as
      // written and under every app root of the repo (the docs' app-relative reading); off: as is.
      const deny = denyFor(deps.factory.current(), i.repo, i.deny);
      if (i.overlayProtected && i.overlayProtected.length > 0) {
        // v0.2 §3.3: a session review's checkout (no publish follows it). The protected head is
        // read before the mirror fetch, so the fetch brings that commit in.
        const protectedHead = await deps.forge.defaultBranch(i.repo);
        const { gitDir } = await deps.forge.mirror(i.repo);
        const view = appExclusion(deps.factory.current(), i.repo, i.apps ?? []);
        return checkoutTar(gitDir, i.commit, deny, { commit: protectedHead.sha, globs: i.overlayProtected }, view);
      }
      const { gitDir } = await deps.forge.mirror(i.repo);
      const view = appExclusion(deps.factory.current(), i.repo, i.apps ?? []);
      const tar = await checkoutTar(gitDir, i.commit, deny, undefined, view);
      // v1.x MAP (fix round, correctness review w23 finding 6): a read no publish follows (a
      // reader mount, a write-scope or evidence read) leaves the saved deny list and view of
      // `repo@commit` alone: only the checkout a worktree comes from is remembered.
      if (i.remember === false) return tar;
      denyUsed.delete(denyKey(i.repo, i.commit));
      denyUsed.set(denyKey(i.repo, i.commit), deny);
      while (denyUsed.size > DENY_MEMORY) denyUsed.delete(denyUsed.keys().next().value as string);
      viewUsed.delete(denyKey(i.repo, i.commit));
      if (view) viewUsed.set(denyKey(i.repo, i.commit), view);
      while (viewUsed.size > DENY_MEMORY) viewUsed.delete(viewUsed.keys().next().value as string);
      return tar;
    },

    async publishStep(runId, stepId, worktree, extras = {}) {
      const run = await deps.store.getRun(runId);
      if (!run) throw new PublishError('unknown-run');
      const step = await deps.store.getStep(stepId);
      if (!step || step.runId !== runId) throw new PublishError('unknown-step');
      const item = await deps.store.getWorkItem(run.workItemId);
      if (!item) throw new PublishError('unknown-run');
      const config = deps.factory.current();
      if (!config) throw new PublishError('no-config');
      const repo = await repoOf(deps.store, config, run, item);
      if (!isFactoryBranch(run.branch)) throw new PublishError('bad-branch');
      const ids = { runId, stepId, workItemId: run.workItemId };
      // AU-12: a conflict fix's worktree is read against the merge it was checked out from.
      const merge = extras.merge && run.headSha ? { ...extras.merge, head: run.headSha } : null;
      if (extras.merge && !merge) throw new PublishError('parent-missing');
      const parentCommit = merge?.commit ?? run.headSha ?? run.appCommit;
      const deny = [...new Set([...denyFor(config, repo), ...(denyUsed.get(denyKey(repo, parentCommit)) ?? [])])];

      // §7 step 2: the tar is data, read before anything else touches it.
      const tar = await readWorktreeTar(worktree, limits);
      if (!tar.ok)
        return refuse(ids, tar.check, tar.paths, { rule: tar.rule, ...(tar.size ? { size: tar.size } : {}) });

      const { gitDir: mirror } = await deps.forge.mirror(repo);
      const scratch = await createScratch(mirror, deps.scratchRoot);
      const reader = new BlobReader(scratch.gitDir);
      try {
        if (merge) {
          // AU-12: the merge is made again here from the head and the base; any other is refused.
          const again = await prepareMerge(scratch.gitDir, merge.head, merge.base);
          if (again?.commit !== merge.commit) throw new PublishError('parent-missing');
        }
        if (!(await commitExists(scratch.gitDir, parentCommit))) throw new PublishError('parent-missing');
        const parent = await classifyParent(
          scratch.gitDir,
          parentCommit,
          deny,
          reader,
          viewOf(repo, parentCommit, [run.app]),
        );
        const scoped = writeScopeFor(step.kind, item.key, item.route);
        // The context seed may not touch a file the app itself had at the run's start (in any letter
        // case); a seed an earlier attempt of this run pushed is its own to write again.
        const scope = scoped?.addOnly
          ? {
              ...scoped,
              addOnly: {
                ...scoped.addOnly,
                existing: await seedExisting(scratch.gitDir, run.appCommit, scoped.addOnly.paths),
              },
            }
          : scoped;
        const roots = appRootsOf(config, repo);
        // An undo is exactly the tree its owner accepted, the service's own notes in it included.
        const undoes = step.kind === 'undo' || extras.tree !== undefined;
        // The names only the service writes: what the step did to one is taken back. Where a step may not
        // write at all (its scope, the deny list, another app's root) it is refused below, as any path.
        let entries: readonly WorktreeEntry[] = tar.entries;
        let putBack: { notesPutBack?: number } = {};
        if (!undoes && !scope) {
          const mine = (path: string) =>
            isReservedNotePath(path, roots) &&
            !isDenied(path, deny) &&
            !hasGitSegment(path) &&
            outsideAppPaths(config, repo, [run.app], [path]).length === 0;
          const back = await putBackNotes({ entries, parent, reader, gitDir: scratch.gitDir, mine, merge });
          if (back.blocked.length > 0) return refuse(ids, 'forbidden-path', back.blocked);
          if (back.changed.length > 0) {
            const paths = back.changed.length;
            putBack = { notesPutBack: paths };
            deps.log?.warn('publish.notes_put_back', { runId, paths });
            await deps.store.appendLog({
              event: 'publish.notes_put_back',
              data: { paths },
              ...ids,
              decision: 'info',
              reason: null,
              actor: 'service',
            });
          }
          entries = back.entries;
        }

        /**
         * Every check on one set of entries: the step's own, then those with the service's notes. `on`: a
         * split run's context tree against its own parent (WP5, 3.2), which is never an undo nor a merge.
         */
        const check = async (
          tree: readonly WorktreeEntry[],
          on?: { parentCommit: string; parent: ParentView },
        ): Promise<Exported | { refused: PublishCheck | 'other-tree'; paths: string[] }> => {
          const exp = await exportTree({
            scratch,
            reader,
            parentCommit: on?.parentCommit ?? parentCommit,
            parent: on?.parent ?? parent,
            entries: tree,
            deny,
            scope,
            appRoots: roots,
          });
          if (!exp.ok) {
            // v1.x MAP: a write into another app's root (held out of the checkout) is `outside-app`.
            const otherApp =
              exp.check === 'forbidden-path' &&
              exp.classes.length > 0 &&
              exp.classes.every((c) => c === 'other-app' || c === 'kept-other-app');
            return { refused: otherApp ? 'outside-app' : exp.check, paths: exp.paths };
          }
          if (!on && extras.tree !== undefined && exp.tree !== extras.tree) return { refused: 'other-tree', paths: [] };
          // v1.x MAP: a change outside the run's app roots opens and updates no pull request.
          const outside = outsideAppPaths(config, repo, [run.app], exp.changedPaths);
          if (outside.length > 0) return { refused: 'outside-app', paths: outside };
          // v0.8 agentic defence: every changed lockfile passes the post-install check, or nothing is pushed.
          const lockfiles: ChangedLockfile[] = [];
          for (const c of exp.changes) {
            if (c.path === null || managerOfLockfile(c.path) === null) continue;
            const text = async (id: string) => (await reader.read(id)).toString('utf8');
            const head =
              c.status === 'D'
                ? null
                : ((
                    tree.find((e) => e.kind === 'file' && e.path === c.path) as { content: Buffer } | undefined
                  )?.content.toString('utf8') ?? (await text(c.newId)));
            lockfiles.push({ path: c.path, base: c.status === 'A' ? null : await text(c.oldId), head });
          }
          if (lockfiles.length > 0) {
            const bad = await lockfileRefusals(
              {
                store: deps.store,
                ...(deps.defence ? { defence: deps.defence } : {}),
                ...(deps.defence?.registry ? { registry: deps.defence.registry } : {}),
                now: () => deps.clock?.now() ?? new Date(),
                denied: deps.deniedVersions ?? ((app) => guardDenied(deps, app)),
              },
              run,
              lockfiles,
            );
            if (bad.length > 0) return { refused: 'lockfile-check', paths: bad };
          }
          // No step pushes a likely secret. M1: an onboarding's own writes (`AGENTS.md`) hold none at all;
          // the repo's committed tree was scanned before the control pull request (`onboard/secrets.ts`).
          const hits = await secretsIn(exp.changes, tree, reader, {
            whole: step.kind === 'onboard',
            fixtures: repoFixtures(config, repo)?.fixtures ?? [],
          });
          if (hits.length > 0) return { refused: 'secret-finding', paths: hits };
          if (merge && !on) {
            // AU-12: no conflict marker is left in a file the merge conflicted on (kept or written).
            const left: string[] = [];
            for (const path of merge.conflicted) {
              const id = await blobAt(scratch.gitDir, exp.tree, path);
              if (id !== null && hasConflictMarkers(await reader.read(id))) left.push(path);
            }
            if (left.length > 0) return { refused: 'conflict-unresolved', paths: left };
          }
          return exp;
        };
        const own = await check(entries);
        if ('refused' in own)
          return own.refused === 'other-tree' ? { kind: 'other-tree' } : refuse(ids, own.refused, own.paths);
        let exp = own;

        const accepted = await deps.store.getBrief(run.briefId);
        const brief: BriefBody | null = accepted?.body ?? null;
        // The service's notes go with a build and its fixes (a conflict fix too), where there is a change.
        const writes =
          (step.kind === 'build' || step.kind === 'fix') &&
          !undoes &&
          !scope &&
          item.route !== 'program' &&
          item.route !== 'onboard';
        const changes = exp.changes.length > 0 || merge !== null;
        // WP5 (3.1): the split, decided once per run at its first publish (whatever its step: a spec step's
        // too), on a route whose builds keep notes. Read only for a publish that pushes, or that opens the pull
        // request of a pushed head. An undo is decided (never split) and goes on as today.
        const split =
          item.route !== 'program' &&
          item.route !== 'onboard' &&
          (changes || (run.headSha !== null && run.prNumber === null))
            ? await splitFor(ids, { run, config, repo, undo: undoes })
            : null;
        const splitDeps = { store: deps.store, forge: deps.forge, ...(deps.log ? { log: deps.log } : {}) };
        const learnedNow = extras.report?.learned ?? [];
        const notes =
          writes && accepted
            ? await notesFor(
                run,
                accepted,
                {
                  gitDir: scratch.gitDir,
                  reader,
                  parentCommit,
                  start: run.appCommit,
                  merged: merge?.base ?? null,
                  key: item.key,
                  appRoot: config.apps[run.app]?.path ?? '',
                },
                learnedNow,
              )
            : null;
        const isPrivateOnce = (() => {
          let asked: Promise<boolean> | null = null;
          return () => {
            asked ??= isPrivate(repo);
            return asked;
          };
        })();
        /** Adds the notes to `base`'s entries, leaving out what the checks refuse; the checked tree, or null for none. */
        const placeNotes = async (
          n: NonNullable<typeof notes>,
          base: readonly WorktreeEntry[],
          parentView: ParentView,
          on?: { parentCommit: string; parent: ParentView },
        ): Promise<Exported | null> => {
          const without = new Set<string>();
          // A note the checks refuse is left out and the others are tried again; a refusal that names
          // none of them leaves all out.
          for (;;) {
            const withThem = await withNotes({
              ...n,
              entries: base,
              parent: parentView,
              deny,
              without,
              isPrivate: isPrivateOnce,
              now: deps.clock?.now() ?? new Date(),
            });
            if (!withThem) return null;
            const whole = await check(withThem.entries, on);
            if (!('refused' in whole)) return whole;
            const named = whole.paths.filter((p) => withThem.added.has(p));
            deps.log?.warn('publish.notes_left_out', { runId, check: whole.refused, paths: named.length });
            if (named.length === 0) return null;
            for (const p of named) without.add(p);
          }
        };
        if (notes && !split && exp.changes.length > 0) {
          try {
            exp = (await placeNotes(notes, entries, parent)) ?? exp;
          } catch (err) {
            deps.log?.warn('publish.notes_failed', { runId, error: err instanceof Error ? err.name : 'unknown' });
          }
        }
        // WP5 (3.2): a split run's notes are placed on its context branch, against that branch, and pass every
        // check against its own parent. The code tree gets none. `held`: what the branch will hold after
        // this publish; null when there is no branch (nothing to keep) or the split ended (lost).
        let held: {
          branch: string;
          parent: string;
          expect: string | null;
          tree: string;
          head: string;
          notes: NonNullable<typeof notes> | null;
        } | null = null;
        if (split && writes) {
          const base = await split.contextBase(splitDeps, ids, { mirror, key: item.key, start: run.appCommit });
          if (base.ok) {
            const view = viewOf(repo, base.parent, [run.app]);
            const cParent = await classifyParent(scratch.gitDir, base.parent, deny, reader, view);
            const cNotes = accepted
              ? await notesFor(
                  run,
                  accepted,
                  {
                    gitDir: scratch.gitDir,
                    reader,
                    parentCommit: base.parent,
                    start: run.appCommit,
                    merged: null,
                    key: item.key,
                    appRoot: config.apps[run.app]?.path ?? '',
                  },
                  learnedNow,
                )
              : null;
            const parentTree = await treeOf(scratch.gitDir, base.parent);
            let tree = parentTree;
            if (cNotes && changes) {
              try {
                const cEntries = await split.contextEntries({ mirror, commit: base.parent, deny, view, limits });
                const placed = await placeNotes(cNotes, cEntries, cParent, {
                  parentCommit: base.parent,
                  parent: cParent,
                });
                if (placed) tree = placed.tree;
              } catch (err) {
                deps.log?.warn('publish.notes_failed', { runId, error: err instanceof Error ? err.name : 'unknown' });
              }
            }
            const head =
              tree === parentTree
                ? base.parent
                : await commitTree(
                    scratch.gitDir,
                    tree,
                    base.parent,
                    split.contextCommitMessage({ key: item.key, runId }),
                  );
            // Nothing learned and nothing kept, and no branch yet: no branch (3.3).
            if (!(base.expect === null && head === base.parent)) {
              held = { branch: base.branch, parent: base.parent, expect: base.expect, tree, head, notes: cNotes };
            }
          }
        }
        const noteSet = split ? (held?.notes ?? null) : notes;
        // What the branch holds of the sentences to remember, read from its tree: nothing is claimed. A split
        // run's are read from its context tree.
        const readNotes = async (noteTree: string | null) => {
          let kept = 0;
          const remembers: { path: string; says: string }[] = [];
          const full: { path: string; text: string }[] = [];
          for (const d of noteSet?.decisions ?? []) {
            const id = d.path === null || noteTree === null ? null : await blobAt(scratch.gitDir, noteTree, d.path);
            if (d.path === null || id === null) continue;
            kept += 1;
            const text = (await reader.read(id)).toString('utf8');
            full.push({ path: d.path, text });
            // One a person has rewritten on the branch no longer says this: their text is in the diff.
            if (text === d.content) remembers.push({ path: d.path, says: d.says });
          }
          // What the branch's recent note holds of what was learned, read from its tree, as for the decisions:
          // only the run's own note, never one that stood at that name before the run.
          const ownNote =
            noteSet !== null &&
            noteTree !== null &&
            (await blobAt(scratch.gitDir, run.appCommit, noteSet.recentPath)) === null;
          const learnedId =
            noteSet && ownNote && noteTree !== null ? await blobAt(scratch.gitDir, noteTree, noteSet.recentPath) : null;
          let learned: { path: string; lines: string[] } | null = null;
          if (noteSet && learnedId !== null) {
            const text = (await reader.read(learnedId)).toString('utf8');
            full.unshift({ path: noteSet.recentPath, text });
            learned = { path: noteSet.recentPath, lines: learnedLines(text) };
          }
          // A split run's branch shows every note it holds, also one this publish did not ask for (the
          // stored answers gone after their time, or the brief redacted): the notes pull request still
          // opens with it, so the reviewer reads it here. Its decisions count as kept.
          let heldOnly = 0;
          if (split && noteTree !== null) {
            const shown = new Set(full.map((n) => n.path));
            for (const p of await changedBetween(scratch.gitDir, run.appCommit, noteTree)) {
              if (shown.has(p) || !isReservedNotePath(p, roots)) continue;
              const id = await blobAt(scratch.gitDir, noteTree, p);
              if (id === null) continue;
              full.push({ path: p, text: (await reader.read(id)).toString('utf8') });
              if (!isRecentNotePath(p, roots)) heldOnly += 1;
            }
          }
          return { kept: kept + heldOnly, heldOnly, remembers, learned, full };
        };
        let facts = await readNotes(split ? (held?.tree ?? null) : exp.tree);
        // The app's notes the run changes besides the service's own (an agent may edit `context/`): named
        // in the pull request, so the owner sees them before the merge.
        // Against the newest base merged into the branch (a conflict fix's, or one before it), so what
        // others changed on the protected branch is not named as the run's.
        const since =
          merge?.base ?? (await mergedInto(scratch.gitDir, run.appCommit, parentCommit))[0] ?? run.appCommit;
        const noteChanges = (await changedBetween(scratch.gitDir, since, exp.tree)).filter(
          (p) => isAppNotePath(p, roots) && !isReservedNotePath(p, roots),
        );
        const leftOut = learnedLeftOut(learnedNow);
        // A split run whose notes could not be held (lost, or every one refused) counts its asked decisions as lost.
        const asked = (noteSet ?? notes)?.decisions.length ?? 0;
        const rememberOf = () => {
          const all = asked + facts.heldOnly;
          return all > 0 ? { kept: facts.kept, lost: all - facts.kept } : null;
        };
        const cooldown = await cooldownNote(
          {
            store: deps.store,
            ...(deps.defence ? { defence: deps.defence } : {}),
            ...(deps.defence?.registry ? { registry: deps.defence.registry } : {}),
          },
          run,
        );
        const pr = (commit: string, changed: number) => ({
          branch: run.branch,
          title: prTitle({ key: item.key, title: brief?.title ?? null, mask: deps.mask }),
          body:
            prBody({
              key: item.key,
              runId,
              kind: step.kind,
              brief,
              report: extras.report ?? null,
              changed,
              ...putBack,
              remembers: facts.remembers,
              ...(facts.learned && facts.learned.lines.length > 0 ? { learned: facts.learned } : {}),
              ...(noteChanges.length > 0 ? { noteChanges } : {}),
              ...(leftOut > 0 ? { learnedLeftOut: leftOut } : {}),
              ...(held && facts.full.length > 0 ? { held: { branch: held.branch, notes: facts.full } } : {}),
              mask: deps.mask,
            }) + cooldown,
          commit,
        });
        if (exp.changes.length === 0 && !merge) {
          // A crash (or a forge failure) after the push and before the pull request leaves a
          // pushed head with no pull request: a redone step that adds nothing opens it now,
          // pushing nothing, so the pushed work is not lost (§3.3).
          if (run.headSha !== null && run.prNumber === null) {
            return await openPr(ids, repo, pr(run.headSha, 0), [], extras.signal, rememberOf(), putBack);
          }
          deps.log?.info('publish.unchanged', { runId, stepId });
          return { kind: 'unchanged', ...putBack };
        }

        const changed = exp.changedPaths.length;
        const message = commitMessage({
          key: item.key,
          runId,
          kind: step.kind,
          title: brief?.title ?? null,
          changed,
          mask: deps.mask,
          ...(brief?.undo?.kind === 'take-back' ? { reverts: [brief.undo.commit] } : {}),
        });
        // AU-12: a conflict fix's commit is a merge (the head, then the base): a fast-forward of the head.
        const commit = merge
          ? await commitWithParents(scratch.gitDir, exp.tree, [merge.head, merge.base], message, { fixedDate: false })
          : await commitTree(scratch.gitDir, exp.tree, parentCommit, message);

        // WP5 (3.2): the `context.held` row, then the context branch, then the code. A failed context push
        // never fails the code publish: the notes are left out and the body promises nothing.
        if (split && held) {
          const pushed = await split.holdAndPush(splitDeps, ids, {
            repo,
            gitDir: scratch.gitDir,
            branch: held.branch,
            head: held.head,
            expect: held.expect,
            codeHeadSha: commit,
            beforePush: () => stillRunning(runId, null, extras.signal),
          });
          if (!pushed) {
            held = null;
            facts = await readNotes(null);
          }
        }

        // §7 step 7: push with the expected head; a moved branch fails closed.
        await stillRunning(runId, null, extras.signal);
        try {
          await deps.forge.push(repo, scratch.gitDir, commit, run.branch, run.headSha);
        } catch (err) {
          if (err instanceof ForgeError && (err.code === 'head-moved' || err.code === 'not-fast-forward')) {
            return refuse(ids, 'head-moved', []);
          }
          if (err instanceof ForgeError && err.code === 'refused-branch')
            throw new PublishError('bad-branch', null, err.code);
          throw err;
        }
        // One transaction (lifecycle review L1): never the head recorded without its step's commit.
        await deps.store.recordPushedCommit(runId, stepId, commit);
        return await openPr(ids, repo, pr(commit, changed), exp.changedPaths, extras.signal, rememberOf(), putBack);
      } finally {
        reader.close();
        await scratch.cleanup();
      }
    },
  };
}
