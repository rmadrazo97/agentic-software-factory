// Remote MCP door (spec 3.1, 7): a normal Claude chat at the factory, end to end. The reference
// client signs in the way claude.ai does with "your own OAuth client": the public listener's
// metadata (reached through the tunnel stand-in, with the public Host) names the issuer; PKCE with
// the remote door App's client ID and its client secret; then it reads `status` through the public
// listener. Only the three read tools are listed, and their answers are fields only.
import { MCP_PUBLIC_TOOLS } from '@asf/api';
import { callDoorTool, listDoorTools, signInToDoor } from '@asf/mcp';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { tool } from './support/mcp.js';
import { PUBLIC_ORIGIN, REMOTE_CLIENT_ID, REMOTE_REDIRECT_URL, tunnelFetch } from './support/remote-mcp.js';
import { OWNER } from './support/repo.js';
import { World } from './support/world.js';

/** The owner's browser at the fake GitHub: approved at once, redirected with the code. */
async function browse(u: URL): Promise<string> {
  const r = await fetch(u, { redirect: 'manual' });
  return new URL(r.headers.get('location') ?? '').searchParams.get('code') ?? '';
}

describe.skipIf(!hasDatabase)('(rm) the remote MCP door', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('(rm) the reference client signs in at the fake issuer with the client secret and reads status', async () => {
    w = await World.create('rm', { remoteMcp: true });
    const idp = w.remoteIdp;
    const listener = w.svc.mcpPublicUrl;
    if (!idp || !listener) throw new Error('the remote MCP door is not on');
    expect(listener).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    const key = await w.request();
    const url = `${PUBLIC_ORIGIN}/mcp`;
    const fetch = tunnelFetch(PUBLIC_ORIGIN, listener);
    const signIn = { url, clientId: REMOTE_CLIENT_ID, redirectUrl: REMOTE_REDIRECT_URL, browse, fetch };

    // No token: a 401 naming the public metadata URL, never built from the Host.
    expect(await callDoorTool({ url, token: null, name: 'status', fetch })).toEqual({
      ok: false,
      refusal: 'no-token',
    });

    // Without the client secret GitHub issues nothing (an attacker's connector has no secret).
    await expect(signInToDoor(signIn)).rejects.toThrow();
    expect(idp.secretRefused).toBeGreaterThan(0);
    expect(idp.issued).toBe(0);

    // With it: a GitHub App user token of the remote door App.
    const bearer = await signInToDoor({ ...signIn, clientSecret: idp.clientSecret });
    expect(bearer).toMatch(/^ghu_[0-9a-f]{48}$/);
    expect(idp.issued).toBe(1);

    // Exactly the three read tools.
    const listed = await listDoorTools({ url, token: bearer, fetch });
    expect(listed.map((t) => t.name).sort()).toEqual([...MCP_PUBLIC_TOOLS].sort());

    // `status` with no key: health as states, every open item as key, state and reason code.
    const all = await callDoorTool({ url, token: bearer, name: 'status', fetch });
    if (!all.ok) throw new Error(`status refused: ${JSON.stringify(all)}`);
    const factory = all.value as { kind: string; items: { key: string; state: string; consoleUrl: string }[] };
    expect(factory.kind).toBe('factory');
    const row = factory.items.find((i) => i.key === key);
    expect(row).toMatchObject({ key, app: w.app, state: 'triaged' });
    expect(row?.consoleUrl).toBe(`${PUBLIC_ORIGIN}/#app/${w.app}/inbox/${key}`);
    // Fields only: the request's text and the brief's title are nowhere in the answer.
    const text = JSON.stringify(all.value);
    expect(text).not.toContain('--json flag');
    expect(text).not.toMatch(/"title"|"intent"|"brief"/);

    // `status` with the key, and `whoami`.
    const one = await callDoorTool({ url, token: bearer, name: 'status', args: { key }, fetch });
    expect(one).toMatchObject({ ok: true, value: { kind: 'item', item: { key, state: 'triaged' } } });
    const needs = await callDoorTool({ url, token: bearer, name: 'needs_you', fetch });
    expect(needs).toMatchObject({ ok: true, value: { rows: expect.any(Array) } });
    const me = await callDoorTool({ url, token: bearer, name: 'whoami', fetch });
    expect(me).toMatchObject({ ok: true, value: { login: OWNER.login, owner: true } });

    // Nothing that changes anything is served here.
    for (const name of ['request', 'kill', 'accept', 'raise', 'settings_propose']) {
      const r = await callDoorTool({ url, token: bearer, name, args: { key, app: w.app, text: 'x' }, fetch });
      expect(r, name).toEqual({ ok: false, refusal: 'unknown-tool' });
    }

    // The remote door token is refused on the loopback door: one App, one audience. (The loopback
    // door answers a forge-refused bearer `expired`, its `door.auth` outcome is `bad-token`.)
    expect(await tool(w, bearer, 'status')).toEqual({ ok: false, refusal: 'expired' });

    // The operator log names the public listener; the token is in no line.
    const lines = w.log.lines
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((l) => l.event === 'door.auth' && l.listener === 'public');
    expect(lines.map((l) => l.outcome)).toEqual(expect.arrayContaining(['no-token', 'ok']));
    expect(w.log.lines.join('\n')).not.toContain(bearer);
    expect(w.log.lines.join('\n')).not.toContain(idp.clientSecret);
  }, 120_000);
});
