// Sign-in [12]: the keychain, Secret Service, file and clipboard adapters, against a fake tool
// runner. No real `security`, `secret-tool` or clipboard tool runs here.
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clipboardCommand,
  fileStore,
  KEYCHAIN_SERVICE,
  macKeychain,
  osCopyText,
  osSecretStore,
  secretService,
  type ToolRunner,
} from './os-secrets.js';

interface Call {
  cmd: string;
  args: readonly string[];
  stdin?: string;
}

/** A fake keychain: `security` and `secret-tool` over one map. */
function fakeTools(o: { failStore?: boolean; missing?: boolean } = {}) {
  const m = new Map<string, string>();
  const calls: Call[] = [];
  const run: ToolRunner = async (cmd, args, stdin) => {
    calls.push({ cmd, args, stdin });
    if (o.missing) return { code: 127, stdout: '' };
    if (cmd === 'security') {
      if (args[0] === '-i') {
        if (o.failStore) return { code: 0, stdout: '' };
        const m1 = /^add-generic-password -U -s (\S+) -a (\S+) -w (\S+)\n$/.exec(stdin ?? '');
        if (m1) m.set(`${m1[1]}/${m1[2]}`, m1[3] ?? '');
        return { code: 0, stdout: '' };
      }
      const k = `${args[args.indexOf('-s') + 1]}/${args[args.indexOf('-a') + 1]}`;
      if (args[0] === 'find-generic-password')
        return m.has(k) ? { code: 0, stdout: `${m.get(k)}\n` } : { code: 44, stdout: '' };
      if (args[0] === 'delete-generic-password') return { code: m.delete(k) ? 0 : 44, stdout: '' };
    }
    if (cmd === 'secret-tool') {
      const k = `${args[args.indexOf('service') + 1]}/${args[args.indexOf('account') + 1]}`;
      if (args[0] === 'store') {
        if (o.failStore) return { code: 1, stdout: '' };
        m.set(k, stdin ?? '');
        return { code: 0, stdout: '' };
      }
      if (args[0] === 'lookup') return m.has(k) ? { code: 0, stdout: m.get(k) ?? '' } : { code: 1, stdout: '' };
      if (args[0] === 'clear') {
        m.delete(k);
        return { code: 0, stdout: '' };
      }
    }
    return { code: 0, stdout: '' };
  };
  return { run, m, calls };
}

const SECRET = '{"token":"ghu_x y\'z","refreshToken":"ghr_\\n"}';

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'asf-secrets-'));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

describe('macOS keychain', () => {
  it('stores through `security -i` on stdin, never on argv, and reads it back', async () => {
    const f = fakeTools();
    const s = macKeychain(f.run);
    await s.set('local.default', SECRET);
    expect(await s.get('local.default')).toBe(SECRET);
    for (const c of f.calls) expect(c.args.join(' ')).not.toContain('ghu_');
    const add = f.calls.find((c) => c.args[0] === '-i');
    expect(add?.stdin).toMatch(
      new RegExp(`^add-generic-password -U -s ${KEYCHAIN_SERVICE} -a local.default -w [A-Za-z0-9+/=]+\\n$`),
    );
    expect(await s.delete('local.default')).toBe(true);
    expect(await s.get('local.default')).toBeNull();
    expect(await s.delete('local.default')).toBe(false);
  });

  it('refuses a key that could reach the command reader', async () => {
    const s = macKeychain(fakeTools().run);
    await expect(s.set('a b', 'x')).rejects.toThrow('malformed');
    await expect(s.get('a\n-w')).rejects.toThrow('malformed');
  });

  it('fails a store the keychain did not keep (`security -i` exits 0 regardless)', async () => {
    const s = macKeychain(fakeTools({ failStore: true }).run);
    await expect(s.set('local.default', SECRET)).rejects.toThrow('did not keep');
  });
});

describe('Linux Secret Service', () => {
  it('stores on stdin and reads it back', async () => {
    const f = fakeTools();
    const s = secretService(f.run);
    await s.set('local.default', SECRET);
    expect(await s.get('local.default')).toBe(SECRET);
    for (const c of f.calls) expect(c.args.join(' ')).not.toContain('ghu_');
    expect(await s.delete('local.default')).toBe(true);
    expect(await s.get('local.default')).toBeNull();
  });
});

describe('the 0600 file where there is no keychain', () => {
  it('writes 0600 under ~/.config/asf', async () => {
    const s = fileStore(home);
    await s.set('local.default', SECRET);
    const p = join(home, '.config/asf/signin-local.default.json');
    expect((await stat(p)).mode & 0o777).toBe(0o600);
    expect(await s.get('local.default')).toBe(SECRET);
    expect(await s.delete('local.default')).toBe(true);
  });
});

describe('choosing the store', () => {
  it('macOS uses the keychain; Linux without a session bus and Windows use the file', () => {
    const run = fakeTools().run;
    expect(osSecretStore({ platform: 'darwin', env: {}, homeDir: home, run }).kind).toBe('keychain');
    expect(
      osSecretStore({ platform: 'linux', env: { DBUS_SESSION_BUS_ADDRESS: 'unix:x' }, homeDir: home, run }).kind,
    ).toBe('secret-service');
    expect(osSecretStore({ platform: 'linux', env: {}, homeDir: home, run }).kind).toBe('file');
    expect(osSecretStore({ platform: 'win32', env: {}, homeDir: home, run }).kind).toBe('file');
  });

  it('falls back to the file when the keychain cannot store, and delete covers both', async () => {
    const f = fakeTools({ missing: true });
    const s = osSecretStore({ platform: 'darwin', env: {}, homeDir: home, run: f.run });
    await s.set('local.default', SECRET);
    expect(s.kind).toBe('file');
    expect(await s.get('local.default')).toBe(SECRET);
    expect(await s.delete('local.default')).toBe(true);
    expect(await s.get('local.default')).toBeNull();
  });

  it('a failed keychain store removes the older keychain copy, so the next process reads the file', async () => {
    const f = fakeTools({ failStore: true });
    f.m.set('asf-factory-signin/local.default', Buffer.from('old', 'utf8').toString('base64'));
    const s = osSecretStore({ platform: 'darwin', env: {}, homeDir: home, run: f.run });
    await s.set('local.default', SECRET);
    expect(s.kind).toBe('file');
    expect(f.m.size).toBe(0);
    const next = osSecretStore({ platform: 'darwin', env: {}, homeDir: home, run: f.run });
    expect(await next.get('local.default')).toBe(SECRET);
  });

  it('a keychain store removes an older file copy', async () => {
    await fileStore(home).set('local.default', 'old');
    const s = osSecretStore({ platform: 'darwin', env: {}, homeDir: home, run: fakeTools().run });
    await s.set('local.default', SECRET);
    expect(await fileStore(home).get('local.default')).toBeNull();
    expect(await s.get('local.default')).toBe(SECRET);
  });
});

describe('clipboard', () => {
  it('picks the platform tool and sends the text on stdin', async () => {
    expect(clipboardCommand('darwin', {})).toEqual({ cmd: 'pbcopy', args: [] });
    expect(clipboardCommand('linux', { WAYLAND_DISPLAY: 'wayland-0' })).toEqual({ cmd: 'wl-copy', args: [] });
    expect(clipboardCommand('linux', { DISPLAY: ':0' })).toEqual({ cmd: 'xclip', args: ['-selection', 'clipboard'] });
    expect(clipboardCommand('linux', {})).toBeNull();
    const f = fakeTools();
    expect(await osCopyText('darwin', {}, f.run)('WXYZ-9876')).toBe(true);
    expect(f.calls).toEqual([{ cmd: 'pbcopy', args: [], stdin: 'WXYZ-9876' }]);
    expect(await osCopyText('linux', {}, f.run)('WXYZ-9876')).toBe(false);
  });
});
