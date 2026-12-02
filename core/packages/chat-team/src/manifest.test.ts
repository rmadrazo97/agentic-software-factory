// The team app manifests (`packs/kit/slack/manifest.yaml` with history off, the default, and
// `packs/kit/slack/manifest-history.yaml` with `chat.history: true`; moved there at wave 2): each asks for
// exactly the bot scopes the install flow checks for that setting and no user scope (CHT-5,
// decision 65), one slash command, Socket Mode, and one redirect URL on the accept page. Off: no
// event and no mention or history scope; on: the app_mention event and the history scopes, never
// a DM's history.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { CHAT_PATHS, TEAM_BOT_SCOPES, TEAM_SLASH_COMMAND, teamBotScopes } from './contract.js';

type Manifest = Record<string, Record<string, unknown>>;

function load(name: string): { text: string; m: Manifest } {
  const text = readFileSync(fileURLToPath(new URL(`../../../../packs/kit/slack/${name}`, import.meta.url)), 'utf8');
  return { text, m: parse(text) as Manifest };
}
const off = load('manifest.yaml');
const on = load('manifest-history.yaml');
const botScopes = (m: Manifest) => (m.oauth_config?.scopes as Record<string, string[]> | undefined)?.bot ?? [];
const SETTINGS = {
  interactivity: { is_enabled: false },
  org_deploy_enabled: false,
  socket_mode_enabled: true,
  token_rotation_enabled: false,
};

describe('team app manifest, history off (the default)', () => {
  it("asks for exactly the install flow's minimal bot scopes and no user scope", () => {
    expect(Object.keys(off.m.oauth_config?.scopes as object)).toEqual(['bot']);
    expect(botScopes(off.m)).toEqual([...TEAM_BOT_SCOPES]);
    expect(botScopes(off.m)).toEqual(teamBotScopes(false));
  });

  it('asks for no history or mention scope and no read scope beyond users:read', () => {
    expect(off.text).not.toMatch(/:history/);
    expect(botScopes(off.m).filter((s) => s.endsWith(':read'))).toEqual(['users:read']);
  });

  it('subscribes to no event, over Socket Mode, with no interactivity or org deploy', () => {
    expect(off.m.settings).toEqual(SETTINGS);
  });
});

describe('team app manifest, history on', () => {
  it("asks for exactly the install flow's history-on bot scopes and no user scope", () => {
    expect(Object.keys(on.m.oauth_config?.scopes as object)).toEqual(['bot']);
    expect(botScopes(on.m)).toEqual(teamBotScopes(true));
  });

  it('reads the channels the bot is in, never a DM', () => {
    expect(botScopes(on.m).filter((s) => s.endsWith(':history'))).toEqual(['channels:history', 'groups:history']);
    expect(on.text).not.toMatch(/\b(?:im|mpim):history/);
  });

  it('subscribes to app_mention only, over Socket Mode, with no interactivity or org deploy', () => {
    expect(on.m.settings).toEqual({ event_subscriptions: { bot_events: ['app_mention'] }, ...SETTINGS });
  });
});

describe.each([
  ['manifest.yaml', off],
  ['manifest-history.yaml', on],
])('%s', (_name, { text, m }) => {
  it('has one slash command and no request URL', () => {
    const cmds = m.features?.slash_commands as Record<string, unknown>[];
    expect(cmds.map((c) => c.command)).toEqual([TEAM_SLASH_COMMAND]);
    expect(cmds[0]).not.toHaveProperty('url');
    expect(text).not.toMatch(/request_url/);
    expect(Object.keys(m.features ?? {}).sort()).toEqual(['app_home', 'bot_user', 'slash_commands']);
  });

  it("lists one redirect URL, the accept page's install callback", () => {
    const urls = m.oauth_config?.redirect_urls as string[];
    expect(urls).toHaveLength(1);
    expect(new URL(urls[0] as string).pathname).toBe(CHAT_PATHS.installCallback);
  });

  it('differs from the other manifest only in scopes, events and the description', () => {
    const strip = (x: Manifest) => ({
      ...x,
      display_information: { ...x.display_information, description: null },
      oauth_config: { ...x.oauth_config, scopes: null },
      settings: { ...x.settings, event_subscriptions: null },
    });
    expect(strip(m)).toEqual(strip(off.m));
  });
});
