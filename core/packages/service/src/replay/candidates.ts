// The replay set's inputs (plan-v0.8 3.6; agents "Scoring: replay" Set): the store's merged items
// of the window turned into the planner's `ReplayCandidate`s. The service decides which merged
// files are tests (a fixed rule, ours) and reads each brief's stored body again, so a brief whose
// body is gone or changed since accept is left out by the planner (`inputs-expired`,
// `brief-changed`). Nothing here comes from a run or a model.
import { type Brief, BriefInputSchema, briefSha256 } from '@asf/api';
import { REPLAY_WINDOW_DAYS, type ReplayCandidate } from '@asf/release';
import type { ReplayAppFacts, ReplayCandidateRow, ReplayStore, ServiceExclusion } from './types.js';

const DAY_MS = 86_400_000;

/** At most this many merged rows are read for one set (ours: 33 items are the most a set holds). */
export const REPLAY_CANDIDATE_ROWS = 500;

/** Folder names that hold tests (any segment but the file name). */
const TEST_DIRS = new Set(['test', 'tests', '__tests__', 'spec', 'specs', 'e2e']);

/** File names that are tests wherever they live (common runners: Jest, Vitest, Go, pytest, JUnit, xUnit, RSpec). */
const TEST_FILE_RES: readonly RegExp[] = [
  /\.(test|spec)\.[A-Za-z0-9]+$/,
  /_test\.(go|py|rb|exs?|dart|c|cc|cpp|rs)$/,
  /^test_[^/]*\.py$/,
  /_spec\.rb$/,
  /(Test|Tests|IT)\.(java|kt|kts|scala|cs|groovy)$/,
];

/** A fixed rule: is `path` a test file of the merged change (held out from the candidate)? */
export function isTestPath(path: string): boolean {
  const segs = path.split('/');
  const name = segs[segs.length - 1] ?? '';
  if (name === '') return false;
  if (segs.slice(0, -1).some((s) => TEST_DIRS.has(s))) return true;
  return TEST_FILE_RES.some((re) => re.test(name));
}

/** `core:implementer` → `implementer`; anything else is passed through for the planner to refuse. */
function agentName(agent: string): 'implementer' | 'sre' {
  const short = agent.startsWith('core:') ? agent.slice('core:'.length) : agent;
  return short as 'implementer' | 'sre';
}

/** A build brief's body: what a replay run's `BuildInput.brief` is made of. Null for any other body. */
export function buildBrief(
  b: Pick<Brief, 'body' | 'redactedAt'>,
): { title: string; intent: string; acceptance: string[] } | null {
  if (b.redactedAt) return null;
  const body = b.body as unknown as { title?: unknown; intent?: unknown; acceptance?: unknown };
  const parsed = BriefInputSchema.safeParse({ title: body.title, intent: body.intent, acceptance: body.acceptance });
  return parsed.success ? parsed.data : null;
}

export interface CandidateRead {
  readonly candidates: ReplayCandidate[];
  /** Left out before planning: no baseline test command for the app, or a brief that is no build brief. */
  readonly excluded: ServiceExclusion[];
}

/**
 * The merged items of the last `REPLAY_WINDOW_DAYS`, as the planner reads them. The brief is read
 * now: `storedSha256` is the hash of the body as stored (null once redacted or gone), so the planner
 * can refuse a changed or expired one.
 */
/**
 * The paths a merged change touched, read from the app's mirror (request V8-1 §3: the store keeps no
 * list). Read-only; a failure reads as none, so the item is left out (`no-merged-tests`, fail closed).
 */
export type MergedFilesReader = (repo: ReplayAppFacts['repo'], mergeCommit: string) => Promise<string[]>;

export async function readCandidates(
  store: Pick<ReplayStore, 'replayCandidates' | 'getBrief'>,
  apps: Readonly<Record<string, ReplayAppFacts>>,
  now: Date,
  mergedFiles?: MergedFilesReader,
): Promise<CandidateRead> {
  const rows = await store.replayCandidates({
    since: new Date(now.getTime() - REPLAY_WINDOW_DAYS * DAY_MS),
    limit: REPLAY_CANDIDATE_ROWS,
  });
  const candidates: ReplayCandidate[] = [];
  const excluded: ServiceExclusion[] = [];
  for (const row of rows) {
    const app = Object.hasOwn(apps, row.app) ? apps[row.app] : undefined;
    if (!app?.testCommand) {
      excluded.push({ key: row.key, reason: 'no-test-command' });
      continue;
    }
    const brief = row.briefId ? await store.getBrief(row.briefId) : null;
    if (brief && !brief.redactedAt && buildBrief(brief) === null) {
      excluded.push({ key: row.key, reason: 'no-build-brief' });
      continue;
    }
    const files =
      row.mergedFiles.length > 0 || !mergedFiles || !row.mergeCommit
        ? row.mergedFiles
        : await mergedFiles(app.repo, row.mergeCommit).catch(() => []);
    candidates.push(candidateOf({ ...row, mergedFiles: files }, brief));
  }
  return { candidates, excluded };
}

export function candidateOf(row: ReplayCandidateRow, brief: Brief | null): ReplayCandidate {
  return {
    key: row.key,
    app: row.app,
    agent: agentName(row.agent),
    mergedAt: row.mergedAt,
    private: row.private,
    cancelled: row.cancelled,
    brief: brief
      ? {
          id: brief.id,
          status: brief.status,
          acceptedSha256: brief.sha256,
          storedSha256: brief.redactedAt ? null : briefSha256(brief.body),
          expiresAt: brief.expiresAt,
        }
      : null,
    appCommit: row.appCommit,
    mergeCommit: row.mergeCommit,
    mergedTestFiles: row.mergedFiles.filter(isTestPath),
  };
}
