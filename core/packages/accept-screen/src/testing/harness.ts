// One page on loopback, wired to the fake IdP and the stub service, for the tests.
import { createServer } from 'node:net';
import type { DraftBrief } from '@asf/api';
import { type AcceptScreenLimits, type ChatPagesPort, resolveAcceptScreen } from '../config.js';
import { type RunningAcceptScreen, startAcceptScreen } from '../server.js';
import { type BrowserResponse, TestBrowser } from './browser.js';
import { FakeIdp } from './fake-idp.js';
import { StubService } from './stub-service.js';

export const OWNER = { id: 1001, login: 'Owner-Person' } as const;
export const STRANGER = { id: 2002, login: 'someone-else' } as const;
export const IDENTITY_CLIENT = { clientId: 'Iv1.identityonly01', clientSecret: 'identity-secret-value' } as const;
export const FACTORY_CLIENT = { clientId: 'Iv1.factoryapp0001', clientSecret: 'factory-secret-value' } as const;
export const KEY = 'ASF-12';

export const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'Fix the login redirect',
  intent: 'After sign-in the user lands on /home instead of the page they asked for.',
  acceptance: ['Signing in from /orders/7 returns to /orders/7', 'Existing login tests still pass'],
  questions: [],
};

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen({ host: '127.0.0.1', port: 0 }, () => {
      const a = s.address();
      const port = typeof a === 'object' && a ? a.port : 0;
      s.close(() => resolve(port));
    });
  });
}

export interface Harness {
  idp: FakeIdp;
  service: StubService;
  page: RunningAcceptScreen;
  origin: string;
  browser: TestBrowser;
  clock: { t: number };
  events: { event: string; fields: Record<string, string | number | boolean> }[];
  /** A fresh browser (no cookies) on the page's origin. */
  newBrowser(): TestBrowser;
  /** Sign-in from the link of `key` as `login`; returns the callback's answer. */
  signIn(browser: TestBrowser, login: string, key?: string): Promise<BrowserResponse>;
  close(): Promise<void>;
}

export async function startHarness(
  o: { limits?: Partial<AcceptScreenLimits>; chat?: ChatPagesPort } = {},
): Promise<Harness> {
  const idp = await FakeIdp.start();
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  idp.addClient({ ...IDENTITY_CLIENT, kind: 'github-app', callbackUrl: `${origin}/callback` });
  idp.addClient({ ...FACTORY_CLIENT, kind: 'github-app' });
  idp.addUser(OWNER);
  idp.addUser(STRANGER);
  const service = new StubService({
    owner: OWNER,
    apiBaseUrl: idp.apiBaseUrl,
    identityClientId: IDENTITY_CLIENT.clientId,
  });
  service.addItem(KEY, 'shop', BRIEF, ['stripe-test']);
  const clock = { t: Date.now() };
  const events: Harness['events'] = [];
  const options = resolveAcceptScreen(
    { url: origin, oauthClient: 'accept-identity', listen: { host: '127.0.0.1', port } },
    {
      credential: (name) => (name === 'accept-identity' ? { kind: 'github-app', ...IDENTITY_CLIENT } : null),
      factoryClientId: FACTORY_CLIENT.clientId,
      owner: OWNER,
      backend: service,
      idp: { webBaseUrl: idp.baseUrl, apiBaseUrl: idp.apiBaseUrl },
      now: () => clock.t,
      log: (event, fields = {}) => events.push({ event, fields }),
      ...(o.limits ? { limits: o.limits } : {}),
      // v1.x CHT: the chat pages (link, install), when a test passes them.
      ...(o.chat ? { chat: o.chat } : {}),
    },
  );
  if (!options) throw new Error('accept screen is off');
  const page = await startAcceptScreen(options);
  const browser = new TestBrowser(origin);
  return {
    idp,
    service,
    page,
    origin,
    browser,
    clock,
    events,
    newBrowser: () => new TestBrowser(origin),
    async signIn(b, login, key = KEY) {
      idp.signInAs(login);
      const start = await b.post(`${origin}/sign-in`, { key });
      if (start.status !== 303 || !start.location) return start;
      const approved = await b.get(start.location);
      if (approved.status !== 302 || !approved.location) return approved;
      const cb = await b.get(approved.location);
      const m = cb.location ? /^(.*\/s\/[A-Za-z0-9_-]{43})\//.exec(cb.location) : null;
      if (m?.[1]) b.sessionBase = m[1];
      return cb;
    },
    async close() {
      await page.close();
      await idp.close();
    },
  };
}
