// Autonomy review fixes (C-L3): the conflict fix (AU-12) prepares its merge with
// `git merge-tree --write-tree` (`merge.ts`), which git has had since 2.38. On an older git every
// conflicting pull request is handed to a person (`conflict.needs_you`, `unreadable`) with no hint
// why. The service reads the host's git version at start-up and names it when it is too old
// (`startup.git_too_old`, rule `git-merge-tree`); `scripts/poc.sh status` and the doctor check it too.
import { git } from '@asf/seams';

/** The oldest git the conflict fix runs on (`merge-tree --write-tree`). */
export const MERGE_TREE_GIT = [2, 38] as const;
export const MERGE_TREE_GIT_TEXT = '2.38';

/** `git version 2.39.5 (Apple Git-154)` → [2, 39, 5]; null when it reads as no version. */
export function parseGitVersion(out: string): [number, number, number] | null {
  const m = /\bgit version (\d+)\.(\d+)(?:\.(\d+))?/.exec(out);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
}

/** Whether `v` has `merge-tree --write-tree` (2.38 or later). */
export function hasMergeTreeWrite(v: readonly [number, number, number]): boolean {
  const [major, minor] = v;
  return major > MERGE_TREE_GIT[0] || (major === MERGE_TREE_GIT[0] && minor >= MERGE_TREE_GIT[1]);
}

export type GitVersionCheck =
  | { ok: true; version: string }
  | { ok: false; version: string | null; rule: 'git-merge-tree'; message: string };

/** The host git's version against the conflict fix's need. An unreadable version is not ok. */
export async function checkGitVersion(
  read: () => Promise<string> = async () => (await git(['--version'])).stdout,
): Promise<GitVersionCheck> {
  let out: string;
  try {
    out = await read();
  } catch {
    out = '';
  }
  const v = parseGitVersion(out);
  const version = v ? v.join('.') : null;
  if (v && hasMergeTreeWrite(v)) return { ok: true, version: version as string };
  return {
    ok: false,
    version,
    rule: 'git-merge-tree',
    message: `git ${MERGE_TREE_GIT_TEXT} or later is needed by the conflict fix (merge-tree --write-tree); found ${version ?? 'none'}: every conflicting pull request goes to a person until git is upgraded`,
  };
}
