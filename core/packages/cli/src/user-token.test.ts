import { chmod, lstat, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CliError } from './errors.js';
import { readPrivateFile, writePrivateFile } from './local-files.js';
import { dropUserToken, readCachedUserToken, USER_TOKEN_MAX_AGE_MS, writeCachedUserToken } from './user-token.js';

let home: string;
const now = new Date('2026-11-30T10:00:00.000Z');
const tokenPath = () => join(home, '.config/asf/user-token');

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'asf-token-'));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

describe('user token cache', () => {
  it('writes the token file 0600 in a 0700 folder, with the token and its expiry only', async () => {
    const old = process.umask(0o000);
    try {
      await writeCachedUserToken(home, 'ghu_abc', new Date(now.getTime() + 3600_000), now);
    } finally {
      process.umask(old);
    }
    expect((await stat(tokenPath())).mode & 0o777).toBe(0o600);
    expect((await stat(join(home, '.config/asf'))).mode & 0o777).toBe(0o700);
    const body = JSON.parse(await readFile(tokenPath(), 'utf8'));
    expect(Object.keys(body).sort()).toEqual(['expiresAt', 'obtainedAt', 'token', 'v']);
    expect(body.expiresAt).toBe('2026-11-30T11:00:00.000Z');
  });

  it('caps the cache at 8 hours, whatever GitHub says', async () => {
    const until = await writeCachedUserToken(home, 'ghu_abc', null, now);
    expect(until.getTime() - now.getTime()).toBe(USER_TOKEN_MAX_AGE_MS);
    const later = await writeCachedUserToken(home, 'ghu_abc', new Date(now.getTime() + 48 * 3600_000), now);
    expect(later.getTime() - now.getTime()).toBe(USER_TOKEN_MAX_AGE_MS);
  });

  it('serves the token until 5 minutes before expiry, then drops the file', async () => {
    await writeCachedUserToken(home, 'ghu_abc', null, now);
    expect(await readCachedUserToken(home, new Date(now.getTime() + 7 * 3600_000))).toBe('ghu_abc');
    expect(await readCachedUserToken(home, new Date(now.getTime() + USER_TOKEN_MAX_AGE_MS - 60_000))).toBeNull();
    await expect(lstat(tokenPath())).rejects.toThrow();
  });

  it('refuses a token file whose mode is wider than 0600', async () => {
    await writeCachedUserToken(home, 'ghu_abc', null, now);
    await chmod(tokenPath(), 0o640);
    await expect(readCachedUserToken(home, now)).rejects.toThrow(CliError);
    await expect(readCachedUserToken(home, now)).rejects.toThrow(/factory logout/);
  });

  it('refuses a symlink in place of the token file', async () => {
    const target = join(home, 'elsewhere');
    await writeFile(target, 'x', { mode: 0o600 });
    await writePrivateFile(join(home, '.config/asf/placeholder'), 'x');
    await symlink(target, tokenPath());
    await expect(readCachedUserToken(home, now)).rejects.toThrow(/not a regular file/);
  });

  it('drops a corrupt cache', async () => {
    await writePrivateFile(tokenPath(), 'not json');
    expect(await readCachedUserToken(home, now)).toBeNull();
    expect(await readPrivateFile(tokenPath())).toBeNull();
  });

  it('replaces the file atomically and logout removes it', async () => {
    await writeCachedUserToken(home, 'ghu_one', null, now);
    await writeCachedUserToken(home, 'ghu_two', null, now);
    expect(await readCachedUserToken(home, now)).toBe('ghu_two');
    expect(await dropUserToken(home)).toBe(true);
    expect(await dropUserToken(home)).toBe(false);
  });
});
