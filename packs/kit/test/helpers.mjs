// Shared test helpers for the kit (node:test, no dependencies).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const KIT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = join(KIT_ROOT, '..', '..');

/** A temp folder removed by the returned cleanup list. */
export function tempDir(cleanups, prefix = 'asf-kit-') {
  const d = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(d, { recursive: true, force: true }));
  return d;
}

const GIT_ENV = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};

export function git(cwd, args, input) {
  return execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    input,
    env: { ...process.env, ...GIT_ENV },
  }).trim();
}

/** A fresh repo with one empty root commit. */
export function initRepo(dir) {
  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['commit', '-q', '--allow-empty', '-m', 'root']);
  return dir;
}

/** Writes the files and commits them with the message; returns the commit SHA. */
export function commit(dir, files, message) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '--allow-empty', '-F', '-'], message);
  return git(dir, ['rev-parse', 'HEAD']);
}

/**
 * The built `@asf/release` (core/packages/release/dist). ASF_RELEASE_DIST names another build
 * (for example the ahead worktree's, before the package is merged). In CI a missing build is a
 * failure, never a skip.
 */
export function releaseDist() {
  const dir = process.env.ASF_RELEASE_DIST ?? join(REPO_ROOT, 'core', 'packages', 'release', 'dist');
  if (existsSync(join(dir, 'index.js'))) return dir;
  if (process.env.CI === 'true') throw new Error(`@asf/release is not built at ${dir}`);
  return null;
}

export async function importRelease() {
  const dir = releaseDist();
  return dir === null ? null : import(pathToFileURL(join(dir, 'index.js')).href);
}

/**
 * A module of another built workspace package (`core/packages/<pkg>/dist/<file>`), or null when it
 * is not built here. `envVar` names another build. In CI a missing build is a failure, never a skip.
 */
export async function importBuilt(pkg, file, envVar) {
  const dir = process.env[envVar] ?? join(REPO_ROOT, 'core', 'packages', pkg, 'dist');
  const path = join(dir, file);
  if (!existsSync(path)) {
    if (process.env.CI === 'true') throw new Error(`@asf/${pkg} is not built at ${dir}`);
    return null;
  }
  return import(pathToFileURL(path).href);
}

/** Every file under `dir`, relative, with `/` separators. */
export function listFiles(dir, rel = '') {
  return readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listFiles(dir, `${rel}${e.name}/`) : [`${rel}${e.name}`],
  );
}
