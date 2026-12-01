// Temp git repositories for the ratchet's fixture tests.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
  GIT_CONFIG_NOSYSTEM: '1',
};

/** A file's content; `null` deletes it; `{ symlink }` makes a symlink. */
export type FileSpec = string | null | { symlink: string };

export class TestRepo {
  readonly dir: string;
  readonly root: string;

  constructor() {
    this.root = mkdtempSync(join(tmpdir(), 'ch-test-'));
    this.dir = join(this.root, 'repo');
    mkdirSync(this.dir);
    this.git('init', '-q', '-b', 'main');
    this.git('config', 'commit.gpgsign', 'false');
    this.git('config', 'core.symlinks', 'true');
  }

  git(...args: string[]): string {
    return execFileSync('git', args, { cwd: this.dir, env: ENV, encoding: 'utf8' }).trim();
  }

  write(files: Record<string, FileSpec>): void {
    for (const [path, spec] of Object.entries(files)) {
      const full = join(this.dir, path);
      if (spec === null) {
        rmSync(full, { recursive: true, force: true });
        continue;
      }
      mkdirSync(dirname(full), { recursive: true });
      rmSync(full, { recursive: true, force: true });
      if (typeof spec === 'string') writeFileSync(full, spec);
      else symlinkSync(spec.symlink, full);
    }
  }

  /** Writes, stages everything and commits; returns the commit. */
  commit(files: Record<string, FileSpec>, message = 'change'): string {
    this.write(files);
    this.git('add', '-A');
    // Commit what was written even when an ignore file covers it (a head can commit such files).
    const written = Object.entries(files)
      .filter(([, spec]) => spec !== null)
      .map(([path]) => path);
    if (written.length > 0) this.git('add', '-f', '--', ...written);
    this.git('commit', '-q', '--allow-empty', '-m', message);
    return this.git('rev-parse', 'HEAD');
  }

  branch(name: string, from = 'main'): void {
    this.git('checkout', '-q', '-b', name, from);
  }

  checkout(name: string): void {
    this.git('checkout', '-q', name);
  }

  /** A branch with no common history. */
  orphan(name: string): void {
    this.git('checkout', '-q', '--orphan', name);
    this.git('rm', '-r', '-q', '-f', '--cached', '.');
  }

  worktrees(): string[] {
    return this.git('worktree', 'list', '--porcelain')
      .split('\n')
      .filter((l) => l.startsWith('worktree '));
  }

  cleanup(): void {
    rmSync(this.root, { recursive: true, force: true });
  }
}

export function writeExecutable(path: string, body: string): string {
  mkdirSync(dirname(path), { recursive: true });
  try {
    unlinkSync(path);
  } catch {
    // absent
  }
  writeFileSync(path, body);
  chmodSync(path, 0o755);
  return path;
}
