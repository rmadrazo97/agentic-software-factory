// Git over HTTPS as the App. The installation token reaches git only through the environment
// (`GIT_CONFIG_COUNT` → `http.<base>/.extraheader`), so it is in no argv, no config file and no
// URL. Every call uses seams' `git` (hooks off, no user or system config) and allows only the
// base URL's protocol, no redirects and no credential helper. git's own output never leaves
// this module: failures are fixed codes.
import type { Repo } from '@asf/seams';
import { ForgeError, git } from '@asf/seams';
import type { ResolvedOptions } from './options.js';

export type PushOutcome = 'ok' | 'rejected-non-fast-forward' | 'rejected-other' | 'failed';

export class GitTransport {
  private readonly scheme: string;

  constructor(private readonly o: ResolvedOptions) {
    this.scheme = new URL(o.gitBaseUrl).protocol.replace(':', '');
  }

  remoteUrl(r: Repo): string {
    return `${this.o.gitBaseUrl}/${r.owner}/${r.name}.git`;
  }

  /** `-c` options for every remote call. */
  private safeArgs(): string[] {
    return [
      '-c',
      'protocol.allow=never',
      '-c',
      `protocol.${this.scheme}.allow=always`,
      '-c',
      'http.followRedirects=false',
      '-c',
      'credential.helper=',
      '-c',
      'gc.auto=0',
      '-c',
      'fetch.recurseSubmodules=false',
      '-c',
      'submodule.recurse=false',
    ];
  }

  /** The token as git config from the environment. Exported for the test that pins its shape. */
  authEnv(token: string): Record<string, string> {
    const basic = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
    return {
      ...this.o.gitEnv,
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: `http.${this.o.gitBaseUrl}/.extraheader`,
      GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
    };
  }

  /** Makes `gitDir` a bare repo with hooks off in its own config (idempotent). */
  async initBare(gitDir: string): Promise<void> {
    const res = await git(['init', '-q', '--bare', gitDir], { check: false });
    if (res.code !== 0) throw new ForgeError('unavailable', 'mirror: init failed');
    for (const [k, v] of [
      ['core.hooksPath', '/dev/null'],
      ['core.fsmonitor', 'false'],
      ['gc.auto', '0'],
    ] as const) {
      const c = await git(['config', k, v], { gitDir, check: false });
      if (c.code !== 0) throw new ForgeError('unavailable', 'mirror: config failed');
    }
  }

  /** Fetches every branch of `r` into `gitDir` (`refs/heads/*`, pruned, no tags). */
  async fetchHeads(r: Repo, gitDir: string, token: string): Promise<void> {
    const res = await git(
      [
        ...this.safeArgs(),
        'fetch',
        '--quiet',
        '--prune',
        '--no-tags',
        '--no-write-fetch-head',
        this.remoteUrl(r),
        '+refs/heads/*:refs/heads/*',
      ],
      { gitDir, env: this.authEnv(token), check: false },
    );
    if (res.code !== 0) throw new ForgeError('unavailable', 'mirror: fetch failed');
  }

  /** Fetches one commit (by SHA) into `gitDir`; false if the remote does not have it. */
  async fetchCommit(r: Repo, gitDir: string, sha: string, token: string): Promise<boolean> {
    const res = await git(
      [...this.safeArgs(), 'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', this.remoteUrl(r), sha],
      { gitDir, env: this.authEnv(token), check: false },
    );
    return res.code === 0;
  }

  /**
   * plan-ofs WP6b (§8.1): the commit `refs/tags/<tag>` points at on the remote now (peeled), or null
   * when the remote has no such tag. Reads no object and writes nothing. The caller checks the name.
   */
  async lsRemoteTag(r: Repo, tag: string, token: string): Promise<string | null> {
    const ref = `refs/tags/${tag}`;
    const res = await git([...this.safeArgs(), 'ls-remote', this.remoteUrl(r), ref, `${ref}^{}`], {
      env: this.authEnv(token),
      check: false,
    });
    if (res.code !== 0) throw new ForgeError('unavailable', 'ls-remote failed');
    let direct: string | null = null;
    let peeled: string | null = null;
    for (const line of res.stdout.split('\n')) {
      const [sha, name] = line.split('\t');
      if (!sha || !name) continue;
      if (name === ref) direct = sha;
      else if (name === `${ref}^{}`) peeled = sha;
    }
    // An annotated tag lists its tag object and, peeled, the commit; a lightweight one the commit.
    return peeled ?? direct;
  }

  /**
   * #4: fetches the objects of `refs/tags/<tag>` into `gitDir`, writing no ref (the mirror's refs
   * stay heads only); false if the remote does not have the tag. The caller checks the name.
   */
  async fetchTag(r: Repo, gitDir: string, tag: string, token: string): Promise<boolean> {
    const res = await git(
      [
        ...this.safeArgs(),
        'fetch',
        '--quiet',
        '--no-tags',
        '--no-write-fetch-head',
        this.remoteUrl(r),
        `refs/tags/${tag}`,
      ],
      { gitDir, env: this.authEnv(token), check: false },
    );
    return res.code === 0;
  }

  /** A plain push of `commit` to `refs/heads/<branch>`: no `+`, no `--force`, no lease. */
  async push(r: Repo, gitDir: string, commit: string, branch: string, token: string): Promise<PushOutcome> {
    const res = await git(
      [
        ...this.safeArgs(),
        'push',
        '--porcelain',
        '--no-verify',
        '--no-follow-tags',
        '--recurse-submodules=no',
        this.remoteUrl(r),
        `${commit}:refs/heads/${branch}`,
      ],
      { gitDir, env: this.authEnv(token), check: false },
    );
    // Porcelain: `<flag>\t<src>:<dst>\t<summary>`; flag ` `, `*`, `=` or `+` is success, `!` rejection.
    const line = res.stdout.split('\n').find((l) => l.includes(`:refs/heads/${branch}\t`));
    if (res.code === 0 && line && /^[ *=+]\t/.test(line)) return 'ok';
    if (line?.startsWith('!\t')) {
      return /\((non-fast-forward|fetch first|stale info)\)/.test(line)
        ? 'rejected-non-fast-forward'
        : 'rejected-other';
    }
    return 'failed';
  }
}
