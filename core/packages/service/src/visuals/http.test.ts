// AU-19: `GET /v1/items/<key>/visuals[/<name>]` on the loopback API. Same guards as every route
// (a door's token, no browser `Origin`); the raw body goes with the CSP for a sandboxed iframe and
// `nosniff`; not found while the pack is not pinned; and absent the option, not served at all.
import { ApiError, HTTP_ACTION_NAMES, type HttpActionName, type ItemVisualsView, VISUAL_HTML_CSP } from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import { ACTION_OWNERS, type ActionHandler, type ServiceLogger } from '../context.js';
import { createHttpApi, type HttpApi } from '../http.js';

const TOKEN = 'T'.repeat(48);
const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };
const MOCK = '<!doctype html><html><body><p>Mock</p></body></html>';
const VIEW: ItemVisualsView = {
  key: 'ASF-3',
  visuals: [
    {
      name: 'flow',
      kind: 'mermaid',
      stepKind: 'triage',
      bytes: 22,
      createdAt: '2026-12-05T00:00:00.000Z',
      body: 'flowchart LR\n  A --> B',
    },
    {
      name: 'mock',
      kind: 'html',
      stepKind: 'spec',
      bytes: MOCK.length,
      createdAt: '2026-12-05T00:00:00.000Z',
      body: MOCK,
    },
  ],
};

let api: HttpApi | null = null;
afterEach(async () => {
  await api?.close();
  api = null;
});

async function serve(visuals?: (key: string) => Promise<ItemVisualsView>): Promise<string> {
  api = createHttpApi({
    apiToken: TOKEN,
    owner: { login: 'octo', id: 4242 },
    log: quiet,
    ...(visuals ? { visuals } : {}),
  });
  for (const name of HTTP_ACTION_NAMES) {
    const h: ActionHandler<HttpActionName> = async () => ({}) as never;
    api.forModule(ACTION_OWNERS[name]).handle(name, h);
  }
  return api.listen(0);
}

const get = (url: string, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }) =>
  fetch(url, { headers });

describe('GET /v1/items/<key>/visuals', () => {
  it('serves the list as JSON with nosniff, under the door token', async () => {
    const url = await serve(async () => VIEW);
    const res = await get(`${url}/v1/items/ASF-3/visuals`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-type')).toMatch(/^application\/json/);
    expect(await res.json()).toEqual(VIEW);
  });

  it('serves an HTML mock raw with the sandbox CSP, nosniff and text/html', async () => {
    const url = await serve(async () => VIEW);
    const res = await get(`${url}/v1/items/ASF-3/visuals/mock`);
    expect(res.status).toBe(200);
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toBe(VISUAL_HTML_CSP);
    expect(csp.startsWith("default-src 'none'; style-src 'unsafe-inline'; img-src data:")).toBe(true);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-type')).toMatch(/^text\/html; charset=utf-8/);
    expect(await res.text()).toBe(MOCK);
    const mermaid = await get(`${url}/v1/items/ASF-3/visuals/flow`);
    expect(mermaid.headers.get('content-type')).toMatch(/^text\/plain/);
    expect(mermaid.headers.get('content-security-policy')).toBe(VISUAL_HTML_CSP);
  });

  it('refuses no token, a browser Origin, a bad key or name, and an unknown visual', async () => {
    const url = await serve(async () => VIEW);
    expect((await get(`${url}/v1/items/ASF-3/visuals`, {})).status).toBe(401);
    expect(
      (await get(`${url}/v1/items/ASF-3/visuals`, { authorization: `Bearer ${TOKEN}`, origin: 'https://evil.example' }))
        .status,
    ).toBe(403);
    expect((await get(`${url}/v1/items/nope/visuals`)).status).toBe(400);
    expect((await get(`${url}/v1/items/ASF-3/visuals/..%2Fx`)).status).toBe(400);
    expect((await get(`${url}/v1/items/ASF-3/visuals/other`)).status).toBe(404);
  });

  it('reads as not found while the pack is not pinned', async () => {
    const url = await serve(async () => {
      throw new ApiError('not-found', 'no such action');
    });
    const res = await get(`${url}/v1/items/ASF-3/visuals`);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('not-found');
  });

  it('absent the option, the routes are not served (X-1)', async () => {
    const url = await serve();
    expect((await get(`${url}/v1/items/ASF-3/visuals`)).status).toBe(404);
  });
});
