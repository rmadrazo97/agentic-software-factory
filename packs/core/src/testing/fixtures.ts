// Test support for the CI template tests: temp git repos, executables, and the template files
// copied into a repo where the app would hold them.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { TEMPLATE_FILES } from '../layout.js';
import { PACK_ROOT } from '../root.js';

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};

/** A file's content, or `null` to delete it. */
export type Files = Record<string, string | null>;

export class Repo {
  readonly root: string;
  readonly dir: string;

  constructor() {
    this.root = mkdtempSync(join(tmpdir(), 'asf-tpl-'));
    this.dir = join(this.root, 'repo');
    mkdirSync(this.dir);
    this.git('init', '-q', '-b', 'main');
    this.git('config', 'commit.gpgsign', 'false');
  }

  git(...args: string[]): string {
    return execFileSync('git', args, { cwd: this.dir, env: GIT_ENV, encoding: 'utf8' }).trim();
  }

  /** Writes, stages everything (ignored files too) and commits; returns the commit. */
  commit(files: Files, message = 'change'): string {
    for (const [path, content] of Object.entries(files)) {
      const full = join(this.dir, path);
      rmSync(full, { recursive: true, force: true });
      if (content === null) continue;
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content);
    }
    this.git('add', '-A');
    const written = Object.entries(files)
      .filter(([, c]) => c !== null)
      .map(([p]) => p);
    if (written.length > 0) this.git('add', '-f', '--', ...written);
    this.git('commit', '-q', '--allow-empty', '-m', message);
    return this.git('rev-parse', 'HEAD');
  }

  branch(name: string, from = 'main'): void {
    this.git('checkout', '-q', '-b', name, from);
  }

  /** A branch with no history in common with `main`. */
  orphan(name: string): void {
    this.git('checkout', '-q', '--orphan', name);
    this.git('rm', '-r', '-q', '-f', '--cached', '.');
  }

  cleanup(): void {
    rmSync(this.root, { recursive: true, force: true });
  }
}

export function writeExecutable(path: string, body: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
  chmodSync(path, 0o755);
  return path;
}

/** The template files of one job (`code-health`, `diff-coverage`), keyed by their path in the app repo. */
export function installedTemplates(job: string, except: readonly string[] = ['workflow.yml']): Files {
  const out: Files = {};
  for (const [file, installed] of Object.entries(TEMPLATE_FILES)) {
    const prefix = `templates/ci/${job}/`;
    if (!file.startsWith(prefix) || except.includes(file.slice(prefix.length))) continue;
    out[installed] = readFileSync(join(PACK_ROOT, file), 'utf8');
  }
  return out;
}

export function templatePath(job: string, name: string): string {
  return join(PACK_ROOT, 'templates', 'ci', job, name);
}

/** One step's `run` script from a template workflow, found by its name. */
export function workflowStep(job: string, stepName: string): string {
  const wf = parse(readFileSync(templatePath(job, 'workflow.yml'), 'utf8')) as {
    jobs: Record<string, { steps: { name?: string; run?: string }[] }>;
  };
  const step = wf.jobs[job]?.steps.find((s) => s.name === stepName);
  if (step?.run === undefined) throw new Error(`no step "${stepName}" in ${job}`);
  return step.run;
}

export interface Ran {
  code: number | null;
  stdout: string;
  stderr: string;
}

export function runNode(script: string, args: readonly string[], cwd: string, env: NodeJS.ProcessEnv = {}): Ran {
  const r = spawnSync(process.execPath, [script, ...args], {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
    timeout: 120_000,
  });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

export function runBash(script: string, cwd: string, env: NodeJS.ProcessEnv): Ran {
  const r = spawnSync('bash', ['-c', script], {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...GIT_ENV, ...env },
    timeout: 60_000,
  });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}
