// AU-17 (docs/poc/plan-autonomy.md §3 "It learns", §4.5): recording fixed-field lessons per app.
// Off unless the applied policy says `learn: true`: then every recorder returns before touching the
// store (X-1). Sources:
//   (a) the owner's change-request reviews and factory pull requests closed unmerged (the review
//       poller, `review/poller.ts`);
//   (b) review-agent findings: `recordReviewFindings(d, run, findings)`, for AU-4's `review` step;
//   (c) owner comments made follow-up items (`items/follow-up.ts`, AU-2).
// What is kept: the source, a category from a fixed list, a coarse area from the paths alone (a path
// class or a plain top folder name: `lessonArea`), a severity, the item's route and key, a count, a
// date. Never a review body, a comment, a finding's message, a title or a file's text: a lesson
// cannot carry them, so they cannot reach `context/lessons.md` or a step through it. A private item
// (an agent raise kept private) leaves no lesson. Recording never throws: a store fault is a warning
// with codes only, and the run goes on exactly as without AU-17.
import {
  dominantArea,
  findingCategoryOf,
  type LessonInput,
  type LessonStore,
  lessonArea,
  lessonItemKey,
  lessonRoute,
  lessonSeverity,
  type Run,
  type Store,
  type WorkItem,
} from '@asf/api';
import type { Pr, Review } from '@asf/seams';
import type { ServiceContext } from '../context.js';

export type LearnDeps = Pick<ServiceContext, 'store' | 'factory' | 'clock' | 'log'>;

/** The AU-17 store port of a store that has one (`PgStore.lessons`); null otherwise. */
export function lessonsOf(store: Store): LessonStore | null {
  return (store as Store & { lessons?: LessonStore }).lessons ?? null;
}

/** On only while the applied policy says `learn: true`. */
export function learnOn(d: Pick<ServiceContext, 'factory'>): boolean {
  return d.factory.current()?.policy.learn === true;
}

/** The port when AU-17 is on and the store has one; null otherwise (nothing is recorded). */
function portOf(d: LearnDeps): LessonStore | null {
  if (!learnOn(d)) return null;
  return lessonsOf(d.store);
}

function appRootOf(d: Pick<ServiceContext, 'factory'>, app: string): string {
  return d.factory.current()?.apps[app]?.path ?? '';
}

/** A private item (an agent raise kept private) leaves no lesson. */
function isPrivate(item: WorkItem | null): boolean {
  return item?.raise?.private === true;
}

async function put(d: LearnDeps, port: LessonStore, i: LessonInput): Promise<boolean> {
  try {
    return await port.record(i);
  } catch (e) {
    d.log.warn('learn.record_failed', { app: i.app, source: i.source, error: e instanceof Error ? e.name : 'unknown' });
    return false;
  }
}

/**
 * (a) The owner's change-request reviews of a factory pull request, one lesson per review. Only
 * reviews by the owner's forge ID count (the reviews that act, `review/rules.ts`); the review's
 * body is never read. The area is the pull request's most changed area.
 */
export async function recordChangeRequests(
  d: LearnDeps,
  i: { run: Run; item: WorkItem; pr: Pr; reviews: readonly Review[]; ownerId: number },
): Promise<number> {
  const port = portOf(d);
  if (!port || isPrivate(i.item)) return 0;
  let n = 0;
  for (const r of i.reviews) {
    if (r.state !== 'changes_requested' || r.authorId !== i.ownerId || !Number.isSafeInteger(r.id) || r.id <= 0)
      continue;
    const made = await put(d, port, {
      app: i.run.app,
      source: 'change-request',
      category: 'change-request',
      area: dominantArea(i.pr.files, appRootOf(d, i.run.app)),
      severity: null,
      route: lessonRoute(i.item.route),
      itemKey: lessonItemKey(i.item.key),
      count: 1,
      dedupe: `review:${r.id}`,
      at: d.clock.now(),
    });
    if (made) n += 1;
  }
  return n;
}

/** (a) A factory pull request closed without merging: one lesson per run and pull request. */
export async function recordDeclined(d: LearnDeps, i: { run: Run; item: WorkItem; pr: Pr }): Promise<boolean> {
  const port = portOf(d);
  if (!port || isPrivate(i.item) || i.pr.state !== 'closed') return false;
  return put(d, port, {
    app: i.run.app,
    source: 'declined',
    category: 'declined-pr',
    area: dominantArea(i.pr.files, appRootOf(d, i.run.app)),
    severity: null,
    route: lessonRoute(i.item.route),
    itemKey: lessonItemKey(i.item.key),
    count: 1,
    dedupe: `closed:${i.run.id}:${i.pr.number}`.toLowerCase(),
    at: d.clock.now(),
  });
}

/**
 * A review-agent finding as AU-4's `review` step yields it. Only these four fields are read, and
 * only as codes: `file` becomes a coarse area (`lessonArea`), `category` one of the fixed finding
 * categories (AU fixes C-M3: absent or unknown, derived from the file's path class:
 * `findingCategoryOf`), `severity` one of `high|medium|low|info` (else none); `line` is not
 * kept. Any other field (a message, a suggestion) is ignored.
 */
export interface ReviewFindingLike {
  readonly severity?: unknown;
  readonly file?: unknown;
  readonly line?: unknown;
  readonly category?: unknown;
}

/**
 * (b) For AU-4 (agent C): records a review step's findings on `run` (call it once per review step,
 * after the verdict is checked). Findings are grouped by category, area and severity; one lesson
 * per group and head, so a retried step records nothing twice. Off (no `learn: true`): nothing.
 * Returns the number of lessons written. Never throws.
 *
 * AU fixes S-L7: `changed` is the pull request's changed paths (the forge's list): a finding's top
 * folder is kept as its area only when a changed path has it (else `other`). Absent: none is kept.
 */
export async function recordReviewFindings(
  d: LearnDeps,
  run: Pick<Run, 'id' | 'app' | 'workItemId' | 'headSha'>,
  findings: readonly ReviewFindingLike[],
  changed: readonly string[] = [],
): Promise<number> {
  const port = portOf(d);
  if (!port || !Array.isArray(findings) || findings.length === 0) return 0;
  let item: WorkItem | null = null;
  if (run.workItemId !== null) {
    try {
      item = await d.store.getWorkItem(run.workItemId);
    } catch {
      return 0;
    }
    if (isPrivate(item)) return 0;
  }
  const root = appRootOf(d, run.app);
  const groups = new Map<string, Omit<LessonInput, 'dedupe' | 'at' | 'app' | 'itemKey' | 'route'>>();
  for (const f of findings.slice(0, 1000)) {
    const category = findingCategoryOf(f ?? {});
    const area = lessonArea(f?.file, root, Array.isArray(changed) ? changed : []);
    const severity = lessonSeverity(f?.severity);
    const k = `${category}:${area}:${severity ?? 'none'}`;
    const g = groups.get(k);
    if (g) g.count = Math.min(1000, g.count + 1);
    else groups.set(k, { source: 'review-finding', category, area, severity, count: 1 });
  }
  const head = /^[0-9a-f]{40}$/.test(run.headSha ?? '') ? (run.headSha as string).slice(0, 12) : 'nohead';
  let n = 0;
  for (const [k, g] of [...groups.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const made = await put(d, port, {
      ...g,
      app: run.app,
      route: lessonRoute(item?.route),
      itemKey: lessonItemKey(item?.key),
      dedupe: `finding:${run.id}:${head}:${k}`.toLowerCase(),
      at: d.clock.now(),
    });
    if (made) n += 1;
  }
  return n;
}

/**
 * (c) An owner comment (or review hand-over) made a follow-up item of `parent`: one lesson per
 * comment. The comment's text is the follow-up's request (through triage); none of it is kept here.
 */
export async function recordFollowUp(
  d: LearnDeps,
  i: { parent: WorkItem; source: string; sourceId: number },
): Promise<boolean> {
  const port = portOf(d);
  if (!port || isPrivate(i.parent) || !Number.isSafeInteger(i.sourceId) || i.sourceId <= 0) return false;
  if (!/^[a-z]{1,16}$/.test(i.source)) return false;
  return put(d, port, {
    app: i.parent.app,
    source: 'follow-up',
    category: 'follow-up',
    area: 'any',
    severity: null,
    route: lessonRoute(i.parent.route),
    itemKey: lessonItemKey(i.parent.key),
    count: 1,
    dedupe: `follow-up:${i.source}:${i.sourceId}`,
    at: d.clock.now(),
  });
}
