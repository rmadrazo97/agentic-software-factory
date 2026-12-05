// AU-8 (issues 14, 29): the service reads the local skills `factory.yaml` lists, at the same commit
// as the `FACTORY_FILES`, so the spec layers see what `factory validate` sees for them (one rule).
// Only listed skills are read: an unlisted `.factory/skills/` folder (an onboarding draft) is never
// read, so it can neither load nor refuse a version. Plumbing only; the mirror runs no hook.
import { FACTORY_FILES, type Repo } from '@asf/api';
import { type Forge, git } from '@asf/seams';
import { localSkillPaths } from '@asf/spec';

/**
 * Reads `paths` at `commit` from the forge's mirror; a missing file is null. AU-20 review L5: with
 * `maxBytes`, each blob's size is asked first (`git cat-file -s`) and a larger one is null, unread.
 */
export async function readPathsAt(
  forge: Pick<Forge, 'mirror'>,
  repo: Repo,
  commit: string,
  paths: readonly string[],
  opts: { maxBytes?: number } = {},
): Promise<Map<string, Buffer | null>> {
  const { gitDir } = await forge.mirror(repo);
  const files = new Map<string, Buffer | null>();
  for (const path of paths) {
    if (opts.maxBytes !== undefined) {
      const size = await git(['cat-file', '-s', `${commit}:${path}`], { gitDir, check: false });
      const n = size.code === 0 ? Number(size.stdout.trim()) : Number.NaN;
      if (!Number.isSafeInteger(n) || n > opts.maxBytes) {
        files.set(path, null);
        continue;
      }
    }
    const r = await git(['cat-file', 'blob', `${commit}:${path}`], { gitDir, check: false });
    files.set(path, r.code === 0 ? r.stdoutBuffer : null);
  }
  return files;
}

/**
 * `files` (the `FACTORY_FILES` read at `commit`) plus each local skill its `factory.yaml` lists,
 * read at the same commit. With no listed skill, `files` itself (nothing else is read: X-1).
 */
export async function withListedSkills(
  forge: Pick<Forge, 'mirror'>,
  repo: Repo,
  commit: string,
  files: Map<string, Buffer | null>,
): Promise<Map<string, Buffer | null>> {
  const paths = localSkillPaths(files).filter((p) => !files.has(p));
  if (paths.length === 0) return files;
  const skills = await readPathsAt(forge, repo, commit, paths);
  return new Map([...files, ...skills]);
}

/** The `FACTORY_FILES` and the listed local skills at `commit`. */
export async function readFactoryFilesAt(
  forge: Pick<Forge, 'mirror'>,
  repo: Repo,
  commit: string,
): Promise<Map<string, Buffer | null>> {
  const files = await readPathsAt(forge, repo, commit, FACTORY_FILES);
  return withListedSkills(forge, repo, commit, files);
}
