// The files that load the host's tables at a boot, in a folder that stands in for `/`, with a
// stand-in for systemctl. The real systemd, Docker and a reboot are tried by hand (core/README.md §8.4).
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BOOT_UNIT, bootFiles, bootProblems, installBoot, removeBoot, type Systemctl } from './firewall-boot.js';

const RULES = 'table inet asf_envoy_egress\n';
const LOAD = '/usr/sbin/nft -f /etc/asf-host-firewall.nft';
const [rulesFile = '', unitFile = '', dropIn = ''] = bootFiles(RULES).map((f) => f.path);
let root: string;
let calls: string[];
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'asf-boot-'));
  calls = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** Answers as systemd does with the files in place; `o` changes one answer. */
const ctl =
  (
    o: { enabled?: string; dropIns?: string; pre?: string; docker?: string; reload?: string; fails?: string } = {},
  ): Systemctl =>
  async (args) => {
    calls.push(args.join(' '));
    if (args[0] === o.fails) return { code: 1, out: '' };
    if (args[0] === 'is-enabled') return { code: 0, out: `${o.enabled ?? 'enabled'}\n` };
    const pre = o.pre ?? `{ path=/usr/sbin/nft ; argv[]=${LOAD} ; ignore_errors=no ; start_time=[n/a] }`;
    if (args[1] === 'docker.service')
      return { code: 0, out: `LoadState=${o.docker ?? 'loaded'}\nExecStartPre=${pre}\nNeedDaemonReload=no\n` };
    return {
      code: 0,
      out: `FragmentPath=${unitFile}\nDropInPaths=${o.dropIns ?? ''}\nNeedDaemonReload=${o.reload ?? 'no'}\n`,
    };
  };
const opts = (o: Parameters<typeof ctl>[0] = {}) => ({
  root,
  uid: process.getuid?.() ?? 0,
  docker: true,
  systemctl: ctl(o),
});
const text = (path: string) => readFileSync(join(root, path), 'utf8');

describe('firewall-boot', () => {
  it('the unit loads the rules before the network and Docker, and holds back neither the network nor a login', async () => {
    await installBoot(RULES, opts());
    expect(text(rulesFile)).toContain(RULES);
    const unit = text(unitFile);
    expect(unit).toContain(`ExecStart=${LOAD}\n`);
    expect(unit).toMatch(/^Before=network-pre\.target docker\.service /m);
    expect(unit).toMatch(/^After=.*nftables\.service$/m);
    expect(unit).not.toMatch(/^(RequiredBy|Requires|OnFailure|FailureAction)=/m);
    expect(calls).toEqual(['daemon-reload', `enable --quiet ${BOOT_UNIT}`, `restart ${BOOT_UNIT}`]);
  });

  it('Docker loads them before each start, and a failed load is not ignored', async () => {
    await installBoot(RULES, opts());
    expect(text(dropIn)).toContain(`\n[Service]\nExecStartPre=${LOAD}\n`);
    expect(text(dropIn)).not.toMatch(/^(Requires|BindsTo|PartOf)=/m);
  });

  it('installs twice, and over a link without following it', async () => {
    await installBoot(RULES, opts());
    const other = join(root, 'other');
    writeFileSync(other, 'mine');
    rmSync(join(root, rulesFile));
    symlinkSync(other, join(root, rulesFile));
    await installBoot(RULES, opts());
    expect(readFileSync(other, 'utf8')).toBe('mine');
    expect(await bootProblems(RULES, opts())).toEqual([]);
  });

  it('fails when systemd refuses', async () => {
    for (const fails of ['daemon-reload', 'enable', 'restart'])
      await expect(installBoot(RULES, opts({ fails })), fails).rejects.toThrow(`systemctl ${fails} failed`);
  });

  it('the check: other rules, a missing, changed or open file, or systemd reading something else', async () => {
    expect((await bootProblems(RULES, opts())).length).toBeGreaterThanOrEqual(3);
    await installBoot(RULES, opts());
    expect(await bootProblems(RULES, opts())).toEqual([]);
    expect(await bootProblems('table inet other\n', opts())).toEqual([`${rulesFile} is not what install writes now`]);
    for (const o of [
      { enabled: 'disabled' },
      { enabled: 'masked' },
      { dropIns: '/etc/systemd/system/x.conf' },
      { reload: 'yes' },
      { pre: '' },
      { pre: `{ path=/usr/sbin/nft ; argv[]=${LOAD} ; ignore_errors=yes ; }` },
      { docker: 'not-found' },
    ])
      expect(await bootProblems(RULES, opts(o)), JSON.stringify(o)).toHaveLength(1);
    // Without microVMs a host may have no Docker.
    expect(await bootProblems(RULES, { ...opts({ docker: 'not-found' }), docker: false })).toEqual([]);
    for (const path of [rulesFile, unitFile, dropIn]) {
      chmodSync(join(root, path), 0o666);
      expect(await bootProblems(RULES, opts()), path).toEqual([`${path} is not a file that only root can write`]);
      chmodSync(join(root, path), 0o644);
      writeFileSync(join(root, path), `${text(path)}# more\n`);
      expect(await bootProblems(RULES, opts()), path).toEqual([`${path} is not what install writes now`]);
      rmSync(join(root, path));
      expect(await bootProblems(RULES, opts()), path).toEqual([`${path} is missing`]);
      await installBoot(RULES, opts());
    }
  });

  it('remove takes all of it away, leaves another drop-in of Docker alone, and is fine with nothing there', async () => {
    await removeBoot(opts());
    await installBoot(RULES, opts());
    const theirs = join(root, dropIn, '..', 'theirs.conf');
    writeFileSync(theirs, '');
    calls = [];
    await removeBoot(opts());
    expect(calls).toEqual([`disable --quiet ${BOOT_UNIT}`, 'daemon-reload']);
    for (const path of [rulesFile, unitFile, dropIn]) expect(existsSync(join(root, path)), path).toBe(false);
    expect(existsSync(theirs)).toBe(true);
  });
});
