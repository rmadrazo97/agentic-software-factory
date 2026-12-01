// Test support for v0.8 onboarding (V8-7): commits with a chosen author and date on a FakeForge
// repo's `main`, so history has people, bots, reverts and secrets that come and go.
import type { Repo } from '@asf/api';
import { commitFiles, git, revParse } from '@asf/seams';
import type { FakeForge } from '@asf/seams/fakes';

export interface Change {
  author: { name: string; email: string };
  /** ISO date; default 2026-06-01. */
  at?: string;
  files?: Record<string, string | Buffer>;
  deletes?: string[];
  message?: string;
}

/** Commits each change on `main` in order; returns the new head. */
export async function commitAs(forge: FakeForge, repo: Repo, changes: readonly Change[]): Promise<string> {
  const origin = forge.originDir(repo);
  let head = (await revParse(origin, 'refs/heads/main')) as string;
  for (const c of changes) {
    const at = c.at ?? '2026-06-01T12:00:00Z';
    head = await commitFiles(origin, {
      parent: head,
      files: c.files,
      deletes: c.deletes,
      message: c.message ?? 'change',
      env: {
        GIT_AUTHOR_NAME: c.author.name,
        GIT_AUTHOR_EMAIL: c.author.email,
        GIT_AUTHOR_DATE: at,
        GIT_COMMITTER_DATE: at,
      },
    });
  }
  await git(['update-ref', 'refs/heads/main', head], { gitDir: origin });
  return head;
}

export const ALICE = { name: 'Alice Example', email: 'alice@example.com' };
export const ALICE_OLD = { name: 'alice', email: 'alice@old.example.com' };
export const BOB = { name: 'Bob Example', email: 'bob@example.com' };
export const BOT = { name: 'dependabot[bot]', email: '49699333+dependabot[bot]@users.noreply.github.com' };
