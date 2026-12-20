// Context auto-merge (owner's request 2026-12-19): with `policy.spec.context.autoMerge: true`, the
// curator's own context pull requests (`core:context-review`'s proposals on
// `factory/context-review/cur-*` and its AU-17 lessons proposal on `factory/context-review/les-*`)
// are merged by the service with no person, on facts read again right now. Every one must hold:
//   - the setting is on in the applied Policy (absent or false: nothing here runs, nothing merges);
//   - the head is the one the curator published: a curator run of an app on this repo recorded this
//     branch and this head when it pushed (only while the setting was on); a lessons head must also
//     hash to its branch's content-keyed ID;
//   - every changed path is context (`contextRefusal`: `AGENTS.md` or `context/**` Markdown, the
//     repo's context-review scope, minus `dataBoundaries.deny`, never a dot folder), and none is an
//     always-human path (`.factory/**`, `.github/**`, `CODEOWNERS`), checked by name again on its own;
//   - the size caps the curator enforces, counted from git and never looser: one file; at most
//     `CURATOR_MAX_CHANGED_LINES` lines added plus deleted (the curator counts a replaced line once,
//     git twice, so a proposal replacing more than 10 lines waits for a person); a lessons file is
//     the app's `context/lessons.md`, at most `LESSONS_MAX_LINES` lines;
//   - the repo's CI on the head is all finished and green (no CI at all is never green);
//   - decision 75, as for every merge with no person: the app's repo is marked
//     `apps.<name>.reviews: optional` in the applied Policy, its default branch's rules want no
//     approval and keep §11's guards for such a repo (a pull request, required checks, no force-push
//     or deletion), and the App cannot bypass them. A repo that still requires reviews refuses
//     `reviews-required` (GitHub would refuse the App's merge anyway): a person merges there;
//   - the forge says it is mergeable, the head did not move, and neither the factory nor the app is
//     paused or killed (read again right before the merge).
// Any fact that cannot be read refuses (fail closed); a refusal is logged by codes only, and the pull
// request waits for a person as before. The merge itself is `review/merge.ts`'s `mergeContextPr`,
// the service's one forge merge call, with a `merge.auto` row of mode `context`.
//
// Reached only from a scheduled curator run (`curator.ts`), so a default start never loads it
// (inv-X-2), and it adds no loop module (X-1). The cost: a context pull request merges at the
// curator's next scheduled run after its checks go green, not at once.
import {
  ALWAYS_HUMAN_PATHS,
  CURATOR_AGENT,
  CURATOR_MAX_CHANGED_LINES,
  contextRefusal,
  type EffectiveConfig,
  LESSONS_MAX_LINES,
  matchAny,
  type Repo,
  type Run,
  takeoverFoldedPaths,
} from '@asf/api';
import { git, type Pr } from '@asf/seams';
import type { ServiceContext } from '../context.js';
import { reviewsOptional } from '../gates/auto-merge.js';
import { relaxedRulesHold, reviewsRequiredBy } from '../gates/ci-check.js';
import { lessonsPath, lessonsProposalId } from '../learn/lessons-md.js';
import { appRootsOf, contextReviewScopeOf, denyFor } from '../mounts.js';
import { stillClear } from '../review/auto-merge.js';
import { type ContextMergeOutcome, checksAllowMerge, mergeContextPr } from '../review/merge.js';
import { ciChecks } from '../review/rules.js';
import { CURATOR_BRANCH_PREFIX, isCuratorBranch } from './branch.js';

export type ContextMergeDeps = Pick<ServiceContext, 'store' | 'forge' | 'log' | 'clock' | 'factory' | 'control'>;

/** Why a curator pull request was not merged with no person (codes only; logged, never stored). */
export const CONTEXT_MERGE_REFUSALS = [
  'off',
  'not-curator',
  'not-published',
  // Review hardening: the pull request must target the repo's default branch, from this repo.
  'not-default-base',
  'fork',
  'not-context',
  'always-human',
  'over-cap',
  'reviews-required',
  'branch-rules',
  'checks-not-green',
  'not-mergeable',
  'head-moved',
  'killed',
  'data-unavailable',
] as const;
export type ContextMergeRefusal = (typeof CONTEXT_MERGE_REFUSALS)[number];

export type ContextMergeResult =
  | { merged: true; pr: number; mergeOutcome: 'merged' }
  | { merged: false; pr: number; refusals: ContextMergeRefusal[] }
  | { merged: false; pr: number; waiting: true };

/** The setting, as the applied Policy holds it. Absent or anything but `true`: off. */
export function contextAutoMergeOn(config: Pick<EffectiveConfig, 'policy'> | null | undefined): boolean {
  return config?.policy?.context?.autoMerge === true;
}

/** One changed path of a diff: its name and the lines added and deleted (null: binary). */
export interface DiffStat {
  path: string;
  added: number | null;
  deleted: number | null;
}

/** `git diff --numstat` between the merge base and the head, NUL-separated (no renames). */
async function diffStats(gitDir: string, baseSha: string, headSha: string): Promise<DiffStat[]> {
  const base = (await git(['merge-base', baseSha, headSha], { gitDir })).stdout.trim();
  const out = (await git(['diff', '--numstat', '-z', '--no-renames', base, headSha, '--'], { gitDir })).stdout;
  const stats: DiffStat[] = [];
  for (const rec of out.split('\0')) {
    if (rec === '') continue;
    const m = /^(-|\d+)\t(-|\d+)\t(.+)$/s.exec(rec);
    if (!m) throw new Error('numstat: unreadable record');
    stats.push({
      path: m[3] as string,
      added: m[1] === '-' ? null : Number(m[1]),
      deleted: m[2] === '-' ? null : Number(m[2]),
    });
  }
  return stats;
}

/** An always-human path (`.factory/**`, `.github/**`, `CODEOWNERS`), by name or a case or Unicode variant of it. */
export function isAlwaysHuman(path: string): boolean {
  if (matchAny(ALWAYS_HUMAN_PATHS, path)) return true;
  const folded = takeoverFoldedPaths(path);
  if (!folded) return true;
  const lowered = ALWAYS_HUMAN_PATHS.map((p) => p.toLowerCase());
  return folded.some((f) => matchAny(lowered, f));
}

export interface PathFacts {
  /** The changed paths with their line counts, as git read them between the merge base and the head. */
  stats: readonly DiffStat[];
  /** `dataBoundaries.deny` for the repo. */
  deny: readonly string[];
  /** The repo's context-review globs (MAP's app roots' `context/**`). */
  scope: readonly string[];
  /** For a lessons proposal: the paths of `context/lessons.md` at each app root of the repo. */
  lessonsPaths: readonly string[] | null;
  /** For a lessons proposal: the file's line count at the head (null: not read). */
  lessonsLines: number | null;
}

/** The path and size rules alone (pure): every reason that applies, in `CONTEXT_MERGE_REFUSALS` order. */
export function pathRefusals(f: PathFacts): ContextMergeRefusal[] {
  const r = new Set<ContextMergeRefusal>();
  if (f.stats.length === 0) r.add('data-unavailable');
  for (const s of f.stats) {
    if (contextRefusal(s.path, f.deny, f.scope) !== null) r.add('not-context');
    if (isAlwaysHuman(s.path)) r.add('always-human');
  }
  // The curator writes one file; a binary change or a count it cannot read is over the cap.
  if (f.stats.length > 1) r.add('over-cap');
  for (const s of f.stats) {
    if (s.added === null || s.deleted === null) {
      r.add('over-cap');
      continue;
    }
    if (f.lessonsPaths === null) {
      if (s.added + s.deleted > CURATOR_MAX_CHANGED_LINES) r.add('over-cap');
    } else {
      if (!f.lessonsPaths.includes(s.path)) r.add('not-context');
      if (f.lessonsLines === null || f.lessonsLines > LESSONS_MAX_LINES || s.added > LESSONS_MAX_LINES)
        r.add('over-cap');
    }
  }
  return CONTEXT_MERGE_REFUSALS.filter((c) => r.has(c));
}

/**
 * The curator run that published this branch and head: a done (or still running) curator run of an
 * app on this repo whose recorded branch and head are the pull request's. Null: none (a branch the
 * curator pushed before the setting was on, a head someone else pushed, or runs too old to list).
 */
export async function publishedBy(
  ctx: Pick<ServiceContext, 'store'>,
  config: Pick<EffectiveConfig, 'apps'>,
  repo: Repo,
  pr: Pick<Pr, 'headRef' | 'headSha' | 'number'>,
): Promise<Run | null> {
  const same = (a: Repo) =>
    a.owner.toLowerCase() === repo.owner.toLowerCase() && a.name.toLowerCase() === repo.name.toLowerCase();
  const apps = Object.entries(config.apps)
    .filter(([, a]) => same(a.repo))
    .map(([name]) => name);
  for (const app of apps) {
    // Only a run that ended `done`: a crashed or requeued one is not trusted until it finishes.
    const runs = await ctx.store.listRuns({ app, states: ['done'], limit: 1000 });
    const hit = runs.find(
      (r) =>
        r.agent === CURATOR_AGENT &&
        r.trigger === 'schedule' &&
        r.branch === pr.headRef &&
        r.headSha === pr.headSha &&
        r.prNumber === pr.number,
    );
    if (hit) return hit;
  }
  return null;
}

/** The text of `path` at `commit` (null: absent). */
async function fileAt(gitDir: string, commit: string, path: string): Promise<string | null> {
  const r = await git(['cat-file', 'blob', `${commit}:${path}`], { gitDir, check: false });
  return r.code === 0 ? r.stdout : null;
}

/** The published commit's own subject line (the curator's title), never the pull request's current title. */
async function commitTitle(gitDir: string, commit: string): Promise<string> {
  return (await git(['log', '-1', '--format=%s', commit, '--'], { gitDir })).stdout.trim();
}

/** A lessons proposal's branch (`factory/context-review/les-*`). */
function isLessonsBranch(ref: string): boolean {
  return ref.startsWith(`${CURATOR_BRANCH_PREFIX}les-`);
}

/**
 * One attempt to merge one open curator pull request with no person. Never throws for a fact it
 * cannot read (that is `data-unavailable`); a refusal is logged once here, by codes only.
 */
export async function tryContextMerge(ctx: ContextMergeDeps, repo: Repo, listed: Pr): Promise<ContextMergeResult> {
  const refuse = (refusals: ContextMergeRefusal[]): ContextMergeResult => {
    ctx.log.info('context.merge_refused', { pr: listed.number, refusals: refusals.join(',') });
    return { merged: false, pr: listed.number, refusals };
  };
  const config = ctx.factory.current();
  if (!contextAutoMergeOn(config) || !config) return refuse(['off']);
  if (!isCuratorBranch(listed.headRef)) return refuse(['not-curator']);
  try {
    // The pull request now (the listed one may be stale): its head is what every fact is read on.
    const pr = await ctx.forge.getPR(repo, listed.number);
    if (pr.state !== 'open' || pr.headRef !== listed.headRef) return refuse(['head-moved']);
    // Review hardening: bound to this repo's default branch, from a branch of this repo (no fork).
    const full = `${repo.owner}/${repo.name}`.toLowerCase();
    if (pr.headRepo?.toLowerCase() !== full) return refuse(['fork']);
    if (pr.baseRef !== (await ctx.forge.defaultBranch(repo)).name) return refuse(['not-default-base']);
    const run = await publishedBy(ctx, config, repo, pr);
    if (run === null) return refuse(['not-published']);
    const { gitDir } = await ctx.forge.mirror(repo);
    const stats = await diffStats(gitDir, pr.baseSha, pr.headSha);
    const lessons = isLessonsBranch(pr.headRef);
    let lessonsPaths: string[] | null = null;
    let lessonsLines: number | null = null;
    if (lessons) {
      const roots = appRootsOf(config, repo);
      lessonsPaths = (roots.length > 0 ? roots : ['']).map((r) => lessonsPath(r));
      const only = stats.length === 1 ? stats[0] : undefined;
      const text = only ? await fileAt(gitDir, pr.headSha, only.path) : null;
      if (only && text !== null) {
        // The head's content is the one the curator published: its ID is keyed by it.
        const id = lessonsProposalId(`${repo.owner}/${repo.name}`, only.path, text);
        if (`${CURATOR_BRANCH_PREFIX}${id}` !== pr.headRef) return refuse(['not-published']);
        lessonsLines = text.endsWith('\n') ? text.split('\n').length - 1 : text.split('\n').length;
      }
    }
    const refusals = pathRefusals({
      stats,
      deny: denyFor(config, repo),
      scope: contextReviewScopeOf(config, repo),
      lessonsPaths,
      lessonsLines,
    });
    // Decision 75: only a review-optional repo merges with no person, under §11's rules for one.
    if (!reviewsOptional([config], run.app)) refusals.push('reviews-required');
    const rules = await ctx.forge.branchRules(repo, (await ctx.forge.defaultBranch(repo)).name);
    if (rules.appCanBypass !== false) refusals.push('branch-rules');
    if (rules.approvals > 0 || reviewsRequiredBy(rules)) refusals.push('reviews-required');
    else if (!relaxedRulesHold(rules)) refusals.push('branch-rules');
    const checks = await ctx.forge.checks(repo, pr.headSha);
    if (!checksAllowMerge(ciChecks(checks))) refusals.push('checks-not-green');
    if (pr.mergeable === false) refusals.push('not-mergeable');
    if (refusals.length > 0) return refuse(CONTEXT_MERGE_REFUSALS.filter((c) => refusals.includes(c)));
    if (pr.mergeable === null) return { merged: false, pr: pr.number, waiting: true }; // GitHub is computing it
    // Last: the head again, so a push during the reads above is seen.
    const now = await ctx.forge.getPR(repo, pr.number);
    if (now.state !== 'open' || now.headSha !== pr.headSha) return refuse(['head-moved']);
    const out: ContextMergeOutcome = await mergeContextPr(
      ctx,
      { run, repo, pr: { number: pr.number, headSha: pr.headSha }, title: await commitTitle(gitDir, pr.headSha) },
      () => stillClear(ctx, run.app),
    );
    if (out === 'merged') {
      ctx.log.info('context.merged', { pr: pr.number, runId: run.id });
      return { merged: true, pr: pr.number, mergeOutcome: 'merged' };
    }
    return refuse([out === 'head-mismatch' ? 'head-moved' : out]);
  } catch {
    return refuse(['data-unavailable']);
  }
}
