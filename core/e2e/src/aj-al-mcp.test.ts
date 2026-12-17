// Scenarios (aj), (ak), (al), plan-v0.3 §3.6 to §3.8 and §9, invariants 13 (extended), 27, 28:
// the MCP door behind the owner's forge session, accept by hand-over on MCP and Slack.
// (aj) Sign-in at the fake IdP, then `request` and `answer` with tools; the `accept` tool returns
//      the hand-over and no run exists; `factory accept` (the CLI's forge session) then starts it.
// (ak) No token, another user's, an expired one, an `asfs.` token and an `Origin` header each call
//      nothing. `accept` with a valid owner bearer, and with a run token, changes nothing.
//      `/session` lists no mutating tool.
// (al) Every action answers on all three doors; MCP and Slack `accept` return the same hand-over;
//      Slack `retry` starts a run.
import {
  ACTIONS,
  acceptCommand,
  HTTP_ACTION_NAMES,
  MCP_ACTION_NAMES,
  MCP_SERVER_NAME,
  MCP_SESSION_ACTION_NAMES,
} from '@asf/api';
import { FAKE_CLAUDE_CRITERION } from '@asf/seams/fakes';
import { ownerMessage } from '@asf/slack/testing';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { sessionUrl, signIn, tool, tools, value } from './support/mcp.js';
import { OWNER, STRANGER } from './support/repo.js';
import { startSlackDoor } from './support/slack.js';
import { passingReview, routedBrief, World } from './support/world.js';

const SPEC_BRIEF = routedBrief('spec', FAKE_CLAUDE_CRITERION);
const ACCEPT_HANDOVER_KEYS = ['command', 'criteria', 'key', 'questions', 'route', 'title'];

/**
 * The `door.auth` rows' outcomes, in order, once `n` of them are written (or the deadline passes).
 * The door answers before its refusal row is inserted (`door-auth-log.ts` writes them one after
 * another, off the request path), so on a loaded machine a read right after the calls can come
 * before the inserts.
 */
async function doorAuthOutcomes(w: World, n: number, timeoutMs = 15_000): Promise<string[]> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const auth = (await w.events())
      .filter((e) => e.event === 'door.auth')
      .map((e) => (e.data as { outcome: string }).outcome);
    if (auth.length >= n || Date.now() >= deadline) return auth;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Every run row and the briefs' statuses: what an accept would change. */
async function acceptState(w: World) {
  const runs = await w.store.listRuns({ limit: 100 });
  const items = await w.store.listWorkItems({ limit: 100 });
  return { runs: runs.map((r) => r.id), items: items.map((i) => `${i.key}:${i.state}`) };
}

describe.skipIf(!hasDatabase)('(aj), (ak), (al) the MCP door', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('(aj) sign in, request and answer with tools; the accept tool hands over; factory accept starts the run', async () => {
    w = await World.create('aj', { oauth: true });
    w.script('ask-questions', { triage: SPEC_BRIEF, verify: passingReview(SPEC_BRIEF.acceptance) });
    const bearer = await signIn(w);
    expect(w.idp?.issued).toBe(1);

    const created = await value<{ key: string }>(
      tool(w, bearer, 'request', { app: w.app, text: 'Write the export spec' }),
    );
    await w.tick();
    const key = created.key;
    expect((await w.item(key)).item.state).toBe('triaged');
    const item = await w.store.getWorkItemByKey(key);
    expect((await w.events()).find((e) => e.event === 'item.created')?.actor).toBe(await w.ownerActor('mcp'));

    // The accept tool hands over: no run, the brief still a draft.
    const before = await acceptState(w);
    const h = await value<Record<string, unknown>>(tool(w, bearer, 'accept', { key }));
    expect(Object.keys(h).sort()).toEqual(ACCEPT_HANDOVER_KEYS);
    expect(h).toMatchObject({ key, route: 'spec', criteria: 1, questions: 0, command: acceptCommand(key) });
    expect(await acceptState(w)).toEqual(before);
    expect((await w.item(key)).brief?.status).toBe('draft');
    expect(await w.store.listRuns({ limit: 10 })).toEqual([]);
    expect(w.forge.verifyCalls).toBeGreaterThan(0);

    // `factory accept`: the CLI's own device-flow session, the whole brief, the typed key.
    const acc = await w.accept(key);
    expect(acc.state).toBe('queued');
    await w.tick();
    expect((await w.item(key)).run).toMatchObject({ state: 'waiting', waitKind: 'answer' });

    // Answer with the tool: the same run resumes.
    const answered = await value<{ runId: string }>(
      tool(w, bearer, 'answer', {
        key,
        answers: [
          { n: 1, text: 'CSV and JSON' },
          { n: 2, recommended: true },
          { n: 3, recommended: true },
        ],
      }),
    );
    expect(answered.runId).toBe(acc.runId);
    expect((await w.events()).find((e) => e.event === 'run.answered')?.actor).toBe(await w.ownerActor('mcp'));
    w.script('write-spec', { triage: SPEC_BRIEF, verify: passingReview(SPEC_BRIEF.acceptance) });
    await w.tick();
    expect((await w.item(key)).run).toMatchObject({ id: acc.runId, state: 'waiting', waitKind: 'ci' });
    expect(item?.requesterId).toBe(OWNER.id);
  }, 120_000);

  it('(ak) bad tokens and browser requests call nothing; accept changes nothing; /session is read-only', async () => {
    w = await World.create('ak', { oauth: true });
    const key = await w.request();
    const before = await acceptState(w);
    const call = (token: string | null) => tool(w, token, 'request', { app: w.app, text: 'Sneaky request' });

    // No token, another user's session, an expired one, a retired session token.
    w.forge.addUser('ghu_someoneElse0000000000000000000000', { ...STRANGER });
    w.forge.addUser('ghu_ownerExpired00000000000000000000', { ...OWNER }, { expiresAt: new Date(Date.now() - 1000) });
    expect(await call(null)).toEqual({ ok: false, refusal: 'no-token' });
    expect(await call('ghu_someoneElse0000000000000000000000')).toEqual({ ok: false, refusal: 'not-owner' });
    expect(await call('ghu_ownerExpired00000000000000000000')).toEqual({ ok: false, refusal: 'expired' });
    expect(await call('asfs.eyJrIjoiQVNGLTEifQ.c2lnbmF0dXJl')).toEqual({ ok: false, refusal: 'session-token-retired' });
    // A browser: any Origin header is refused before the bearer is read.
    const bearer = await signIn(w);
    const browser = await fetch(w.svc.mcpUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${bearer}`,
        origin: 'http://127.0.0.1:9999',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'pause', arguments: {} } }),
    });
    expect(browser.status).toBe(403);
    expect(await acceptState(w)).toEqual(before);
    expect((await w.client.status({})).kind).toBe('factory');
    expect((await w.store.getFactoryState()).paused).toBe(false);
    expect(await doorAuthOutcomes(w, 5)).toEqual([
      'no-token',
      'not-owner',
      'bad-token',
      'session-token-retired',
      'bad-origin',
    ]);
    // None of those rows was written late: a failed insert is held for the next window (60 s).
    expect(w.log.lines.join('\n')).not.toContain('door.auth_log_failed');
    expect(JSON.stringify(await w.events()) + w.log.lines.join('\n')).not.toContain(bearer);

    // `accept` with a valid owner bearer: the hand-over, nothing else.
    const h = await tool(w, bearer, 'accept', { key });
    expect(h.ok).toBe(true);
    expect(await acceptState(w)).toEqual(before);
    expect((await w.item(key)).brief?.status).toBe('draft');

    // `accept` with a run token, while its step is live: refused, nothing changes.
    const other = await w.request('Add a --yaml flag');
    await w.accept(key);
    let withRunToken: Awaited<ReturnType<typeof tool>> | null = null;
    w.sandbox.duringNext('build-or-fix', async () => {
      const raw = w.sandbox.of('build-or-fix').at(-1)?.harnessFiles['mcp.json'] ?? '{}';
      const server = (
        JSON.parse(raw) as { mcpServers: Record<string, { url: string; headers: { Authorization: string } }> }
      ).mcpServers[MCP_SERVER_NAME];
      withRunToken = await tool(
        w,
        server?.headers.Authorization.replace(/^Bearer /, '') ?? '',
        'accept',
        { key: other },
        server?.url,
      );
    });
    await w.tick();
    expect(withRunToken).toMatchObject({ ok: false });
    expect((await w.item(other)).brief?.status).toBe('draft');
    expect((await w.item(other)).run).toBeNull();

    // `/session`: exactly the read-only tools.
    const listed = await tools(w, bearer, sessionUrl(w));
    const readOnly = MCP_SESSION_ACTION_NAMES.map((n) => ACTIONS[n].mcpTool).sort();
    expect(listed.map((t) => t.name).sort()).toEqual(readOnly);
    expect(listed.every((t) => t.readOnlyHint === true)).toBe(true);
    for (const n of MCP_ACTION_NAMES.filter((a) => ACTIONS[a].mutates)) {
      expect(await tool(w, bearer, ACTIONS[n].mcpTool as string, {}, sessionUrl(w))).toMatchObject({ ok: false });
    }
    expect(await tool(w, bearer, 'accept', { key: other }, sessionUrl(w))).toMatchObject({ ok: false });
  }, 120_000);

  it('(al) every action answers on all three doors; MCP and Slack accept hand over alike; Slack retry starts a run', async () => {
    w = await World.create('al', { oauth: true });
    const d = await startSlackDoor(w);
    d.slack.take();
    const bearer = await signIn(w);
    const key = await w.request();
    await d.poll();

    // MCP and Slack accept: the same hand-over, and neither calls accept.
    const h = await value<{ key: string; title: string; route: string; criteria: number; command: string }>(
      tool(w, bearer, 'accept', { key }),
    );
    await d.slack.deliver(ownerMessage(`accept ${key}`));
    const slackReply = d.slack.take().join('\n');
    expect(slackReply).toContain(h.title);
    expect(slackReply).toContain(`route ${h.route}`);
    expect(slackReply).toContain(`${h.criteria} acceptance criteria`);
    expect(slackReply).toContain(h.command);
    expect(d.calls).not.toContain('/v1/accept');
    expect((await w.item(key)).run).toBeNull();

    // A run, killed; Slack `retry` starts a new one.
    const acc = await w.accept(key);
    await w.tick();
    await w.client.kill({ key });
    await d.slack.deliver(ownerMessage(`retry ${key}`));
    expect(d.slack.take().join('\n')).toContain(key);
    const retried = await w.item(key);
    expect(retried.run?.id).not.toBe(acc.runId);
    expect(retried.run?.state).toBe('queued');
    await w.tick();
    expect((await w.item(key)).run).toMatchObject({ id: retried.run?.id, state: 'waiting', waitKind: 'ci' });

    // Every action on every door: an answer (a value or the action's own refusal), never "no such action".
    const mcp: Record<string, Record<string, unknown>> = {
      request: { app: w.app, text: 'Add a --yaml flag' },
      needsYou: {},
      status: { key },
      kill: { key: 'ASF-99' },
      pause: {},
      resume: {},
      retry: { key: 'ASF-99' },
      config: {},
      getStepInput: { key },
      answer: { key, answers: [{ n: 1, recommended: true }] },
      onboard: { repo: 'https://github.com/octo-owner/not-installed', name: 'nope' },
      // v0.4: `digest` answers on every door (V4-9 wires `Digests`).
      digest: {},
      // v0.5: `close` answers on every door (a refusal until V5-1 builds the query; V5-0).
      close: { key: 'ASF-99', reason: 'wrong' },
      // v0.8: `replay` answers on every door (refused `replay-not-built` until V8-10; V8-0).
      replay: { runner: 'next' },
    };
    for (const n of MCP_ACTION_NAMES) {
      const r = await tool(w, bearer, ACTIONS[n].mcpTool as string, mcp[n] ?? {});
      expect(r.ok || 'error' in r, `${n} on mcp`).toBe(true);
      if (!r.ok && 'error' in r) expect(r.error.error.code, n).not.toBe('unavailable');
    }
    const slack: Record<string, string> = {
      request: 'request Add a --toml flag',
      needsYou: 'needs-you',
      status: `status ${key}`,
      kill: 'kill ASF-99',
      pause: 'pause',
      resume: 'resume',
      retry: 'retry ASF-99',
      config: 'config',
      getStepInput: `brief ${key}`,
      answer: `answer ${key} 1 --recommended`,
      onboard: 'onboard https://github.com/octo-owner/not-installed --name nope',
      digest: 'digest',
      close: 'close ASF-99 wrong',
      replay: 'replay --runner next',
      // Inbox reads.
      whoami: 'whoami',
      history: 'history',
    };
    for (const n of MCP_ACTION_NAMES) {
      const at = d.calls.length;
      await d.slack.deliver(ownerMessage(slack[n] as string));
      const reply = d.slack.take().join('\n');
      expect(reply.length, n).toBeGreaterThan(0);
      expect(reply, n).not.toContain('did not answer');
      expect(d.calls.slice(at), n).toContain(ACTIONS[n].path);
    }
    for (const n of HTTP_ACTION_NAMES) {
      const input = n === 'accept' || n === 'takeover' ? { key } : (mcp[n] ?? {});
      const r = await (w.client[n] as (i: unknown) => Promise<unknown>)(input).then(
        () => 'ok',
        (e: { code?: string }) => e.code ?? 'error',
      );
      expect(r, `${n} on cli`).not.toBe('unavailable');
      expect(r, `${n} on cli`).not.toBe('not-found-route');
    }
  }, 120_000);
});
