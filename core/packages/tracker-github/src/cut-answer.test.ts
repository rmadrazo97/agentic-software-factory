// As the forge adapter's: an answer the network cuts mid-body arrives as '' with status 200 and its
// ETag, and `paginate` reads '' as an empty page. Over a real local server.
import { generateKeyPairSync } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitHubTracker } from './tracker.js';

const OWNER = { id: 1001, login: 'owner', type: 'User' };
const at = '2026-12-01T10:00:00Z';
const label = (id: number, event: string) => ({
  id,
  event,
  label: { name: 'factory:accept' },
  actor: OWNER,
  created_at: `2026-12-01T10:0${id}:00Z`,
});

describe('a tracker answer cut mid-body', () => {
  let server: Server;
  /** The last part of the paths whose answers are cut. */
  let cut: string[];
  /** App tokens left to cut. */
  let cutTokens: number;

  beforeEach(async () => {
    cut = [];
    cutTokens = 0;
    server = createServer((req, res) => {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const url = new URL(req.url ?? '', base);
      const json = { 'content-type': 'application/json; charset=utf-8' };
      const send = (status: number, body: unknown) => void res.writeHead(status, json).end(JSON.stringify(body));
      if (url.pathname.endsWith('/installation')) return send(200, { id: 7, permissions: { issues: 'read' } });
      if (url.pathname.endsWith('/access_tokens')) {
        const token = { token: 'ghs_fake', expires_at: new Date(Date.now() + 3_600_000).toISOString() };
        if (cutTokens === 0) return send(201, token);
        cutTokens -= 1;
        const whole = JSON.stringify(token);
        res.writeHead(201, { ...json, 'content-length': String(whole.length) });
        return void res.write(whole.slice(0, 20), () => res.destroy());
      }
      expect(req.headers.authorization).toBe('token ghs_fake');
      const issue = {
        id: 70,
        number: 7,
        title: 't',
        body: '',
        state: 'open',
        labels: [{ name: 'factory' }],
        user: OWNER,
        created_at: at,
        updated_at: at,
        html_url: 'https://github.com/acme/tracker/issues/7',
        repository_url: `${base}/repos/acme/tracker`,
        url: `${base}/repos/acme/tracker/issues/7`,
      };
      const last = url.pathname.split('/').pop() + (url.searchParams.get('page') === '2' ? '2' : '');
      const answers: Record<string, unknown> = {
        '7': issue,
        issues: [issue],
        comments: [{ id: 1, user: OWNER, body: '/accept', created_at: at, updated_at: at }],
        // The label was put on, and taken off again on the second page.
        events: [label(1, 'labeled')],
        events2: [label(2, 'unlabeled')],
      };
      const link = last === 'events' ? { link: `<${base}${url.pathname}?page=2>; rel="next"` } : {};
      const headers = { ...json, etag: '"1"', ...link };
      if (req.headers['if-none-match'] === '"1"') return void res.writeHead(304, headers).end();
      const body = JSON.stringify(answers[last]);
      if (!cut.includes(last)) return void res.writeHead(200, headers).end(body);
      res.writeHead(200, { ...headers, 'content-length': String(body.length) });
      res.write(body.slice(0, -1), () => res.destroy());
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  });

  const tracker = () =>
    new GitHubTracker({
      appId: 1,
      privateKey: generateKeyPairSync('rsa', { modulusLength: 2048 })
        .privateKey.export({ type: 'pkcs1', format: 'pem' })
        .toString(),
      repo: { owner: 'acme', name: 'tracker' },
      apiBaseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    });

  it.each([
    ['comments', (t: GitHubTracker) => t.comments('GH-7', new Date('2026-11-01T00:00:00Z'))],
    ['comments', (t: GitHubTracker) => t.acceptSignals('GH-7')],
    // Short of its second page, the list says that the accept label still stands.
    ['events2', (t: GitHubTracker) => t.acceptSignals('GH-7')],
    ['issues', (t: GitHubTracker) => t.changedSince(null)],
  ])('%s: the read throws, and nothing is remembered', async (path, read) => {
    const whole = await read(tracker());
    const t = tracker();
    cut = [path];
    for (let i = 0; i < 2; i += 1) await expect(read(t)).rejects.toMatchObject({ code: 'unavailable' });
    cut = [];
    for (let i = 0; i < 2; i += 1) expect(await read(t)).toEqual(whole);
  });

  it('a cut App token fails that call alone: the next one gets a new token, and no error holds any of it', async () => {
    const t = tracker();
    cutTokens = 1;
    const e = await t.acceptSignals('GH-7').catch((x: unknown) => x);
    expect(e).toMatchObject({ name: 'TrackerError', code: 'unavailable' });
    expect(`${(e as Error).stack} ${JSON.stringify(e)}`).not.toContain('ghs');
    expect(await t.acceptSignals('GH-7')).toHaveLength(1);
  });

  it('the label that was taken off is no accept', async () => {
    expect((await tracker().acceptSignals('GH-7')).map((s) => s.kind)).toEqual(['comment']);
  });
});
