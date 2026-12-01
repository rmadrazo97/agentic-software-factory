// A local fake of the parts of the GitHub REST API release-mark uses (no network). Shapes from
// GitHub's public REST docs (version 2022-11-28):
// - Deployments: GET /repos/{o}/{r}/deployments?environment=, GET …/deployments/{id}/statuses
//   (docs.github.com/rest/deployments/deployments, …/deployments/statuses).
// - Apps: GET /repos/{o}/{r}/installation (App JWT), POST /app/installations/{id}/access_tokens
//   with `repositories` and `permissions`, DELETE /installation/token
//   (docs.github.com/rest/apps/apps, docs.github.com/rest/apps/installations).
// - Issues: GET/PATCH /repos/{o}/{r}/issues/{n} (`state`, `state_reason`, `labels`,
//   `repository_url`, `pull_request` on pull requests), POST …/issues/{n}/comments
//   (docs.github.com/rest/issues/issues, docs.github.com/rest/issues/comments).
// The App JWT is verified for real (RS256 against the App's public key, `iss`, `exp`), and an
// installation token only works on the repository and permission it was minted for.

import { createVerify, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

export class FakeGitHub {
  constructor({ appId, publicKey, repoToken }) {
    this.appId = String(appId);
    this.publicKey = publicKey;
    this.repoToken = repoToken;
    /** `${owner}/${name}` -> [{id, sha, statuses: [state]}] */
    this.deployments = new Map();
    /** `${owner}/${name}#${n}` -> issue fields */
    this.issues = new Map();
    /** `${owner}/${name}` -> installation id */
    this.installations = new Map();
    /** token -> {repo, permissions, revoked} */
    this.tokens = new Map();
    /** Every request: {method, path, body, auth}. */
    this.requests = [];
    /** `${method} ${path}` -> status to answer instead (failure injection). */
    this.fail = new Map();
    this.server = createServer((req, res) => this.#handle(req, res));
  }

  async start() {
    await new Promise((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${this.server.address().port}`;
    return this;
  }

  stop() {
    return new Promise((r) => this.server.close(r));
  }

  addIssue(repo, n, fields) {
    this.issues.set(`${repo}#${n}`, {
      id: 1000 + n,
      number: n,
      state: 'open',
      state_reason: null,
      labels: [],
      repository_url: `${this.url}/repos/${repo}`,
      ...fields,
    });
  }

  issue(repo, n) {
    return this.issues.get(`${repo}#${n}`);
  }

  /** Writes to the tracker: comments and issue edits. */
  writes() {
    return this.requests
      .filter((r) => r.method === 'POST' || r.method === 'PATCH')
      .filter((r) => !r.path.startsWith('/app/'));
  }

  #verifyJwt(auth) {
    const m = /^Bearer ([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(auth ?? '');
    if (!m) return false;
    const ok = createVerify('RSA-SHA256').update(`${m[1]}.${m[2]}`).verify(this.publicKey, m[3], 'base64url');
    if (!ok) return false;
    const head = JSON.parse(Buffer.from(m[1], 'base64url').toString());
    const body = JSON.parse(Buffer.from(m[2], 'base64url').toString());
    const now = Math.floor(Date.now() / 1000);
    return (
      head.alg === 'RS256' && body.iss === this.appId && body.exp > now && body.iat <= now && body.exp - body.iat <= 600
    );
  }

  #token(auth) {
    const m = /^Bearer (.+)$/.exec(auth ?? '');
    const t = m ? this.tokens.get(m[1]) : undefined;
    return t && !t.revoked ? { value: m[1], ...t } : null;
  }

  async #handle(req, res) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString();
    const body = raw === '' ? undefined : JSON.parse(raw);
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;
    const auth = req.headers.authorization;
    this.requests.push({ method: req.method, path: `${path}${url.search}`, body, auth });
    const send = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(data === undefined ? '' : JSON.stringify(data));
    };
    const injected = this.fail.get(`${req.method} ${path}`);
    if (injected) return send(injected, { message: 'injected' });

    let m = /^\/repos\/([^/]+\/[^/]+)\/deployments$/.exec(path);
    if (m && req.method === 'GET') {
      if (auth !== `Bearer ${this.repoToken}`) return send(401, { message: 'Bad credentials' });
      const env = url.searchParams.get('environment');
      const list = (this.deployments.get(m[1]) ?? []).filter((d) => d.environment === env);
      return send(
        200,
        [...list].sort((a, b) => b.id - a.id).map((d) => ({ id: d.id, sha: d.sha, environment: d.environment })),
      );
    }
    m = /^\/repos\/([^/]+\/[^/]+)\/deployments\/(\d+)\/statuses$/.exec(path);
    if (m && req.method === 'GET') {
      if (auth !== `Bearer ${this.repoToken}`) return send(401, { message: 'Bad credentials' });
      const d = (this.deployments.get(m[1]) ?? []).find((x) => x.id === Number(m[2]));
      if (!d) return send(404, { message: 'Not Found' });
      return send(
        200,
        [...d.statuses].reverse().map((state, i) => ({ id: i + 1, state })),
      );
    }
    m = /^\/repos\/([^/]+\/[^/]+)\/installation$/.exec(path);
    if (m && req.method === 'GET') {
      if (!this.#verifyJwt(auth)) return send(401, { message: 'A JSON web token could not be decoded' });
      const id = this.installations.get(m[1]);
      return id ? send(200, { id }) : send(404, { message: 'Not Found' });
    }
    m = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(path);
    if (m && req.method === 'POST') {
      if (!this.#verifyJwt(auth)) return send(401, { message: 'A JSON web token could not be decoded' });
      const repo = [...this.installations].find(([, id]) => id === Number(m[1]))?.[0];
      if (!repo) return send(404, { message: 'Not Found' });
      const owner = repo.split('/')[0];
      const names = body?.repositories ?? [];
      if (names.length !== 1 || `${owner}/${names[0]}` !== repo) return send(422, { message: 'repositories' });
      const value = `ghs_${randomUUID().replace(/-/g, '')}`;
      this.tokens.set(value, { repo, permissions: body.permissions ?? {}, revoked: false });
      return send(201, { token: value, permissions: body.permissions, repository_selection: 'selected' });
    }
    if (path === '/installation/token' && req.method === 'DELETE') {
      const t = this.#token(auth);
      if (!t) return send(401, { message: 'Bad credentials' });
      this.tokens.get(t.value).revoked = true;
      return send(204);
    }
    m = /^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)(\/comments)?$/.exec(path);
    if (m) {
      const t = this.#token(auth);
      const want = req.method === 'GET' ? ['read', 'write'] : ['write'];
      if (!t || t.repo !== m[1] || !want.includes(t.permissions.issues))
        return send(403, { message: 'Resource not accessible' });
      const issue = this.issues.get(`${m[1]}#${m[2]}`);
      if (!issue) return send(404, { message: 'Not Found' });
      if (m[3] && req.method === 'POST') {
        issue.comments = [...(issue.comments ?? []), body.body];
        return send(201, { id: issue.comments.length, body: body.body });
      }
      if (!m[3] && req.method === 'GET') return send(200, issue);
      if (!m[3] && req.method === 'PATCH') {
        if (body.state === 'closed')
          Object.assign(issue, { state: 'closed', state_reason: body.state_reason ?? 'completed' });
        if (body.state === 'open') Object.assign(issue, { state: 'open', state_reason: 'reopened' });
        return send(200, issue);
      }
    }
    return send(404, { message: 'Not Found' });
  }
}
