// The Web API client against the fake: Slack's answer shapes, one base URL, and errors that hold
// the method and Slack's code, never a token.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSlackWeb, SlackWebError } from './slack-web.js';
import { FakeSlackApi } from './testing/fake-slack-api.js';

let slack: FakeSlackApi;
beforeEach(async () => {
  slack = new FakeSlackApi();
  await slack.start();
  slack.addUser({ id: 'U0ALICE01', teamId: slack.team.id, name: 'alice', displayName: 'Alice', isRestricted: true });
});
afterEach(() => slack.stop());

describe('createSlackWeb', () => {
  it('refuses a base that is not https, except on loopback', () => {
    expect(() => createSlackWeb({ baseUrl: 'http://slack.example.com/api' })).toThrow();
    expect(() => createSlackWeb({ baseUrl: 'ftp://127.0.0.1/api' })).toThrow();
    expect(() => createSlackWeb({ baseUrl: 'https://slack.com/api' })).not.toThrow();
  });

  it('reads users.info, conversations.open and auth.test', async () => {
    const web = createSlackWeb({ baseUrl: slack.apiBase });
    const token = slack.issueBotToken();
    expect(await web.usersInfo(token, 'U0ALICE01')).toMatchObject({
      id: 'U0ALICE01',
      teamId: slack.team.id,
      name: 'alice',
      displayName: 'Alice',
      isRestricted: true,
      isUltraRestricted: false,
    });
    expect(await web.conversationsOpen(token, 'U0ALICE01')).toMatch(/^D/);
    expect(await web.authTest(token)).toEqual({ teamId: slack.team.id, userId: slack.botUserId, botId: 'B0FACTBOT' });
    expect(slack.calls.every((c) => c.authed)).toBe(true);
  });

  it("throws Slack's error code with the method, and no token", async () => {
    const web = createSlackWeb({ baseUrl: slack.apiBase });
    const token = slack.issueBotToken();
    await web.authRevoke(token);
    const e = await web.usersInfo(token, 'U0ALICE01').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(SlackWebError);
    expect(e).toMatchObject({ method: 'users.info', code: 'invalid_auth' });
    expect(String((e as Error).message)).not.toContain(token);
    const nf = await web.usersInfo(slack.issueBotToken(), 'U0NOBODY1').catch((x: unknown) => x);
    expect(nf).toMatchObject({ code: 'user_not_found' });
  });

  it('reads a transport failure as a code, not a stack of the request', async () => {
    const web = createSlackWeb({ baseUrl: 'http://127.0.0.1:1/api', timeoutMs: 500 });
    await expect(web.authTest('xoxb-1-2-3')).rejects.toMatchObject({ code: 'network' });
    const html = createSlackWeb({
      baseUrl: slack.apiBase,
      fetch: async () => new Response('<html>', { status: 200 }),
    });
    await expect(html.authTest('xoxb-1')).rejects.toMatchObject({ code: 'bad-answer' });
    const status = createSlackWeb({ baseUrl: slack.apiBase, fetch: async () => new Response('', { status: 429 }) });
    await expect(status.authTest('xoxb-1')).rejects.toMatchObject({ code: 'http-429' });
  });
});
