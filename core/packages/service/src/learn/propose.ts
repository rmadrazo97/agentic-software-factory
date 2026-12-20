// AU-17: the curator's weekly lessons proposal (plan-autonomy §3 "It learns"). Reached only from a
// scheduled `core:context-review` run (`context/curator.ts`) whose own plan proposes nothing, while
// `policy.spec.learn: true` is applied and the app has lessons. The run writes `context/lessons.md`
// at the app's root from fixed-field lesson data only (`lessons-md.ts`) and opens it as a pull
// request on `factory/context-review/<les-id>`:
// - a person merges it: `context/**` is a never-auto-merge path (instruction), the pull request
//   belongs to no item, so neither the poller nor the auto-merge switch ever sees it. Context
//   auto-merge (`policy.spec.context.autoMerge: true`) is the one exception: the curator's next
//   scheduled run merges it with no person when every guard holds (`context/merge.ts`);
// - one at a time: none while any curator pull request is open (CUR-2), none while a lessons
//   proposal is open, at most one per `LESSONS_PROPOSAL_EVERY_DAYS` days per app;
// - never re-opened once declined: the ID is keyed by the file's content, and a proposal a person
//   closed is recorded `declined` in `lesson_proposals` (and its branch is left in place, which the
//   curator also reads as declined), so the same content is never proposed again; new lessons make
//   new content and a new ID;
// - within the run's write scope (`writable`: its app's context-review scope, not denied), and the
//   branch must not exist (the push creates it; never reused).
import { LESSONS_PROPOSAL_EVERY_DAYS, type LessonProposal, type Repo, type Run } from '@asf/api';
import { commitFiles, ForgeError } from '@asf/seams';
import { CURATOR_BRANCH_PREFIX } from '../context/branch.js';
import type { ServiceContext } from '../context.js';
import { createScratch } from '../publish/git-objects.js';
import { lessonsPath, lessonsProposalId, renderLessonsFile } from './lessons-md.js';
import { learnOn, lessonsOf } from './record.js';

const DAY_MS = 86_400_000;

export type LessonsDeps = Pick<ServiceContext, 'store' | 'forge' | 'log' | 'clock' | 'factory'>;

export type LessonsOutcome =
  // Context auto-merge: `branch` and `head`, the commit pushed, for the curator run's record.
  | { decision: 'proposed'; pr: number; path: string; branch: string; head: string }
  | { decision: 'held'; reason: 'branch-exists' };

export interface LessonsInput {
  run: Pick<Run, 'app' | 'appCommit'>;
  repo: Repo;
  gitDir: string;
  /** The run's app root (`''`: the repo root). */
  appRoot: string;
  /** The run's write scope (the curator's `writable`). */
  writable: (path: string) => boolean;
  /** The file's text at the run's commit, when the curator read it; null when absent or unread. */
  existing: (path: string) => string | null;
  /** Every branch of the repo, by name. */
  branches: ReadonlySet<string>;
  /** Context auto-merge: the setting is on (the body says the factory may merge it). Absent: off. */
  autoMerge?: boolean;
}

/** Brings the store's open proposals up to date with the forge (merged or closed); never throws. */
async function settle(d: LessonsDeps, repo: Repo, app: string, list: LessonProposal[]): Promise<LessonProposal[]> {
  const port = lessonsOf(d.store);
  if (!port) return list;
  const out: LessonProposal[] = [];
  for (const p of list) {
    if (p.state !== 'open') {
      out.push(p);
      continue;
    }
    try {
      const pr = await d.forge.getPR(repo, p.prNumber);
      if (pr.state === 'open') {
        out.push(p);
        continue;
      }
      const state = pr.state === 'merged' ? 'merged' : 'declined';
      await port.closeProposal({ app, id: p.id, state });
      out.push({ ...p, state });
    } catch {
      out.push(p); // unreadable: still open (fail closed: nothing new is proposed)
    }
  }
  return out;
}

/**
 * One lessons proposal for the run's app, or null when there is nothing to propose (off, no
 * lessons, unchanged, declined, too soon, out of scope). The caller has checked that no curator
 * pull request is open.
 */
export async function proposeLessons(d: LessonsDeps, i: LessonsInput): Promise<LessonsOutcome | null> {
  if (!learnOn(d)) return null;
  const port = lessonsOf(d.store);
  if (!port) return null;
  const app = i.run.app;
  const now = d.clock.now();
  const proposals = await settle(d, i.repo, app, await port.proposals(app));
  if (proposals.some((p) => p.state === 'open')) return null;
  const newest = proposals[0];
  if (newest && now.getTime() - newest.createdAt.getTime() < LESSONS_PROPOSAL_EVERY_DAYS * DAY_MS) return null;
  const content = renderLessonsFile(await port.aggregate(app, now));
  if (content === null) return null;
  const path = lessonsPath(i.appRoot);
  if (!i.writable(path)) return null;
  if (i.existing(path) === content) return null;
  const id = lessonsProposalId(`${i.repo.owner}/${i.repo.name}`, path, content);
  // Declined (or merged, or open) before: the same content is never proposed again.
  if (proposals.some((p) => p.id === id)) return null;
  const branch = `${CURATOR_BRANCH_PREFIX}${id}`;
  if (i.branches.has(branch)) return null;
  const title = `context-review: lessons for ${app}`;
  const scratch = await createScratch(i.gitDir);
  let commit: string;
  try {
    commit = await commitFiles(scratch.gitDir, {
      parent: i.run.appCommit,
      files: { [path]: content },
      message: title,
    });
    try {
      await d.forge.push(i.repo, scratch.gitDir, commit, branch, null);
    } catch (e) {
      if (e instanceof ForgeError && e.code === 'head-moved') return { decision: 'held', reason: 'branch-exists' };
      throw e;
    }
  } finally {
    await scratch.cleanup();
  }
  const pr = await d.forge.openOrUpdatePR(i.repo, { branch, title, body: bodyFor(path, i.autoMerge === true) });
  await port.addProposal({ app, id, prNumber: pr.number, at: now });
  return { decision: 'proposed', pr: pr.number, path, branch, head: commit };
}

function bodyFor(path: string, autoMerge: boolean): string {
  return [
    `The factory's lessons for this app, as \`${path}\`: what reviews taught it, most frequent first.`,
    '',
    'Written by the scheduled context review (`core:context-review`, AU-17) from fixed-field lessons only:',
    "categories, areas, severities, counts and dates from the owner's change requests, declined factory",
    'pull requests, review-agent findings and follow-ups. No review or comment text is in it.',
    '',
    autoMerge
      ? 'With `context.autoMerge` on, the factory merges it once its checks are green and every guard holds; a person may still merge or close it first. Closing it declines this content for good: the same file'
      : 'A person merges it; it never auto-merges. Closing it declines this content for good: the same file',
    'is not proposed again (new lessons make a new proposal, at most once a week).',
  ].join('\n');
}
