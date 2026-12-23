// The host's tables at a boot (`scripts/envoy-firewall.sh`). Docker starts E2B Embed again by itself
// after a reboot, and E2B's control API has no login, so its ports must never be open first. Two
// files of systemd see to it, both reading one file with the rules as they were installed:
// - a unit loads them before the network is up. If it fails, the network and ssh come up all the same;
// - a drop-in makes Docker load them again before each start, and Docker does not start if that fails.
//   So it also brings back tables that were flushed. It is a command and no `Requires=`: with that,
//   stopping the unit would stop Docker, and a Docker restart would not run the unit again.
// The rules name Envoy's user by number and interfaces by name, so neither has to exist yet.
import { spawn } from 'node:child_process';
import { lstat, mkdir, open, readFile, rename, rm, rmdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const BOOT_UNIT = 'asf-host-firewall.service';
/** A fixed path: what root runs at a boot is not looked up in the caller's PATH. */
export const NFT = '/usr/sbin/nft';
const RULES = '/etc/asf-host-firewall.nft';
const UNIT = `/etc/systemd/system/${BOOT_UNIT}`;
const DROP_IN = '/etc/systemd/system/docker.service.d/asf-host-firewall.conf';
const LOAD = `${NFT} -f ${RULES}`;

export interface BootFile {
  path: string;
  text: string;
}

/** The three files, in the order they are written. `rules`: what `envoy-firewall.sh print` prints. */
export function bootFiles(rules: string): BootFile[] {
  const by = '# Written by scripts/envoy-firewall.sh install; `remove` takes it away.\n';
  return [
    { path: RULES, text: `${by}${rules}` },
    {
      path: UNIT,
      // After nftables.service, whose own configuration usually starts with `flush ruleset`.
      text: `${by}[Unit]
Description=Host firewall of the software factory
DefaultDependencies=no
Wants=network-pre.target
Before=network-pre.target docker.service shutdown.target
After=local-fs.target nftables.service
Conflicts=shutdown.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=${LOAD}

[Install]
WantedBy=sysinit.target
`,
    },
    {
      path: DROP_IN,
      text: `${by}[Unit]
Wants=${BOOT_UNIT}
After=${BOOT_UNIT}

[Service]
ExecStartPre=${LOAD}
`,
    },
  ];
}

export type Systemctl = (args: string[]) => Promise<{ code: number | null; out: string }>;

export interface BootOptions {
  /** Where `/etc` is and who owns the files. Tests only. */
  root?: string;
  uid?: number;
  systemctl?: Systemctl;
}

const systemctl: Systemctl = (args) =>
  new Promise((resolve) => {
    const child = spawn('systemctl', args, { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d: Buffer) => {
      out += d.toString('utf8');
    });
    child.once('error', () => resolve({ code: null, out: '' }));
    child.once('close', (code) => resolve({ code, out }));
  });

/** Writes the files, enables the unit and has it load the tables once. Docker, which may run E2B, is not restarted. */
export async function installBoot(rules: string, o: BootOptions = {}): Promise<void> {
  const ctl = o.systemctl ?? systemctl;
  for (const f of bootFiles(rules)) {
    const path = join(o.root ?? '/', f.path);
    await mkdir(dirname(path), { recursive: true, mode: 0o755 });
    // Replaced in one step, and on the disk before Docker is made to need it.
    const next = `${path}.new`;
    await rm(next, { force: true });
    const h = await open(next, 'wx', 0o644);
    try {
      await h.writeFile(f.text);
      await h.chmod(0o644);
      await h.sync();
    } finally {
      await h.close();
    }
    await rename(next, path);
  }
  for (const args of [['daemon-reload'], ['enable', '--quiet', BOOT_UNIT], ['restart', BOOT_UNIT]])
    if ((await ctl(args)).code !== 0) throw new Error(`systemctl ${args[0]} failed`);
}

/** Takes all of it away again. Fine when there is nothing. */
export async function removeBoot(o: BootOptions = {}): Promise<void> {
  const ctl = o.systemctl ?? systemctl;
  const at = (path: string) => join(o.root ?? '/', path);
  if (await lstat(at(UNIT)).catch(() => null)) {
    if ((await ctl(['disable', '--quiet', BOOT_UNIT])).code !== 0) throw new Error('systemctl disable failed');
  }
  // The other way round: Docker stops needing the rules before they go.
  for (const f of bootFiles('').reverse()) await rm(at(f.path), { force: true });
  await rmdir(at(dirname(DROP_IN))).catch(() => undefined);
  if ((await ctl(['daemon-reload'])).code !== 0) throw new Error('systemctl daemon-reload failed');
}

/**
 * What a boot would do, against what `install` with these rules sets up. Empty: the same. `docker`:
 * this host must have Docker as `docker.service` (it runs microVMs).
 */
export async function bootProblems(rules: string, o: BootOptions & { docker?: boolean } = {}): Promise<string[]> {
  const ctl = o.systemctl ?? systemctl;
  const problems: string[] = [];
  for (const f of bootFiles(rules)) {
    const path = join(o.root ?? '/', f.path);
    const st = await lstat(path).catch(() => null);
    if (!st) problems.push(`${f.path} is missing`);
    else if (!st.isFile() || st.uid !== (o.uid ?? 0) || (st.mode & 0o022) !== 0)
      problems.push(`${f.path} is not a file that only root can write`);
    else if ((await readFile(path, 'utf8')) !== f.text) problems.push(`${f.path} is not what install writes now`);
  }
  const show = async (unit: string, props: string[]): Promise<Record<string, string>> => {
    const r = await ctl(['show', unit, ...props.map((p) => `--property=${p}`)]);
    return Object.fromEntries(
      r.out
        .split('\n')
        .flatMap((l) => (l.includes('=') ? [[l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]] : [])),
    );
  };
  if ((await ctl(['is-enabled', BOOT_UNIT])).out.trim() !== 'enabled') problems.push(`${BOOT_UNIT} is not enabled`);
  const unit = await show(BOOT_UNIT, ['FragmentPath', 'DropInPaths', 'NeedDaemonReload']);
  if (unit.FragmentPath !== UNIT || unit.DropInPaths !== '')
    problems.push(`systemd reads ${BOOT_UNIT} from other files too`);
  const docker = await show('docker.service', ['LoadState', 'ExecStartPre', 'NeedDaemonReload']);
  if (docker.LoadState === 'loaded') {
    const pre = (docker.ExecStartPre ?? '').includes(`argv[]=${LOAD} ; ignore_errors=no`);
    if (!pre) problems.push('docker.service would start without loading the tables');
  } else if (o.docker) problems.push('this host has no docker.service to hold back');
  if (unit.NeedDaemonReload === 'yes' || docker.NeedDaemonReload === 'yes')
    problems.push('systemd has not read the files as they are now (systemctl daemon-reload)');
  return problems;
}
