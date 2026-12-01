// The Bolt adapter with no network: Bolt's real SocketModeReceiver whose WebSocket client never
// connects (start/disconnect stubbed; events are emitted on it as the client would), and the Web
// API answered by an axios adapter.
import { SocketModeReceiver, type webApi } from '@slack/bolt';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBoltSlackPort, SlackStartError } from './bolt.js';
import { type Door, startDoor } from './door.js';
import { DM, PIN } from './testing/fake-slack.js';
import { factoryStatus, rawLogger } from './testing/fixtures.js';
import { createStubApi } from './testing/stub-api.js';

const CONFIG = {
  workspaceId: PIN.workspaceId,
  userId: PIN.userId,
  botToken: 'xoxb-1111111111-2222222222-abcdefABCDEF',
  appToken: 'xapp-1-A0APP0001-3333333333-abcdef0123',
};
const BOT_USER = 'U0BOTUSER1';

interface WebCall {
  method: string;
  params: Record<string, string>;
  authorization: string | undefined;
}

type Answers = Record<string, Record<string, unknown>>;

function fakeWebApi(over: Answers = {}) {
  const calls: WebCall[] = [];
  const answers: Answers = {
    'auth.test': { ok: true, team_id: PIN.workspaceId, user_id: BOT_USER, bot_id: 'B0BOT0001' },
    'conversations.open': { ok: true, channel: { id: DM } },
    'chat.postMessage': { ok: true, ts: '1.2' },
    ...over,
  };
  const adapter = (async (config: {
    url?: string;
    data?: unknown;
    headers?: Record<string, unknown> & { get?: (k: string) => unknown };
  }) => {
    const method = (config.url ?? '').split('/').pop() ?? '';
    const params = Object.fromEntries(new URLSearchParams(typeof config.data === 'string' ? config.data : ''));
    const h = config.headers;
    const auth = (typeof h?.get === 'function' ? h.get('Authorization') : h?.Authorization) as string | undefined;
    calls.push({ method, params, authorization: auth });
    // `{ __lost: true }`: the request may have reached Slack, but no answer came back (a timeout).
    if (answers[method]?.__lost === true) throw Object.assign(new Error('socket hang up'), { request: {} });
    return {
      data: answers[method] ?? { ok: false, error: 'unknown_method' },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
      request: {},
    };
  }) as unknown as webApi.WebClientOptions['adapter'];
  return { adapter, calls };
}

function quietReceiver() {
  const receiver = new SocketModeReceiver({ appToken: CONFIG.appToken });
  const start = vi.spyOn(receiver.client, 'start').mockResolvedValue({} as never);
  const disconnect = vi.spyOn(receiver.client, 'disconnect').mockResolvedValue(undefined);
  return { receiver, start, disconnect };
}

function envelope(eventId: string, event: Record<string, unknown>, teamId: string = PIN.workspaceId) {
  return {
    token: 'verification-token-unused',
    team_id: teamId,
    api_app_id: 'A0APP0001',
    type: 'event_callback',
    event_id: eventId,
    event_time: 1764500000,
    event: {
      type: 'message',
      channel: DM,
      user: PIN.userId,
      ts: `1764500000.${eventId}`,
      channel_type: 'im',
      ...event,
    },
  };
}

let door: Door | null = null;
afterEach(async () => {
  await door?.stop();
  door = null;
});

async function setup(answers: Answers = {}) {
  const web = fakeWebApi(answers);
  const { receiver, start, disconnect } = quietReceiver();
  const log = rawLogger();
  const stub = createStubApi();
  stub.on('pause', () => ({ paused: true }));
  stub.on('status', () => factoryStatus());
  const port = createBoltSlackPort({ config: CONFIG, logger: log, receiver, webApiAdapter: web.adapter });
  door = await startDoor({ port, api: stub.client(), pin: PIN, logger: log });
  const deliver = async (body: unknown) => {
    const ack = vi.fn(async () => {});
    receiver.client.emit('slack_event', { ack, envelope_id: 'env-1', body, retry_num: undefined });
    await vi.waitFor(() => expect(ack).toHaveBeenCalled());
    // Let the listener finish (the API call and the post).
    await new Promise((r) => setTimeout(r, 20));
  };
  return { web, receiver, start, disconnect, log, stub, deliver };
}

describe('Bolt Socket Mode adapter', () => {
  it('dials out only: checks the workspace, opens the DM with the pinned user, opens no port', async () => {
    const { web, receiver, start } = await setup();
    expect(start).toHaveBeenCalledTimes(1);
    expect((receiver as unknown as { httpServer?: unknown }).httpServer).toBeUndefined();
    expect(web.calls.map((c) => c.method)).toEqual(['auth.test', 'auth.test', 'conversations.open']);
    expect(web.calls.find((c) => c.method === 'conversations.open')?.params).toEqual({ users: PIN.userId });
    expect(door?.dmChannelId).toBe(DM);
  });

  it('an owner command reaches the API and the reply goes to the DM only', async () => {
    const { web, stub, deliver } = await setup();
    await deliver(envelope('Ev001', { text: 'pause' }));
    expect(stub.calls.map((c) => c.name)).toEqual(['pause']);
    const posts = web.calls.filter((c) => c.method === 'chat.postMessage');
    expect(posts).toHaveLength(1);
    expect(posts[0]?.params).toMatchObject({ channel: DM, unfurl_links: 'false', unfurl_media: 'false' });
    expect(posts[0]?.params.text).toContain('Paused');
  });

  it('wrong workspace, user and channel are dropped through the real receiver: nothing called, no reply', async () => {
    const { web, stub, deliver, log } = await setup();
    await deliver(envelope('Ev002', { text: 'pause' }, 'T0OTHER01'));
    await deliver(envelope('Ev003', { text: 'pause', user: 'U0STRANGER' }));
    await deliver(envelope('Ev004', { text: 'pause', channel: 'C0PUBLIC01', channel_type: 'channel' }));
    await deliver(envelope('Ev005', { text: 'pause', team: 'T0OTHER01' }));
    expect(stub.calls).toEqual([]);
    expect(web.calls.filter((c) => c.method === 'chat.postMessage')).toEqual([]);
    expect(door?.counters()).toMatchObject({ 'wrong-workspace': 2, 'wrong-user': 1, 'wrong-channel': 1 });
    expect(log.lines.join('\n')).not.toMatch(/U0STRANGER|T0OTHER01|C0PUBLIC01/);
  });

  it('a redelivered event is handled once; the app’s own messages are ignored', async () => {
    const { stub, deliver } = await setup();
    const e = envelope('Ev006', { text: 'pause' });
    await deliver(e);
    await deliver(e);
    await deliver(envelope('Ev007', { text: 'pause', user: BOT_USER, bot_id: 'B0BOT0001' }));
    expect(stub.calls.map((c) => c.name)).toEqual(['pause']);
  });

  it('accept typed in Slack calls nothing and posts the hand-over', async () => {
    const { web, stub, deliver } = await setup();
    await deliver(envelope('Ev008', { text: 'accept ASF-3' }));
    expect(stub.calls).toEqual([]);
    const text = web.calls.find((c) => c.method === 'chat.postMessage')?.params.text;
    expect(text).toContain('`factory accept ASF-3`');
  });

  it('refuses to start when the bot token belongs to another workspace', async () => {
    await expect(
      setup({ 'auth.test': { ok: true, team_id: 'T0OTHER01', user_id: BOT_USER, bot_id: 'B0BOT0001' } }),
    ).rejects.toBeInstanceOf(SlackStartError);
  });

  it('refuses to start when the DM cannot be opened', async () => {
    await expect(setup({ 'conversations.open': { ok: true, channel: { id: 'C0NOTADM1' } } })).rejects.toMatchObject({
      rule: 'no-dm',
    });
  });

  it('sends the bot token only to Slack’s Web API, and never logs a token', async () => {
    const { web, log, deliver } = await setup({ 'chat.postMessage': { ok: false, error: 'not_authed' } });
    await deliver(envelope('Ev009', { text: 'status' }));
    for (const c of web.calls) expect(c.authorization).toBe(`Bearer ${CONFIG.botToken}`);
    expect(log.lines.some((l) => l.includes('post to the DM failed'))).toBe(true);
    const all = log.lines.join('\n');
    expect(all).not.toContain(CONFIG.botToken);
    expect(all).not.toContain(CONFIG.appToken);
    expect(all).not.toMatch(/xox[a-z]-|xapp-/);
  });

  it('review m6: postOnce is one request, never retried; refused is not-posted, a lost answer is unknown', async () => {
    const ok = await setup();
    expect(await door?.postOnce('Weekly digest x')).toBe('posted');
    expect(ok.web.calls.filter((c) => c.method === 'chat.postMessage')).toHaveLength(1);
    await door?.stop();

    const refused = await setup({ 'chat.postMessage': { ok: false, error: 'channel_not_found' } });
    expect(await door?.postOnce('Weekly digest x')).toBe('not-posted');
    expect(refused.web.calls.filter((c) => c.method === 'chat.postMessage')).toHaveLength(1);
    await door?.stop();

    const lost = await setup({ 'chat.postMessage': { __lost: true } });
    expect(await door?.postOnce('Weekly digest x')).toBe('unknown');
    // The ordinary client would retry a lost request for half an hour; this one sent exactly one.
    expect(lost.web.calls.filter((c) => c.method === 'chat.postMessage')).toHaveLength(1);
  });

  it('stop disconnects the socket', async () => {
    const { disconnect } = await setup();
    await door?.stop();
    door = null;
    expect(disconnect).toHaveBeenCalled();
  });
});
