// Decision 93: one Lima VM per slot (poc-setup.sh --slots N, 1 to 4). Slot 1 is today's VM; slot
// k >= 2 is VM asf-<k> (asf-<k>-<name> for a named instance) with its own asf-ctl key, a Host block
// in the one ssh config file, and an entry under service.yaml `vm.slots`. `up`, `restart` (the
// runner update), `down --all`, `status` and `toolchain-sync` cover every slot; `copy-login <k>`
// copies slot 1's claude login VM to VM as asf-run at both ends; `login <k>` signs in by hand.
// With one slot everything is exactly as before.
//
// Nothing real is reached: each case sources poc.sh (or poc-setup.sh) into a fresh bash with a
// temporary HOME and stubs first on PATH for limactl (VMs kept in $FAKE/vms; every call's argv
// recorded one call per line, each argument in brackets), ssh, gh, launchctl, systemctl, open and
// xdg-open. No browser opens, no VM or login is touched.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const CORE = fileURLToPath(new URL('../../../', import.meta.url));
const SETUP = join(CORE, 'scripts/poc-setup.sh');
const POC = join(CORE, 'scripts/poc.sh');

const RECORD = (name: string) => `#!/bin/sh\nprintf '%s\\n' "$*" >> "$FAKE/${name}.log"\nexit 0\n`;

// Lima. $FAKE/vms holds `<name> <status> <ssh port>` per VM. `shell` answers the calls poc.sh and
// setup make: the login file's presence ($FAKE/login-<vm>), the two tar ends of copy-login (the
// sender prints a marker; the receiver keeps what it gets), the runner's hash ($FAKE/runner-<vm>)
// and the provisioning / toolchain scripts (their tar is kept in $FAKE/sent-<vm>).
const LIMACTL = `#!/bin/bash
line=''
for a in "$@"; do line="$line[$a]"; done
printf '%s\\n' "$line" >> "$FAKE/limactl.log"
sum256() { if command -v sha256sum >/dev/null 2>&1; then sha256sum < "$1"; else shasum -a 256 < "$1"; fi | awk '{ print $1 }'; }
port_of() { case $1 in asf) echo 60022 ;; asf-2) echo 60023 ;; asf-3) echo 60024 ;; asf-acme) echo 61022 ;; asf-2-acme) echo 61023 ;; *) echo 60099 ;; esac; }
set_vm() { # name status
  touch "$FAKE/vms"
  awk -v n="$1" -v s="$2" -v p="$(port_of "$1")" '$1 == n { $2 = s; if ($3 == 0) $3 = p } { print }' "$FAKE/vms" > "$FAKE/vms.tmp"
  mv "$FAKE/vms.tmp" "$FAKE/vms"
}
case $1 in
  list)
    case $3 in
      *SSHLocalPort*) awk '{ print $1, $3 }' "$FAKE/vms" 2>/dev/null ;;
      *) awk '{ print $1, $2 }' "$FAKE/vms" 2>/dev/null ;;
    esac ;;
  create) printf '%s Stopped 0\\n' "\${3#--name=}" >> "$FAKE/vms" ;;
  start) set_vm "$3" Running ;;
  stop) set_vm "$2" Stopped ;;
  shell)
    shift
    if [ "$1" = --workdir ]; then shift 2; fi
    vm=$1
    shift
    case "$1 $2" in
      "sudo test") [ -e "$FAKE/login-$vm" ]; exit $? ;;
      "sudo -u")
        case $4 in
          tar) [ -e "$FAKE/tar-fails" ] && { echo "tar: refused" >&2; exit 2; }; printf 'TAR-FROM-%s\\n' "$vm" ;;
          sh) cat > "$FAKE/received-$vm" ;;
        esac ;;
      "sudo -iu") echo "claude on $vm" ;;
      "sha256sum "*) [ -e "$FAKE/runner-$vm" ] || exit 1; echo "$(sum256 "$FAKE/runner-$vm")  $2" ;;
      "sh -c") if [ -e "$FAKE/runner-$vm" ]; then echo present; else echo absent; fi ;;
      "cat /etc/ssh/ssh_host_ed25519_key.pub") echo "ssh-ed25519 AAAAHOST$vm root@$vm" ;;
      "sudo bash")
        d="$FAKE/sent-$vm"; rm -rf "$d"; mkdir -p "$d"
        tar -x -f - -C "$d"
        case $4 in
          *toolchain.sh*) echo "ASF-TOOLCHAIN-OK node 24.11.0 on $vm" ;;
          *--runner-only*) cp "$d/asf-runner" "$FAKE/runner-$vm"; echo "ASF-RUNNER-OK $(sum256 "$d/asf-runner")" ;;
          *) cp "$d/asf-runner" "$FAKE/runner-$vm"; echo "ASF-PROVISION-OK 2.1.3" ;;
        esac ;;
    esac ;;
esac
exit 0
`;

let root: string;
let home: string;
let bin: string;
let fake: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'asf-vmk-'));
  home = join(root, 'home');
  bin = join(root, 'bin');
  fake = join(root, 'fake');
  for (const d of [home, bin, fake]) await mkdir(d, { recursive: true });
  for (const name of ['open', 'xdg-open', 'launchctl', 'systemctl', 'ssh', 'gh']) {
    await writeFile(join(bin, name), RECORD(name), { mode: 0o755 });
  }
  await writeFile(join(bin, 'limactl'), LIMACTL, { mode: 0o755 });
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

interface Ran {
  code: number;
  /** stdout then stderr. */
  out: string;
  stdout: string;
}

/** Sources `file` (poc.sh by default, or setup) and runs `body`. */
async function sh(body: string, o: { env?: Record<string, string>; file?: string } = {}): Promise<Ran> {
  const env: Record<string, string> = {
    HOME: home,
    PATH: `${bin}:${process.env.PATH ?? ''}`,
    TMPDIR: root,
    LANG: 'C.UTF-8',
    FAKE: fake,
    ASF_NONINTERACTIVE: '1',
    ...o.env,
  };
  const script = `. ${JSON.stringify(o.file ?? POC)}\n${body}`;
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await promisify(execFile)('bash', ['-c', script], { env, timeout: 30_000 });
      return { code: 0, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
    } catch (e) {
      const err = e as { code?: number; signal?: string; killed?: boolean; stdout?: string; stderr?: string };
      // Seen on one agent-run Mac (2026-12-10): the setup runs here were sometimes ended by a
      // SIGTERM this harness did not send (no timeout), at random points, cause not found. Neither
      // script sends a signal, so such a run is run again, at most twice; every step converges.
      // Remove this if it never fires on CI.
      if (err.signal && !err.killed && attempt < 3) continue;
      return {
        code: typeof err.code === 'number' ? err.code : 1,
        out: `${err.stdout ?? ''}${err.stderr ?? ''}${err.signal ? `\n(signal ${err.signal})` : ''}`,
        stdout: err.stdout ?? '',
      };
    }
  }
}

const cfg = (inst = '') => join(home, '.config/asf', inst ? `instances/${inst}` : '');
const limaLog = () => readFile(join(fake, 'limactl.log'), 'utf8').catch(() => '');
const fakeFile = (name: string) => readFile(join(fake, name), 'utf8').catch(() => null);
const state = (name: string, inst = '') =>
  readFile(join(cfg(inst), 'setup', name), 'utf8').then(
    (t) => t.trim(),
    () => null,
  );

async function setState(values: Record<string, string>, inst = ''): Promise<void> {
  const dir = join(cfg(inst), 'setup');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  for (const [k, v] of Object.entries(values)) await writeFile(join(dir, k), `${v}\n`, { mode: 0o600 });
}
const vms = (lines: string[]) => writeFile(join(fake, 'vms'), `${lines.join('\n')}\n`);

// The ssh config file as poc.sh wrote it before decision 93 (one VM, slot 1).
const sshBlock = (alias: string, port: number, known: string, key: string) =>
  [
    `Host ${alias}`,
    '  HostName 127.0.0.1',
    `  Port ${port}`,
    '  User asf-ctl',
    `  HostKeyAlias ${alias}`,
    `  UserKnownHostsFile "${known}"`,
    '  StrictHostKeyChecking yes',
    `  IdentityFile "${key}"`,
    '  IdentitiesOnly yes',
    '  ForwardAgent no',
    '  ForwardX11 no',
    '  PermitLocalCommand no',
    '  ControlMaster no',
    '',
  ].join('\n');
const SSH_HEADER =
  "# Written by core/scripts/poc.sh: the factory VM's runner login (plan §3). Rewritten at each start.\n";

describe('decision 93: slot names compose with named instances', () => {
  const names =
    'printf "%s|%s|%s|%s|%s\\n" "$ASF_VM_NAME" "$ASF_VM_ALIAS" "$ASF_VM_KEY" "$ASF_VM_KNOWN_HOSTS" "$ASF_VM_TARGET"; for k in 1 2 3 4; do printf "%s|%s|%s|%s\\n" "$(asf_slot_vm_name $k)" "$(asf_slot_vm_alias $k)" "$(asf_slot_vm_key $k)" "$(asf_slot_known_hosts $k)"; done';

  it('default: slot 1 is asf / asf-vm / vm_ed25519; slot k is asf-<k> / asf-<k>-vm / vm_ed25519-<k>', async () => {
    const r = await sh(names);
    expect(r.code, r.out).toBe(0);
    const c = cfg();
    expect(r.stdout.trim().split('\n')).toEqual([
      `asf|asf-vm|${c}/vm_ed25519|${c}/vm_known_hosts|asf-ctl@asf-vm`,
      `asf|asf-vm|${c}/vm_ed25519|${c}/vm_known_hosts`,
      `asf-2|asf-2-vm|${c}/vm_ed25519-2|${c}/vm_known_hosts-2`,
      `asf-3|asf-3-vm|${c}/vm_ed25519-3|${c}/vm_known_hosts-3`,
      `asf-4|asf-4-vm|${c}/vm_ed25519-4|${c}/vm_known_hosts-4`,
    ]);
  });

  it('named instance acme: slot 1 is asf-acme; slot k is asf-<k>-acme, keys in its own folder', async () => {
    const r = await sh(names, { env: { ASF_INSTANCE: 'acme' } });
    expect(r.code, r.out).toBe(0);
    const c = cfg('acme');
    expect(r.stdout.trim().split('\n')).toEqual([
      `asf-acme|asf-acme-vm|${c}/vm_ed25519|${c}/vm_known_hosts|asf-ctl@asf-acme-vm`,
      `asf-acme|asf-acme-vm|${c}/vm_ed25519|${c}/vm_known_hosts`,
      `asf-2-acme|asf-2-acme-vm|${c}/vm_ed25519-2|${c}/vm_known_hosts-2`,
      `asf-3-acme|asf-3-acme-vm|${c}/vm_ed25519-3|${c}/vm_known_hosts-3`,
      `asf-4-acme|asf-4-acme-vm|${c}/vm_ed25519-4|${c}/vm_known_hosts-4`,
    ]);
  });

  it('the slot count is setup state vm-slots, 2 to 4; anything else is one slot', async () => {
    const count = async () => (await sh('asf_vm_slots')).stdout.trim();
    expect(await count()).toBe('1');
    for (const [v, want] of <[string, string][]>[
      ['2', '2'],
      ['4', '4'],
      ['1', '1'],
      ['5', '1'],
      ['0', '1'],
      ['x', '1'],
    ]) {
      await setState({ 'vm-slots': v });
      expect(await count()).toBe(want);
    }
  });
});

describe('decision 93: service.yaml lists slots 2..N under vm.slots', () => {
  const seed = {
    'control-repo': 'owner/app',
    'owner-login': 'owner',
    'owner-id': '42',
    'app-id': '12345',
    'client-id': 'Iv1.factory',
    'app-key-path': '/k/github-app.pem',
    'identity-client-id': 'Iv1.identity',
    'claude-version': '2.1.3',
  };
  const render = (env: Record<string, string> = {}) => sh('render_service_yaml', { file: SETUP, env });

  it('one slot: no slots key, the vm block exactly as before (with or without vm-slots 1)', async () => {
    await setState(seed);
    const before = await render();
    expect(before.code, before.out).toBe(0);
    const c = cfg();
    expect(before.stdout).toContain(
      `vm:\n  sshTarget: "asf-ctl@asf-vm"\n  sshKeyPath: "${c}/vm_ed25519"\n  sshConfigPath: "${c}/ssh_config"\nports:\n`,
    );
    expect(before.stdout).not.toContain('slots');
    expect((parse(before.stdout) as { vm: unknown }).vm).toEqual({
      sshTarget: 'asf-ctl@asf-vm',
      sshKeyPath: `${c}/vm_ed25519`,
      sshConfigPath: `${c}/ssh_config`,
    });
    await setState({ 'vm-slots': '1' });
    expect((await render()).stdout).toBe(before.stdout);
  });

  it('two slots: vm.slots holds slot 2 with exactly sshTarget and sshKeyPath; the rest is unchanged', async () => {
    await setState(seed);
    const one = (await render()).stdout;
    await setState({ 'vm-slots': '2' });
    const two = await render();
    expect(two.code, two.out).toBe(0);
    const c = cfg();
    expect(two.stdout).toContain(
      `  sshConfigPath: "${c}/ssh_config"\n  slots:\n    - sshTarget: "asf-ctl@asf-2-vm"\n      sshKeyPath: "${c}/vm_ed25519-2"\nports:\n`,
    );
    const vm = (parse(two.stdout) as { vm: Record<string, unknown> }).vm;
    expect(vm).toEqual({
      sshTarget: 'asf-ctl@asf-vm',
      sshKeyPath: `${c}/vm_ed25519`,
      sshConfigPath: `${c}/ssh_config`,
      slots: [{ sshTarget: 'asf-ctl@asf-2-vm', sshKeyPath: `${c}/vm_ed25519-2` }],
    });
    // Without the slots lines, it is the one-slot file.
    expect(two.stdout.replace(/ {2}slots:\n( {4}- sshTarget: .*\n {6}sshKeyPath: .*\n)+/, '')).toBe(one);
  });

  it('a named instance with three slots names its own VMs and keys', async () => {
    await setState({ ...seed, 'vm-slots': '3', 'port-base': '7471' }, 'acme');
    const r = await render({ ASF_INSTANCE: 'acme' });
    expect(r.code, r.out).toBe(0);
    const c = cfg('acme');
    expect((parse(r.stdout) as { vm: { slots: unknown } }).vm.slots).toEqual([
      { sshTarget: 'asf-ctl@asf-2-acme-vm', sshKeyPath: `${c}/vm_ed25519-2` },
      { sshTarget: 'asf-ctl@asf-3-acme-vm', sshKeyPath: `${c}/vm_ed25519-3` },
    ]);
  });
});

describe('decision 93: copy-login copies slot 1 to slot k as asf-run at both ends', () => {
  const SENDER =
    '[shell][--workdir][/][asf][sudo][-u][asf-run][tar][-C][/home/asf-run][-cf][-][.claude/.credentials.json][.claude.json]';
  const RECEIVER =
    '[shell][--workdir][/][asf-2][sudo][-u][asf-run][sh][-c][umask 077; exec tar -C /home/asf-run -xf - --no-same-owner]';
  const tarCalls = async () =>
    (await limaLog()).split('\n').filter((l) => l.includes('[tar]') || l.includes('[sh][-c][umask'));

  beforeEach(async () => {
    await setState({ 'vm-slots': '2' });
    await vms(['asf Running 60022', 'asf-2 Running 60023']);
    await writeFile(join(fake, 'login-asf'), '');
  });

  it('runs exactly the one pipe, prints only the note and one result line, keeps nothing on the host', async () => {
    const r = await sh('asf_poc_main copy-login 2');
    expect(r.code, r.out).toBe(0);
    expect(await tarCalls()).toEqual(expect.arrayContaining([SENDER, RECEIVER]));
    expect(await tarCalls()).toHaveLength(2);
    // Nothing runs as root at either end: every sudo of the copy is `sudo -u asf-run`.
    const log = await limaLog();
    expect(log).not.toMatch(/\[sudo\]\[(tar|sh|bash)\]/);
    // Slot 1's login presence was checked (the file is never opened).
    expect(log).toContain('[shell][--workdir][/][asf][sudo][test][-f][/home/asf-run/.claude/.credentials.json]');
    // What the sender wrote reached the receiver, and none of it was printed.
    expect(await fakeFile('received-asf-2')).toBe('TAR-FROM-asf\n');
    expect(r.out).not.toContain('TAR-FROM');
    const lines = r.out.trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('refresh tokens may rotate');
    expect(lines[0]).toContain('scripts/poc.sh login 2');
    expect(lines[1]).toBe("   ok: slot 1's claude login copied to slot 2 (asf-2)");
    expect(await readdir(fake)).not.toContain('received-asf');
  });

  it('refuses slot 1, a slot above the count and a non-number, and runs nothing', async () => {
    for (const k of ['1', '3', 'abc', '02', '']) {
      const r = await sh(`asf_poc_main copy-login ${k}`);
      expect(r.code, k).not.toBe(0);
      expect(r.out).toContain('copy-login takes a slot number from 2 to 2');
    }
    expect(await tarCalls()).toEqual([]);
  });

  it('with one slot it says how to add slots', async () => {
    await setState({ 'vm-slots': '1' });
    const r = await sh('asf_poc_main copy-login 2');
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('this instance has 1 slot; scripts/poc-setup.sh --slots N');
    expect(await tarCalls()).toEqual([]);
  });

  it('refuses when slot 1 has no login, or a VM is not running', async () => {
    await rm(join(fake, 'login-asf'));
    const none = await sh('asf_poc_main copy-login 2');
    expect(none.code).not.toBe(0);
    expect(none.out).toContain('slot 1 has no claude login to copy');
    await writeFile(join(fake, 'login-asf'), '');
    await vms(['asf Running 60022', 'asf-2 Stopped 0']);
    const stopped = await sh('asf_poc_main copy-login 2');
    expect(stopped.code).not.toBe(0);
    expect(stopped.out).toContain("the VM 'asf-2' (slot 2) is not running");
    expect(await tarCalls()).toEqual([]);
  });

  it('a failing sender fails the copy (pipefail) with one line and no tar output', async () => {
    await writeFile(join(fake, 'tar-fails'), '');
    const r = await sh('asf_poc_main copy-login 2');
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("error: slot 1's claude login was not copied to slot 2 (asf-2)");
    expect(r.out).not.toContain('tar: refused');
  });

  it('login <k> runs the interactive sign-in in that slot, slot 1 included', async () => {
    expect((await sh('asf_poc_main login 2')).code).toBe(0);
    expect((await sh('asf_poc_main login 1')).code).toBe(0);
    const bad = await sh('asf_poc_main login 3');
    expect(bad.code).not.toBe(0);
    expect(bad.out).toContain('login takes a slot number from 1 to 2');
    const log = (await limaLog()).split('\n');
    expect(log).toContain('[shell][asf-2][sudo][-iu][asf-run][claude]');
    expect(log).toContain('[shell][asf][sudo][-iu][asf-run][claude]');
    expect(log.filter((l) => l.includes('[-iu]'))).toHaveLength(2);
  });
});

describe('decision 93: up, restart, down and toolchain-sync cover every slot', () => {
  // The service and Postgres are replaced: only the VM part runs.
  const STUBS = 'asf_pg_start() { :; }; asf_pg_migrate_pending() { asf_ok "schema stub"; }; asf_pg_stop() { :; }; ';

  it('one slot: up starts the VM with the same calls, lines and ssh config as before', async () => {
    await vms(['asf Stopped 60022']);
    const r = await sh(`${STUBS}asf_prepare; cat "$ASF_SSH_CONFIG"`);
    expect(r.code, r.out).toBe(0);
    const c = cfg();
    expect(r.out).toBe(
      `   ok: Postgres on ${join(home, '.local/share/asf/pg/run')}\n   ok: VM 'asf' running\n` +
        SSH_HEADER +
        sshBlock('asf-vm', 60022, `${c}/vm_known_hosts`, `${c}/vm_ed25519`),
    );
    expect((await limaLog()).trim().split('\n')).toEqual([
      '[list][--format][{{.Name}} {{.Status}}]',
      '[list][--format][{{.Name}} {{.Status}}]',
      '[start][--tty=false][asf]',
      '[list][--format][{{.Name}} {{.SSHLocalPort}}]',
    ]);
    // No new file: no slot state, key or log.
    expect(await state('vm-slots')).toBeNull();
    expect((await readdir(join(home, '.local/share/asf/run'))).sort()).toEqual(['limactl-start.log']);
  });

  it('up starts each slot VM, warns about a missing one with the fix, and writes one Host block per slot', async () => {
    await setState({ 'vm-slots': '3' });
    await vms(['asf Running 60022', 'asf-2 Stopped 0']);
    const r = await sh(`${STUBS}asf_prepare; cat "$ASF_SSH_CONFIG"`);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("ok: VM 'asf' running");
    expect(r.out).toContain("ok: VM 'asf-2' running (slot 2)");
    expect(r.out).toContain(
      "warning: the VM 'asf-3' (slot 3) does not exist: run scripts/poc-setup.sh --slots 3; until then that slot is unreachable",
    );
    const log = await limaLog();
    expect(log).toContain('[start][--tty=false][asf-2]');
    expect(log).not.toContain('[start][--tty=false][asf-3]');
    const c = cfg();
    expect(await readFile(join(c, 'ssh_config'), 'utf8')).toBe(
      `${SSH_HEADER}${sshBlock('asf-vm', 60022, `${c}/vm_known_hosts`, `${c}/vm_ed25519`)}\n${sshBlock(
        'asf-2-vm',
        60023,
        `${c}/vm_known_hosts-2`,
        `${c}/vm_ed25519-2`,
      )}`,
    );
  });

  it('a named instance warns with its own setup command', async () => {
    await setState({ 'vm-slots': '2', 'port-base': '7471' }, 'acme');
    await vms(['asf-acme Running 61022']);
    const r = await sh(`${STUBS}asf_prepare`, { env: { ASF_INSTANCE: 'acme' } });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain(
      "the VM 'asf-2-acme' (slot 2) does not exist: run scripts/poc-setup.sh --instance acme --slots 2",
    );
  });

  it('restart refreshes the runner in every slot VM', async () => {
    await setState({ 'vm-slots': '2' });
    await vms(['asf Running 60022', 'asf-2 Stopped 0']);
    await writeFile(join(fake, 'runner-asf'), 'old runner\n');
    await writeFile(join(fake, 'runner-asf-2'), 'old runner\n');
    await mkdir(cfg(), { recursive: true });
    await writeFile(join(cfg(), 'service.yaml'), 'version: 1\ndeploy:\n  mode: local\n');
    await writeFile(join(root, 'main.js'), '');
    const r = await sh(
      `${STUBS}asf_service_cmd() { printf '%s\\n' "${join(root, 'main.js')}"; }; asf_update_preflight() { :; }; asf_proc_stop() { :; }; asf_bg_start() { echo "STARTED $1"; }; asf_cmd_restart`,
    );
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("ok: VM runner updated to this checkout's vm/asf-runner");
    expect(r.out).toContain("ok: slot 2 (asf-2): VM runner updated to this checkout's vm/asf-runner");
    expect(r.out.indexOf('STARTED service')).toBeGreaterThan(r.out.indexOf('slot 2 (asf-2): VM runner updated'));
    const checkout = await readFile(join(CORE, 'vm/asf-runner'), 'utf8');
    expect(await fakeFile('runner-asf')).toBe(checkout);
    expect(await fakeFile('runner-asf-2')).toBe(checkout);
    const runnerOnly = (await limaLog()).split('\n').filter((l) => l.includes('--runner-only'));
    expect(runnerOnly.map((l) => l.slice(0, l.indexOf('[sudo]')))).toEqual([
      '[shell][--workdir][/][asf]',
      '[shell][--workdir][/][asf-2]',
    ]);
    // The stopped slot VM was started first, as slot 1 is.
    expect(await limaLog()).toContain('[start][--tty=false][asf-2]');
  });

  it('the runner refresh with one slot touches only the one VM; a missing slot VM is skipped', async () => {
    await writeFile(join(fake, 'runner-asf'), 'old runner\n');
    await vms(['asf Running 60022']);
    const one = await sh(`${STUBS}asf_update_install`);
    expect(one.code, one.out).toBe(0);
    expect(one.out).not.toContain('slot');
    expect(await limaLog()).not.toContain('asf-2');

    await setState({ 'vm-slots': '2' });
    const missing = await sh(`${STUBS}asf_update_install`);
    expect(missing.code, missing.out).toBe(0);
    expect(missing.out).toContain('ok: VM runner matches this checkout');
    expect((await limaLog()).split('\n').filter((l) => l.includes('[shell]') && l.includes('[asf-2]'))).toEqual([]);
  });

  it('down --all stops every slot VM', async () => {
    await setState({ 'vm-slots': '2' });
    await vms(['asf Running 60022', 'asf-2 Running 60023']);
    const r = await sh(`${STUBS}asf_cmd_down --all`);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('ok: VM stopped');
    expect(r.out).toContain('ok: slot 2 (asf-2): VM stopped');
    const log = await limaLog();
    expect(log).toContain('[stop][asf]');
    expect(log).toContain('[stop][asf-2]');
  });

  it('toolchain-sync syncs every slot VM, and refuses before any sync when one is not running', async () => {
    await setState({ 'vm-slots': '2' });
    await vms(['asf Running 60022', 'asf-2 Running 60023']);
    const r = await sh('asf_cmd_toolchain_sync node=24');
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("syncing the VM's toolchains; log: ");
    expect(r.out).toContain('ok: node 24.11.0 on asf\n');
    expect(r.out).toContain("slot 2 (asf-2): syncing the VM's toolchains; log: ");
    expect(r.out).toContain('ok: slot 2 (asf-2): node 24.11.0 on asf-2');
    expect(await fakeFile('sent-asf-2/toolchains.env')).toBe('node=24\n');

    await rm(join(fake, 'limactl.log'));
    await vms(['asf Running 60022', 'asf-2 Stopped 0']);
    const stopped = await sh('asf_cmd_toolchain_sync node=24');
    expect(stopped.code).not.toBe(0);
    expect(stopped.out).toContain("the VM 'asf-2' (slot 2) is not running: factory up");
    expect(await limaLog()).not.toContain('toolchain.sh');
  });
});

describe('decision 93: status shows each slot VM and its login', () => {
  const STATUS = 'asf_pg_running() { return 1; }; asf_cmd_status';

  it('one line per slot k >= 2: the VM state and whether the login file is present', async () => {
    await setState({ 'vm-slots': '3' });
    await vms(['asf Running 60022', 'asf-2 Running 60023', 'asf-3 Stopped 0']);
    await writeFile(join(fake, 'login-asf-2'), '');
    const r = await sh(STATUS);
    expect(r.code, r.out).toBe(0);
    const lines = r.stdout.split('\n');
    const at = lines.indexOf('vm        Running');
    expect(at).toBeGreaterThanOrEqual(0);
    expect(lines.slice(at, at + 3)).toEqual([
      'vm        Running',
      'vm 2      Running (asf-2), claude login present',
      'vm 3      Stopped (asf-3), claude login unknown (the VM is not running)',
    ]);
    await rm(join(fake, 'login-asf-2'));
    expect((await sh(STATUS)).stdout).toContain(
      'vm 2      Running (asf-2), claude login missing: scripts/poc.sh copy-login 2 (or login 2)',
    );
  });

  it('one slot: no slot lines', async () => {
    await vms(['asf Running 60022']);
    const r = await sh(STATUS);
    expect(r.code, r.out).toBe(0);
    expect(r.stdout).toContain('vm        Running\n');
    expect(r.stdout).not.toMatch(/^vm \d/m);
    expect(await limaLog()).not.toContain('[test]');
  });
});

describe('decision 93: setup creates and provisions the slot VMs, and lists their logins', () => {
  const VM_FILES = ['provision.sh', 'asf-runner', 'nftables.conf', 'toolchain.sh', 'toolchains.lock'];
  const RUN = `asf_private_dir "$ASF_CONFIG_DIR"; asf_private_dir "$ASF_STATE_DIR"; asf_private_dir "$ASF_RUN_DIR"
[ -f "$ASF_VM_KEY" ] || ssh-keygen -q -t ed25519 -N '' -C asf-ctl -f "$ASF_VM_KEY" >/dev/null
step_vm; step_login; summary`;

  it('--slots 2 makes asf-2 like asf, with its own key; a rerun keeps the count and changes nothing', async () => {
    const first = await sh(RUN, { file: SETUP, env: { ASF_VM_SLOTS: '2' } });
    expect(first.code, first.out).toBe(0);
    expect(await state('vm-slots')).toBe('2');
    expect(await state('provisioned')).toBe('2.1.3');
    expect(await state('provisioned-2')).toBe('2.1.3');
    expect(await state('claude-version')).toBe('2.1.3');
    const c = cfg();
    const log = await limaLog();
    expect(log).toContain(`[create][--tty=false][--name=asf][${CORE}vm/lima.yaml]`);
    expect(log).toContain(`[create][--tty=false][--name=asf-2][${CORE}vm/lima.yaml]`);
    // Each VM got its own asf-ctl key; slot 2 at slot 1's claude version, the same files otherwise.
    expect(await fakeFile('sent-asf/asf-ctl.pub')).toBe(await readFile(join(c, 'vm_ed25519.pub'), 'utf8'));
    expect(await fakeFile('sent-asf-2/asf-ctl.pub')).toBe(await readFile(join(c, 'vm_ed25519-2.pub'), 'utf8'));
    expect(await fakeFile('sent-asf-2/asf-ctl.pub')).not.toBe(await fakeFile('sent-asf/asf-ctl.pub'));
    expect(await fakeFile('sent-asf-2/provision.env')).toContain('claude_version=2.1.3\n');
    for (const f of VM_FILES) {
      expect(await fakeFile(`sent-asf-2/${f}`), f).toBe(await readFile(join(CORE, 'vm', f), 'utf8'));
    }
    // One ssh config, a Host block per slot; each slot's own host key; the login checked per slot.
    const sshConfig = await readFile(join(c, 'ssh_config'), 'utf8');
    expect(sshConfig).toContain('Host asf-vm\n');
    expect(sshConfig).toContain(`Host asf-2-vm\n  HostName 127.0.0.1\n  Port 60023\n`);
    expect(sshConfig).toContain(`IdentityFile "${c}/vm_ed25519-2"`);
    expect(await readFile(join(c, 'vm_known_hosts-2'), 'utf8')).toBe('asf-2-vm ssh-ed25519 AAAAHOSTasf-2\n');
    expect(await readFile(join(c, 'vm_known_hosts'), 'utf8')).toBe('asf-vm ssh-ed25519 AAAAHOSTasf\n');
    const ssh = await readFile(join(fake, 'ssh.log'), 'utf8');
    expect(ssh).toContain(`-F ${c}/ssh_config -o BatchMode=yes -o ConnectTimeout=15 asf-ctl@asf-vm list`);
    expect(ssh).toContain(`-F ${c}/ssh_config -o BatchMode=yes -o ConnectTimeout=15 asf-ctl@asf-2-vm list`);
    expect(first.out).toContain("ok: slot 2 (asf-2): the service's ssh login reaches the runner (asf-ctl@asf-2-vm)");
    // The login step lists both commands for slot 2 and runs neither.
    expect(first.out).toContain(
      "to do: give slot 2 (asf-2) a claude login: scripts/poc.sh copy-login 2 (copies slot 1's), or scripts/poc.sh login 2 (sign in there)",
    );
    expect(log).not.toContain('[tar]');
    expect(log).not.toContain('[-iu]');

    await rm(join(fake, 'limactl.log'));
    const again = await sh(RUN, { file: SETUP });
    expect(again.code, again.out).toBe(0);
    expect(await state('vm-slots')).toBe('2');
    expect(again.out).toContain('ok: slot 2 (asf-2): provisioned (claude 2.1.3)');
    const log2 = await limaLog();
    expect(log2).not.toContain('[create]');
    expect(log2).not.toContain('[sudo][bash]');
  });

  it('with a login in slot 2, the login step says so', async () => {
    await setState({ 'vm-slots': '2', provisioned: '2.1.3', 'provisioned-2': '2.1.3', 'claude-version': '2.1.3' });
    await vms(['asf Running 60022', 'asf-2 Running 60023']);
    await writeFile(join(fake, 'login-asf'), '');
    await writeFile(join(fake, 'login-asf-2'), '');
    const r = await sh('step_login; summary', { file: SETUP });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('ok: the run user has a claude login');
    expect(r.out).toContain('ok: slot 2 (asf-2): the run user has a claude login');
    expect(r.out).toContain('Setup complete.');
  });

  it('without --slots (or with --slots 1 and nothing recorded): no slot line, file, key or VM', async () => {
    for (const env of [{}, { ASF_VM_SLOTS: '1' }] as Record<string, string>[]) {
      const r = await sh(RUN, { file: SETUP, env });
      expect(r.code, r.out).toBe(0);
      expect(r.out).not.toMatch(/slot/i);
      expect(await state('vm-slots')).toBeNull();
      expect(await readdir(cfg())).not.toContain('vm_ed25519-2');
      expect(await limaLog()).not.toContain('asf-2');
    }
  });

  it('--slots 1 after 2 records 1 (the slot VM is no longer used)', async () => {
    await setState({ 'vm-slots': '2' });
    await vms(['asf Running 60022']);
    const r = await sh('record_slots', { file: SETUP, env: { ASF_VM_SLOTS: '1' } });
    expect(r.code, r.out).toBe(0);
    expect(await state('vm-slots')).toBe('1');
  });

  it('refuses a slot count outside 1 to 4', async () => {
    for (const v of ['0', '5', 'two', '10']) {
      const r = await sh('true', { file: SETUP, env: { ASF_VM_SLOTS: v } });
      expect(r.code, v).not.toBe(0);
      expect(r.out).toContain('--slots (or ASF_VM_SLOTS) must be a whole number from 1 to 4');
    }
  });
});
