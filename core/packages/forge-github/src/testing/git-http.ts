// Test only: a smart-HTTP git server on 127.0.0.1 in front of `git http-backend`, standing in for
// github.com's git endpoint. It checks the `Authorization: Basic x-access-token:<token>` header
// git sends (so the adapter's token-through-environment path is exercised for real) and reports
// each receive-pack so the emulator can record who pushed. Nock does not touch it: git is a
// child process, and this server is the only listener.
import { spawn } from 'node:child_process';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { GIT_ENV, git } from '@asf/seams';

export interface GitHttpServer {
  /** Base URL, e.g. `http://127.0.0.1:41234`; a repo is `<url>/<owner>/<name>.git`. */
  url: string;
  /** Every request: path, whether auth passed, the token used (tests assert on it). */
  log: { method: string; path: string; token: string | null; ok: boolean }[];
  /**
   * #4: drop the client's `Git-Protocol` header, so `git http-backend` speaks protocol v0 and
   * refuses a want for an object no ref advertises (e.g. the commit under an annotated tag), as a
   * forge that does not serve SHAs would.
   */
  advertisedOnly: boolean;
  close(): Promise<void>;
}

export interface GitHttpOptions {
  /** Folder holding `<owner>/<name>/origin.git`. */
  root: string;
  /** Maps `owner/name` + token to the pushing user's ID, or null to refuse. */
  authorize(repo: { owner: string; name: string }, token: string | null, write: boolean): number | null;
  /** Called after a receive-pack with the refs that changed. */
  onPush(repo: { owner: string; name: string }, actorId: number, changes: RefChange[]): void;
}

export interface RefChange {
  ref: string;
  before: string | null;
  after: string | null;
}

const PATH_RE = /^\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\.git(\/.*)$/;

function tokenOf(req: IncomingMessage): string | null {
  const h = req.headers.authorization;
  if (!h || !/^basic /i.test(h)) return null;
  const [user, pass] = Buffer.from(h.slice(6).trim(), 'base64').toString('utf8').split(':', 2);
  return user === 'x-access-token' && pass ? pass : null;
}

async function refs(gitDir: string): Promise<Map<string, string>> {
  const out = (await git(['for-each-ref', '--format=%(refname) %(objectname)'], { gitDir })).stdout;
  return new Map(
    out
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split(' ') as [string, string]),
  );
}

function runBackend(
  req: IncomingMessage,
  res: ServerResponse,
  projectRoot: string,
  pathInfo: string,
  advertisedOnly: boolean,
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: tmpdir(),
    ...GIT_ENV,
    GIT_PROJECT_ROOT: projectRoot,
    GIT_HTTP_EXPORT_ALL: '1',
    PATH_INFO: pathInfo,
    REQUEST_METHOD: req.method ?? 'GET',
    QUERY_STRING: url.search.replace(/^\?/, ''),
    CONTENT_TYPE: req.headers['content-type'] ?? '',
    REMOTE_USER: 'app',
    REMOTE_ADDR: '127.0.0.1',
  };
  if (req.headers['content-length']) env.CONTENT_LENGTH = req.headers['content-length'];
  if (req.headers['content-encoding']) env.HTTP_CONTENT_ENCODING = req.headers['content-encoding'];
  if (req.headers['git-protocol'] && !advertisedOnly) env.GIT_PROTOCOL = String(req.headers['git-protocol']);
  return new Promise((resolve) => {
    const child = spawn('git', ['http-backend'], { env, stdio: ['pipe', 'pipe', 'ignore'] });
    req.pipe(child.stdin);
    let head = Buffer.alloc(0);
    let headersDone = false;
    child.stdout.on('data', (chunk: Buffer) => {
      if (headersDone) {
        res.write(chunk);
        return;
      }
      head = Buffer.concat([head, chunk]);
      const sep = head.indexOf('\r\n\r\n');
      if (sep < 0) return;
      headersDone = true;
      let status = 200;
      for (const line of head.subarray(0, sep).toString('latin1').split('\r\n')) {
        const i = line.indexOf(':');
        if (i < 0) continue;
        const k = line.slice(0, i).trim();
        const v = line.slice(i + 1).trim();
        if (k.toLowerCase() === 'status') status = Number.parseInt(v, 10);
        else res.setHeader(k, v);
      }
      res.statusCode = status;
      res.write(head.subarray(sep + 4));
    });
    child.on('close', () => {
      if (!headersDone) res.statusCode = 500;
      res.end();
      resolve();
    });
  });
}

export async function startGitHttpServer(o: GitHttpOptions): Promise<GitHttpServer> {
  const log: GitHttpServer['log'] = [];
  const state = { advertisedOnly: false };
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const m = PATH_RE.exec(url.pathname);
    const token = tokenOf(req);
    if (!m) {
      log.push({ method: req.method ?? '', path: url.pathname, token, ok: false });
      res.statusCode = 404;
      res.end();
      return;
    }
    const repo = { owner: m[1] as string, name: m[2] as string };
    const write = url.pathname.endsWith('/git-receive-pack') || url.searchParams.get('service') === 'git-receive-pack';
    const actor = o.authorize(repo, token, write);
    log.push({ method: req.method ?? '', path: url.pathname, token, ok: actor !== null });
    if (actor === null) {
      res.statusCode = 401;
      res.setHeader('WWW-Authenticate', 'Basic realm="GitHub"');
      res.end();
      return;
    }
    const projectRoot = `${o.root}/${repo.owner}/${repo.name}`;
    const gitDir = `${projectRoot}/origin.git`;
    const pathInfo = `/origin.git${m[3]}`;
    const isPush = req.method === 'POST' && m[3] === '/git-receive-pack';
    void (async () => {
      const before = isPush ? await refs(gitDir) : null;
      await runBackend(req, res, projectRoot, pathInfo, state.advertisedOnly);
      if (before) {
        const after = await refs(gitDir);
        const changes: RefChange[] = [];
        for (const ref of new Set([...before.keys(), ...after.keys()])) {
          const b = before.get(ref) ?? null;
          const a = after.get(ref) ?? null;
          if (a !== b) changes.push({ ref, before: b, after: a });
        }
        if (changes.length > 0) o.onPush(repo, actor, changes);
      }
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    log,
    get advertisedOnly() {
      return state.advertisedOnly;
    },
    set advertisedOnly(on: boolean) {
      state.advertisedOnly = on;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
