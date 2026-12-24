// The files that load the host's tables at a boot, in a folder that stands in for `/`, with a
// stand-in for systemctl and docker. The real systemd, Docker and a reboot are tried by hand (core/README.md §8.4).
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BOOT_UNIT,
  beforeDocker,
  bootFiles,
  bootProblems,
  installBoot,
  liveRestoreProblems,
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

/** As systemd shows them: the command without its quotes. */
const shown = (cmds: string[], ignore = 'no') =>
  cmds
    .map((c) => c.replaceAll(/["']/g, ''))
    .map((c) => `ExecStartPre={ path=${c.split(' ')[0]} ; argv[]=${c} ; ignore_errors=${ignore} ; start_time=[n/a] }`)
    .join('\n');
interface Answers {
  enabled?: string;
  dropIns?: string;
  dockerDropIns?: string[];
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
      ExecStartPre: o.pre ?? shown([beforeDocker(RULES)]),
      FragmentPath: `FragmentPath=${unitFile}`,
      DropInPaths: `DropInPaths=${args[1] === 'docker.service' ? (o.dockerDropIns ?? [dropIn]).join(' ') : (o.dropIns ?? '')}`,
    };
    return { code: 0, out: `${out[args[2]?.replace('--property=', '') ?? ''] ?? ''}\n` };
  };
const opts = (o: Answers = {}) => ({
  root,
  uid: process.getuid?.() ?? 0,
  docker: true,
  run: ctl(o),
});
const NOT_KEPT = 'NOT kept for a boot: ';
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
    const [line = '', ...more] = text(dropIn).split('[Service]\n')[1]?.trimEnd().split('\n') ?? [];
    expect(more).toEqual([]);
    expect(line).toBe(`ExecStartPre=${beforeDocker(RULES)}`);
    // Run with stand-ins for the two programs: the one that fails is the last to run.
    const nft = join(root, 'nft');
    const did = join(root, 'did');
    const run = (fails: string) => {
      for (const cmd of [nft, join(root, 'sha256sum')])
        writeFileSync(cmd, `#!/bin/sh\necho "$1 $4" >>'${did}'\ncase "$1 $4" in '${fails}') exit 1 ;; esac\n`, {
          mode: 0o755,
        });
      const cmd = beforeDocker(RULES)
        .replaceAll('/usr/sbin/nft', nft)
        .replace('/usr/bin/sha256sum', join(root, 'sha256sum'));
      rmSync(did, { force: true });
      const got = spawnSync('sh', ['-c', cmd], { encoding: 'utf8' });
      return {
        code: got.status,
        err: got.stderr,
        did: readFileSync(did, 'utf8')
          .trim()
          .split('\n')
          .map((l) => l.trim()),
      };
    };
    const steps = ['--check', '-f', 'list asf_envoy_egress', 'list asf_sandbox_guard'];
    expect(run('none')).toEqual({ code: 0, err: '', did: steps });
    for (const [n, step] of steps.entries()) {
      const got = run(step.includes(' ') ? step : `${step} `);
      expect(got, step).toMatchObject({ code: 1, did: steps.slice(0, n + 1) });
      expect(got.err).toContain('run scripts/envoy-firewall.sh install');
    }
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
    expect(await bootProblems('table inet other\n', opts())).toContain(
      `${NOT_KEPT}${rulesFile} is not what install writes now`,
    );
    for (const o of [
      { enabled: 'disabled' },
      { enabled: 'masked' },
      { dropIns: '/etc/systemd/system/x.conf' },
      { fails: 'daemon-reload' },
      { pre: '' },
      { pre: shown([beforeDocker(RULES)], 'yes') },
      { pre: shown([beforeDocker('table inet asf_envoy_egress\n')]) },
      { docker: 'not-found' },
    ])
      expect(await bootProblems(RULES, opts(o)), JSON.stringify(o)).toHaveLength(1);
    // systemd reads its files again before it is asked: it does not notice a drop-in in a new folder.
    calls = [];
    const found = '/etc/systemd/system/service.d/theirs.conf';
    expect(await bootProblems(RULES, opts({ dropIns: found }))).toEqual([expect.stringContaining(found)]);
    expect(calls[0]).toBe('daemon-reload');
    // Without microVMs a host may have no Docker.
    expect(await bootProblems(RULES, { ...opts({ docker: 'not-found' }), docker: false })).toEqual([]);
    for (const path of [rulesFile, sumFile, unitFile, dropIn]) {
      chmodSync(join(root, path), 0o666);
      expect(await bootProblems(RULES, opts()), path).toEqual([
        `${NOT_KEPT}${path} is not a file that only root can write`,
      ]);
      chmodSync(join(root, path), 0o644);
      writeFileSync(join(root, path), `${text(path)}# more\n`);
      expect(await bootProblems(RULES, opts()), path).toEqual([`${NOT_KEPT}${path} is not what install writes now`]);
      rmSync(join(root, path));
      expect(await bootProblems(RULES, opts()), path).toEqual([`${NOT_KEPT}${path} is missing`]);
      await installBoot(RULES, opts());
    }
  });

  it('the check: nothing may run after our load, and a file that adds something, or drops the load, is named', async () => {
    await installBoot(RULES, opts());
    const ours = beforeDocker(RULES);
    const folder = dirname(dropIn);
    const file = (name: string, body: string) => {
      writeFileSync(join(root, folder, name), `[Service]\n${body}\n`);
      return `${folder}/${name}`;
    };
    const before = file('override.conf', 'ExecStartPre=/bin/true');
    const quiet = file('zzz-limits.conf', 'LimitNOFILE=1');
    const flush = file('zzz-flush.conf', 'ExecStartPre=/usr/sbin/nft flush ruleset');
    const reset = file('zzzz-reset.conf', 'ExecStartPre=');
    // Most names come before ours, and what they add runs before it.
    expect([before, dropIn].sort()).toEqual([before, dropIn]);
    const dockerDropIns = [before, dropIn, flush, quiet];
    expect(await bootProblems(RULES, opts({ dockerDropIns, pre: shown(['/bin/true', ours]) }))).toEqual([]);
    const [after, ...none] = await bootProblems(
      RULES,
      opts({ dockerDropIns, pre: shown(['/bin/true', ours, '/usr/sbin/nft flush ruleset']) }),
    );
    expect(none).toEqual([]);
    expect(after).toContain('another ExecStartPre after the tables are loaded');
    expect(after).toContain(`(${flush})`);
    const [dropped] = await bootProblems(RULES, opts({ dockerDropIns: [dropIn, reset], pre: '' }));
    expect(dropped).toContain(`would start without loading the tables (${reset})`);
  });

  it('live-restore: on in a running Docker, or in daemon.json for its next start; not a table that is lost', async () => {
    const live = (o: Answers = {}) => liveRestoreProblems(RULES, opts(o));
    expect(await live()).toEqual([]);
    for (const [o, what] of [
      [{ live: 'true' }, 'live-restore is on'],
      [{ live: '' }, 'may be on'],
    ] as const) {
      expect(await live(o)).toEqual([expect.stringContaining(what)]);
      expect((await live(o))[0]).not.toContain('NOT kept');
    }
    // A Docker that is down is not asked: the question would start it.
    expect(await live({ active: 'inactive', live: 'true' })).toEqual([]);
    mkdirSync(join(root, 'etc/docker'), { recursive: true });
    const config = (s: string) => writeFileSync(join(root, 'etc/docker/daemon.json'), s);
    config('{ "live-restore": true }');
    for (const active of ['active', 'inactive'])
      expect(await live({ active }), active).toEqual([expect.stringContaining('from the next start of Docker on')]);
    config('{ "live-restore": false, "debug": true }');
    expect(await live()).toEqual([]);
    config('{ "live-restore": ');
    expect(await live()).toEqual([expect.stringContaining('is not JSON')]);
  });

  it('an install that cannot write one of the files replaces none', async () => {
    await installBoot(RULES, opts());
    const old = text(rulesFile);
    mkdirSync(join(root, `${dropIn}.new`));
    await expect(installBoot(`${RULES}# more\n`, opts())).rejects.toThrow();
    expect(text(rulesFile)).toBe(old);
    expect(text(sumFile)).toContain(rulesFile);
    expect(existsSync(join(root, `${rulesFile}.new`))).toBe(true);
  });

  it('the first name of the drop-in goes, with an install and with a remove', async () => {
    const old = join(root, dirname(dropIn), 'asf-host-firewall.conf');
    for (const go of [() => installBoot(RULES, opts()), () => removeBoot(opts())]) {
      mkdirSync(dirname(old), { recursive: true });
      writeFileSync(old, '');
      await go();
      expect(existsSync(old)).toBe(false);
    }
  });

  it('remove takes all of it away, leaves another drop-in of Docker alone, and is fine with nothing there', async () => {
    await removeBoot(opts());
    await installBoot(RULES, opts());
    const theirs = join(root, dropIn, '..', 'theirs.conf');
    writeFileSync(theirs, '');
    for (const path of [rulesFile, sumFile, unitFile, dropIn]) writeFileSync(join(root, `${path}.new`), 'half');
    calls = [];
    await removeBoot(opts());
    expect(calls).toEqual([`disable --quiet ${BOOT_UNIT}`, 'daemon-reload', 'daemon-reload']);
    for (const path of [rulesFile, sumFile, unitFile, dropIn]) expect(existsSync(join(root, path)), path).toBe(false);
    expect(existsSync(theirs)).toBe(true);
    expect(readdirSync(root, { recursive: true }).filter((f) => String(f).endsWith('.new'))).toEqual([]);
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
