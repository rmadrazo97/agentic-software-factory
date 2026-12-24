// The files that load the host's tables at a boot, in a folder that stands in for `/`, with a
// stand-in for systemctl and docker. The real systemd, Docker and a reboot are tried by hand (core/README.md §8.4).
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BOOT_UNIT,
  beforeDocker,
  bootFiles,
  bootProblems,
  installBoot,
  type Run,
  removeBoot,
} from './firewall-boot.js';

const RULES = ['asf_envoy_egress', 'asf_sandbox_guard']
  .map((t) => `table inet ${t}\ndelete table inet ${t}\ntable inet ${t} {\n  chain a { }\n  chain b { }\n}\n`)
  .join('');
const WHOLE = '/usr/bin/sha256sum --check --quiet /etc/asf-host-firewall.sha256';
const LOAD = '/usr/sbin/nft -f /etc/asf-host-firewall.nft';
const [rulesFile = '', sumFile = '', unitFile = '', dropIn = ''] = bootFiles(RULES).map((f) => f.path);
// coreutils' own, as on the host: the one of macOS takes an empty list.
const sha256sum =
  ['sha256sum', 'gsha256sum'].find((c) => spawnSync(c, ['--version'], { encoding: 'utf8' }).stdout?.includes('GNU')) ??
  '';
let root: string;
let calls: string[];
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'asf-boot-'));
  calls = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const shown = (cmds: string[], ignore = 'no') =>
  cmds
    .map((c) => `ExecStartPre={ path=${c.split(' ')[0]} ; argv[]=${c} ; ignore_errors=${ignore} ; start_time=[n/a] }`)
    .join('\n');
interface Answers {
  enabled?: string;
  dropIns?: string;
  pre?: string;
  docker?: string;
  fails?: string;
  active?: string;
  live?: string;
}
/** Answers as systemd and Docker do with the files in place; `o` changes one answer. */
const ctl =
  (o: Answers = {}): Run =>
  async (cmd, args) => {
    if (cmd === 'docker') return { code: 0, out: `${o.live ?? 'false'}\n` };
    calls.push(args.join(' '));
    if (args[0] === o.fails) return { code: 1, out: '' };
    if (args[0] === 'is-enabled') return { code: 0, out: `${o.enabled ?? 'enabled'}\n` };
    if (args[0] === 'is-active') return { code: 0, out: `${o.active ?? 'active'}\n` };
    const out: Record<string, string> = {
      LoadState: `LoadState=${o.docker ?? 'loaded'}`,
      ExecStartPre: o.pre ?? shown(beforeDocker(RULES)),
      FragmentPath: `FragmentPath=${unitFile}`,
      DropInPaths: `DropInPaths=${o.dropIns ?? ''}`,
    };
    return { code: 0, out: `${out[args[2]?.replace('--property=', '') ?? ''] ?? ''}\n` };
  };
const opts = (o: Answers = {}) => ({
  root,
  uid: process.getuid?.() ?? 0,
  docker: true,
  run: ctl(o),
});
const text = (path: string) => readFileSync(join(root, path), 'utf8');

describe('firewall-boot', () => {
  it('the unit loads the rules before the network and Docker, and holds back neither the network nor a login', async () => {
    await installBoot(RULES, opts());
    expect(text(rulesFile)).toContain(RULES);
    const unit = text(unitFile);
    expect(unit).toContain(`ExecStartPre=${WHOLE}\nExecStart=${LOAD}\n`);
    expect(unit).toMatch(/^Before=network-pre\.target docker\.service /m);
    expect(unit).toMatch(/^After=.*nftables\.service$/m);
    expect(unit).not.toMatch(/^(RequiredBy|Requires|OnFailure|FailureAction)=/m);
    expect(calls).toEqual(['daemon-reload', `enable --quiet ${BOOT_UNIT}`, `restart ${BOOT_UNIT}`]);
  });

  it('before each start Docker checks the file is whole, loads it and asks for every table; no failure is ignored', async () => {
    await installBoot(RULES, opts());
    const list = '/usr/sbin/nft list table inet';
    expect(text(dropIn).split('[Service]\n')[1]).toBe(
      [WHOLE, LOAD, `${list} asf_envoy_egress`, `${list} asf_sandbox_guard`].map((c) => `ExecStartPre=${c}\n`).join(''),
    );
    expect(text(dropIn)).not.toMatch(/^(Requires|BindsTo|PartOf)=/m);
  });

  it.skipIf(!sha256sum)('the checksum refuses a file cut anywhere, and an empty one', async () => {
    await installBoot(RULES, opts());
    const whole = text(rulesFile);
    const check = () => {
      writeFileSync(join(root, 'sum'), text(sumFile).replace(rulesFile, join(root, rulesFile)));
      return spawnSync(sha256sum, ['--check', '--quiet', join(root, 'sum')]).status;
    };
    expect(check()).toBe(0);
    const lines = whole.split('\n');
    for (let n = 0; n < lines.length - 1; n += 1) {
      writeFileSync(join(root, rulesFile), lines.slice(0, n).join('\n'));
      expect(check(), `the first ${n} lines`).not.toBe(0);
    }
    // A checksum file that was cut says nothing: refused too.
    writeFileSync(join(root, rulesFile), whole);
    writeFileSync(join(root, sumFile), '');
    expect(check()).not.toBe(0);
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
    expect(await bootProblems('table inet other\n', opts())).toContain(`${rulesFile} is not what install writes now`);
    for (const o of [
      { enabled: 'disabled' },
      { enabled: 'masked' },
      { dropIns: '/etc/systemd/system/x.conf' },
      { fails: 'daemon-reload' },
      { pre: '' },
      { pre: shown(beforeDocker(RULES), 'yes') },
      ...beforeDocker(RULES).map((c) => ({ pre: shown(beforeDocker(RULES).filter((x) => x !== c)) })),
      { live: 'true' },
      { live: '' },
      { docker: 'not-found' },
    ])
      expect(await bootProblems(RULES, opts(o)), JSON.stringify(o)).toHaveLength(1);
    // systemd reads its files again before it is asked: it does not notice a drop-in in a new folder.
    calls = [];
    const found = '/etc/systemd/system/service.d/theirs.conf';
    expect(await bootProblems(RULES, opts({ dropIns: found }))).toEqual([expect.stringContaining(found)]);
    expect(calls[0]).toBe('daemon-reload');
    // A Docker that is down is not asked: the question would start it.
    expect(await bootProblems(RULES, opts({ active: 'inactive', live: 'true' }))).toEqual([]);
    // Without microVMs a host may have no Docker.
    expect(await bootProblems(RULES, { ...opts({ docker: 'not-found' }), docker: false })).toEqual([]);
    for (const path of [rulesFile, sumFile, unitFile, dropIn]) {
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
    expect(calls).toEqual([`disable --quiet ${BOOT_UNIT}`, 'daemon-reload', 'daemon-reload']);
    for (const path of [rulesFile, sumFile, unitFile, dropIn]) expect(existsSync(join(root, path)), path).toBe(false);
    expect(existsSync(theirs)).toBe(true);
  });

  it('a remove that stops half way leaves Docker able to start: the drop-in goes first, and the rules only after it', async () => {
    await installBoot(RULES, opts());
    await expect(removeBoot(opts({ fails: 'daemon-reload' }))).rejects.toThrow('daemon-reload');
    expect(existsSync(join(root, dropIn))).toBe(false);
    for (const path of [rulesFile, sumFile, unitFile]) expect(existsSync(join(root, path)), path).toBe(true);
    await removeBoot(opts());
    expect(existsSync(join(root, rulesFile))).toBe(false);
  });
});
