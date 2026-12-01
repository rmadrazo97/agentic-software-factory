// `.factory/value/` on the control repo (plan-v0.8 3.4, value §1, §4): the paths, and reads of what
// is merged. The files sit on an always-human path: the service opens pull requests with them
// (`value-prs.ts`) and never merges one; no run writes, computes or merges any of it (inv-76).
//
// One folder per factory *(ours)*: api's `VALUE_NOTE_PATH_RE` names no app, and the first pilots
// are one app each (plan call 5). With more than one app the service opens no value pull request
// and says so (request V8-6 §2 asks for a per-app path).
import type { EffectiveConfig, Repo } from '@asf/api';
import { type Revision, type SeriesRow, SeriesCsvError, seriesFromCsv } from '@asf/heartbeat';
import { type Forge, git } from '@asf/seams';

export const VALUE_DIR = '.factory/value';
export const CRITERIA_PATH = `${VALUE_DIR}/criteria.md`;
export const BASELINE_PATH = `${VALUE_DIR}/baseline.csv`;

/** The app the value files are for: the factory's only app, else null (see the header). */
export function valueApp(config: EffectiveConfig): { app: string; repo: Repo } | null {
  const apps = Object.entries(config.apps);
  if (apps.length !== 1) return null;
  const [app, a] = apps[0] as [string, { repo: Repo }];
  return { app, repo: a.repo };
}

/** The committed baseline at the control repo's protected head, parsed; null when absent or not the script's series. */
export async function committedBaseline(
  forge: Pick<Forge, 'readProtected'>,
  control: Repo,
): Promise<{ rows: SeriesRow[]; present: true } | { rows: null; present: boolean }> {
  const { files } = await forge.readProtected(control, [BASELINE_PATH]);
  const buf = files.get(BASELINE_PATH) ?? null;
  if (buf === null) return { rows: null, present: false };
  try {
    return { rows: seriesFromCsv(buf.toString('utf8')), present: true };
  } catch (e) {
    if (e instanceof SeriesCsvError) return { rows: null, present: true };
    throw e;
  }
}

/**
 * Every version of `path` on the default branch's first-parent history, oldest first: the merge
 * time and the text. The author is the merge commit, never a person (value §1 prints "date and
 * author"; the forge history alone cannot name the person who merged without a login lookup).
 */
export async function fileHistory(
  forge: Pick<Forge, 'mirror' | 'defaultBranch'>,
  repo: Repo,
  path: string,
): Promise<Revision[]> {
  const { gitDir } = await forge.mirror(repo);
  const { sha: head } = await forge.defaultBranch(repo);
  const log = await git(['log', '--first-parent', '--format=%H %ct', head, '--', path], { gitDir });
  const out: Revision[] = [];
  for (const line of log.stdout.split('\n')) {
    const m = /^([0-9a-f]{40}|[0-9a-f]{64}) ([0-9]{1,12})$/.exec(line.trim());
    if (!m) continue;
    const sha = m[1] as string;
    const blob = await git(['cat-file', 'blob', `${sha}:${path}`], { gitDir, check: false });
    if (blob.code !== 0) continue; // deleted in this commit: no version to pin
    out.push({
      mergedAt: new Date(Number(m[2]) * 1000).toISOString(),
      author: `commit ${sha.slice(0, 7)}`,
      text: blob.stdout,
    });
  }
  return out.reverse();
}
