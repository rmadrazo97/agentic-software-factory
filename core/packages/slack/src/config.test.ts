import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiBaseUrl, doorPaths, loadApiToken, loadSlackConfig, parseSlackConfig, SlackConfigError } from './config.js';

const BOT = 'xoxb-1111111111-2222222222-abcdefABCDEF';
const APP = 'xapp-1-A0APP0001-3333333333-abcdef0123';
const GOOD = `# written by poc-setup.sh
workspaceId: T0PINNED1
userId: U0OWNER01
botToken: "${BOT}"
appToken: ${APP}
`;

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'asf-slack-config-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('v1.x ACC: acceptUrl', () => {
  it('an origin is read; a path, a query or a non-URL is refused', () => {
    expect(parseSlackConfig(`${GOOD}acceptUrl: http://127.0.0.1:7463\n`).acceptUrl).toBe('http://127.0.0.1:7463');
    expect(parseSlackConfig(GOOD)).not.toHaveProperty('acceptUrl');
    for (const bad of ['https://a.example.com/accept', 'https://a.example.com/?k=1', 'not a url']) {
      expect(() => parseSlackConfig(`${GOOD}acceptUrl: "${bad}"\n`)).toThrow(SlackConfigError);
    }
  });
});

async function file(name: string, content: string, mode: number): Promise<string> {
  const p = join(dir, name);
  await writeFile(p, content, { mode });
  await chmod(p, mode);
  return p;
}

function noSecret(e: unknown): void {
  const text = `${(e as Error).message} ${String(e)}`;
  expect(text).not.toContain(BOT);
  expect(text).not.toContain(APP);
  expect(text).not.toMatch(/xox|xapp/);
}

describe('slack.yaml', () => {
  it('a 0600 file loads', async () => {
    const p = await file('slack.yaml', GOOD, 0o600);
    await expect(loadSlackConfig(p)).resolves.toEqual({
      workspaceId: 'T0PINNED1',
      userId: 'U0OWNER01',
      botToken: BOT,
      appToken: APP,
    });
  });

  it('a 0400 file loads (narrower is fine)', async () => {
    const p = await file('slack.yaml', GOOD, 0o400);
    await expect(loadSlackConfig(p)).resolves.toMatchObject({ userId: 'U0OWNER01' });
  });

  for (const mode of [0o644, 0o640, 0o604, 0o660, 0o700, 0o610]) {
    it(`a 0${mode.toString(8)} file is refused (inv 2), and the message holds no token`, async () => {
      const p = await file('slack.yaml', GOOD, mode);
      const e = await loadSlackConfig(p).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(SlackConfigError);
      expect((e as SlackConfigError).rule).toBe('mode-too-wide');
      noSecret(e);
    });
  }

  it('a symlink is refused even to a 0600 file', async () => {
    const target = await file('real.yaml', GOOD, 0o600);
    const link = join(dir, 'slack.yaml');
    await symlink(target, link);
    await expect(loadSlackConfig(link)).rejects.toMatchObject({ rule: 'not-a-file' });
  });

  it('a folder or a missing file is refused', async () => {
    await mkdir(join(dir, 'folder'));
    await expect(loadSlackConfig(join(dir, 'folder'))).rejects.toMatchObject({ rule: 'not-a-file' });
    await expect(loadSlackConfig(join(dir, 'none.yaml'))).rejects.toMatchObject({ rule: 'missing' });
  });

  it('bad values and unknown fields are refused by field name, never by value', () => {
    const cases = [
      GOOD.replace(`botToken: "${BOT}"`, `botToken: "${APP}"`),
      GOOD.replace('userId: U0OWNER01', 'userId: someone'),
      GOOD.replace('workspaceId: T0PINNED1', 'workspaceId: E0ENTERPRISE'),
      `${GOOD}extra: ${BOT}\n`,
      GOOD.replace(/appToken.*\n/, ''),
    ];
    for (const text of cases) {
      const e = (() => {
        try {
          parseSlackConfig(text);
        } catch (x) {
          return x;
        }
        return null;
      })();
      expect(e).toBeInstanceOf(SlackConfigError);
      expect((e as SlackConfigError).rule).toBe('invalid');
      noSecret(e);
    }
  });

  it('YAML outside the subset is refused by line, without the line text', () => {
    for (const text of [`botToken: &a ${BOT}`, `botToken: [${BOT}]`, 'botToken: |\n  x', `\tbotToken: ${BOT}`]) {
      const e = (() => {
        try {
          parseSlackConfig(text);
        } catch (x) {
          return x;
        }
        return null;
      })();
      expect((e as SlackConfigError).rule).toBe('parse');
      noSecret(e);
    }
  });
});

describe('API token file', () => {
  it('loads trimmed from a 0600 file; refuses a 0644 one and an empty one', async () => {
    await expect(loadApiToken(await file('t1', 'tok-123\n', 0o600))).resolves.toBe('tok-123');
    await expect(loadApiToken(await file('t2', 'tok-123\n', 0o644))).rejects.toMatchObject({ rule: 'mode-too-wide' });
    await expect(loadApiToken(await file('t3', '\n', 0o600))).rejects.toMatchObject({ rule: 'empty-token' });
  });
});

describe('locations', () => {
  it('reads both files under ~/.config/asf', () => {
    expect(doorPaths('/home/o')).toEqual({
      slackConfig: '/home/o/.config/asf/slack.yaml',
      apiToken: '/home/o/.config/asf/api-token-slack',
    });
  });

  it('the API URL is loopback by default and ASF_API_URL overrides it', () => {
    expect(apiBaseUrl({})).toBe('http://127.0.0.1:7461');
    expect(apiBaseUrl({ ASF_API_URL: 'http://127.0.0.1:9999' })).toBe('http://127.0.0.1:9999');
  });
});
