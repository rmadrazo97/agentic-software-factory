// AU-20: `GET /v1/items/<key>/explain[.json]` on the loopback API (same guards as every route: a
// door's token, no browser `Origin`), the page under its hash-pinned CSP, and, where a browser is
// installed, the page itself in Chromium: a hostile label renders as text, the script runs under the
// CSP, a click expands a box in place and the referenced lines are highlighted.
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import {
  ApiError,
  type ExplainView,
  HTTP_ACTION_NAMES,
  type HttpActionName,
  type PersonLevel,
  USER_TOKEN_HEADER,
  type VerifiedUser,
} from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import { ACTION_OWNERS, type ActionHandler, type ServiceLogger } from '../context.js';
import { createHttpApi, type HttpApi } from '../http.js';
import { explainViewer, renderExplainPage, withoutCode } from './explain.js';

const TOKEN = 'T'.repeat(48);
const CONSOLE_TOKEN = 'C'.repeat(48);
const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };
const NASTY = '</script><img src=x onerror="window.pwned=1">';

const VIEW: ExplainView = {
  key: 'ASF-3',
  stepKind: 'verify',
  head: 'a'.repeat(40),
  createdAt: '2026-12-05T00:00:00.000Z',
  doc: {
    version: 1,
    title: 'Pay now',
    summary: 'Pays an invoice.',
    root: {
      id: 'pay',
      label: 'Pay now',
      kind: 'block',
      explain: 'Takes the payment.',
      children: [
        {
          id: 'take',
          label: 'Takes the payment',
          kind: 'block',
          explain: 'Checks and charges.',
          detail: 'Engineers: idempotent charge.',
          children: [
            {
              id: 'check',
              label: NASTY.slice(0, 40),
              kind: 'step',
              explain: NASTY,
              refs: [{ file: 'src/pay.ts', start: 3, end: 4 }],
            },
            { id: 'charge', label: 'Charges once', kind: 'step', explain: 'Charges.' },
          ],
          flow: [{ from: 'check', to: 'charge', label: 'approved' }],
        },
        { id: 'receipt', label: 'Shows the receipt', kind: 'io', explain: 'Shows it.' },
      ],
      flow: [{ from: 'take', to: 'receipt' }],
    },
  },
  code: [
    {
      file: 'src/pay.ts',
      start: 3,
      end: 4,
      firstLine: 1,
      text: 'line 1\nline 2\n</script><script>window.pwned=2</script>\nline 4\nline 5',
    },
  ],
};

let api: HttpApi | null = null;
afterEach(async () => {
  await api?.close();
  api = null;
});

async function serve(explain?: (key: string) => Promise<ExplainView>): Promise<string> {
  api = createHttpApi({
    apiToken: TOKEN,
    owner: { login: 'octo', id: 4242 },
    log: quiet,
    ...(explain ? { explain } : {}),
  });
  for (const name of HTTP_ACTION_NAMES) {
    const h: ActionHandler<HttpActionName> = async () => ({}) as never;
    api.forModule(ACTION_OWNERS[name]).handle(name, h);
  }
  return api.listen(0);
}
const get = (url: string, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }) =>
  fetch(url, { headers });

describe('GET /v1/items/<key>/explain[.json]', () => {
  it('the view as JSON, nosniff, under the door token', async () => {
    const url = await serve(async () => VIEW);
    const res = await get(`${url}/v1/items/ASF-3/explain.json`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-type')).toMatch(/^application\/json/);
    expect(await res.json()).toEqual(VIEW);
  });

  it('the page: text/html, the hash-pinned CSP (no unsafe-inline), nosniff, no-store', async () => {
    const url = await serve(async () => VIEW);
    const res = await get(`${url}/v1/items/ASF-3/explain`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/html; charset=utf-8/);
    const csp = res.headers.get('content-security-policy') ?? '';
    const v = explainViewer();
    expect(csp).toBe(`${v.metaCsp}; frame-ancestors 'none'; sandbox allow-scripts`);
    expect(csp).toContain(`script-src ${v.scriptHash}`);
    expect(csp).not.toContain('unsafe-inline');
    expect(csp.startsWith("default-src 'none'")).toBe(true);
    expect(csp).toContain('img-src data:');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.text()).toBe(renderExplainPage(VIEW));
  });

  it('refuses without the token, with a browser Origin, a bad key; passes the reader’s not-found', async () => {
    const url = await serve(async (key) => {
      if (key !== 'ASF-3') throw new ApiError('not-found', 'no explainer for this item', 'unknown-visual');
      return VIEW;
    });
    expect((await get(`${url}/v1/items/ASF-3/explain`, {})).status).toBe(401);
    expect(
      (await get(`${url}/v1/items/ASF-3/explain`, { authorization: `Bearer ${TOKEN}`, origin: 'http://evil.test' }))
        .status,
    ).toBeGreaterThanOrEqual(400);
    expect((await get(`${url}/v1/items/not-a-key/explain.json`)).status).toBe(400);
    expect((await get(`${url}/v1/items/ASF-4/explain`)).status).toBe(404);
  });

  it('not served at all without the option (a default install)', async () => {
    const url = await serve();
    expect((await get(`${url}/v1/items/ASF-3/explain`)).status).toBe(404);
    expect((await get(`${url}/v1/items/ASF-3/explain.json`)).status).toBe(404);
  });
});

// AU-20 review M1: the routes are read at `status` (Propose, perhaps any member), so the code
// excerpts of a private repository are served at Build or above only; below, the tree and text.
describe('GET /v1/items/<key>/explain[.json]: code excerpts at Build or above only', () => {
  const PEOPLE: Record<string, VerifiedUser> = {
    ghu_propose: { login: 'pat', id: 7 },
    ghu_build: { login: 'bea', id: 8 },
    ghu_stranger: { login: 'sam', id: 9 },
  };
  const LEVEL: Record<number, PersonLevel> = { 4242: 'ship', 7: 'propose', 8: 'build' };
  const asked: string[] = [];
  async function servePeople(): Promise<string> {
    asked.length = 0;
    api = createHttpApi({
      apiToken: TOKEN,
      consoleApiToken: CONSOLE_TOKEN,
      owner: { login: 'octo', id: 4242 },
      log: quiet,
      explain: async () => VIEW,
      verifyUser: async (t) => {
        const u = PEOPLE[t];
        if (!u) throw Object.assign(new Error('bad'), { code: 'bad-token' });
        return u;
      },
      authorizeCall: async (who, action) => {
        asked.push(action);
        const level = LEVEL[who.forgeId];
        if (!level) return { ok: false, rule: 'not-a-member' };
        return {
          ok: true,
          person: { opaqueId: `00000000-0000-4000-8000-${String(who.forgeId).padStart(12, '0')}`, level },
        };
      },
    });
    for (const name of HTTP_ACTION_NAMES) {
      const h: ActionHandler<HttpActionName> = async () => ({}) as never;
      api.forModule(ACTION_OWNERS[name]).handle(name, h);
    }
    return api.listen(0);
  }
  const as = (token?: string) => ({
    authorization: `Bearer ${TOKEN}`,
    ...(token ? { [USER_TOKEN_HEADER]: token } : {}),
  });

  it('a Propose holder gets the tree and text, every excerpt without code; on the page as well', async () => {
    const url = await servePeople();
    const json = await get(`${url}/v1/items/ASF-3/explain.json`, as('ghu_propose'));
    expect(json.status).toBe(200);
    const body = (await json.json()) as ExplainView;
    expect(body).toEqual(withoutCode(VIEW));
    expect(body.doc).toEqual(VIEW.doc);
    expect(body.code.map((c) => c.text)).toEqual([null]);
    const page = await get(`${url}/v1/items/ASF-3/explain`, as('ghu_propose'));
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toBe(renderExplainPage(withoutCode(VIEW)));
    expect(html).not.toContain('line 2');
    expect(asked).toEqual(['status', 'status']);
  });

  it('a Build holder and the owner’s door token get the code', async () => {
    const url = await servePeople();
    expect(await (await get(`${url}/v1/items/ASF-3/explain.json`, as('ghu_build'))).json()).toEqual(VIEW);
    expect(await (await get(`${url}/v1/items/ASF-3/explain.json`, as())).json()).toEqual(VIEW);
    expect(await (await get(`${url}/v1/items/ASF-3/explain`, as('ghu_build'))).text()).toBe(renderExplainPage(VIEW));
  });

  it('a non-member is refused, nothing served', async () => {
    const url = await servePeople();
    const res = await get(`${url}/v1/items/ASF-3/explain.json`, as('ghu_stranger'));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await res.text()).not.toContain('Pay now');
  });

  it('the console door (2026-12-16) reads it at the signed-in person’s level; its token alone reads as the owner', async () => {
    const url = await servePeople();
    const con = (token?: string) => ({
      authorization: `Bearer ${CONSOLE_TOKEN}`,
      ...(token ? { [USER_TOKEN_HEADER]: token } : {}),
    });
    const propose = await get(`${url}/v1/items/ASF-3/explain.json`, con('ghu_propose'));
    expect(propose.status).toBe(200);
    expect(await propose.json()).toEqual(withoutCode(VIEW));
    expect(await (await get(`${url}/v1/items/ASF-3/explain`, con('ghu_build'))).text()).toBe(renderExplainPage(VIEW));
    expect(await (await get(`${url}/v1/items/ASF-3/explain.json`, con())).json()).toEqual(VIEW);
    // Any other `GET` stays off the console door.
    const health = await get(`${url}/healthz`, con());
    expect(health.status).toBe(403);
    expect(((await health.json()) as { error: { rule: string } }).error.rule).toBe('door');
  });
});

// ---- in a real browser, when one is installed (Chromium ships with the dev image) ----

function loadPlaywright(): { chromium: { launch(): Promise<unknown> } } | null {
  try {
    return createRequire(import.meta.url)('playwright');
  } catch {
    return null;
  }
}
const playwright = loadPlaywright();

describe.skipIf(playwright === null)('the page in Chromium', () => {
  let server: Server | null = null;
  afterEach(async () => {
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
    server = null;
  });

  it('renders a hostile label as text, runs under its CSP, expands in place and highlights the code', async () => {
    const html = renderExplainPage(VIEW);
    const headers = {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': `${explainViewer().metaCsp}; frame-ancestors 'none'; sandbox allow-scripts`,
    };
    server = createServer((_req, res) => {
      res.writeHead(200, headers);
      res.end(html);
    });
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as AddressInfo).port;
    // biome-ignore lint/suspicious/noExplicitAny: the Playwright types are not a dependency of this package.
    const browser: any = await playwright?.chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
      const problems: string[] = [];
      page.on('console', (m: { type(): string; text(): string }) => {
        if (m.type() === 'error') problems.push(m.text());
      });
      page.on('pageerror', (e: Error) => problems.push(e.message));
      await page.goto(`http://127.0.0.1:${port}/`);
      await page.waitForSelector('g.node[data-id="take"]');
      expect(problems).toEqual([]);
      // The hostile strings are text; nothing ran, no image element exists.
      expect(await page.evaluate(() => (globalThis as unknown as { pwned?: number }).pwned)).toBeUndefined();
      expect(await page.locator('img').count()).toBe(0);
      expect(await page.locator('#title').textContent()).toBe('Pay now');
      // Click to expand in place; the hostile label is an SVG text node.
      await page.click('g.node[data-id="take"]');
      await page.waitForSelector('g.node[data-id="check"]');
      expect(await page.locator('g.node[data-id="take"]').getAttribute('aria-expanded')).toBe('true');
      expect(await page.locator('g.node[data-id="check"] text.lbl').textContent()).toBe(NASTY.slice(0, 40));
      // Keyboard: Enter on the focused box selects it; the panel shows its explanation and the code.
      await page.focus('g.node[data-id="check"]');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.code');
      expect(await page.locator('#panel .explain').textContent()).toBe(NASTY);
      expect(await page.locator('.code .ln.hl').count()).toBe(2);
      expect(await page.locator('.code .ln.hl .n').allTextContents()).toEqual(['3', '4']);
      expect(await page.locator('.code .ln.hl .s').first().textContent()).toBe(
        '</script><script>window.pwned=2</script>',
      );
      expect(await page.evaluate(() => (globalThis as unknown as { pwned?: number }).pwned)).toBeUndefined();
      // Breadcrumbs go back up; Escape collapses.
      expect(await page.locator('nav.crumbs button').allTextContents()).toEqual([
        'Pay now',
        'Takes the payment',
        NASTY.slice(0, 40),
      ]);
      // Zoom buttons change the scale.
      await page.click('#zin');
      expect(await page.locator('#zreset').textContent()).not.toBe('100%');
      expect(problems).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 60_000);
});
