#!/usr/bin/env node
// release-mark: the release step (plan-v0.8 3.3; signals "close the loop" 3; operating model
// stage 8). Client-owned: it runs in the client's CI from `.github/workflows/release-mark.yml`,
// never in the factory. No dependency but Node 22 and git.
//
// On a successful production deployment it reads the `Refs: <key>` trailers of the deployed
// commits that touch the app's root, then:
// - forward (a newer version): an item that reads "Merged" gets the comment
//   "released in `<app>@<version>`" and is completed;
// - a revert commit (it keeps the key) or a deployment of an older version: an item that reads
//   completed gets "rolled back in `<app>@<version>`" and is reopened;
// - any other key, status or doubt: no write.
// Comments are fixed templates over a checked app name and version: no commit text is copied.
// Every read happens before the first write; a failed read writes nothing.
//
// The tracker token is the job's own: minted here from the client's own `release-mark` App, whose
// key only the protected environment releases, and narrowed to Issues on the tracker repo. It is
// revoked when the job ends. The factory's App is never used: the factory never completes an item.
//
// `planReleaseMark` and its helpers are a dependency-free port of `@asf/release`
// (core/packages/release/src/release-mark.ts); packs/kit/test/release-mark.test.mjs runs both on
// the same cases and on random ones, so they cannot drift.

import { execFileSync } from 'node:child_process';
import { createSign } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// ---- the plan (port of @asf/release planReleaseMark) ----

const APP_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;
const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const PART = '(0|[1-9][0-9]{0,5})';
const VERSION_RE = new RegExp(`^${PART}\\.${PART}\\.${PART}$`);
const KEY_RE = /^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}$/;
const TRAILER = /^Refs: ([A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9})$/;
const REVERT_LINE = /^This reverts commit [0-9a-f]{40}(?:[0-9a-f]{24})?\.?$/m;

/** The segments of a relative path, or null for an absolute, empty, `.`/`..` or backslash path. */
export function pathSegments(path) {
  if (path.length === 0 || path.startsWith('/') || path.includes('\\') || path.includes('\0')) return null;
  const segs = path.split('/');
  if (segs[segs.length - 1] === '') segs.pop();
  if (segs.length === 0) return null;
  for (const s of segs) if (s === '' || s === '.' || s === '..') return null;
  return segs;
}

/** Negative, zero or positive as `a` is older than, equal to or newer than `b`. */
export function compareVersions(a, b) {
  const pa = VERSION_RE.exec(a);
  const pb = VERSION_RE.exec(b);
  if (!pa || !pb) throw new Error('compareVersions: not a release version');
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d !== 0) return d;
  }
  return 0;
}

/** Keys named by `Refs:` lines in the trailer block (the last paragraph, never the subject). */
export function refsKeys(message) {
  const paragraphs = message
    .replace(/\r\n/g, '\n')
    .trimEnd()
    .split(/\n[ \t]*\n/)
    .filter((p) => p.trim() !== '');
  if (paragraphs.length < 2) return [];
  const last = paragraphs[paragraphs.length - 1] ?? '';
  const keys = [];
  for (const line of last.split('\n')) {
    const m = TRAILER.exec(line);
    if (m && KEY_RE.test(m[1])) keys.push(m[1]);
  }
  return keys;
}

/** git's own revert message: a `Revert "…"` subject and a `This reverts commit <sha>` line. */
export function isRevertCommit(message) {
  return message.startsWith('Revert "') && REVERT_LINE.test(message);
}

function underRoot(path, root) {
  if (!pathSegments(path)) return false;
  return root === '' || path === root || path.startsWith(`${root}/`);
}

/**
 * The writes for one deployment. Input: `{app, version, previousVersion, appRoot, commits:
 * [{sha, message, paths}], statuses: {key: 'open'|'merged'|'completed'|'cancelled'}}`.
 */
export function planReleaseMark(input) {
  if (!APP_RE.test(input.app)) return { ok: false, refused: 'bad-app' };
  if (!VERSION_RE.test(input.version)) return { ok: false, refused: 'bad-version' };
  if (input.previousVersion !== null && !VERSION_RE.test(input.previousVersion))
    return { ok: false, refused: 'bad-version' };
  const root = input.appRoot.replace(/\/+$/, '');
  if (root !== '' && !pathSegments(root)) return { ok: false, refused: 'bad-app-root' };
  if (input.commits.some((c) => !SHA_RE.test(c.sha))) return { ok: false, refused: 'bad-commit' };

  const cmp = input.previousVersion === null ? 1 : compareVersions(input.version, input.previousVersion);
  const direction = cmp > 0 ? 'forward' : cmp < 0 ? 'rollback' : 'redeploy';
  if (direction === 'redeploy') return { ok: true, direction, actions: [], skipped: [] };

  const released = new Set();
  const rolledBack = new Set();
  for (const c of input.commits) {
    if (!c.paths.some((p) => underRoot(p, root))) continue;
    const keys = refsKeys(c.message);
    const target = direction === 'rollback' || isRevertCommit(c.message) ? rolledBack : released;
    for (const k of keys) target.add(k);
  }

  const where = `${input.app}@${input.version}`;
  const actions = [];
  const skipped = [];
  const status = (k) => (Object.hasOwn(input.statuses, k) ? input.statuses[k] : undefined);

  for (const key of [...rolledBack].sort()) {
    const s = status(key);
    if (s === undefined) skipped.push({ key, reason: 'unknown-key' });
    else if (s !== 'completed') skipped.push({ key, reason: 'not-completed' });
    else actions.push({ kind: 'reopen', key, comment: `rolled back in \`${where}\`` });
  }
  for (const key of [...released].sort()) {
    if (rolledBack.has(key)) {
      skipped.push({ key, reason: 'reverted-in-same-deploy' });
      continue;
    }
    const s = status(key);
    if (s === undefined) skipped.push({ key, reason: 'unknown-key' });
    else if (s !== 'merged') skipped.push({ key, reason: 'not-merged' });
    else actions.push({ kind: 'complete', key, comment: `released in \`${where}\`` });
  }
  return { ok: true, direction, actions, skipped };
}

// ---- configuration (repository variables, checked; any doubt stops before a request) ----

/** A refusal: a fixed code, never echoing input. */
export class Refusal extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const REPO_RE = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/;
const PREFIX_RE = /^[A-Z][A-Z0-9]{1,9}$/;
const TAG_PREFIX_RE = /^[A-Za-z0-9._/-]{0,40}$/;
const ENV_RE = /^[A-Za-z0-9._ -]{1,255}$/;
const APP_ID_RE = /^[1-9][0-9]{0,11}$/;

function repoOf(value, code) {
  const m = typeof value === 'string' ? REPO_RE.exec(value) : null;
  if (!m || m[2] === '.' || m[2] === '..') throw new Refusal(code);
  return { owner: m[1], name: m[2] };
}

/** The checked configuration from the job's environment. */
export function readConfig(env) {
  const need = (name) => {
    const v = env[name];
    if (typeof v !== 'string' || v === '') throw new Refusal(`missing-${name.toLowerCase().replace(/_/g, '-')}`);
    return v;
  };
  const app = need('APP');
  if (!APP_RE.test(app)) throw new Refusal('bad-app');
  // '.' is the whole repo; an unset root is a refusal, never "every commit".
  const rawRoot = need('APP_ROOT');
  const appRoot = rawRoot === '.' ? '' : rawRoot.replace(/\/+$/, '');
  if (appRoot !== '' && !pathSegments(appRoot)) throw new Refusal('bad-app-root');
  const tagPrefix = env.TAG_PREFIX ?? '';
  if (!TAG_PREFIX_RE.test(tagPrefix)) throw new Refusal('bad-tag-prefix');
  const environment = need('ENVIRONMENT');
  if (!ENV_RE.test(environment)) throw new Refusal('bad-environment');
  const keyPrefix = need('KEY_PREFIX');
  if (!PREFIX_RE.test(keyPrefix)) throw new Refusal('bad-key-prefix');
  const deploySha = need('DEPLOY_SHA');
  if (!/^[0-9a-f]{40}$/.test(deploySha)) throw new Refusal('bad-deploy-sha');
  const appId = need('RELEASE_MARK_APP_ID');
  if (!APP_ID_RE.test(appId)) throw new Refusal('bad-app-id');
  const appKey = need('RELEASE_MARK_APP_KEY');
  const apiUrl = need('GITHUB_API_URL').replace(/\/+$/, '');
  if (!/^https?:\/\/[A-Za-z0-9.:[\]-]+(?:\/[A-Za-z0-9._/-]*)?$/.test(apiUrl)) throw new Refusal('bad-api-url');
  return {
    app,
    appRoot,
    tagPrefix,
    environment,
    keyPrefix,
    deploySha,
    appId,
    appKey,
    apiUrl,
    token: need('GITHUB_TOKEN'),
    repo: repoOf(env.GITHUB_REPOSITORY, 'bad-repository'),
    tracker: repoOf(env.TRACKER_REPO, 'bad-tracker-repo'),
  };
}

// ---- GitHub REST ----

function client(apiUrl, token) {
  return async (method, path, body) => {
    const res = await fetch(`${apiUrl}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        'user-agent': 'factory-release-mark',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    let data = null;
    try {
      data = text === '' ? null : JSON.parse(text);
    } catch {
      data = null;
    }
    return { status: res.status, data };
  };
}

const b64url = (s) => Buffer.from(s).toString('base64url');

/** An App JWT (RS256), valid for nine minutes from a minute ago (GitHub's clock-drift advice). */
export function appJwt(appId, pem, nowMs = Date.now()) {
  const now = Math.floor(nowMs / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId }));
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(pem, 'base64url');
  return `${head}.${body}.${sig}`;
}

/** An installation token for the tracker repo only, with Issues write only. */
async function trackerToken(cfg) {
  const app = client(cfg.apiUrl, appJwt(cfg.appId, cfg.appKey));
  const inst = await app('GET', `/repos/${cfg.tracker.owner}/${cfg.tracker.name}/installation`);
  const id = inst.data?.id;
  if (inst.status !== 200 || !Number.isSafeInteger(id) || id <= 0) throw new Refusal('app-not-installed-on-tracker');
  const tok = await app('POST', `/app/installations/${id}/access_tokens`, {
    repositories: [cfg.tracker.name],
    permissions: { issues: 'write' },
  });
  if (tok.status !== 201 || typeof tok.data?.token !== 'string') throw new Refusal('token-refused');
  return tok.data.token;
}

// ---- the deployments (the app repo, read with the job's GITHUB_TOKEN) ----

async function succeeded(gh, repo, id) {
  const r = await gh('GET', `/repos/${repo.owner}/${repo.name}/deployments/${id}/statuses?per_page=100`);
  if (r.status !== 200 || !Array.isArray(r.data)) throw new Refusal('deployments-unreadable');
  return r.data.some((s) => s && s.state === 'success');
}

/** The successful deployment of `sha` and the successful one before it (null for the first). */
export async function findDeployments(gh, repo, environment, sha) {
  const q = `environment=${encodeURIComponent(environment)}&per_page=100`;
  const r = await gh('GET', `/repos/${repo.owner}/${repo.name}/deployments?${q}`);
  if (r.status !== 200 || !Array.isArray(r.data)) throw new Refusal('deployments-unreadable');
  const list = r.data.map((d) => {
    if (!d || !Number.isSafeInteger(d.id) || typeof d.sha !== 'string' || !/^[0-9a-f]{40}$/.test(d.sha))
      throw new Refusal('deployments-unreadable');
    return { id: d.id, sha: d.sha };
  });
  list.sort((a, b) => b.id - a.id);
  let current = null;
  for (const d of list) {
    if (current === null) {
      if (d.sha === sha && (await succeeded(gh, repo, d.id))) current = d;
    } else if (await succeeded(gh, repo, d.id)) {
      return { current, previous: d };
    }
  }
  if (current === null) throw new Refusal('no-successful-deployment');
  return { current, previous: null };
}

// ---- git (the checkout of the deployed commit, full history and tags) ----

/** At most this many commits in one deployment; more is refused, never cut. */
export const MAX_COMMITS = 1000;

const git = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

/** The one version tag `<prefix>X.Y.Z` on `sha`. None or two refuse. */
export function versionAt(sha, tagPrefix) {
  const versions = new Set();
  for (const tag of git(['tag', '--points-at', sha]).split('\n')) {
    if (!tag.startsWith(tagPrefix)) continue;
    const v = tag.slice(tagPrefix.length);
    if (VERSION_RE.test(v)) versions.add(v);
  }
  if (versions.size === 0) throw new Refusal('no-version-tag');
  if (versions.size > 1) throw new Refusal('ambiguous-version-tag');
  return [...versions][0];
}

/** Commits reachable from `to` and not from `from` (all of `to`'s history when `from` is null). */
export function commitsBetween(from, to) {
  const range = from === null ? [to] : [`${from}..${to}`];
  const shas = git(['rev-list', `--max-count=${MAX_COMMITS + 1}`, ...range, '--'])
    .split('\n')
    .filter((s) => s !== '');
  if (shas.length > MAX_COMMITS) throw new Refusal('too-many-commits');
  return shas.map((sha) => ({
    sha,
    message: git(['log', '-1', '--format=%B', sha]),
    paths: git(['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', '--root', sha])
      .split('\0')
      .filter((p) => p !== ''),
  }));
}

// ---- the tracker (GitHub Issues, as packages/tracker-github maps it) ----

/** The label the factory adds at merge: the "Merged" status. */
export const MERGED_LABEL = 'factory:merged';

/** Status of an issue as tracker-github reads it; null when it is not the tracker's issue. */
export function statusOf(issue, cfg, n) {
  if (!issue || typeof issue !== 'object' || issue.number !== n) return null;
  if (issue.pull_request !== undefined && issue.pull_request !== null) return null;
  const want = `${cfg.apiUrl}/repos/${cfg.tracker.owner}/${cfg.tracker.name}`.toLowerCase();
  if (typeof issue.repository_url !== 'string' || issue.repository_url.toLowerCase() !== want) return null;
  if (!Array.isArray(issue.labels)) return null;
  const labels = issue.labels.map((l) => (typeof l === 'string' ? l : l?.name));
  if (issue.state === 'closed') {
    const reason = issue.state_reason ?? null;
    return reason === 'completed' || reason === null ? 'completed' : 'cancelled';
  }
  if (issue.state !== 'open') return null;
  return labels.includes(MERGED_LABEL) ? 'merged' : 'open';
}

async function readStatuses(issues, cfg, keys) {
  const statuses = {};
  for (const key of keys) {
    if (!KEY_RE.test(key) || key.slice(0, key.lastIndexOf('-')) !== cfg.keyPrefix) continue;
    const n = Number(key.slice(key.lastIndexOf('-') + 1));
    const r = await issues('GET', `/repos/${cfg.tracker.owner}/${cfg.tracker.name}/issues/${n}`);
    if (r.status === 404 || r.status === 410) continue;
    if (r.status !== 200) throw new Refusal('tracker-unreadable');
    const s = statusOf(r.data, cfg, n);
    if (s !== null) statuses[key] = s;
  }
  return statuses;
}

async function write(issues, cfg, action) {
  const n = Number(action.key.slice(action.key.lastIndexOf('-') + 1));
  const base = `/repos/${cfg.tracker.owner}/${cfg.tracker.name}/issues/${n}`;
  const c = await issues('POST', `${base}/comments`, { body: action.comment });
  if (c.status !== 201) throw new Refusal('comment-refused');
  const state = action.kind === 'complete' ? { state: 'closed', state_reason: 'completed' } : { state: 'open' };
  const p = await issues('PATCH', base, state);
  if (p.status !== 200) throw new Refusal('state-refused');
}

// ---- the run ----

/** One release-mark run. Returns the lines it logs (keys and codes only). */
export async function run(env) {
  const cfg = readConfig(env);
  const repoApi = client(cfg.apiUrl, cfg.token);
  const { current, previous } = await findDeployments(repoApi, cfg.repo, cfg.environment, cfg.deploySha);
  const version = versionAt(current.sha, cfg.tagPrefix);
  const previousVersion = previous === null ? null : versionAt(previous.sha, cfg.tagPrefix);
  const base = { app: cfg.app, version, previousVersion, appRoot: cfg.appRoot };
  const log = [`deployment ${cfg.app}@${version}, previous ${previousVersion ?? 'none'}`];

  // Direction first, so a redeploy reads no history; the commits taken out for an older version.
  const probe = planReleaseMark({ ...base, commits: [], statuses: {} });
  if (!probe.ok) throw new Refusal(probe.refused);
  if (probe.direction === 'redeploy') return [...log, 'redeploy: nothing to mark'];
  const commits =
    probe.direction === 'forward'
      ? commitsBetween(previous?.sha ?? null, current.sha)
      : commitsBetween(current.sha, previous.sha);

  // Every key named, then every status read, then the plan: no write before the last read.
  const keys = planReleaseMark({ ...base, commits, statuses: {} });
  if (!keys.ok) throw new Refusal(keys.refused);
  const named = [...new Set(keys.skipped.map((s) => s.key))].sort();
  if (named.length === 0) return [...log, `${probe.direction}: no item named`];

  const issues = client(cfg.apiUrl, await trackerToken(cfg));
  try {
    const statuses = await readStatuses(issues, cfg, named);
    const plan = planReleaseMark({ ...base, commits, statuses });
    if (!plan.ok) throw new Refusal(plan.refused);
    for (const a of plan.actions) {
      await write(issues, cfg, a);
      log.push(`${a.kind} ${a.key}`);
    }
    for (const s of plan.skipped) log.push(`skip ${s.key} ${s.reason}`);
    return log;
  } finally {
    await issues('DELETE', '/installation/token').catch(() => undefined);
  }
}

async function main() {
  try {
    const lines = await run(process.env);
    for (const l of lines) console.log(l);
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## release-mark\n\n${lines.map((l) => `- ${l}`).join('\n')}\n`);
    }
  } catch (e) {
    // Codes only: never a response body, a commit message or a key file.
    console.error(`release-mark: refused: ${e instanceof Refusal ? e.code : 'error'}`);
    if (!(e instanceof Refusal)) console.error(e instanceof Error ? e.name : 'unknown');
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
