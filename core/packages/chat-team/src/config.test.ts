// inv-X-1 (absent is off), inv-X-4 (on and misconfigured fails closed and names itself).
import { describe, expect, it } from 'vitest';
import { ChatConfigError, resolveChat } from './config.js';
import { CHAT_CREDENTIAL_KINDS, TEAM_BOT_SCOPES, teamBotScopes } from './contract.js';

const kinds: Record<string, string> = {
  'slack-client': CHAT_CREDENTIAL_KINDS.oauthClient,
  'slack-app': CHAT_CREDENTIAL_KINDS.appToken,
  'slack-bot': CHAT_CREDENTIAL_KINDS.botToken,
  'github-pat': 'forge-token',
};
const ctx = { accept: { url: 'https://factory.example.com' }, credentialKind: (n: string) => kinds[n] ?? null };
const good = {
  kind: 'slack',
  workspace: 'T0TEAM001',
  install: { oauthClient: 'slack-client', botToken: 'slack-bot', appToken: 'slack-app' },
  channels: ['C0TEAMCH1'],
};

function rule(f: () => unknown): string {
  try {
    f();
  } catch (e) {
    expect(e).toBeInstanceOf(ChatConfigError);
    expect((e as Error).message.startsWith('chat door: ')).toBe(true);
    return (e as ChatConfigError).rule;
  }
  return 'no error';
}

describe('resolveChat', () => {
  it('is null when DeployConfig.chat is absent (inv-X-1: off means absent)', () => {
    expect(resolveChat(undefined, ctx)).toBeNull();
    expect(resolveChat(null, { accept: undefined, credentialKind: () => null })).toBeNull();
  });

  it('resolves the paths on the accept origin', () => {
    const c = resolveChat(good, ctx);
    expect(c).toMatchObject({
      workspace: 'T0TEAM001',
      origin: 'https://factory.example.com',
      linkUrl: 'https://factory.example.com/chat/link',
      redirectUri: 'https://factory.example.com/chat/install/callback',
    });
    expect([...(c?.channels ?? [])]).toEqual(['C0TEAMCH1']);
  });

  it('reads no channels as no narrowing', () => {
    const { channels: _, ...noChannels } = good;
    expect(resolveChat(noChannels, ctx)?.channels.size).toBe(0);
  });

  it("takes history from the factory's code, off by default, with the scopes to match (decision 65)", () => {
    expect(resolveChat(good, ctx)).toMatchObject({ history: false, scopes: [...TEAM_BOT_SCOPES] });
    expect(resolveChat(good, { ...ctx, history: false })).toMatchObject({ history: false });
    expect(resolveChat(good, { ...ctx, history: true })).toMatchObject({ history: true, scopes: teamBotScopes(true) });
  });

  it('fix-cht-shd (correctness w23 #5): refuses a missing or wrong-kind bot token entry at start, naming chat door', () => {
    // Before, a missing entry passed and the install failed after Slack's code exchange.
    expect(
      rule(() => resolveChat(good, { ...ctx, credentialKind: (n) => (n === 'slack-bot' ? null : (kinds[n] ?? null)) })),
    ).toBe('missing-credential');
    expect(
      rule(() =>
        resolveChat(good, { ...ctx, credentialKind: (n) => (n === 'slack-bot' ? 'forge-token' : (kinds[n] ?? null)) }),
      ),
    ).toBe('wrong-credential-kind');
  });

  const table: [string, unknown, Partial<typeof ctx> | null, string][] = [
    ['unknown field', { ...good, history: true }, null, 'invalid'],
    ['other kind', { ...good, kind: 'teams' }, null, 'invalid'],
    ['bad workspace', { ...good, workspace: 'acme' }, null, 'invalid'],
    ['a DM in channels', { ...good, channels: ['D0OWNERDM'] }, null, 'invalid'],
    [
      'a token value instead of a name',
      { ...good, install: { ...good.install, botToken: 'xoxb-123-abc' } },
      null,
      'invalid',
    ],
    ['no accept screen', good, { accept: undefined }, 'needs-accept'],
    ['accept on http off loopback', good, { accept: { url: 'http://factory.example.com' } }, 'accept-url'],
    ['accept with a path', good, { accept: { url: 'https://factory.example.com/x' } }, 'accept-url'],
    [
      'missing oauth client',
      { ...good, install: { ...good.install, oauthClient: 'nope' } },
      null,
      'missing-credential',
    ],
    ['missing app token', { ...good, install: { ...good.install, appToken: 'nope' } }, null, 'missing-credential'],
    ['wrong kind', { ...good, install: { ...good.install, oauthClient: 'github-pat' } }, null, 'wrong-credential-kind'],
    [
      'bot entry of another kind',
      { ...good, install: { ...good.install, botToken: 'slack-app' } },
      null,
      'same-credential',
    ],
    ['one name twice', { ...good, install: { ...good.install, appToken: 'slack-client' } }, null, 'same-credential'],
  ];
  it.each(table)('fails closed and names itself: %s', (_name, raw, over, expected) => {
    expect(rule(() => resolveChat(raw, { ...ctx, ...(over ?? {}) }))).toBe(expected);
  });

  it('never quotes a value in its error', () => {
    const secret = 'xoxb-1234567890-SECRETVALUE';
    let msg = '';
    try {
      resolveChat({ ...good, install: { ...good.install, botToken: secret } }, ctx);
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toContain('install.botToken');
    expect(msg).not.toContain('SECRETVALUE');
  });
});
