// The host's tables at a boot (`scripts/envoy-firewall.sh`). Docker starts E2B Embed again by itself
// after a reboot, and E2B's control API has no login, so its ports must never be open first. Two
// files of systemd see to it, both reading one file with the rules as they were installed, and its
// checksum: `nft -f` takes an empty file, or one cut off after a table, without a word.
// - a unit loads them before the network is up. If it fails, the network and ssh come up all the same;
// - a drop-in makes Docker load them again before each start, and Docker does not start if that fails.
//   So it also brings back tables that were flushed. It is a command and no `Requires=`: with that,
//   stopping the unit would stop Docker, and a Docker restart would not run the unit again. It then asks for each table by name.
// The rules name Envoy's user by number and interfaces by name, so neither has to exist yet.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, open, readFile, rename, rm, rmdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const BOOT_UNIT = 'asf-host-firewall.service';
/** A fixed path: what root runs at a boot is not looked up in the caller's PATH. */
export const NFT = '/usr/sbin/nft';
const RULES = '/etc/asf-host-firewall.nft';
const SUM = '/etc/asf-host-firewall.sha256';
const UNIT = `/etc/systemd/system/${BOOT_UNIT}`;
const DROP_IN = '/etc/systemd/system/docker.service.d/asf-host-firewall.conf';
const WHOLE = `/usr/bin/sha256sum --check --quiet ${SUM}`;
const LOAD = `${NFT} -f ${RULES}`;

/** What Docker runs before each start, in this order; the first that fails keeps it down. */
export function beforeDocker(rules: string): string[] {
  const tables = new Set([...rules.matchAll(/^table inet (\w+)/gm)].map((m) => m[1]));
  return [WHOLE, LOAD, ...[...tables].map((t) => `${NFT} list table inet ${t}`)];
}

export interface BootFile {
  path: string;
  text: string;
}

/** The four files, in the order they are written. `rules`: what `envoy-firewall.sh print` prints. */
export function bootFiles(rules: string): BootFile[] {
  const by = '# Written by scripts/envoy-firewall.sh install; `remove` takes it away.\n';
  const kept = `${by}${rules}`;
  return [
    { path: RULES, text: kept },
    { path: SUM, text: `${createHash('sha256').update(kept).digest('hex')}  ${RULES}\n` },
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
ExecStartPre=${WHOLE}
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
${beforeDocker(rules)
  .map((c) => `ExecStartPre=${c}\n`)
  .join('')}`,
    },
  ];
}

export type Run = (cmd: 'systemctl' | 'docker', args: string[]) => Promise<{ code: number | null; out: string }>;

export interface BootOptions {
  /** Where `/etc` is and who owns the files. Tests only. */
  root?: string;
  uid?: number;
  run?: Run;
}

const real: Run = (cmd, args) =>
  new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d: Buffer) => {
      out += d.toString('utf8');
    });
    child.once('error', () => resolve({ code: null, out: '' }));
    child.once('close', (code) => resolve({ code, out }));
  });

/** Writes the files, enables the unit and has it load the tables once. Docker, which may run E2B, is not restarted. */
export async function installBoot(rules: string, o: BootOptions = {}): Promise<void> {
  const ctl = (args: string[]) => (o.run ?? real)('systemctl', args);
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
  const ctl = (args: string[]) => (o.run ?? real)('systemctl', args);
  const at = (path: string) => join(o.root ?? '/', path);
  if (await lstat(at(UNIT)).catch(() => null)) {
    if ((await ctl(['disable', '--quiet', BOOT_UNIT])).code !== 0) throw new Error('systemctl disable failed');
  }
  // The drop-in first, and systemd told so: with it, and the rules gone, Docker would not start.
  const reload = async () => {
    if ((await ctl(['daemon-reload'])).code !== 0) throw new Error('systemctl daemon-reload failed');
  };
  await rm(at(DROP_IN), { force: true });
  await rmdir(at(dirname(DROP_IN))).catch(() => undefined);
  await reload();
  for (const path of [UNIT, RULES, SUM]) await rm(at(path), { force: true });
  await reload();
}

/**
 * What a boot would do, against what `install` with these rules sets up. Empty: the same. `docker`:
 * this host must have Docker as `docker.service` (it runs microVMs). It has systemd read its files
 * again first, as a boot does: systemd itself does not notice a drop-in in a folder that is new.
 */
export async function bootProblems(rules: string, o: BootOptions & { docker?: boolean } = {}): Promise<string[]> {
  const ctl = (args: string[]) => (o.run ?? real)('systemctl', args);
  const problems: string[] = [];
  if ((await ctl(['daemon-reload'])).code !== 0) problems.push('systemctl daemon-reload failed');
  for (const f of bootFiles(rules)) {
    const path = join(o.root ?? '/', f.path);
    const st = await lstat(path).catch(() => null);
    if (!st) problems.push(`${f.path} is missing`);
    else if (!st.isFile() || st.uid !== (o.uid ?? 0) || (st.mode & 0o022) !== 0)
      problems.push(`${f.path} is not a file that only root can write`);
    else if ((await readFile(path, 'utf8')) !== f.text) problems.push(`${f.path} is not what install writes now`);
  }
  if ((await ctl(['is-enabled', BOOT_UNIT])).out.trim() !== 'enabled') problems.push(`${BOOT_UNIT} is not enabled`);
  // One line per property, but one per command for ExecStartPre.
  const show = async (unit: string, prop: string) =>
    (await ctl(['show', unit, `--property=${prop}`])).out
      .split('\n')
      .filter((l) => l.startsWith(`${prop}=`))
      .map((l) => l.slice(prop.length + 1))
      .join('\n');
  const from = [await show(BOOT_UNIT, 'FragmentPath'), await show(BOOT_UNIT, 'DropInPaths')];
  if (from[0] !== UNIT || from[1] !== '')
    problems.push(`systemd reads ${BOOT_UNIT} from other files too: ${from.join(' ').trim() || 'none'}`);
  if ((await show('docker.service', 'LoadState')) === 'loaded') {
    const pre = await show('docker.service', 'ExecStartPre');
    const missing = beforeDocker(rules).filter((c) => !pre.includes(`argv[]=${c} ; ignore_errors=no`));
    if (missing.length > 0) problems.push(`docker.service would start without: ${missing.join(', ')}`);
  } else if (o.docker) problems.push('this host has no docker.service to hold back');
  // Asked of a Docker that runs only: `docker` would start one that does not.
  if (o.docker && (await ctl(['is-active', 'docker.service'])).out.trim() === 'active') {
    const live = await (o.run ?? real)('docker', ['info', '--format', '{{.LiveRestoreEnabled}}']);
    if (live.out.trim() !== 'false')
      problems.push(
        "Docker's live-restore is on (or it does not say): E2B would keep running while Docker is held back",
      );
  }
  return problems;
}
