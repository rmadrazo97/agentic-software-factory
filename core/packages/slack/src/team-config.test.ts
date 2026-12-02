// v1.x CHT (wave 2 wiring): `slack-team.yaml` is names, IDs and paths only; anything else is refused
// with field names only (a value may be a pasted token, which must never reach a log line).
import { describe, expect, it } from 'vitest';
import { SlackConfigError } from './config.js';
import { parseSlackTeamConfig } from './team-config.js';

const GOOD = [
  'workspaceId: T0TEAM001',
  'origin: https://factory.example.com',
  'history: true',
  'channels: C0TEAMCH1,G0PRIVATE',
  'botTokenFile: /home/asf/.config/asf/secrets/slack-bot',
  'appTokenFile: /home/asf/.config/asf/secrets/slack-app',
].join('\n');

describe('slack-team.yaml', () => {
  it('reads the fields; history defaults off and channels empty', () => {
    expect(parseSlackTeamConfig(GOOD, 'f')).toEqual({
      workspaceId: 'T0TEAM001',
      origin: 'https://factory.example.com',
      history: true,
      channels: ['C0TEAMCH1', 'G0PRIVATE'],
      botTokenFile: '/home/asf/.config/asf/secrets/slack-bot',
      appTokenFile: '/home/asf/.config/asf/secrets/slack-app',
    });
    const minimal = GOOD.split('\n')
      .filter((l) => !l.startsWith('history') && !l.startsWith('channels'))
      .join('\n');
    expect(parseSlackTeamConfig(minimal, 'f')).toMatchObject({ history: false, channels: [] });
  });

  it('refuses a token value, an unknown key, a DM as a channel, a relative path or a non-origin, naming fields only', () => {
    const cases: [string, string][] = [
      [
        GOOD.replace('botTokenFile: /home/asf/.config/asf/secrets/slack-bot', 'botToken: xoxb-1-2-secretvalue'),
        'botToken',
      ],
      [GOOD.replace('C0TEAMCH1', 'D0DMCHAN1'), 'channels'],
      [GOOD.replace('/home/asf/.config/asf/secrets/slack-app', 'secrets/slack-app'), 'appTokenFile'],
      [GOOD.replace('https://factory.example.com', 'https://factory.example.com/path?x=1'), 'origin'],
      [GOOD.replace('https://factory.example.com', 'http://factory.example.com'), 'origin'],
      [GOOD.replace('T0TEAM001', 'not-a-team'), 'workspaceId'],
      [GOOD.replace('history: true', 'history: yes please'), 'history'],
    ];
    for (const [text, fieldName] of cases) {
      const e = (() => {
        try {
          parseSlackTeamConfig(text, 'f');
        } catch (err) {
          return err;
        }
        return null;
      })();
      expect(e, fieldName).toBeInstanceOf(SlackConfigError);
      expect((e as Error).message).toContain(fieldName);
      expect((e as Error).message).not.toContain('secretvalue');
    }
  });
});
