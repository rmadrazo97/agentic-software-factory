// plan-ofs WP7c (§7.6): the onboarding control-PR path, generalised: files committed on the protected
// head in a scratch repo that borrows the mirror's objects, pushed to a `factory/**` branch (never
// forced), then one pull request opened or updated. The service never merges it: `.factory/**` and
// `.github/**` are ALWAYS_HUMAN, and this path calls no merge, approve or review.
// Its callers: `settingsPropose` (`settings/propose.ts`), onboarding on an OFS tree
// (`onboard/control-ofs.ts`), and WP7a's stop and resume pull requests (§7.4). The legacy
// onboarding publisher (`onboard/control.ts`) keeps its own copy, unchanged.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Repo } from '@asf/api';
import { commitFiles, type Forge, ForgeError, git, type Pr } from '@asf/seams';

export interface ControlPrDeps {
  forge: Pick<Forge, 'mirror' | 'listBranches' | 'push' | 'openOrUpdatePR'>;
  /** Where scratch repos are made (default: the OS temp folder). */
  scratchRoot?: string;
}

export interface ControlPrInput {
  repo: Repo;
  /** The protected head the files were read at (the commit's parent). */
  parent: string;
  /** Full repo paths (`.factory/...`) and their new text. */
  files: Readonly<Record<string, string>>;
  message: string;
  /** Inside `factory/**` (the forge refuses any other branch). */
  branch: string;
  title: string;
  body: string;
  /** Called before the push and before the pull request (a run that ended refuses there). */
  check?: () => Promise<void>;
}

/** The branch exists with another tree: nothing is forced, nothing opened. */
export class ControlPrBranchMoved extends Error {
  override readonly name = 'ControlPrBranchMoved';
}

/**
 * Commits `files` on `parent`, pushes the commit to `branch` (a requeued call with the same files
 * reuses the branch), and opens or updates the pull request. Throws `ControlPrBranchMoved` when the
 * branch holds another tree or moved under the push.
 */
export async function openControlPr(deps: ControlPrDeps, i: ControlPrInput): Promise<{ pr: Pr }> {
  const { gitDir: mirror } = await deps.forge.mirror(i.repo);
  const scratch = await createScratch(mirror, deps.scratchRoot);
  try {
    const commit = await commitFiles(scratch.gitDir, { parent: i.parent, files: { ...i.files }, message: i.message });
    const existing = (await deps.forge.listBranches(i.repo)).find((b) => b.name === i.branch) ?? null;
    await i.check?.();
    if (existing) {
      if (!(await sameTree(scratch.gitDir, existing.sha, commit))) throw new ControlPrBranchMoved(i.branch);
    } else {
      try {
        await deps.forge.push(i.repo, scratch.gitDir, commit, i.branch, null);
      } catch (err) {
        if (err instanceof ForgeError && ['head-moved', 'not-fast-forward', 'refused-branch'].includes(err.code)) {
          throw new ControlPrBranchMoved(i.branch);
        }
        throw err;
      }
    }
    await i.check?.();
    const pr = await deps.forge.openOrUpdatePR(i.repo, { branch: i.branch, title: i.title, body: i.body });
    return { pr };
  } finally {
    await scratch.cleanup();
  }
}

async function sameTree(gitDir: string, a: string, b: string): Promise<boolean> {
  const tree = async (c: string): Promise<string | null> => {
    const r = await git(['rev-parse', '--verify', '--quiet', `${c}^{tree}`], { gitDir, check: false });
    return r.code === 0 ? r.stdout.trim() : null;
  };
  const ta = await tree(a);
  return ta !== null && ta === (await tree(b));
}

/** A bare scratch repo borrowing the mirror's objects (`objects/info/alternates`), as publish does. */
async function createScratch(mirror: string, root?: string): Promise<{ gitDir: string; cleanup: () => Promise<void> }> {
  const format = (await git(['rev-parse', '--show-object-format'], { gitDir: mirror })).stdout.trim();
  const dir = await mkdtemp(join(root ?? tmpdir(), 'asf-control-'));
  const gitDir = join(dir, 'scratch.git');
  try {
    await git(['init', '-q', '--bare', '--template=', `--object-format=${format}`, gitDir]);
    await writeFile(join(gitDir, 'objects', 'info', 'alternates'), `${resolve(mirror, 'objects')}\n`, { mode: 0o600 });
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
  return { gitDir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}
