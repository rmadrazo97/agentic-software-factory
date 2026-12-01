// Lifecycle review L1 (plan-v0.3 §3.3, invariant 23): a crash between a step's push and the
// store's `head_sha` write leaves the forge one commit ahead of the run. That commit is kept when
// it is plainly the run's own: exactly one parent, the run's recorded head (or `app_commit` when
// nothing was recorded), and the publisher's `Run: <run id>` trailer. Anything else is a branch
// moved by someone else and fails closed, as before. Read from the mirror with plumbing only.
import { type Repo, type Run, ShaSchema, TRAILER_RUN } from '@asf/api';
import { git } from '@asf/seams';
import type { ServiceContext } from '../context.js';

/** The commit object's parents and whether its message carries `Run: <runId>` as a trailer. */
export function parseCommit(raw: string, runId: string): { parents: string[]; namesRun: boolean } {
  const split = raw.indexOf('\n\n');
  const header = split < 0 ? raw : raw.slice(0, split);
  const message = split < 0 ? '' : raw.slice(split + 2);
  const parents = header
    .split('\n')
    .filter((l) => l.startsWith('parent '))
    .map((l) => l.slice('parent '.length).trim());
  // Trailers are the message's last paragraph.
  const paragraphs = message.trimEnd().split(/\n\s*\n/);
  const trailers = (paragraphs[paragraphs.length - 1] ?? '').split('\n').map((l) => l.trim());
  return { parents, namesRun: trailers.includes(`${TRAILER_RUN}: ${runId}`) };
}

/**
 * True when `forgeHead` is one commit of this run's own on top of what the run recorded. False
 * when it is not, or when the mirror cannot say (fail closed).
 */
export async function ownCommitOnTop(
  c: Pick<ServiceContext, 'forge'>,
  repo: Repo,
  run: Pick<Run, 'id' | 'headSha' | 'appCommit'>,
  forgeHead: string,
): Promise<boolean> {
  if (!ShaSchema.safeParse(forgeHead).success) return false;
  try {
    const { gitDir } = await c.forge.mirror(repo);
    const r = await git(['cat-file', 'commit', forgeHead], { gitDir, check: false });
    if (r.code !== 0) return false;
    const { parents, namesRun } = parseCommit(r.stdout, run.id);
    return namesRun && parents.length === 1 && parents[0] === (run.headSha ?? run.appCommit);
  } catch {
    return false;
  }
}
