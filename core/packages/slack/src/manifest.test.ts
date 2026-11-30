// The app manifest (core/slack/manifest.yaml) holds exactly the scopes and the event of plan §10:
// bot scopes chat:write, im:history, im:write; event message.im; Socket Mode; nothing else.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseYamlLite } from './yaml-lite.js';

const path = fileURLToPath(new URL('../../../slack/manifest.yaml', import.meta.url));
const text = readFileSync(path, 'utf8');
const manifest = parseYamlLite(text) as Record<string, Record<string, unknown>>;

describe('Slack app manifest', () => {
  it('parses', () => {
    expect(manifest._metadata).toEqual({ major_version: 2, minor_version: 1 });
  });

  it('asks for exactly the bot scopes chat:write, im:history, im:write and no user scopes', () => {
    expect(manifest.oauth_config).toEqual({ scopes: { bot: ['chat:write', 'im:history', 'im:write'] } });
  });

  it('subscribes to message.im only, over Socket Mode, with no request URL', () => {
    expect(manifest.settings).toEqual({
      event_subscriptions: { bot_events: ['message.im'] },
      interactivity: { is_enabled: false },
      org_deploy_enabled: false,
      socket_mode_enabled: true,
      token_rotation_enabled: false,
    });
  });

  it('has no slash commands, shortcuts, workflow steps or unfurl domains, and a DM tab the owner can write in', () => {
    expect(Object.keys(manifest.features ?? {}).sort()).toEqual(['app_home', 'bot_user']);
    expect(manifest.features?.app_home).toEqual({
      home_tab_enabled: false,
      messages_tab_enabled: true,
      messages_tab_read_only_enabled: false,
    });
    expect(Object.keys(manifest).sort()).toEqual([
      '_metadata',
      'display_information',
      'features',
      'oauth_config',
      'settings',
    ]);
    expect(text).not.toMatch(/request_url|redirect_urls|slash_commands|shortcuts|https?:\/\//);
  });
});
