// #18 (proposed decision 92): poc.sh's port claims between named instances, driven by sourcing
// poc.sh alone (never poc-setup.sh) into a fresh bash with a temporary HOME and no-op `open`,
// `xdg-open` and `limactl`. Covers the accept page's port: a named instance that turns the page on
// without its own port is refused at its own `up`, and one instance's mistake (no port, or a
// written port inside another instance's block) never blocks the other instance's `up`. Each case
// runs with both service.yaml readers: node with the `yaml` package, and the line-based fallback.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const POC = fileURLToPath(new URL('../../../scripts/poc.sh', import.meta.url));
const SETUP = fileURLToPath(new URL('../../../scripts/poc-setup.sh', import.meta.url));
const NOOP = '#!/bin/sh\nexit 0\n';

let root: string;
let home: string;
let bin: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'asf-poc-instances-'));
  home = join(root, 'home');
  bin = join(root, 'bin');
  await mkdir(home, { recursive: true });
  await mkdir(bin, { recursive: true });
  for (const b of ['open', 'xdg-open', 'limactl']) await writeFile(join(bin, b), NOOP, { mode: 0o755 });
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** Sources poc.sh and runs `body`; `reader: 'awk'` hides node so the line-based fallback reads. */
async function sh(
  body: string,
  o: { instance?: string; reader: 'node' | 'awk' },
): Promise<{ code: number; out: string }> {
  const env: Record<string, string> = {
    HOME: home,
    PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
    TMPDIR: root,
    LANG: 'C.UTF-8',
    ...(o.instance ? { ASF_INSTANCE: o.instance } : {}),
    ...(o.reader === 'awk' ? { ASF_NODE: join(root, 'no-node') } : {}),
  };
  try {
    const r = await promisify(execFile)('bash', ['-c', `. ${JSON.stringify(POC)}\n${body}`], { env, timeout: 30_000 });
    return { code: 0, out: `${r.stdout}${r.stderr}` };
  } catch (e) {
    const err = e as { code?: number; stdout?: string; stderr?: string };
    return { code: typeof err.code === 'number' ? err.code : 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  }
}

const acmeDir = () => join(home, '.config/asf/instances/acme');

/** `default` (set up, block 0, the accept page on) and `acme` (block 7471) with `accept` under its deploy. */
async function twoInstances(acmeAccept: string, defaultAccept = '  accept: {}\n'): Promise<void> {
  await mkdir(join(home, '.config/asf/setup'), { recursive: true, mode: 0o700 });
  await writeFile(
    join(home, '.config/asf/service.yaml'),
    `ports:\n  api: 7461\n  mcp: 7462\ndeploy:\n  mode: local\n${defaultAccept}`,
    { mode: 0o600 },
  );
  await mkdir(join(acmeDir(), 'setup'), { recursive: true, mode: 0o700 });
  await writeFile(join(acmeDir(), 'setup/port-base'), '7471\n');
  await writeFile(
    join(acmeDir(), 'service.yaml'),
    'ports:\n  api: 7471\n  mcp: 7472\n# deploy.accept.listen.port: 7463 (a comment is not a port)\n' +
      `deploy:\n  mode: local\n${acmeAccept}`,
    { mode: 0o600 },
  );
}

describe.each(['node', 'awk'] as const)('#18: the accept page port between instances (%s reader)', (reader) => {
  it('no accept page: nothing more is claimed and both `up`s go on', async () => {
    await twoInstances('', '');
    expect((await sh('asf_instance_claims acme', { reader })).out).not.toMatch(/accept/);
    expect((await sh('asf_check_ports', { instance: 'acme', reader })).code).toBe(0);
    expect((await sh('asf_check_ports', { reader })).code).toBe(0);
  });

  it("the page on with no port: acme's own `up` is refused with its block's port; default's is not blocked", async () => {
    await twoInstances('  accept:\n    url: "http://127.0.0.1:8443"\n');
    // The URL's port is not the listen port: acme writes none, so it claims none.
    expect((await sh('asf_instance_claims acme', { reader })).out).not.toMatch(/accept/);
    expect((await sh('asf_own_ports', { instance: 'acme', reader })).out).toMatch(/^7463 accept$/m);
    const r = await sh('asf_check_ports', { instance: 'acme', reader });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("port 7463 (accept) is also instance 'default''s");
    expect(r.out).toContain("set deploy.accept.listen.port: 7473 (this instance's block)");
    expect((await sh('asf_check_ports', { reader })).code).toBe(0);
  });

  it("acme writes the default's port (7463, or its API 7461): acme is refused, the default's `up` is not", async () => {
    for (const p of [7463, 7461]) {
      await twoInstances(`  accept:\n    listen: { host: 127.0.0.1, port: ${p} }\n`);
      expect((await sh('asf_instance_claims acme', { reader })).out).toMatch(new RegExp(`^${p} accept$`, 'm'));
      const acme = await sh('asf_check_ports', { instance: 'acme', reader });
      expect(acme.code, String(p)).not.toBe(0);
      expect(acme.out).toContain(`port ${p} (accept) is also instance 'default''s`);
      const dflt = await sh('asf_check_ports', { reader });
      expect(dflt.code, `${p}: ${dflt.out}`).toBe(0);
      expect(dflt.out).not.toContain('give one of them another port block');
    }
  }, 30_000); // six shell runs: past vitest's 5 s default on a busy machine

  it("acme on its own block's port: both `up`s go on, and the port is acme's to anyone else", async () => {
    await twoInstances(
      '  accept:\n    url: "http://127.0.0.1:7473"\n    listen:\n      host: 127.0.0.1\n      port: 7473\n',
    );
    expect((await sh('asf_check_ports', { instance: 'acme', reader })).code).toBe(0);
    expect((await sh('asf_check_ports', { reader })).code).toBe(0);
    expect((await sh('asf_port_claimed_by_other 7473', { reader })).out.trim()).toBe('acme accept');
  });

  it('a third instance on the same accept port as acme is refused, naming acme', async () => {
    await twoInstances('  accept:\n    listen:\n      port: 7473\n');
    const beta = join(home, '.config/asf/instances/beta');
    await mkdir(join(beta, 'setup'), { recursive: true, mode: 0o700 });
    await writeFile(join(beta, 'setup/port-base'), '7481\n');
    await writeFile(
      join(beta, 'service.yaml'),
      'ports:\n  api: 7481\n  mcp: 7482\ndeploy:\n  accept:\n    listen:\n      port: 7473\n',
      {
        mode: 0o600,
      },
    );
    const r = await sh('asf_check_ports', { instance: 'beta', reader });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("port 7473 (accept) is also instance 'acme''s");
  });
});

describe('#18: poc.sh reads service.yaml', () => {
  it('node and the fallback read the same ports from setup-shaped files', async () => {
    await twoInstances(
      '  accept:\n    url: "http://127.0.0.1:8443"\n    listen:\n      host: 127.0.0.1\n      port: 7473\n',
    );
    await writeFile(
      join(acmeDir(), 'service.yaml'),
      'ports:\n  api: 7471\n  mcp: 7472\npostgres:\n  url: "postgresql://asf_svc@localhost:7474/asf?host=/x/pg/run"\n' +
        'deploy:\n  accept:\n    url: "http://127.0.0.1:8443"\n    listen:\n      port: 7473\n',
      { mode: 0o600 },
    );
    const file = JSON.stringify(join(acmeDir(), 'service.yaml'));
    const node = await sh(`asf_yaml_ports ${file}`, { reader: 'node' });
    const awk = await sh(`asf_yaml_ports ${file}`, { reader: 'awk' });
    expect(node.out).toBe('7471 api\n7472 mcp\n7474 postgres\n7473 accept\n');
    expect(awk.out).toBe(node.out);
  });

  it('node reads a layout the fallback cannot (flow style, other indents)', async () => {
    await mkdir(acmeDir(), { recursive: true, mode: 0o700 });
    await writeFile(
      join(acmeDir(), 'service.yaml'),
      'ports: { api: 7471, mcp: 7472 }\ndeploy:\n    accept:\n        listen: { port: 7473 }\n',
      {
        mode: 0o600,
      },
    );
    const r = await sh(`asf_yaml_ports ${JSON.stringify(join(acmeDir(), 'service.yaml'))}`, { reader: 'node' });
    expect(r.out).toBe('7471 api\n7472 mcp\n7473 accept\n');
  });

  it('an empty --instance is refused, not taken for the default instance', async () => {
    const r = await sh('asf_poc_main --instance "" status', { reader: 'node' });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('--instance needs a name');
  });
});

// Quickstart round 3: `poc.sh install-service --instance trial` installed the DEFAULT instance's
// service, and `poc.sh restart --instance trial` died. The flag is now read anywhere on the line;
// two names, and any word a command does not take, are refused. The commands are stubbed here, so
// nothing is installed or started.
describe('#18: poc.sh reads --instance before or after the command', () => {
  const STUBS =
    'asf_install_service() { echo "install $ASF_INSTANCE $ASF_CONFIG_DIR"; }\n' +
    'asf_cmd_restart() { echo "restart $ASF_INSTANCE [$*]"; }\n' +
    'asf_cmd_status() { echo "status $ASF_INSTANCE"; }\n' +
    'asf_cmd_toolchain_sync() { echo "sync $ASF_INSTANCE [$*]"; }\n';

  it('after the command, in either form, it picks the instance', async () => {
    for (const line of [
      'install-service --instance acme',
      'install-service --instance=acme',
      '--instance acme install-service',
    ]) {
      const r = await sh(`${STUBS}asf_poc_main ${line}`, { reader: 'node' });
      expect(r.code, line).toBe(0);
      expect(r.out, line).toBe(`install acme ${home}/.config/asf/instances/acme\n`);
    }
  }, 30_000);

  it('restart keeps its own --kill wherever --instance stands', async () => {
    for (const line of [
      'restart --instance acme --kill',
      'restart --kill --instance acme',
      '--instance acme restart --kill',
    ]) {
      const r = await sh(`${STUBS}asf_poc_main ${line}`, { reader: 'node' });
      expect(r.out, line).toBe('restart acme [--kill]\n');
    }
  }, 30_000);

  it('toolchain-sync keeps its key=value words around a late --instance', async () => {
    const r = await sh(`${STUBS}asf_poc_main toolchain-sync node=24 --instance acme rust=1.90`, { reader: 'node' });
    expect(r.out).toBe('sync acme [node=24 rust=1.90]\n');
  }, 30_000);

  it('the same name twice is fine; two different names are refused before anything runs', async () => {
    expect((await sh(`${STUBS}asf_poc_main --instance acme status --instance acme`, { reader: 'node' })).out).toBe(
      'status acme\n',
    );
    const r = await sh(`${STUBS}asf_poc_main --instance acme install-service --instance beta`, { reader: 'node' });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("--instance is given twice, as 'acme' and 'beta'");
    expect(r.out).not.toContain('install');
  }, 30_000);

  it('a word a command does not take is refused, not dropped', async () => {
    const r = await sh(`${STUBS}asf_poc_main install-service trial`, { reader: 'node' });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("install-service does not take 'trial'");
    expect(r.out).not.toContain('install default');
    const k = await sh(`${STUBS}asf_poc_main restart --kill now`, { reader: 'node' });
    expect(k.code).not.toBe(0);
    expect(k.out).toContain("restart does not take 'now'");
  }, 30_000);

  it('setup refuses two different names before any step runs', async () => {
    // Should the refusal ever regress, the tools a step would reach fail here instead.
    for (const b of ['launchctl', 'systemctl', 'brew', 'gh', 'limactl', 'git', 'node', 'pnpm', 'corepack']) {
      await writeFile(join(bin, b), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    }
    let out = '';
    let code = 0;
    try {
      await promisify(execFile)('bash', [SETUP, '--instance', 'acme', '--no-slack', '--instance=beta'], {
        env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, TMPDIR: root, LANG: 'C.UTF-8' },
        timeout: 30_000,
      });
    } catch (e) {
      const err = e as { code?: number; stdout?: string; stderr?: string };
      code = typeof err.code === 'number' ? err.code : 1;
      out = `${err.stdout ?? ''}${err.stderr ?? ''}`;
    }
    expect(code).toBe(1);
    expect(out).toContain("--instance is given twice, as 'acme' and 'beta'");
  }, 30_000);
});
