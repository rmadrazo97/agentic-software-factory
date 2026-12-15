// plan-ofs WP7d (§7.1 row 2, §7.7): core/scripts/ci-local/runners.yaml and `ci-local.sh apply` /
// `check`. Nothing real is reached: each case copies the ci-local folder into a temporary one, sets
// HOME, LIMA_HOME and ASF_CI_AGENTS_DIR to temporary folders, and puts stubs first on PATH for
// launchctl (its `list` is a fixture file; bootstrap and bootout edit it), limactl (VMs kept in a
// file), pkill, gh and sleep. Every stub call is recorded. No launchd job or VM is touched.
import { execFile } from 'node:child_process';
import { chmod, cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const CI_LOCAL = fileURLToPath(new URL('../../../scripts/ci-local/', import.meta.url));
const FIXTURE = join(CI_LOCAL, 'testdata', 'launchctl-list.txt');

const LAUNCHCTL = `#!/bin/bash
line=''
for a in "$@"; do line="$line[$a]"; done
printf '%s\\n' "$line" >> "$FAKE/launchctl.log"
printf 'launchctl %s\\n' "$line" >> "$FAKE/all.log"
case $1 in
  list) cat "$FAKE/launchctl-list" ;;
  bootstrap) label=$(basename "$3" .plist); printf '%s\\t0\\t%s\\n' "$RANDOM" "$label" >> "$FAKE/launchctl-list" ;;
  bootout)
    label=\${2##*/}
    awk -F '\\t' -v l="$label" '$3 != l' "$FAKE/launchctl-list" > "$FAKE/l.tmp"; mv "$FAKE/l.tmp" "$FAKE/launchctl-list" ;;
esac
`;

const LIMACTL = `#!/bin/bash
line=''
for a in "$@"; do line="$line[$a]"; done
printf '%s\\n' "$line" >> "$FAKE/limactl.log"
printf 'limactl %s\\n' "$line" >> "$FAKE/all.log"
touch "$FAKE/vms"
case $1 in
  list) cat "$FAKE/vms" ;;
  create)
    name=\${2#--name=}; [ "$2" = --name ] && name=$3
    printf '%s\\n' "$name" >> "$FAKE/vms"; mkdir -p "$LIMA_HOME/$name"; cp "\${!#}" "$FAKE/created.yaml" ;;
  delete) grep -vx "$3" "$FAKE/vms" > "$FAKE/v.tmp" || true; mv "$FAKE/v.tmp" "$FAKE/vms"; rm -rf "\${LIMA_HOME:?}/$3" ;;
  shell) for a in "$@"; do [ "$a" = test ] && exit 1; done; exit 0 ;;
esac
exit 0
`;

const RECORD = (name: string) => `#!/bin/sh\nprintf '%s\\n' "$*" >> "$FAKE/${name}.log"\nexit 0\n`;

const run = promisify(execFile);
let root: string;
let fake: string;
let dir: string;
let env: NodeJS.ProcessEnv;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'asf-ci-local-'));
  fake = join(root, 'fake');
  dir = join(root, 'ci-local');
  const bin = join(root, 'bin');
  await mkdir(fake);
  await mkdir(bin);
  await mkdir(join(root, 'home'));
  await cp(CI_LOCAL, dir, { recursive: true });
  for (const [name, body] of Object.entries({
    launchctl: LAUNCHCTL,
    limactl: LIMACTL,
    pkill: RECORD('pkill'),
    gh: RECORD('gh'),
    sleep: RECORD('sleep'),
  })) {
    await writeFile(join(bin, name), body);
    await chmod(join(bin, name), 0o755);
  }
  await writeFile(join(fake, 'launchctl-list'), 'PID\tStatus\tLabel\n');
  env = {
    PATH: `${bin}:${process.env.PATH ?? ''}`,
    HOME: join(root, 'home'),
    LIMA_HOME: join(root, 'lima'),
    ASF_CI_AGENTS_DIR: join(root, 'agents'),
    FAKE: fake,
  };
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function ciLocal(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const r = await run('bash', [join(dir, 'ci-local.sh'), ...args], { env, timeout: 30_000 });
    return { code: 0, stdout: r.stdout, stderr: r.stderr };
  } catch (e) {
    const x = e as { code?: number; stdout?: string; stderr?: string };
    return { code: typeof x.code === 'number' ? x.code : -1, stdout: x.stdout ?? '', stderr: x.stderr ?? '' };
  }
}
const log = async (name: string) => (await readFile(join(fake, `${name}.log`), 'utf8').catch(() => '')).trim();
const node = async (...args: string[]) => (await run('node', [join(dir, 'runners.mjs'), ...args], { env })).stdout;
const nodeDir = async () => (await run('bash', ['-c', 'dirname "$(command -v node)"'], { env })).stdout.trim();

/** A Mac that matches runners.yaml: the base VM with its stamp, each slot's agent file. */
async function matching(): Promise<void> {
  await writeFile(join(fake, 'vms'), 'asf-ci-base\nasf\n');
  await mkdir(join(root, 'lima', 'asf-ci-base'), { recursive: true });
  await writeFile(join(root, 'lima', 'asf-ci-base', 'asf-ci-pins'), await node('stamp', join(dir, 'runners.yaml')));
  await mkdir(join(root, 'agents'), { recursive: true });
  for (const n of [1, 2]) {
    const plist = await node(
      'plist',
      join(dir, 'runners.yaml'),
      String(n),
      join(dir, 'ci-local.sh'),
      env.HOME as string,
      await nodeDir(),
    );
    await writeFile(join(root, 'agents', `com.asf.ci-slot-${n}.plist`), plist);
  }
}

describe('runners.yaml (the committed file)', () => {
  it('reads as the pins ci-local.sh had, two slots, label asf-ci, and the base VM size base.yaml had', async () => {
    expect(await node('env', join(dir, 'runners.yaml'))).toBe(
      [
        'SLOTS=2',
        'LABELS=asf-ci',
        'RUNNER_VERSION=2.339.0',
        'RUNNER_SHA256=e129f0ffb318df105d5bfe077981e1e064fda500be5e9f115574f490d0e21429',
        'NODE_VERSION=24.24.0',
        'NODE_SHA256=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31',
        '',
      ].join('\n'),
    );
    const base = await node('base-yaml', join(dir, 'runners.yaml'), join(dir, 'base.yaml'));
    expect(base).toMatch(/\ncpus: 3\nmemory: 6GiB\ndisk: 60GiB\n$/);
    expect(base).toContain('mounts: []');
  });

  it('is strict: an unknown key, a bad pin, a slot count out of range, a tab or a nested map refuses (exit 2)', async () => {
    const good = await readFile(join(dir, 'runners.yaml'), 'utf8');
    for (const [what, text] of [
      ['unknown key', `${good}extra: 1\n`],
      ['bad sha256', good.replace(/sha256: e129f0/, 'sha256: E129F0')],
      ['zero slots', good.replace('slots: 2', 'slots: 0')],
      ['nine slots', good.replace('slots: 2', 'slots: 9')],
      ['missing node', good.replace(/node:\n {2}version: .*\n {2}sha256: .*\n/, '')],
      ['a tab', good.replace('slots: 2', 'slots:\t2')],
      ['a quoted value', good.replace('slots: 2', 'slots: "2"')],
      ['a repeated key', `${good}slots: 3\n`],
      ['empty labels', good.replace('labels: [asf-ci]', 'labels: []')],
    ]) {
      await writeFile(join(dir, 'runners.yaml'), text as string);
      const r = await ciLocal('check');
      expect(r.code, what).toBe(2);
      expect(r.stderr, what).toContain('runners.yaml is refused');
    }
  });
});

describe('ci-local.sh without node', () => {
  it('says node is missing (exit 2), not that runners.yaml is refused', async () => {
    env.PATH = `${join(root, 'bin')}:/usr/bin:/bin`;
    const r = await ciLocal('check');
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('ci-local.sh needs node on PATH');
  });
});

describe('ci-local.sh check (a fixture launchctl list; exit 1 on drift)', () => {
  it('parses a fixture `launchctl list`: a stopped slot, an extra slot and a look-alike label are drift', async () => {
    await matching();
    await cp(FIXTURE, join(fake, 'launchctl-list'));
    const r = await ciLocal('check');
    expect(r.code).toBe(1);
    expect(r.stdout.trim().split('\n')).toEqual([
      'drift: slot 2: com.asf.ci-slot-2 is loaded but not running (last exit status 78)',
      'drift: com.asf.ci-slot-10 is loaded, but runners.yaml has 2 slot(s)',
      'drift: com.asf.ci-slot-1.old is loaded, but runners.yaml has 2 slot(s)',
    ]);
    // Read-only: check never loads, unloads or deletes anything.
    expect(await log('launchctl')).toBe('[list]');
    expect(await log('limactl')).toBe('[list][-q]');
  });

  it('no drift: exit 0', async () => {
    await matching();
    await writeFile(
      join(fake, 'launchctl-list'),
      'PID\tStatus\tLabel\n101\t0\tcom.asf.ci-slot-1\n102\t0\tcom.asf.ci-slot-2\n533\t0\tcom.asf.service\n',
    );
    const r = await ciLocal('check');
    expect(r.stdout).toBe('ci-local: no drift (2 slot(s))\n');
    expect(r.code).toBe(0);
  });

  it('agent files, the base VM and its pins: missing, changed or extra are drift', async () => {
    await matching();
    await writeFile(join(fake, 'launchctl-list'), 'PID\tStatus\tLabel\n101\t0\tcom.asf.ci-slot-1\n');
    await rm(join(root, 'agents', 'com.asf.ci-slot-2.plist'));
    await writeFile(join(root, 'agents', 'com.asf.ci-slot-1.plist'), '<plist/>\n');
    await writeFile(join(root, 'agents', 'com.asf.ci-slot-3.plist'), '<plist/>\n');
    await writeFile(join(root, 'lima', 'asf-ci-base', 'asf-ci-pins'), 'runner=2.338.0@x\n');
    await writeFile(join(fake, 'vms'), 'asf-ci-base\nasf\nasf-ci-1-1765800000\nasf-ci-3-1765800000\n');
    const r = await ciLocal('check');
    expect(r.code).toBe(1);
    expect(r.stdout.trim().split('\n')).toEqual([
      'drift: slot 1: com.asf.ci-slot-1.plist differs from runners.yaml',
      'drift: slot 2: com.asf.ci-slot-2.plist is missing',
      'drift: slot 2: com.asf.ci-slot-2 is not loaded',
      'drift: com.asf.ci-slot-3.plist exists, but runners.yaml has 2 slot(s)',
      'drift: the job VM asf-ci-3-1765800000 belongs to a slot runners.yaml does not have',
      'drift: asf-ci-base was built from other pins or size: ci-local.sh apply',
    ]);
    await rm(join(root, 'lima', 'asf-ci-base', 'asf-ci-pins'));
    expect((await ciLocal('check')).stdout).toContain(
      'drift: asf-ci-base has no pin stamp (built before runners.yaml): ci-local.sh apply',
    );
    await writeFile(join(fake, 'vms'), 'asf\n');
    expect((await ciLocal('check')).stdout).toContain('drift: the base VM asf-ci-base is missing');
  });
});

describe('ci-local.sh apply (renders from runners.yaml, then checks)', () => {
  it('on a bare Mac: builds the base from the pins and size, loads one agent per slot; a second apply changes nothing', async () => {
    const r = await ciLocal('apply');
    expect(r.stdout, r.stderr).toContain('ci-local: no drift (2 slot(s))');
    expect(r.code).toBe(0);
    const created = await readFile(join(fake, 'created.yaml'), 'utf8');
    expect(created).toMatch(/\ncpus: 3\nmemory: 6GiB\ndisk: 60GiB\n$/);
    const lima = await log('limactl');
    expect(lima).toContain('[2.339.0][e129f0ffb318df105d5bfe077981e1e064fda500be5e9f115574f490d0e21429]');
    expect(lima).toContain('[24.24.0][1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31]');
    expect(await readFile(join(root, 'lima', 'asf-ci-base', 'asf-ci-pins'), 'utf8')).toBe(
      await node('stamp', join(dir, 'runners.yaml')),
    );
    const plist = await readFile(join(root, 'agents', 'com.asf.ci-slot-1.plist'), 'utf8');
    expect(plist).toContain('<string>com.asf.ci-slot-1</string>');
    expect(plist).toContain(`<string>${join(dir, 'ci-local.sh')}</string>`);
    expect(plist).toContain('<key>ASF_CI_LABELS</key>\n    <string>asf-ci</string>');
    expect(plist).toContain(`<string>${join(env.HOME as string, 'Library', 'Logs', 'asf-ci-slot-1.log')}</string>`);
    const uid = (await run('id', ['-u'])).stdout.trim();
    expect((await log('launchctl')).split('\n').filter((l) => l.startsWith('[bootstrap]'))).toEqual([
      `[bootstrap][gui/${uid}][${join(root, 'agents', 'com.asf.ci-slot-1.plist')}]`,
      `[bootstrap][gui/${uid}][${join(root, 'agents', 'com.asf.ci-slot-2.plist')}]`,
    ]);

    expect(await log('launchctl')).not.toContain('[bootout]'); // nothing was loaded
    await rm(join(fake, 'launchctl.log'));
    await rm(join(fake, 'limactl.log'));
    const again = await ciLocal('apply');
    expect(again.code).toBe(0);
    expect(await log('launchctl')).not.toMatch(/bootstrap|bootout/);
    expect(await log('limactl')).not.toMatch(/create|delete/);
  });

  it('fewer slots and a new label: extra agents unloaded and removed; changed agents reloaded; the base kept', async () => {
    expect((await ciLocal('apply')).code).toBe(0);
    await writeFile(
      join(fake, 'launchctl-list'),
      `${await readFile(join(fake, 'launchctl-list'), 'utf8')}-\t0\tcom.asf.ci-slot-10\n`,
    );
    await writeFile(join(root, 'agents', 'com.asf.ci-slot-10.plist'), '<plist/>\n');
    await writeFile(
      join(fake, 'vms'),
      `${await readFile(join(fake, 'vms'), 'utf8')}asf-ci-10-1765800000\nasf-ci-1-1765800000\n`,
    );
    const yaml = await readFile(join(dir, 'runners.yaml'), 'utf8');
    await writeFile(
      join(dir, 'runners.yaml'),
      yaml.replace('slots: 2', 'slots: 1').replace('[asf-ci]', '[asf-ci, arm64]'),
    );
    await rm(join(fake, 'launchctl.log'));
    await rm(join(fake, 'limactl.log'));
    const r = await ciLocal('apply');
    expect(r.stdout, r.stderr).toContain('ci-local: no drift (1 slot(s))');
    const calls = (await log('launchctl')).split('\n').filter((l) => /bootstrap|bootout/.test(l));
    const uid = (await run('id', ['-u'])).stdout.trim();
    expect(calls).toEqual([
      `[bootout][gui/${uid}/com.asf.ci-slot-1]`,
      `[bootstrap][gui/${uid}][${join(root, 'agents', 'com.asf.ci-slot-1.plist')}]`,
      `[bootout][gui/${uid}/com.asf.ci-slot-2]`,
      `[bootout][gui/${uid}/com.asf.ci-slot-10]`,
    ]);
    expect((await readdir(join(root, 'agents'))).sort()).toEqual(['com.asf.ci-slot-1.plist']);
    expect(await readFile(join(root, 'agents', 'com.asf.ci-slot-1.plist'), 'utf8')).toContain(
      '<string>asf-ci,arm64</string>',
    );
    // The removed slot's leftover job VM is deleted; slot 1's running job VM is not.
    expect(await log('limactl')).not.toMatch(/create/);
    expect((await log('limactl')).split('\n').filter((l) => l.startsWith('[delete]'))).toEqual([
      '[delete][-f][asf-ci-10-1765800000]',
    ]);
  });

  it('new pins: every slot is stopped before the base is rebuilt', async () => {
    expect((await ciLocal('apply')).code).toBe(0);
    const yaml = await readFile(join(dir, 'runners.yaml'), 'utf8');
    await writeFile(join(dir, 'runners.yaml'), yaml.replace('cpus: 3', 'cpus: 4'));
    await rm(join(fake, 'all.log'));
    const r = await ciLocal('apply');
    expect(r.code, r.stdout + r.stderr).toBe(0);
    const uid = (await run('id', ['-u'])).stdout.trim();
    const order = (await log('all'))
      .split('\n')
      .filter((l) => /^launchctl \[boot|^limactl \[(delete|create)\]/.test(l))
      .map((l) => l.replace(/\]\[.*$/s, ']').replace(`gui/${uid}`, 'gui'));
    expect(order).toEqual([
      'launchctl [bootout]',
      'launchctl [bootout]',
      'limactl [delete]',
      'limactl [create]',
      'launchctl [bootstrap]',
      'launchctl [bootstrap]',
    ]);
    expect(await readFile(join(fake, 'created.yaml'), 'utf8')).toContain('\ncpus: 4\n');
  });
});

describe('ci-local.sh slot: the labels it registers', () => {
  it("registers its agent's labels (ASF_CI_LABELS), else runners.yaml's", async () => {
    // One loop turn: the stubbed gh gives no runner config, then `sleep` (stubbed) and a TERM ends it.
    const turn = async (extra: NodeJS.ProcessEnv) => {
      await writeFile(join(fake, 'gh.log'), '');
      const child = execFile('bash', [join(dir, 'ci-local.sh'), 'slot', '1'], { env: { ...env, ...extra } });
      for (let i = 0; i < 100 && !(await log('gh')); i++) await new Promise((r) => setTimeout(r, 50));
      child.kill('SIGTERM');
      await new Promise((r) => child.on('exit', r));
      return log('gh');
    };
    expect(await turn({})).toContain('-f labels[]=asf-ci -f work_folder=_work');
    expect(await turn({ ASF_CI_LABELS: 'asf-ci,arm64' })).toContain(
      '-f labels[]=asf-ci -f labels[]=arm64 -f work_folder=_work',
    );
  });
});
