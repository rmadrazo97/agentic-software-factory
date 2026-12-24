// The host's tables at a boot (`scripts/envoy-firewall.sh`). Docker starts E2B Embed again by itself
// after a reboot, and E2B's control API has no login, so its ports must never be open first. Two
// files of systemd see to it, both reading one file with the rules as they were installed, and its
// checksum: `nft -f` takes an empty file, or one cut off after a table, without a word.
// - a unit loads them before the network is up. If it fails, the network and ssh come up all the same;
// - a drop-in makes Docker load them again before each start, and Docker does not start if that fails.
//   So it also brings back tables that were flushed. It is a command and no `Requires=`: with that,
//   stopping the unit would stop Docker, and a Docker restart would not run the unit again. It then
//   asks for each table by name. Nothing may run after it: that could flush the tables again.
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
// systemd reads the drop-ins of a unit by name, so this one comes after most others.
const DROP_IN = '/etc/systemd/system/docker.service.d/zz-asf-host-firewall.conf';
/** Its first name. Left behind by a `remove`, it would keep Docker down. */
const OLD_DROP_IN = '/etc/systemd/system/docker.service.d/asf-host-firewall.conf';
const DOCKER_CONFIG = '/etc/docker/daemon.json';
const WHOLE = `/usr/bin/sha256sum --check --quiet ${SUM}`;
const LOAD = `${NFT} -f ${RULES}`;

/**
 * What Docker runs before each start. The first part that fails keeps it down, and the journal says
 * what to do about it. One command, so that nothing can come in between.
 */
export function beforeDocker(rules: string): string {
  const tables = new Set([...rules.matchAll(/^table inet (\w+)/gm)].map((m) => m[1]));
  const parts = [WHOLE, LOAD, ...[...tables].map((t) => `${NFT} list table inet ${t} >/dev/null`)];
  const say = 'the host firewall is not loaded, so Docker does not start: run scripts/envoy-firewall.sh install';
  return `/bin/sh -c '${parts.join(' && ')} || { echo "${say}" >&2; exit 1; }'`;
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
ExecStartPre=${beforeDocker(rules)}
`,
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
  const at = (path: string) => join(o.root ?? '/', path);
  // All of them on the disk first, then each replaced in one step: Docker does not start on rules
  // whose checksum is not there yet, so the time between the two is as short as it can be.
  for (const f of bootFiles(rules)) {
    const path = at(f.path);
    await mkdir(dirname(path), { recursive: true, mode: 0o755 });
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
  }
  for (const f of bootFiles(rules)) await rename(`${at(f.path)}.new`, at(f.path));
  await rm(at(OLD_DROP_IN), { force: true });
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
  for (const path of [DROP_IN, OLD_DROP_IN]) await rm(at(path), { force: true });
  // What an `install` that was cut off left.
  for (const f of bootFiles('')) await rm(at(`${f.path}.new`), { force: true });
  await rmdir(at(dirname(DROP_IN))).catch(() => undefined);
  await reload();
  for (const path of [UNIT, RULES, SUM]) await rm(at(path), { force: true });
  await reload();
}

/**
 * What a boot would do, against what `install` with these rules sets up. None: the same. `docker`:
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
    // systemd shows a command without its quotes, or with others.
    const plain = (s: string) => s.replace(/["'\\]/g, '');
    const pre = (await show('docker.service', 'ExecStartPre')).split('\n').map(plain);
    const ours = pre.findLastIndex((l) => l.includes(`argv[]=${plain(beforeDocker(rules))} ; ignore_errors=no`));
    if (ours === -1 || ours < pre.length - 1) {
      // In the order systemd applies them: a later one can add a command, or empty the list.
      const all = (await show('docker.service', 'DropInPaths')).split(' ');
      const later: string[] = [];
      for (const path of all.slice(all.indexOf(DROP_IN) + 1)) {
        const text = await readFile(join(o.root ?? '/', path), 'utf8').catch(() => '');
        if (/^\s*ExecStartPre\s*=/m.test(text)) later.push(path);
      }
      const where = later.length > 0 ? ` (${later.join(', ')})` : '';
      problems.push(
        ours === -1
          ? `docker.service would start without loading the tables${where}`
          : `docker.service runs another ExecStartPre after the tables are loaded, which could flush them${where}`,
      );
    }
  } else if (o.docker) problems.push('this host has no docker.service to hold back');
  return problems.map((p) => `NOT kept for a boot: ${p}`);
}

/**
 * Docker's `live-restore`, on now or from its next start on: the tables are kept all the same, but
 * containers would go on without the Docker that is held back.
 */
export async function liveRestoreProblems(_rules: string, o: BootOptions = {}): Promise<string[]> {
  const run = o.run ?? real;
  const say = (what: string) => [`Docker's live-restore ${what}: E2B would keep running while Docker is held back`];
  const config = await readFile(join(o.root ?? '/', DOCKER_CONFIG), 'utf8').catch(() => '{}');
  let set: unknown;
  try {
    set = (JSON.parse(config) as Record<string, unknown> | null)?.['live-restore'];
  } catch {
    return [`${DOCKER_CONFIG} is not JSON, so it does not say whether live-restore is on`];
  }
  // Asked of a Docker that runs only: `docker` would start one that does not.
  if ((await run('systemctl', ['is-active', 'docker.service'])).out.trim() === 'active') {
    const live = (await run('docker', ['info', '--format', '{{.LiveRestoreEnabled}}'])).out.trim();
    if (live !== 'false') return say(live === 'true' ? 'is on' : 'may be on (docker info does not say)');
  }
  return set === true ? say(`is turned on in ${DOCKER_CONFIG}, from the next start of Docker on`) : [];
}
