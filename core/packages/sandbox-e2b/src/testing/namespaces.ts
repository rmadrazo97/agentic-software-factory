// Linux namespaces for the fake E2B server's "microVMs". Each fake VM is an unprivileged user
// namespace with its own PID, mount and (unless asked otherwise) network namespace:
//   - PID: the VM's processes, and nothing else, are what `kill -9 -1` inside can reach;
//   - mount: the VM's folder is bind-mounted over /home, so in-VM paths (/home/asf/...) are real,
//     and /run (and /var/run when it is a folder of its own) is a fresh tmpfs: a microVM has its
//     own, so the test machine's sockets (a CI runner's /var/run/docker.sock) are not in it;
//   - network: only loopback, brought up on request; nothing outside is reachable, so an escape
//     test that fails here fails for a real reason (a closed network), not by pretence.
// The rest of the file system is the test machine's: this models a VM, it is not a hardened one.
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, readlink } from 'node:fs/promises';

const UNSHARE_FLAGS = ['--user', '--map-root-user', '--pid', '--fork', '--mount', '--mount-proc', '--kill-child'];

function run(cmd: string, args: string[], timeoutMs = 10_000): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, encoding: 'utf8' }, (err, stdout) => {
      const code = err
        ? typeof (err as { code?: unknown }).code === 'number'
          ? (err as { code: number }).code
          : 1
        : 0;
      resolve({ code, stdout });
    });
  });
}

let availability: Promise<{ ok: boolean; reason: string }> | null = null;

/** Whether this machine can run fake VMs (Linux, util-linux `unshare`/`nsenter`, user namespaces). */
export function namespacesAvailable(): Promise<{ ok: boolean; reason: string }> {
  availability ??= (async () => {
    if (process.platform !== 'linux') return { ok: false, reason: 'not Linux' };
    if (!existsSync('/home')) return { ok: false, reason: 'no /home to mount over' };
    const u = await run('unshare', [...UNSHARE_FLAGS, '--net', '--', '/bin/true']);
    if (u.code !== 0) return { ok: false, reason: 'unprivileged user, PID, mount and network namespaces unavailable' };
    const n = await run('nsenter', ['--version']);
    if (n.code !== 0) return { ok: false, reason: 'nsenter missing' };
    return { ok: true, reason: '' };
  })();
  return availability;
}

export interface NsVm {
  /** PID (in this machine's namespace) of the VM's init: the target of every `nsenter`. */
  initPid: number;
  ownNet: boolean;
  holder: ChildProcess;
}

const HOLDER = [
  'mount --bind "$0" /home || exit 9',
  'mount -t tmpfs -o mode=0755 fake-vm-run /run || exit 9',
  '{ [ -L /var/run ] || [ ! -d /var/run ]; } || mount -t tmpfs -o mode=0755 fake-vm-run /var/run || exit 9',
  'touch /home/.fake-vm-ready',
  'while :; do sleep 3600 & wait $!; done',
].join('; ');

/** Starts a fake VM whose /home is `homeDir`. */
export async function startNsVm(homeDir: string, ownNet: boolean): Promise<NsVm> {
  const holder = spawn(
    'unshare',
    [...UNSHARE_FLAGS, ...(ownNet ? ['--net'] : []), '--', '/bin/bash', '-c', HOLDER, homeDir],
    {
      stdio: 'ignore',
    },
  );
  const self = await readlink('/proc/self/ns/pid');
  for (let i = 0; i < 300; i += 1) {
    await new Promise((r) => setTimeout(r, 10));
    if (holder.exitCode !== null || !holder.pid) break;
    const kids = (await readFile(`/proc/${holder.pid}/task/${holder.pid}/children`, 'utf8').catch(() => '')).trim();
    const initPid = Number(kids.split(/\s+/)[0]);
    if (!initPid) continue;
    // Safety: never run anything unless the VM has its own PID namespace (`kill -9 -1` inside).
    const ns = await readlink(`/proc/${initPid}/ns/pid`).catch(() => self);
    if (ns === self) continue;
    if (!existsSync(`${homeDir}/.fake-vm-ready`)) continue;
    return { initPid, ownNet, holder };
  }
  holder.kill('SIGKILL');
  throw new Error('fake VM did not start');
}

/** argv prefix that runs a command inside the VM: all of its namespaces, as its root (the run user). */
export function nsenterArgs(vm: NsVm, which: 'all' | 'net'): string[] {
  if (which === 'net') return ['-t', String(vm.initPid), '-U', '--preserve-credentials', '-n', '--'];
  return ['-t', String(vm.initPid), '-U', '--preserve-credentials', '-m', '-p', ...(vm.ownNet ? ['-n'] : []), '--'];
}

/** Brings the VM's loopback up (needs `ip` or `python3`). False when neither is there. */
export async function loopbackUp(vm: NsVm): Promise<boolean> {
  const pre = nsenterArgs(vm, 'net');
  if ((await run('nsenter', [...pre, 'ip', 'link', 'set', 'lo', 'up'])).code === 0) return true;
  const py = [
    'import socket, fcntl, struct',
    's = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)',
    "f = struct.unpack('16sH22x', fcntl.ioctl(s, 0x8913, struct.pack('16sH22x', b'lo', 0)))[1]",
    "fcntl.ioctl(s, 0x8914, struct.pack('16sH22x', b'lo', f | 1))",
  ].join('\n');
  return (await run('nsenter', [...pre, 'python3', '-c', py])).code === 0;
}

/** Ends the VM: its init dies, so the kernel kills every process in its PID namespace. */
export async function stopNsVm(vm: NsVm): Promise<void> {
  try {
    process.kill(vm.initPid, 'SIGKILL');
  } catch {
    // gone
  }
  vm.holder.kill('SIGKILL');
  if (vm.holder.exitCode === null && vm.holder.signalCode === null) {
    await new Promise<void>((r) => {
      const t = setTimeout(r, 3000);
      vm.holder.once('exit', () => {
        clearTimeout(t);
        r();
      });
    });
  }
  for (let i = 0; i < 300; i += 1) {
    const st = await readFile(`/proc/${vm.initPid}/stat`, 'utf8').catch(() => null);
    if (st === null || / Z /.test(st)) return;
    await new Promise((r) => setTimeout(r, 10));
  }
}
