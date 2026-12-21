// Sign-in [12] (decision §5.2): the OS's own tools for the CLI's GitHub sign-in, with no new
// dependency. The keychain is `security` on macOS and `secret-tool` (Secret Service) on Linux; where
// neither works the sign-in goes to a 0600 file under ~/.config/asf. The clipboard is `pbcopy`,
// `wl-copy`, `xclip` or `clip`. Every tool is spawned by its bare name (so a PATH shim applies),
// never through a shell, with a timeout, and a secret is written to its stdin, never on argv.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import type { SecretStore } from './deps.js';
import { localPath, readPrivateFile, removePrivateFile, writePrivateFile } from './local-files.js';

/** The keychain service name of every entry the CLI writes; the account is the entry's key. */
export const KEYCHAIN_SERVICE = 'asf-factory-signin';
/** A tool that does not answer in this time is treated as missing. */
export const TOOL_TIMEOUT_MS = 5_000;

const KEY_RE = /^[A-Za-z0-9._-]{1,128}$/;

export interface ToolResult {
  code: number;
  stdout: string;
}

/**
 * Runs `cmd` (bare name, no shell) with `stdin` written to it; code 127 when it cannot start, 124 on
 * timeout. `noOutput`: stdout is not read and the exit alone answers (a clipboard tool may leave a
 * child running that holds the selection).
 */
export type ToolRunner = (
  cmd: string,
  args: readonly string[],
  stdin?: string,
  opts?: { noOutput?: boolean },
) => Promise<ToolResult>;

export function realToolRunner(env: Readonly<Record<string, string | undefined>>): ToolRunner {
  return (cmd, args, stdin, opts) =>
    new Promise((res) => {
      let done = false;
      const finish = (r: ToolResult) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        res(r);
      };
      let stdout = '';
      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(cmd, [...args], {
          env: { ...env },
          stdio: ['pipe', opts?.noOutput ? 'ignore' : 'pipe', 'ignore'],
        });
      } catch {
        res({ code: 127, stdout: '' });
        return;
      }
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        finish({ code: 124, stdout: '' });
      }, TOOL_TIMEOUT_MS);
      child.stdout?.setEncoding('utf8').on('data', (d: string) => {
        if (stdout.length < 64 * 1024) stdout += d;
      });
      child.on('error', () => finish({ code: 127, stdout: '' }));
      child.on(opts?.noOutput ? 'exit' : 'close', (code) => finish({ code: code ?? 1, stdout }));
      child.stdin?.on('error', () => {
        // the tool exited before reading; its exit code tells
      });
      child.stdin?.end(stdin ?? '');
    });
}

function checkKey(key: string): void {
  if (!KEY_RE.test(key)) throw new Error('secret store key is malformed');
}

/**
 * The secret is stored base64-encoded: the keychain's command reader then never sees a quote,
 * a space or a newline, whatever the value holds.
 */
const enc = (v: string) => Buffer.from(v, 'utf8').toString('base64');
const dec = (v: string): string | null => {
  const t = v.trim();
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(t) || t.length === 0) return null;
  return Buffer.from(t, 'base64').toString('utf8');
};

/** macOS: the login keychain through `security`. The value goes in through `security -i` on stdin. */
export function macKeychain(run: ToolRunner): SecretStore {
  return {
    kind: 'keychain',
    async get(key) {
      checkKey(key);
      const r = await run('security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', key, '-w']);
      return r.code === 0 ? dec(r.stdout) : null;
    },
    async set(key, value) {
      checkKey(key);
      const line = `add-generic-password -U -s ${KEYCHAIN_SERVICE} -a ${key} -w ${enc(value)}\n`;
      const r = await run('security', ['-i'], line);
      // `security -i` exits 0 even when a command in it failed: read the entry back.
      if (r.code !== 0 || (await this.get(key)) !== value) throw new Error('the keychain did not keep the sign-in');
    },
    async delete(key) {
      checkKey(key);
      const r = await run('security', ['delete-generic-password', '-s', KEYCHAIN_SERVICE, '-a', key]);
      return r.code === 0;
    },
  };
}

/** Linux: the Secret Service through `secret-tool`; the value goes in on stdin. */
export function secretService(run: ToolRunner): SecretStore {
  const attrs = (key: string) => ['service', KEYCHAIN_SERVICE, 'account', key];
  return {
    kind: 'secret-service',
    async get(key) {
      checkKey(key);
      const r = await run('secret-tool', ['lookup', ...attrs(key)]);
      return r.code === 0 ? dec(r.stdout) : null;
    },
    async set(key, value) {
      checkKey(key);
      const r = await run(
        'secret-tool',
        ['store', '--label=Agentic software factory sign-in', ...attrs(key)],
        enc(value),
      );
      if (r.code !== 0 || (await this.get(key)) !== value)
        throw new Error('the Secret Service did not keep the sign-in');
    },
    async delete(key) {
      checkKey(key);
      const had = (await this.get(key)) !== null;
      const r = await run('secret-tool', ['clear', ...attrs(key)]);
      return had && r.code === 0;
    },
  };
}

/** Where there is no keychain: one 0600 file per key in the instance's 0700 folder. */
export function fileStore(homeDir: string, instance?: string): SecretStore {
  const path = (key: string) => {
    checkKey(key);
    return join(localPath(homeDir, 'dir', instance), `signin-${key}.json`);
  };
  return {
    kind: 'file',
    get: (key) => readPrivateFile(path(key)),
    set: (key, value) => writePrivateFile(path(key), value),
    delete: (key) => removePrivateFile(path(key)),
  };
}

/**
 * The keychain when this machine has one that answers, else the 0600 file. The choice is made on
 * first use: a keychain that fails to store falls back to the file for the rest of the process,
 * and a read or delete then covers both places, so nothing is left behind.
 */
export function osSecretStore(o: {
  platform: NodeJS.Platform;
  env: Readonly<Record<string, string | undefined>>;
  homeDir: string;
  instance?: string;
  run: ToolRunner;
}): SecretStore {
  const file = fileStore(o.homeDir, o.instance);
  const os =
    o.platform === 'darwin'
      ? macKeychain(o.run)
      : o.platform === 'linux' && o.env.DBUS_SESSION_BUS_ADDRESS
        ? secretService(o.run)
        : null;
  if (!os) return file;
  let useFile = false;
  return {
    get kind() {
      return useFile ? file.kind : os.kind;
    },
    async get(key) {
      if (!useFile) {
        const v = await os.get(key).catch(() => null);
        if (v !== null) return v;
      }
      return file.get(key);
    },
    async set(key, value) {
      if (!useFile) {
        try {
          await os.set(key, value);
          await file.delete(key); // an older copy from a time without a keychain
          return;
        } catch {
          useFile = true;
          // An older keychain copy would be read first by the next process and shadow the file's
          // newer one (a refreshed pair): remove it, best effort.
          await os.delete(key).catch(() => false);
        }
      }
      await file.set(key, value);
    },
    async delete(key) {
      const a = await os.delete(key).catch(() => false);
      const b = await file.delete(key);
      return a || b;
    },
  };
}

/** The platform's clipboard tool, or null. The text goes on stdin. */
export function clipboardCommand(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): { cmd: string; args: string[] } | null {
  if (platform === 'darwin') return { cmd: 'pbcopy', args: [] };
  if (platform === 'win32') return { cmd: 'clip', args: [] };
  if (platform === 'linux') {
    if (env.WAYLAND_DISPLAY) return { cmd: 'wl-copy', args: [] };
    if (env.DISPLAY) return { cmd: 'xclip', args: ['-selection', 'clipboard'] };
  }
  return null;
}

export function osCopyText(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
  run: ToolRunner,
): (text: string) => Promise<boolean> {
  return async (text) => {
    const c = clipboardCommand(platform, env);
    if (!c) return false;
    return (await run(c.cmd, c.args, text, { noOutput: true })).code === 0;
  };
}
