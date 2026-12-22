// AU-11 (#18): named instances in the CLI. `--instance <name>` (or ASF_INSTANCE) picks the files
// every command reads (API token, service.yaml, the cached user token); `factory instances` lists
// the factories on this machine; `factory status` names the instance first when there are several;
// a single default install is unchanged.
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { splitInstanceFlag } from './program.js';
import {
  API_TOKEN,
  CLIENT_ID,
  FACTORY_CLIENT_ID,
  makeTestEnv,
  type TestEnv,
  type TestEnvOptions,
} from './testing/env.js';
import { factoryStatus } from './testing/fixtures.js';

let t: TestEnv;
let port: string;

async function env(o: TestEnvOptions = {}): Promise<void> {
  await t?.cleanup();
  t = await makeTestEnv(o);
  port = new URL(t.server.url).port;
  t.server.on('status', () => factoryStatus());
}

/** Moves the test home's default install to instance `acme`; `default` then points at a dead port. */
async function moveToAcme(): Promise<string> {
  const acme = join(t.home, '.config/asf/instances/acme');
  await mkdir(acme, { recursive: true, mode: 0o700 });
  await rename(join(t.home, '.config/asf/api-token'), join(acme, 'api-token'));
  await rename(join(t.home, '.config/asf/service.yaml'), join(acme, 'service.yaml'));
  await writeFile(join(t.home, '.config/asf/api-token'), 'a-default-token-that-is-not-the-stubs-0000\n', {
    mode: 0o600,
  });
  await writeFile(
    join(t.home, '.config/asf/service.yaml'),
    `githubApp:\n  appId: 1\n  clientId: ${FACTORY_CLIENT_ID}\n  privateKeyPath: /nowhere/key.pem\n` +
      `identityApp:\n  clientId: ${CLIENT_ID}\nports:\n  api: 9\n  mcp: 10\n` +
      'postgres:\n  url: "postgresql://asf_svc@localhost:7463/asf?host=/x"\n',
    { mode: 0o600 },
  );
  return acme;
}

beforeEach(async () => {
  await env();
});
afterEach(async () => {
  await t.cleanup();
});

describe('AU-11: --instance picks the instance every command talks to', () => {
  it('a single default install: status is exactly as before (no instance line)', async () => {
    expect(await t.run('status')).toBe(0);
    expect(t.stdout()).not.toContain('instance');
    expect(t.server.callsOf('status')).toHaveLength(1); // the stub refuses any other token
  });

  it('--instance acme reads acme’s token and port, and status names it first', async () => {
    await moveToAcme();
    expect(await t.run('--instance', 'acme', 'status')).toBe(0);
    expect(t.out[0]).toBe(`instance       acme (api ${port}, mcp 1, pg -; ~/.config/asf/instances/acme)`);
    expect(t.server.callsOf('status')).toHaveLength(1); // the stub refuses any other token
  });

  it('ASF_INSTANCE does the same; --instance=<name> wins over it', async () => {
    await env({ env: { ASF_INSTANCE: 'acme' } });
    await moveToAcme();
    expect(await t.run('status')).toBe(0);
    expect(t.out[0]).toContain('instance       acme');
    t.out.length = 0;
    // `default` points at port 9: nothing answers there.
    expect(await t.run('--instance=default', 'status')).not.toBe(0);
  });

  it('the default instance with another instance present names itself on the first line', async () => {
    await mkdir(join(t.home, '.config/asf/instances/acme'), { recursive: true });
    expect(await t.run('status')).toBe(0);
    expect(t.out[0]).toBe(`instance       default (api ${port}, mcp 1, pg -; ~/.config/asf)`);
  });

  it('a bad instance name is refused before anything is read (exit 2)', async () => {
    for (const bad of ['../x', 'Acme', 'a/b', 'x'.repeat(17), '']) {
      t.err.length = 0;
      expect(await t.run('--instance', bad, 'status'), bad).toBe(2);
      expect(t.stderr()).toContain('is not an instance name');
    }
    expect(t.server.calls).toHaveLength(0);
  });

  it('an empty ASF_INSTANCE is unset (the default instance), as poc.sh reads it; a bad one is refused', async () => {
    await env({ env: { ASF_INSTANCE: '' } });
    expect(await t.run('status')).toBe(0);
    expect(t.stdout()).not.toContain('instance');
    await env({ env: { ASF_INSTANCE: 'Acme' } });
    expect(await t.run('status')).toBe(2);
    expect(t.stderr()).toContain('is not an instance name');
  });

  // Quickstart round 3: `factory status --instance trial` (the flag after the command) read the
  // default instance's files and acted on the live factory.
  it('after the command, --instance picks the instance just as before it', async () => {
    await moveToAcme();
    for (const line of [
      ['status', '--instance', 'acme'],
      ['status', '--instance=acme'],
    ]) {
      t.out.length = 0;
      expect(await t.run(...line), line.join(' ')).toBe(0);
      expect(t.out[0]).toBe(`instance       acme (api ${port}, mcp 1, pg -; ~/.config/asf/instances/acme)`);
    }
    expect(t.server.callsOf('status')).toHaveLength(2); // the stub refuses the default's token
    expect(await t.run('up', '--instance', 'acme')).toBe(0);
    expect(t.scripts.at(-1)).toEqual({ path: '/fake/scripts/poc.sh', args: ['--instance', 'acme', 'up'] });
  });

  it('a nested command with --instance after it, and --json beside it, goes to that instance', async () => {
    await moveToAcme();
    expect(await t.run('status', '--json', '--instance', 'acme')).toBe(0);
    expect(t.server.callsOf('status')).toHaveLength(1); // the stub refuses the default's token
    t.err.length = 0;
    await t.run('vm', 'toolchain', 'sync', '--instance', 'Acme');
    expect(t.stderr()).toContain('is not an instance name');
  });

  it('a request with --instance after its text goes to that instance, and the text stays whole', async () => {
    await moveToAcme();
    t.server.on('request', () => ({ key: 'ASF-1', state: 'created' }));
    expect(await t.run('request', '--app', 'my-app', 'add', 'a', 'flag', '--instance', 'acme')).toBe(0);
    expect(t.server.callsOf('request')[0]?.body).toEqual({ app: 'my-app', text: 'add a flag' });
  });

  it('a late --instance wins over ASF_INSTANCE, like a leading one', async () => {
    await env({ env: { ASF_INSTANCE: 'acme' } });
    expect(await t.run('up', '--instance', 'default')).toBe(0);
    expect(t.scripts.at(-1)).toEqual({ path: '/fake/scripts/poc.sh', args: ['--instance', 'default', 'up'] });
  });

  it('two different names are refused before anything runs; the same name twice is fine', async () => {
    await moveToAcme();
    expect(await t.run('--instance', 'acme', 'status', '--instance', 'default')).toBe(2);
    expect(t.stderr()).toContain('--instance is given twice, as "acme" and "default"');
    expect(await t.run('--instance', 'acme', 'up', '--instance', 'other')).toBe(2);
    expect(t.scripts).toHaveLength(0);
    expect(t.server.calls).toHaveLength(0);
    expect(await t.run('--instance', 'acme', 'status', '--instance', 'acme')).toBe(0);
  });

  it('two different names in one place are refused too, before or after the command', async () => {
    for (const line of [
      ['--instance', 'acme', '--instance', 'default', 'status'],
      ['status', '--instance', 'acme', '--instance=default'],
    ]) {
      t.err.length = 0;
      expect(await t.run(...line), line.join(' ')).toBe(2);
      expect(t.stderr()).toContain('--instance is given twice, as "acme" and "default"');
    }
    expect(t.server.calls).toHaveLength(0);
  });

  it('after `--`, --instance is a request’s text', async () => {
    t.server.on('request', () => ({ key: 'ASF-1', state: 'created' }));
    expect(await t.run('request', '--app', 'my-app', '--', 'fix', '--instance', 'parsing')).toBe(0);
    expect(t.server.callsOf('request')[0]?.body).toEqual({ app: 'my-app', text: 'fix --instance parsing' });
  });

  it('a bad name after the command is refused too', async () => {
    expect(await t.run('status', '--instance', 'Acme')).toBe(2);
    expect(t.stderr()).toContain('is not an instance name');
    expect(t.server.calls).toHaveLength(0);
  });

  it('only leading options are split off here: a later --instance is left to commander', () => {
    expect(splitInstanceFlag(['--instance', 'acme', 'status'])).toEqual({ flag: 'acme', rest: ['status'] });
    expect(splitInstanceFlag(['--instance=acme', 'up', '--all'])).toEqual({ flag: 'acme', rest: ['up', '--all'] });
    expect(splitInstanceFlag(['request', 'add', '--instance', 'flag'])).toEqual({
      flag: undefined,
      rest: ['request', 'add', '--instance', 'flag'],
    });
  });

  it('up always hands the resolved instance to the start-up script, `default` too', async () => {
    expect(await t.run('up')).toBe(0);
    expect(t.scripts.at(-1)).toEqual({ path: '/fake/scripts/poc.sh', args: ['--instance', 'default', 'up'] });
    await moveToAcme();
    expect(await t.run('--instance', 'acme', 'up')).toBe(0);
    expect(t.scripts.at(-1)).toEqual({ path: '/fake/scripts/poc.sh', args: ['--instance', 'acme', 'up'] });
  });

  it('--instance default wins over an inherited ASF_INSTANCE: the script is told `default`, not left to read it', async () => {
    await env({ env: { ASF_INSTANCE: 'acme' } });
    expect(await t.run('--instance', 'default', 'up')).toBe(0);
    expect(t.scripts.at(-1)).toEqual({ path: '/fake/scripts/poc.sh', args: ['--instance', 'default', 'up'] });
  });

  it('login and logout keep the user token in the instance’s own folder', async () => {
    const acme = await moveToAcme();
    expect(await t.run('--instance', 'acme', 'login')).toBe(0);
    await access(join(acme, 'user-token'));
    await access(join(acme, 'act-as-person'));
    await expect(access(join(t.home, '.config/asf/user-token'))).rejects.toThrow();
    expect(await t.run('--instance', 'acme', 'logout')).toBe(0);
    await expect(access(join(acme, 'user-token'))).rejects.toThrow();
  });
});

describe('AU-11: factory instances', () => {
  it('lists every instance with its ports and whether its API answers; the current one is marked', async () => {
    await moveToAcme();
    t.deps.probePort = async (p) => String(p) === port;
    expect(await t.run('--instance', 'acme', 'instances')).toBe(0);
    const lines = t.out.join('\n').split('\n');
    expect(lines[0]).toMatch(/^ {2}instance +api +mcp +pg +state +config$/);
    expect(lines[1]).toMatch(/^ {2}default +9 +10 +7463 +stopped +~\/\.config\/asf$/);
    expect(lines[2]).toMatch(new RegExp(`^\\* acme +${port} +1 +- +running +~/\\.config/asf/instances/acme$`));
  });

  it('--json, and a broken service.yaml is shown, not fatal', async () => {
    const acme = await moveToAcme();
    await writeFile(join(acme, 'service.yaml'), 'ports: [', { mode: 0o600 });
    expect(await t.run('instances', '--json')).toBe(0);
    const rows = JSON.parse(t.stdout()) as { name: string; problem: string | null; current: boolean }[];
    expect(rows.map((r) => [r.name, r.current])).toEqual([
      ['default', true],
      ['acme', false],
    ]);
    expect(rows[1]?.problem).toContain('not valid YAML');
  });

  it('no instance at all says how to set one up', async () => {
    await env({ writeServiceConfig: false });
    expect(await t.run('instances')).toBe(0);
    expect(t.stdout()).toContain('No factory instance on this machine');
    expect(await readFile(join(t.home, '.config/asf/api-token'), 'utf8')).toContain(API_TOKEN);
  });
});
