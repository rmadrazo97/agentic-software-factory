// v1.x ACC scenario E-ACC-a (plan-v1.x §4 "ACC"; wave 1 wiring): Slack request, link, accept on the
// page, merge. The page is the real `@asf/accept-screen`, bound by the service only because
// `DeployConfig.accept` is set; GitHub's web flow is the package's fake IdP; the Slack door is the
// real door with `acceptUrl` in its `slack.yaml`. ACC-1: the accept completes in the owner's forge
// session (the service checks the token itself, once); ACC-2: the snapshot shown is the one accepted;
// ACC-3: the link holds the key only and a GET of it changes nothing. Off: no page, no link.
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeIdp, field, TestBrowser } from '@asf/accept-screen/testing';
import { ForgeError } from '@asf/seams';
import { ownerMessage } from '@asf/slack/testing';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { OWNER } from './support/repo.js';
import { startSlackDoor } from './support/slack.js';
import { BRIEF, freePort, World } from './support/world.js';

const CLIENT = { clientId: 'Iv1.acceptpage01', clientSecret: 'accept-page-client-secret-value' };

/** The page's deployment block, its registry entry (the client secret in a 0600 file) and the fake IdP. */
async function acceptPage() {
  const idp = await FakeIdp.start();
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  idp.addClient({ ...CLIENT, kind: 'github-app', callbackUrl: `${origin}/callback` });
  idp.addUser({ ...OWNER });
  const dir = await mkdtemp(join(tmpdir(), 'asf-e2e-accept-'));
  const file = join(dir, 'accept-client-secret');
  await writeFile(file, `${CLIENT.clientSecret}\n`, { mode: 0o600 });
  return {
    idp,
    origin,
    deployExtra: {
      credentials: [
        {
          name: 'accept-identity',
          kind: 'github-app',
          clientId: CLIENT.clientId,
          file,
          owner: 'platform',
          rotatesOn: 'on-departure',
          production: false,
        },
      ],
      accept: { url: origin, oauthClient: 'accept-identity', listen: { host: '127.0.0.1', port } },
    },
    startOptions: { accept: { idp: { webBaseUrl: idp.baseUrl, apiBaseUrl: idp.apiBaseUrl } } },
  };
}

/** The forge checks the page's token as GitHub would: `GET /user` at the same identity provider. */
function forgeKnowsIdpTokens(w: World, idp: FakeIdp): void {
  const verify = w.forge.verifyUserSession.bind(w.forge);
  w.forge.verifyUserSession = async (token: string) => {
    try {
      return await verify(token);
    } catch (e) {
      const r = await fetch(`${idp.apiBaseUrl}/user`, { headers: { authorization: `Bearer ${token}` } });
      if (!r.ok) throw e instanceof ForgeError ? e : new ForgeError('bad-token', 'not accepted');
      const u = (await r.json()) as { login: string; id: number };
      return { login: u.login, id: u.id };
    }
  };
}

describe.skipIf(!hasDatabase)('(cw) E-ACC-a: Slack request, link, accept on the page, merge', () => {
  let w: World;
  let idp: FakeIdp | null = null;
  afterEach(async () => {
    await w?.close();
    await idp?.close();
    idp = null;
  });
  afterAll(dropTemplates);

  it('the hand-over links the page; the owner signs in with GitHub, reads the whole brief, accepts; the run merges', async () => {
    const page = await acceptPage();
    idp = page.idp;
    w = await World.create('cw', { deployExtra: page.deployExtra, startOptions: page.startOptions });
    forgeKnowsIdpTokens(w, page.idp);
    expect(w.svc.accept?.url).toBe(page.origin);
    const d = await startSlackDoor(w, { acceptUrl: page.origin });
    d.slack.take();

    await d.slack.deliver(ownerMessage(`request ${BRIEF.title}`));
    await w.tick();
    const handOver = (await d.poll()).join('\n');
    const link = `${page.origin}/accept/GH-1`;
    expect(handOver).toContain(link);
    expect(handOver).toContain('`factory accept GH-1`');
    expect(handOver).not.toContain(BRIEF.intent);

    // ACC-3: an unfurler (or anyone) fetching the link sees a sign-in button and starts nothing.
    const browser = new TestBrowser(page.origin);
    const unfurl = await new TestBrowser(page.origin).get(link);
    expect(unfurl.status).toBe(200);
    expect(unfurl.body).toContain('Sign in with GitHub');
    expect(unfurl.body).not.toContain(BRIEF.intent);
    expect((await w.item('GH-1')).item.state).toBe('triaged');

    // Sign in with GitHub (the owner), read the whole brief, type the key.
    page.idp.signInAs(OWNER.login);
    const start = await browser.post(`${page.origin}/sign-in`, { key: 'GH-1' });
    const approved = await browser.get(start.location ?? '');
    const cb = await browser.get(approved.location ?? '');
    expect(cb.status).toBe(303);
    const brief = await browser.get(cb.location ?? '');
    expect(brief.status).toBe(200);
    for (const s of [BRIEF.title, BRIEF.intent, ...BRIEF.acceptance]) expect(brief.body).toContain(s);
    const shown = (await w.item('GH-1')).brief;
    expect(field(brief.body, 'sha256')).toBe(shown?.sha256);
    const accepted = await browser.post(cb.location ?? '', {
      csrf: field(brief.body, 'csrf') ?? '',
      nonce: field(brief.body, 'nonce') ?? '',
      version: field(brief.body, 'version') ?? '',
      sha256: field(brief.body, 'sha256') ?? '',
      confirmKey: 'GH-1',
    });
    expect(accepted.status).toBe(200);
    expect(accepted.body).toContain('GH-1 is accepted');
    const queued = await w.item('GH-1');
    expect(queued.item.state).toBe('queued');
    expect(queued.brief?.sha256).toBe(shown?.sha256);
    const acceptedRow = (await w.events()).find((e) => e.event === 'brief.accepted');
    expect(acceptedRow?.data).toMatchObject({ via: 'page', version: 1 });
    expect(await d.poll()).toContain('Cleared: GH-1 brief v1.');

    // The run, to merge, as on the CLI.
    await w.tick();
    await w.ci('GH-1', 'success');
    await w.tick();
    await w.review('GH-1', 'approved');
    await w.tick();
    expect((await d.poll()).join('\n')).toContain('GH-1 → merged');
  }, 90_000);

  it('local mode (decision 80): the page binds on loopback and accepts there too', async () => {
    const page = await acceptPage();
    idp = page.idp;
    w = await World.create('cwlocal', {
      local: true,
      route: 'seat',
      deployExtra: page.deployExtra,
      startOptions: page.startOptions,
    });
    forgeKnowsIdpTokens(w, page.idp);
    await w.client.request({ app: w.app, text: BRIEF.title });
    await w.tick();
    const b = new TestBrowser(page.origin);
    page.idp.signInAs(OWNER.login);
    const start = await b.post(`${page.origin}/sign-in`, { key: 'GH-1' });
    const cb = await b.get((await b.get(start.location ?? '')).location ?? '');
    const brief = await b.get(cb.location ?? '');
    const r = await b.post(cb.location ?? '', {
      csrf: field(brief.body, 'csrf') ?? '',
      nonce: field(brief.body, 'nonce') ?? '',
      version: field(brief.body, 'version') ?? '',
      sha256: field(brief.body, 'sha256') ?? '',
      confirmKey: 'GH-1',
    });
    expect(r.status).toBe(200);
    expect((await w.item('GH-1')).item.state).toBe('queued');
  }, 60_000);

  it('a stranger who signs in gets no session and sees no brief; nothing is accepted', async () => {
    const page = await acceptPage();
    idp = page.idp;
    page.idp.addUser({ id: 777, login: 'someone-else' });
    w = await World.create('cwb', { deployExtra: page.deployExtra, startOptions: page.startOptions });
    forgeKnowsIdpTokens(w, page.idp);
    await w.client.request({ app: w.app, text: BRIEF.title });
    await w.tick();
    const b = new TestBrowser(page.origin);
    page.idp.signInAs('someone-else');
    const start = await b.post(`${page.origin}/sign-in`, { key: 'GH-1' });
    const cb = await b.get((await b.get(start.location ?? '')).location ?? '');
    expect(cb.status).toBe(403);
    expect((await b.get(`${page.origin}/accept/GH-1`)).body).not.toContain(BRIEF.intent);
    expect((await w.item('GH-1')).item.state).toBe('triaged');
  }, 60_000);

  it('off (inv-X-1): without DeployConfig.accept no page is bound and the hand-over has no link', async () => {
    w = await World.create('cwoff');
    expect(w.svc.accept?.url ?? null).toBeNull();
    const d = await startSlackDoor(w);
    d.slack.take();
    await d.slack.deliver(ownerMessage(`request ${BRIEF.title}`));
    await w.tick();
    const handOver = (await d.poll()).join('\n');
    expect(handOver).toContain('accept it on the CLI: `factory accept GH-1`');
    expect(handOver).not.toContain('/accept/GH-1');
  }, 60_000);

  it('X-4: an accept block naming no registry entry refuses the start, naming accept', async () => {
    const page = await acceptPage();
    idp = page.idp;
    await expect(
      World.create('cwbad', {
        deployExtra: { accept: { ...page.deployExtra.accept, oauthClient: 'no-such-entry' } },
        startOptions: page.startOptions,
      }),
    ).rejects.toThrow(/accept/);
  }, 60_000);
});
