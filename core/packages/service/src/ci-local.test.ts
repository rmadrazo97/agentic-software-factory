// plan-ofs WP7d (§7.1 row 2, §7.7): core/scripts/ci-local/runners.yaml and `ci-local.sh apply` /
// `check` / `stamp-base`, and `slot` unchanged. Nothing real is reached: each case copies the
// ci-local folder into a temporary checkout (ASF_CI_CHECKOUT), sets HOME, LIMA_HOME and
// ASF_CI_AGENTS_DIR to temporary folders, and puts stubs first on PATH for launchctl (its `list` is a
// fixture file; bootstrap and bootout edit it), limactl (VMs kept in a file), pkill, gh and sleep.
// Every stub call is recorded. No launchd job or VM is touched.
import { execFile } from 'node:child_process';
import { chmod, cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const CI_LOCAL = fileURLToPath(new URL('../../../scripts/ci-local/', import.meta.url));
const FIXTURE = join(CI_LOCAL, 'testdata', 'launchctl-list.txt');
const BASELINE = fileURLToPath(new URL('./testdata/ci-local-slot-baseline.sh', import.meta.url));

// `list <label>` exits 0 only for a loaded job. $FAKE/slow-bootout: a bootout takes effect at the
// third `list <label>` after it. $FAKE/bootstrap-fails-once: the next bootstrap fails once.
const LAUNCHCTL = `#!/bin/bash
line=''
for a in "$@"; do line="$line[$a]"; done
printf '%s\\n' "$line" >> "$FAKE/launchctl.log"
printf 'launchctl %s\\n' "$line" >> "$FAKE/all.log"
drop() { awk -F '\\t' -v l="$1" '$3 != l' "$FAKE/launchctl-list" > "$FAKE/l.tmp"; mv "$FAKE/l.tmp" "$FAKE/launchctl-list"; }
case $1 in
  list)
    if [ $# -eq 1 ]; then cat "$FAKE/launchctl-list"; exit 0; fi
    if [ -f "$FAKE/pending-$2" ]; then
      n=$(cat "$FAKE/pending-$2"); n=$((n + 1)); echo "$n" > "$FAKE/pending-$2"
      if [ "$n" -ge 3 ]; then drop "$2"; rm -f "$FAKE/pending-$2"; fi
    fi
    awk -F '\\t' -v l="$2" '$3 == l { f = 1 } END { exit f ? 0 : 113 }' "$FAKE/launchctl-list" ;;
  bootstrap)
    if [ -f "$FAKE/bootstrap-fails-once" ]; then rm -f "$FAKE/bootstrap-fails-once"; exit 5; fi
    label=$(basename "$3" .plist); printf '%s\\t0\\t%s\\n' "$RANDOM" "$label" >> "$FAKE/launchctl-list" ;;
  bootout)
    label=\${2##*/}
    if [ -f "$FAKE/slow-bootout" ]; then echo 0 > "$FAKE/pending-$label"; else drop "$label"; fi ;;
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
// Records like RECORD; with $FAKE/stop-after (N), the Nth call stops the slot loop it is in: it TERMs
// the pid in $FAKE/stop-pid, so the loop's trap runs right after this sleep returns, a fixed number of
// iterations in, whatever the timing.
const SLEEP = `#!/bin/sh
printf '%s\\n' "$*" >> "$FAKE/sleep.log"
if [ -f "$FAKE/stop-after" ] && [ "$(wc -l < "$FAKE/sleep.log")" -ge "$(cat "$FAKE/stop-after")" ]; then
  while [ ! -s "$FAKE/stop-pid" ]; do /bin/sleep 0.05; done
  kill -TERM "$(cat "$FAKE/stop-pid")"
fi
exit 0
`;

const run = promisify(execFile);
let root: string;
let fake: string;
let checkout: string;
let dir: string;
let home: string;
let env: NodeJS.ProcessEnv;
let uid: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'asf-ci-local-'));
  fake = join(root, 'fake');
  checkout = join(root, 'asf');
  dir = join(checkout, 'core', 'scripts', 'ci-local');
  home = join(root, 'home');
  const bin = join(root, 'bin');
  await mkdir(fake);
  await mkdir(bin);
  await mkdir(home);
  await mkdir(join(checkout, 'core', 'scripts'), { recursive: true });
  await cp(CI_LOCAL, dir, { recursive: true });
  for (const [name, body] of Object.entries({
    launchctl: LAUNCHCTL,
    limactl: LIMACTL,
    pkill: RECORD('pkill'),
    gh: RECORD('gh'),
    sleep: SLEEP,
  })) {
    await writeFile(join(bin, name), body);
    await chmod(join(bin, name), 0o755);
  }
  await writeFile(join(fake, 'launchctl-list'), 'PID\tStatus\tLabel\n');
  env = {
    PATH: `${bin}:${process.env.PATH ?? ''}`,
    HOME: home,
    LIMA_HOME: join(root, 'lima'),
    ASF_CI_AGENTS_DIR: join(root, 'agents'),
    ASF_CI_CHECKOUT: checkout,
    FAKE: fake,
  };
  uid = (await run('id', ['-u'])).stdout.trim();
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
const boots = async () =>
  (await log('launchctl'))
    .split('\n')
    .filter((l) => /^\[boot/.test(l))
    .map((l) => l.replace(`gui/${uid}`, 'gui').replace(join(root, 'agents'), 'AGENTS'));
const SCRIPT = () => join(checkout, 'core', 'scripts', 'ci-local', 'ci-local.sh');
const LOG = (n: number) => join(home, '.local', 'share', 'asf-ci', `slot-${n}.log`);

/**
 * An agent as this Mac's hand-made ones are described: the script run directly, no labels named
 * (so asf-ci), ThrottleInterval 60, the log under ~/.local/share/asf-ci, and keys check ignores.
 */
const todaysAgent = (
  n: number,
  o: { throttle?: number; log?: string; labels?: string; script?: string } = {},
) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>com.asf.ci-slot-${n}</string>
	<key>ProgramArguments</key>
	<array>
		<string>${o.script ?? SCRIPT()}</string>
		<string>slot</string>
		<string>${n}</string>
	</array>
	<key>EnvironmentVariables</key>
	<dict>
		<key>PATH</key>
		<string>/Users/someone/.nvm/bin:/opt/homebrew/bin:/usr/bin:/bin</string>${
      o.labels ? `\n\t\t<key>ASF_CI_LABELS</key>\n\t\t<string>${o.labels}</string>` : ''
    }
	</dict>
	<key>KeepAlive</key>
	<true/>
	<key>ThrottleInterval</key>
	<integer>${o.throttle ?? 60}</integer>
	<key>StandardOutPath</key>
	<string>${o.log ?? LOG(n)}</string>
	<key>StandardErrorPath</key>
	<string>${o.log ?? LOG(n)}</string>
	<key>ProcessType</key>
	<string>Background</string>
</dict>
</plist>
`;

/** This Mac today: the base VM (stamped or not), agents 3 and 4 as hand-made, both running. */
async function todaysMac(o: { stamped?: boolean } = {}): Promise<void> {
  await writeFile(join(fake, 'vms'), 'asf-ci-base\nasf\n');
  await mkdir(join(root, 'lima', 'asf-ci-base'), { recursive: true });
  if (o.stamped !== false) {
    await writeFile(join(root, 'lima', 'asf-ci-base', 'asf-ci-pins'), await node('stamp', join(dir, 'runners.yaml')));
  }
  await mkdir(join(root, 'agents'), { recursive: true });
  for (const n of [3, 4]) await writeFile(join(root, 'agents', `com.asf.ci-slot-${n}.plist`), todaysAgent(n));
  await writeFile(
    join(fake, 'launchctl-list'),
    'PID\tStatus\tLabel\n101\t0\tcom.asf.ci-slot-3\n102\t0\tcom.asf.ci-slot-4\n533\t0\tcom.asf.service\n',
  );
}

describe('runners.yaml (the committed file)', () => {
  it("reads as the pins ci-local.sh had, this Mac's slots 3 and 4, label asf-ci, and the base VM size base.yaml had", async () => {
    expect(await node('env', join(dir, 'runners.yaml'))).toBe(
      [
        'SLOTS=3 4',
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

  it('is strict: an unknown key, a bad pin, bad slot numbers, a tab or a quoted value refuses (exit 2)', async () => {
    const good = await readFile(join(dir, 'runners.yaml'), 'utf8');
    for (const [what, text] of [
      ['unknown key', `${good}extra: 1\n`],
      ['bad sha256', good.replace(/sha256: e129f0/, 'sha256: E129F0')],
      ['slots not a list', good.replace('slots: [3, 4]', 'slots: 2')],
      ['empty slots', good.replace('slots: [3, 4]', 'slots: []')],
      ['slot 0', good.replace('slots: [3, 4]', 'slots: [0, 4]')],
      ['slot 03', good.replace('slots: [3, 4]', 'slots: [03, 4]')],
      ['repeated slot', good.replace('slots: [3, 4]', 'slots: [3, 3]')],
      ['nine slots', good.replace('slots: [3, 4]', 'slots: [1, 2, 3, 4, 5, 6, 7, 8, 9]')],
      ['missing node', good.replace(/node:\n {2}version: .*\n {2}sha256: .*\n/, '')],
      ['a tab', good.replace('slots: [3, 4]', 'slots:\t[3, 4]')],
      ['a quoted value', good.replace('cpus: 3', 'cpus: "3"')],
      ['a repeated key', `${good}labels: [x]\n`],
      ['empty labels', good.replace('labels: [asf-ci]', 'labels: []')],
    ]) {
      await writeFile(join(dir, 'runners.yaml'), text as string);
      const r = await ciLocal('check');
      expect(r.code, what).toBe(2);
      expect(r.stderr, what).toContain('runners.yaml is refused');
    }
  });

  it('check without node says so (exit 2), not that runners.yaml is refused', async () => {
    env.PATH = `${join(root, 'bin')}:/usr/bin:/bin`;
    const r = await ciLocal('check');
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('ci-local.sh needs node on PATH');
  });
});

describe('ci-local.sh slot: exactly as before (what the live agents run on their next respawn)', () => {
  /** One loop turn: the stubbed gh gives no runner config, `sleep` is stubbed, and a TERM ends it. */
  /**
   * Runs `slot 3` for exactly `loops` turns of its loop (the stubbed gh gives no runner config, so
   * each turn ends in `sleep 60`; the sleep stub TERMs the script at the `loops`th).
   */
  const turn = async (extra: NodeJS.ProcessEnv = {}, loops = 1) => {
    for (const f of ['gh.log', 'sleep.log', 'stop-pid']) await rm(join(fake, f), { force: true });
    await writeFile(join(fake, 'stop-after'), `${loops}\n`);
    const all: NodeJS.ProcessEnv = { ...env, ...extra };
    for (const [k, v] of Object.entries(all)) if (v === undefined) delete all[k];
    const child = execFile('bash', [join(dir, 'ci-local.sh'), 'slot', '3'], { env: all, timeout: 20_000 });
    await writeFile(join(fake, 'stop-pid'), `${child.pid}\n`);
    let stderr = '';
    child.stderr?.on('data', (d) => {
      stderr += String(d);
    });
    const code = await new Promise((r) => child.on('exit', (c) => r(c)));
    await rm(join(fake, 'stop-after'), { force: true });
    return { gh: await log('gh'), code, stderr };
  };

  it('needs no node and reads no runners.yaml: with neither, it registers asf-ci as today and never exits 2', async () => {
    await writeFile(join(dir, 'runners.yaml'), 'not: [valid\n');
    const t = await turn({ PATH: `${join(root, 'bin')}:/usr/bin:/bin` });
    expect(t.gh).toContain('api -X POST repos/rmadrazo97/agentic-software-factory/actions/runners/generate-jitconfig');
    expect(t.gh).toContain('-f labels[]=asf-ci -f work_folder=_work');
    expect(t.stderr).not.toMatch(/runners\.yaml|node/);
    expect(t.code).toBe(0);
  });

  it('the same gh and limactl calls as the script before runners.yaml, and no HOME needed', async () => {
    // The script before runners.yaml, committed beside this test (no git at test time).
    const before = await readFile(BASELINE, 'utf8');
    expect(before).toContain('ci-local.sh slot <n>');
    expect(before).not.toContain('runners.yaml');
    const calls = async () => {
      const t = await turn(
        {
          HOME: undefined,
          LIMA_HOME: undefined,
          ASF_CI_AGENTS_DIR: undefined,
          ASF_CI_CHECKOUT: undefined,
        },
        3,
      );
      const lima = (await log('limactl')).replace(/asf-ci-3-[0-9]+/g, 'VM');
      await rm(join(fake, 'limactl.log'), { force: true });
      return { gh: t.gh.replace(/asf-ci-3-[0-9]+/g, 'VM'), lima, code: t.code };
    };
    const now = await calls();
    expect(now.gh.split('\n').filter((l) => l.includes('generate-jitconfig'))).toHaveLength(3);
    expect(now.code).toBe(0);
    expect(now.lima).toContain('[clone]');
    await writeFile(join(dir, 'ci-local.sh'), before);
    expect(now).toEqual(await calls());
  });

  it("registers its agent's labels (ASF_CI_LABELS) when the agent names them", async () => {
    expect((await turn({ ASF_CI_LABELS: 'asf-ci,arm64' })).gh).toContain(
      '-f labels[]=asf-ci -f labels[]=arm64 -f work_folder=_work',
    );
  });
});

describe('ci-local.sh check (a fixture launchctl list; exit 1 on drift)', () => {
  it("this Mac today (agents 3 and 4 as hand-made, a stamped base): no drift; PATH and other keys aren't compared", async () => {
    await todaysMac();
    const r = await ciLocal('check');
    expect(r.stdout).toBe('ci-local: no drift (slots 3, 4)\n');
    expect(r.code).toBe(0);
    // Read-only: check never loads, unloads or deletes anything.
    expect(await log('launchctl')).toBe('[list]');
    expect(await log('limactl')).toBe('[list][-q]');
  });

  it('parses a fixture `launchctl list`: a stopped slot, extra slots (34, and 03 is not 3) are drift; com.asf.ci-slot-3.old is not a slot', async () => {
    await todaysMac();
    await cp(FIXTURE, join(fake, 'launchctl-list'));
    const r = await ciLocal('check');
    expect(r.code).toBe(1);
    expect(r.stdout.trim().split('\n')).toEqual([
      'drift: slot 4: com.asf.ci-slot-4 is loaded but not running (last exit status 78)',
      'drift: com.asf.ci-slot-34 is loaded, but runners.yaml has slots 3, 4',
      'drift: com.asf.ci-slot-03 is loaded, but runners.yaml has slots 3, 4',
    ]);
  });

  it('agent files: each compared field, an unreadable file, a missing one and extra ones; .old files are left alone', async () => {
    await todaysMac();
    const agents = join(root, 'agents');
    await writeFile(
      join(agents, 'com.asf.ci-slot-3.plist'),
      todaysAgent(3, { throttle: 10, log: '/tmp/x.log', labels: 'gpu' }),
    );
    await writeFile(join(agents, 'com.asf.ci-slot-4.plist'), todaysAgent(4, { script: '/elsewhere/ci-local.sh' }));
    await writeFile(join(agents, 'com.asf.ci-slot-5.plist'), 'bplist00\u0000binary');
    await writeFile(join(agents, 'com.asf.ci-slot-01.plist'), todaysAgent(1));
    await writeFile(join(agents, 'com.asf.ci-slot-3.plist.old'), 'kept\n');
    await writeFile(join(agents, 'com.asf.ci-slot-3.old.plist'), 'kept\n');
    const r = await ciLocal('check');
    expect(r.code).toBe(1);
    expect(r.stdout.trim().split('\n')).toEqual([
      'drift: slot 3: com.asf.ci-slot-3.plist: ThrottleInterval is not 60',
      `drift: slot 3: com.asf.ci-slot-3.plist: the log is not ${LOG(3)}`,
      'drift: slot 3: com.asf.ci-slot-3.plist: it registers labels gpu, not asf-ci',
      `drift: slot 4: com.asf.ci-slot-4.plist: ProgramArguments is not ${SCRIPT()} slot 4`,
      'drift: com.asf.ci-slot-01.plist exists, but runners.yaml has slots 3, 4',
      'drift: com.asf.ci-slot-5.plist exists, but runners.yaml has slots 3, 4',
    ]);
    await writeFile(join(agents, 'com.asf.ci-slot-3.plist'), 'bplist00\u0000binary');
    await rm(join(agents, 'com.asf.ci-slot-4.plist'));
    const r2 = await ciLocal('check');
    expect(r2.stdout).toContain('drift: slot 3: com.asf.ci-slot-3.plist: it is not a readable XML property list');
    expect(r2.stdout).toContain('drift: slot 4: com.asf.ci-slot-4.plist is missing');
  });

  it('the base VM and its pins, and job VMs of slots runners.yaml lacks', async () => {
    await todaysMac({ stamped: false });
    await writeFile(join(fake, 'vms'), 'asf-ci-base\nasf\nasf-ci-3-1765800000\nasf-ci-7-1765800000\n');
    const r = await ciLocal('check');
    expect(r.stdout.trim().split('\n')).toEqual([
      'drift: the job VM asf-ci-7-1765800000 belongs to a slot runners.yaml does not have',
      'drift: asf-ci-base has no pin stamp (built before runners.yaml): ci-local.sh stamp-base, or apply to rebuild',
    ]);
    await writeFile(join(root, 'lima', 'asf-ci-base', 'asf-ci-pins'), 'runner=2.338.0@x\n');
    expect((await ciLocal('check')).stdout).toContain(
      'drift: asf-ci-base was built from other pins or size: ci-local.sh apply',
    );
    await writeFile(join(fake, 'vms'), 'asf\n');
    expect((await ciLocal('check')).stdout).toContain('drift: the base VM asf-ci-base is missing');
  });
});

describe('ci-local.sh stamp-base (no CI outage on the first apply)', () => {
  it('stamps the existing base with the pins, without rebuilding; then apply leaves this Mac as it is', async () => {
    await todaysMac({ stamped: false });
    const s = await ciLocal('stamp-base');
    expect(s.code, s.stderr).toBe(0);
    expect(await readFile(join(root, 'lima', 'asf-ci-base', 'asf-ci-pins'), 'utf8')).toBe(
      await node('stamp', join(dir, 'runners.yaml')),
    );
    expect(await log('limactl')).not.toMatch(/create|delete|shell|start|stop/);
    const a = await ciLocal('apply');
    expect(a.stdout, a.stderr).toContain('ci-local: no drift (slots 3, 4)');
    // Nothing renumbered, replaced, unloaded or rebuilt.
    expect(await boots()).toEqual([]);
    expect(await log('limactl')).not.toMatch(/create|delete/);
    expect(await readFile(join(root, 'agents', 'com.asf.ci-slot-3.plist'), 'utf8')).toBe(todaysAgent(3));
  });

  it('refuses to run from a checkout other than the one the agents run (exit 2), writing no stamp', async () => {
    await todaysMac({ stamped: false });
    env.ASF_CI_CHECKOUT = join(root, 'other');
    const s = await ciLocal('stamp-base');
    expect(s.code).toBe(2);
    expect(s.stderr).toContain('but the agents run');
    await expect(readFile(join(root, 'lima', 'asf-ci-base', 'asf-ci-pins'), 'utf8')).rejects.toThrow();
  });

  it('refuses when there is no base VM', async () => {
    const s = await ciLocal('stamp-base');
    expect(s.code).toBe(1);
    expect(s.stderr).toContain('asf-ci-base does not exist; run apply');
  });
});

describe('ci-local.sh apply (renders from runners.yaml, then checks)', () => {
  it('refuses to run from a checkout other than the one the agents run (exit 2), touching nothing', async () => {
    env.ASF_CI_CHECKOUT = join(root, 'other');
    const r = await ciLocal('apply');
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('but the agents run');
    expect(await log('launchctl')).toBe('');
    expect(await log('limactl')).toBe('');
  });

  it('on a bare Mac: builds the base from the pins and size, loads agents 3 and 4; a second apply changes nothing', async () => {
    const r = await ciLocal('apply');
    expect(r.stdout, r.stderr).toContain('ci-local: no drift (slots 3, 4)');
    expect(r.code).toBe(0);
    expect(await readFile(join(fake, 'created.yaml'), 'utf8')).toMatch(/\ncpus: 3\nmemory: 6GiB\ndisk: 60GiB\n$/);
    const lima = await log('limactl');
    expect(lima).toContain('[2.339.0][e129f0ffb318df105d5bfe077981e1e064fda500be5e9f115574f490d0e21429]');
    expect(lima).toContain('[24.24.0][1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31]');
    const plist = await readFile(join(root, 'agents', 'com.asf.ci-slot-3.plist'), 'utf8');
    expect(plist).toContain(`<string>${SCRIPT()}</string>`);
    expect(plist).toContain('<key>ThrottleInterval</key>\n  <integer>60</integer>');
    expect(plist).toContain(`<string>${LOG(3)}</string>`);
    expect(plist).toContain('<key>ASF_CI_LABELS</key>\n    <string>asf-ci</string>');
    expect(plist).not.toContain('node');
    expect(await boots()).toEqual([
      '[bootstrap][gui][AGENTS/com.asf.ci-slot-3.plist]',
      '[bootstrap][gui][AGENTS/com.asf.ci-slot-4.plist]',
    ]);
    expect(await readdir(join(home, '.local', 'share', 'asf-ci'))).toEqual([]);

    await rm(join(fake, 'launchctl.log'));
    await rm(join(fake, 'limactl.log'));
    expect((await ciLocal('apply')).code).toBe(0);
    expect(await boots()).toEqual([]);
    expect(await log('limactl')).not.toMatch(/create|delete/);
  });

  it('fewer slots and a new label: the changed agent reloaded, extra ones (4, 03) unloaded and removed with their job VMs; .old kept', async () => {
    await todaysMac();
    const agents = join(root, 'agents');
    await writeFile(
      join(fake, 'launchctl-list'),
      `${await readFile(join(fake, 'launchctl-list'), 'utf8')}-\t0\tcom.asf.ci-slot-03\n-\t0\tcom.asf.ci-slot-3.old\n`,
    );
    await writeFile(join(agents, 'com.asf.ci-slot-03.plist'), '<plist/>\n');
    await writeFile(join(agents, 'com.asf.ci-slot-3.old.plist'), 'kept\n');
    await writeFile(join(fake, 'vms'), 'asf-ci-base\nasf\nasf-ci-4-1765800000\nasf-ci-3-1765800000\n');
    const yaml = await readFile(join(dir, 'runners.yaml'), 'utf8');
    await writeFile(
      join(dir, 'runners.yaml'),
      yaml.replace('slots: [3, 4]', 'slots: [3]').replace('[asf-ci]', '[asf-ci, arm64]'),
    );
    const r = await ciLocal('apply');
    expect(r.stdout, r.stderr).toContain('ci-local: no drift (slots 3)');
    expect(await boots()).toEqual([
      '[bootout][gui/com.asf.ci-slot-3]',
      '[bootstrap][gui][AGENTS/com.asf.ci-slot-3.plist]',
      '[bootout][gui/com.asf.ci-slot-4]',
      '[bootout][gui/com.asf.ci-slot-03]',
    ]);
    expect((await readdir(agents)).sort()).toEqual(['com.asf.ci-slot-3.old.plist', 'com.asf.ci-slot-3.plist']);
    expect(await readFile(join(agents, 'com.asf.ci-slot-3.plist'), 'utf8')).toContain('<string>asf-ci,arm64</string>');
    expect((await log('limactl')).split('\n').filter((l) => l.startsWith('[delete]'))).toEqual([
      '[delete][-f][asf-ci-4-1765800000]',
    ]);
    expect(await readFile(join(fake, 'launchctl-list'), 'utf8')).toContain('com.asf.ci-slot-3.old');
  });

  it('waits for a bootout to take effect before loading again, and retries a refused bootstrap', async () => {
    await todaysMac();
    await writeFile(join(root, 'agents', 'com.asf.ci-slot-3.plist'), todaysAgent(3, { throttle: 10 }));
    await writeFile(join(fake, 'slow-bootout'), '');
    await writeFile(join(fake, 'bootstrap-fails-once'), '');
    const r = await ciLocal('apply');
    expect(r.code, r.stdout + r.stderr).toBe(0);
    const order = (await log('launchctl'))
      .split('\n')
      .filter((l) => /^\[(bootout|bootstrap)\]|^\[list\]\[com\.asf\.ci-slot-3\]/.test(l))
      .map((l) => l.replace(/\]\[.*$/, ']'));
    // Loaded? bootout; polled until gone (the stub drops it on the third poll); bootstrap twice.
    expect(order).toEqual(['[list]', '[bootout]', '[list]', '[list]', '[list]', '[bootstrap]', '[bootstrap]']);
    expect(await log('sleep')).toBe('1\n1\n2');
  });

  it('new pins: every slot is stopped (and gone) before the base is rebuilt', async () => {
    await todaysMac();
    const yaml = await readFile(join(dir, 'runners.yaml'), 'utf8');
    await writeFile(join(dir, 'runners.yaml'), yaml.replace('cpus: 3', 'cpus: 4'));
    const r = await ciLocal('apply');
    expect(r.code, r.stdout + r.stderr).toBe(0);
    const order = (await log('all'))
      .split('\n')
      .filter((l) => /^launchctl \[boot|^limactl \[(delete|create)\]/.test(l))
      .map((l) => l.replace(/\]\[.*$/s, ']'));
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
