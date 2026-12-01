// v0.2: the owner's own machine for `factory start` (plan-v0.2 §3.6): a clone of the app whose
// raw origin URL is GitHub's, reaching FakeForge's bare origin through an `insteadOf` rewrite,
// and a fake `claude` first on PATH that records how it was opened and exits. The real CLI bin
// runs `start` in the clone; the real launcher does the takeover check with real git. The real
// `claude` never runs.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type CliResult, factory } from './cli.js';
import type { World } from './world.js';

export interface ClaudeRecord {
  argv: string[];
  cwd: string;
  /** `git rev-parse HEAD` and the branch in the folder `claude` was opened in. */
  head: string;
  branch: string;
  /**
   * The factory MCP server the session was given. v0.3 §3.6: the URL only (`/session`); `token`
   * is any header token the config held (none: the agent signs in with the owner's forge session).
   */
  mcp: { url: string; token: string | null } | null;
}

const GIT_ENV = {
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'owner',
  GIT_AUTHOR_EMAIL: 'owner@example.test',
  GIT_COMMITTER_NAME: 'owner',
  GIT_COMMITTER_EMAIL: 'owner@example.test',
};

function fakeClaude(record: string): string {
  return `#!${process.execPath}
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const git = (a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
const argv = process.argv.slice(2);
let mcp = null;
const i = argv.indexOf('--mcp-config');
if (i >= 0) {
  const servers = Object.values(JSON.parse(fs.readFileSync(argv[i + 1], 'utf8')).mcpServers);
  const auth = servers[0] && servers[0].headers ? servers[0].headers.Authorization : undefined;
  if (servers[0]) mcp = { url: servers[0].url, token: auth ? auth.replace(/^Bearer /, '') : null };
}
fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({
  argv,
  cwd: process.cwd(),
  head: git(['rev-parse', 'HEAD']),
  branch: git(['symbolic-ref', '--short', 'HEAD']),
  mcp,
}));
`;
}

export class Person {
  private constructor(
    readonly root: string,
    readonly clone: string,
    private readonly env: Record<string, string>,
    private readonly recordPath: string,
  ) {}

  /** Clones the world's app repo to `<root>/src/my-app` and puts a fake `claude` on PATH. */
  static async create(w: World): Promise<Person> {
    const root = await mkdtemp(join(tmpdir(), 'asf-e2e-person-'));
    w.onClose(() => rm(root, { recursive: true, force: true }));
    const bin = join(root, 'bin');
    await mkdir(bin);
    await mkdir(join(root, 'src'));
    const recordPath = join(root, 'claude-record.json');
    await writeFile(join(bin, 'claude'), fakeClaude(recordPath), { mode: 0o755 });
    const env = { ...GIT_ENV, PATH: `${bin}:${process.env.PATH ?? '/usr/bin:/bin'}` };
    const clone = join(root, 'src', w.repo.name);
    const url = `https://github.com/${w.repo.owner}/${w.repo.name}.git`;
    execFileSync('git', ['clone', '--quiet', '-c', `url.${w.forge.originDir(w.repo)}.insteadOf=${url}`, url, clone], {
      cwd: root,
      env: { ...process.env, ...env },
    });
    return new Person(root, clone, env, recordPath);
  }

  /** `factory start <args>` in the clone (the CLI bin, the real launcher, the fake `claude`). */
  start(w: World, args: string[]): Promise<CliResult> {
    return factory(w, ['start', ...args], '', undefined, { cwd: this.clone, env: this.env });
  }

  /** git in the clone (or in `cwd`); trimmed stdout, or null when git exits non-zero. */
  git(args: string[], cwd = this.clone): string | null {
    try {
      return execFileSync('git', args, {
        cwd,
        env: { ...process.env, ...this.env },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      return null;
    }
  }

  /** Every ref in the clone (`refs/...`), sorted. */
  refs(): string[] {
    return (this.git(['for-each-ref', '--format=%(refname)']) ?? '').split('\n').filter(Boolean).sort();
  }

  /** The worktrees git knows of in the clone. */
  worktrees(): string[] {
    return (this.git(['worktree', 'list', '--porcelain']) ?? '')
      .split('\n')
      .filter((l) => l.startsWith('worktree '))
      .map((l) => l.slice('worktree '.length));
  }

  /** `../<repo>-<key>`, where `start` opens a session. */
  worktreePath(key: string): string {
    return join(this.root, 'src', `${this.clone.split('/').at(-1)}-${key}`);
  }

  /** What the fake `claude` recorded, or null when it never ran. */
  claude(): ClaudeRecord | null {
    if (!existsSync(this.recordPath)) return null;
    return JSON.parse(readFileSync(this.recordPath, 'utf8')) as ClaudeRecord;
  }
}
