// #33, #36: `scripts/poc.sh restart` (and `up`, `run-service`) bring the install up to the checkout
// before the service starts: pending database migrations are applied with setup's asf_pg_migrate,
// and the VM's runner is replaced (provision.sh --runner-only) when its hash differs from
// vm/asf-runner. Either failing leaves the service stopped with one line.
//
// Nothing real is reached: each case sources poc.sh into a fresh bash with a temporary HOME, a fake
// core folder (ASF_CORE_DIR: migrations, a node-pg-migrate stub, vm/asf-runner) and stubs first on
// PATH for limactl, launchctl, systemctl, open and xdg-open, and fake PostgreSQL binaries (PG_BIN).
// The service start itself (asf_bg_start, asf_exec_service) is replaced by an echo.
import { execFile } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const CORE = fileURLToPath(new URL('../../../', import.meta.url));
const POC = join(CORE, 'scripts/poc.sh');
const MIGRATE_JS = 'packages/store/node_modules/node-pg-migrate/bin/node-pg-migrate.js';
const MIGRATIONS = ['20260101000000000_one', '20260102000000000_two', '20260103000000000_three'];
const RUNNER_NEW = '#!/bin/bash\necho "the runner of this checkout"\n';
const RUNNER_OLD = '#!/bin/bash\necho "the runner of the first provisioning"\n';

// A no-op recorder: no test may reach the real `open` (macOS) or `xdg-open`.
const RECORD = (name: string) => `#!/bin/sh\nprintf '%s\\n' "${name} $*" >> "$FAKE/calls"\n`;

// Postgres: the state lives in $FAKE (db = the database exists; applied = pgmigrations rows).
const PSQL = `#!/bin/sh
[ -e "$FAKE/pg-down" ] && exit 2
for a; do sql=$a; done
case $sql in
  *pg_database*) [ -e "$FAKE/db" ] && echo 1 ;;
  *to_regclass*) if [ -e "$FAKE/applied" ]; then echo t; else echo f; fi ;;
  "SELECT name FROM pgmigrations") cat "$FAKE/applied" 2>/dev/null ;;
  "CREATE DATABASE"*) : > "$FAKE/db" ;;
  *) : ;;
esac
exit 0
`;
// node-pg-migrate's entry, run by poc.sh with the factory's node (ASF_NODE: this test's node).
const MIGRATE = `import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
const fake = process.env.FAKE;
appendFileSync(\`\${fake}/calls\`, \`node-pg-migrate \${process.argv.slice(2).join(' ')}\\n\`);
if (existsSync(\`\${fake}/migrate-fails\`)) {
  console.error('Error: syntax error at or near "oops"');
  process.exit(1);
}
const have = existsSync(\`\${fake}/applied\`) ? readFileSync(\`\${fake}/applied\`, 'utf8').split('\\n') : [];
for (const f of readdirSync('migrations').filter((x) => x.endsWith('.sql')).sort()) {
  const n = f.slice(0, -4);
  if (!have.includes(n)) appendFileSync(\`\${fake}/applied\`, \`\${n}\\n\`);
}
`;

// Lima: one VM, Running; the installed runner is $FAKE/vm-runner. Provisioning extracts the tar
// it is sent and, unless told to fail or to lie, installs the runner it was given.
const LIMACTL = `#!/bin/sh
printf '%s\\n' "limactl $*" >> "$FAKE/calls"
sum256() { if command -v sha256sum >/dev/null 2>&1; then sha256sum < "$1"; else shasum -a 256 < "$1"; fi | awk '{ print $1 }'; }
case $1 in
  list)
    case $3 in
      *SSHLocalPort*) echo "asf 60022" ;;
      *) [ -e "$FAKE/no-vm" ] || echo "asf \${VM_STATE:-Running}" ;;
    esac ;;
  shell)
    shift 4
    if [ "$1" = sha256sum ]; then
      [ -e "$FAKE/vm-runner" ] && [ ! -e "$FAKE/hash-fails" ] || exit 1
      echo "$(sum256 "$FAKE/vm-runner")  $2"
      exit 0
    fi
    if [ "$1" = sh ]; then
      [ -e "$FAKE/vm-silent" ] && exit 255
      if [ -e "$FAKE/vm-runner" ]; then echo present; else echo absent; fi
      exit 0
    fi
    printf '%s\\n' "$4" > "$FAKE/provision.script"
    d="$FAKE/extracted"; rm -rf "$d"; mkdir -p "$d"
    tar -x -f - -C "$d"
    (cd "$d" && find . -type f ! -name '._*' | sort) > "$FAKE/provision.files"
    [ -e "$FAKE/provision-fails" ] && { echo "provision: error: the VM is not provisioned" >&2; exit 1; }
    [ -e "$FAKE/provision-lies" ] || cp "$d/asf-runner" "$FAKE/vm-runner"
    echo "provision: runner replaced; nothing else changed"
    echo "ASF-RUNNER-OK $(sum256 "$d/asf-runner")" ;;
esac
exit 0
`;

let root: string;
let home: string;
let bin: string;
let fake: string;
let core: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'asf-update-install-'));
  home = join(root, 'home');
  bin = join(root, 'bin');
  fake = join(root, 'fake');
  core = join(root, 'core');
  for (const d of [home, bin, fake, join(root, 'pgbin'), join(root, 'pg/data')]) await mkdir(d, { recursive: true });
  for (const name of ['open', 'xdg-open', 'launchctl', 'systemctl', 'ssh']) {
    await writeFile(join(bin, name), RECORD(name), { mode: 0o755 });
  }
  await writeFile(join(bin, 'limactl'), LIMACTL, { mode: 0o755 });
  await writeFile(join(root, 'pgbin/psql'), PSQL, { mode: 0o755 });
  await writeFile(join(root, 'pgbin/initdb'), RECORD('initdb'), { mode: 0o755 });
  await writeFile(join(root, 'pgbin/pg_ctl'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  await writeFile(join(root, 'pgbin/postgres'), '#!/bin/sh\necho "postgres (PostgreSQL) 16.4"\n', { mode: 0o755 });
  await writeFile(join(root, 'pg/data/PG_VERSION'), '16\n');
  // The fake checkout: three migrations, node-pg-migrate, a built service, the VM files.
  await mkdir(join(core, 'packages/store/migrations'), { recursive: true });
  await mkdir(join(core, 'packages/store/node_modules/node-pg-migrate/bin'), { recursive: true });
  await mkdir(join(core, 'packages/service/dist'), { recursive: true });
  await mkdir(join(core, 'vm'), { recursive: true });
  for (const m of MIGRATIONS) await writeFile(join(core, 'packages/store/migrations', `${m}.sql`), 'SELECT 1;\n');
  await writeFile(join(core, MIGRATE_JS), MIGRATE);
  await writeFile(join(core, 'packages/store/node_modules/node-pg-migrate/package.json'), '{"type":"module"}\n');
  await writeFile(join(core, 'packages/service/dist/main.js'), '');
  await writeFile(join(core, 'vm/asf-runner'), RUNNER_NEW, { mode: 0o755 });
  await writeFile(join(core, 'vm/provision.sh'), '#!/bin/bash\n', { mode: 0o755 });
  // An installed factory: service.yaml, the database at the first migration, the first runner.
  await mkdir(join(home, '.config/asf'), { recursive: true, mode: 0o700 });
  await writeFile(join(home, '.config/asf/service.yaml'), 'version: 1\ndeploy:\n  mode: local\n');
  await writeFile(join(fake, 'db'), '');
  await writeFile(join(fake, 'applied'), `${MIGRATIONS[0]}\n`);
  await writeFile(join(fake, 'vm-runner'), RUNNER_OLD);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

interface Ran {
  code: number;
  out: string;
}

/** Sources poc.sh against the fake install, replaces the service start, and runs `body`. */
async function sh(body: string, env: Record<string, string> = {}): Promise<Ran> {
  const script = `. ${JSON.stringify(POC)}
asf_bg_start() { echo "STARTED $1"; }
asf_exec_service() { echo "EXEC service"; }
asf_proc_stop() { echo "STOPPED $1"; }
asf_check_ports() { :; }
asf_check_ports_free() { :; }
${body}`;
  try {
    const r = await promisify(execFile)('bash', ['-c', script], {
      env: {
        HOME: home,
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        TMPDIR: root,
        LANG: 'C.UTF-8',
        FAKE: fake,
        ASF_CORE_DIR: core,
        PG_BIN: join(root, 'pgbin'),
        ASF_PG_DIR: join(root, 'pg'),
        ASF_NODE: process.execPath,
        ...env,
      },
      timeout: 30_000,
    });
    return { code: 0, out: `${r.stdout}${r.stderr}` };
  } catch (e) {
    const err = e as { code?: number; stdout?: string; stderr?: string };
    return { code: typeof err.code === 'number' ? err.code : 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  }
}

const calls = () => readFile(join(fake, 'calls'), 'utf8').catch(() => '');
const applied = async () => (await readFile(join(fake, 'applied'), 'utf8')).trim().split('\n');
const vmRunner = () => readFile(join(fake, 'vm-runner'), 'utf8');
const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );
const lexists = (p: string) =>
  lstat(p).then(
    () => true,
    () => false,
  );

// Root would run Postgres as the `postgres` OS user (asf_pg_as_owner); these cases are the owner's.
const asOwner = process.getuid?.() !== 0;

describe.runIf(asOwner)('#33, #36: restart brings the install up to the checkout', () => {
  it('applies the pending migrations and replaces the runner between the stop and the start', async () => {
    const r = await sh('asf_poc_main restart');
    expect(r.code, r.out).toBe(0);
    const lines = r.out.split('\n');
    const at = (s: string) => lines.findIndex((l) => l.includes(s));
    expect(at('STOPPED service')).toBeGreaterThanOrEqual(0);
    expect(at('ok: applied 2 (20260102000000000_two … 20260103000000000_three) database migrations')).toBeGreaterThan(
      at('STOPPED service'),
    );
    expect(at("ok: VM runner updated to this checkout's vm/asf-runner")).toBeGreaterThan(at('database migrations'));
    expect(at('STARTED service')).toBeGreaterThan(at('VM runner updated'));
    expect(await applied()).toEqual(MIGRATIONS);
    // Setup's own migrate call, waiting for the lock as the store's migrate() does.
    expect(await calls()).toContain(
      'node-pg-migrate up --migrations-dir migrations --database-url-var DATABASE_URL --advisory-lock-mode wait',
    );
    expect(await vmRunner()).toBe(RUNNER_NEW);
  });

  it('the runner update sends provision.sh and the runner only, and runs --runner-only <its sha256>', async () => {
    expect((await sh('asf_poc_main restart')).code).toBe(0);
    const want = (await sh(`asf_sha256 ${JSON.stringify(join(core, 'vm/asf-runner'))}`)).out.trim();
    expect(want).toMatch(/^[0-9a-f]{64}$/);
    const script = await readFile(join(fake, 'provision.script'), 'utf8');
    expect(script.trim()).toMatch(new RegExp(` bash "\\$d/provision\\.sh" --src "\\$d" --runner-only ${want}$`));
    // A staging folder of this call's own, removed when it ends (never the shared fixed one).
    expect(script).toContain('d=$(mktemp -d /var/lib/asf-provision.XXXXXX); trap \'rm -rf -- "$d"\' EXIT;');
    expect(script).not.toContain('exec bash');
    expect((await readFile(join(fake, 'provision.files'), 'utf8')).trim().split('\n')).toEqual([
      './asf-runner',
      './provision.sh',
    ]);
  });

  it('an install already up to date: nothing migrated, nothing provisioned, one line each', async () => {
    await writeFile(join(fake, 'applied'), `${MIGRATIONS.join('\n')}\n`);
    await writeFile(join(fake, 'vm-runner'), RUNNER_NEW);
    const r = await sh('asf_poc_main restart');
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('ok: database schema matches this checkout');
    expect(r.out).toContain('ok: VM runner matches this checkout');
    expect(r.out).toContain('STARTED service');
    expect(await calls()).not.toContain('node-pg-migrate');
    expect(await exists(join(fake, 'provision.script'))).toBe(false);
  });

  it('a migration that fails: one error line, the service stays stopped, the runner untouched', async () => {
    await writeFile(join(fake, 'migrate-fails'), '');
    const r = await sh('asf_poc_main restart');
    expect(r.code).toBe(1);
    const errors = r.out.split('\n').filter((l) => l.startsWith('error:'));
    expect(errors).toEqual([
      `error: 2 (20260102000000000_two … 20260103000000000_three) database migrations failed (log: ${home}/.local/share/asf/run/migrate.log): the service was not started; fix it, then scripts/poc.sh restart`,
    ]);
    expect(r.out).not.toContain('Error: syntax error');
    // The log holds node-pg-migrate's output and what asf_pg_migrate said on failure.
    const log = await readFile(join(home, '.local/share/asf/run/migrate.log'), 'utf8');
    expect(log).toContain('Error: syntax error at or near "oops"');
    expect(log).toContain('error: migration failed');
    expect(r.out).not.toContain('STARTED');
    expect(await vmRunner()).toBe(RUNNER_OLD);
  });

  it('Postgres that does not answer: one line, no start', async () => {
    await writeFile(join(fake, 'pg-down'), '');
    const r = await sh('asf_poc_main restart');
    expect(r.code).toBe(1);
    expect(r.out).toContain("error: cannot read the database's migrations");
    expect(r.out).not.toContain('STARTED');
  });

  it('a runner that cannot be replaced: one line, the service stays stopped', async () => {
    await writeFile(join(fake, 'provision-fails'), '');
    const r = await sh('asf_poc_main restart');
    expect(r.code).toBe(1);
    expect(r.out).toContain(
      `error: the VM runner is older than this checkout and was not replaced (log: ${home}/.local/share/asf/run/runner-update.log): the service was not started`,
    );
    expect(r.out).not.toContain('STARTED');
  });

  it('a failed provisioning while another start installed the same runner: what the VM holds decides', async () => {
    await writeFile(join(fake, 'provision-fails'), '');
    // The other start (launchd's respawn) got there first.
    await writeFile(join(fake, 'vm-runner'), RUNNER_NEW);
    const r = await sh(
      'asf_vm_runner_hash() { if [ -e "$FAKE/read-once" ]; then sum256 "$FAKE/vm-runner"; else : > "$FAKE/read-once"; echo ' +
        '"$(printf %064d 0)"; fi; }; sum256() { asf_sha256 "$1"; }; asf_poc_main restart',
    );
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("ok: VM runner updated to this checkout's vm/asf-runner");
    expect(r.out).toContain('STARTED service');
  });

  it('the update lock is a symlink naming its holder, made in one step and removed after', async () => {
    const r = await sh(
      'asf_update_lock; readlink "$ASF_RUN_DIR/update.lock"; echo "me pid-$$"; ' +
        'if ln -sn x "$ASF_RUN_DIR/update.lock" 2>/dev/null; then echo "second got it"; fi; ' +
        'asf_update_unlock; [ -e "$ASF_RUN_DIR/update.lock" ] || [ -L "$ASF_RUN_DIR/update.lock" ] || echo released',
    );
    expect(r.code, r.out).toBe(0);
    const [held, me] = r.out.split('\n');
    expect(held).toMatch(/^pid-\d+$/);
    expect(me).toBe(`me ${held}`);
    expect(r.out).not.toContain('second got it');
    expect(r.out).toContain('released');
  });

  it('a lock left by a start that died is taken over; a live one is waited for', async () => {
    await mkdir(join(home, '.local/share/asf/run'), { recursive: true });
    await symlink('pid-999999', join(home, '.local/share/asf/run/update.lock'));
    const r = await sh('asf_poc_main restart');
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('STARTED service');
    expect(await lexists(join(home, '.local/share/asf/run/update.lock'))).toBe(false);
    // A live holder (a background sleeper) is waited for, then released.
    const w = await sh(
      'asf_private_dir "$ASF_RUN_DIR"; (sleep 2) & ln -sn "pid-$!" "$ASF_RUN_DIR/update.lock"; ' +
        '(sleep 2; rm -f "$ASF_RUN_DIR/update.lock") & t0=$(date +%s); asf_update_lock; echo "waited $(( $(date +%s) - t0 ))"; ' +
        'readlink "$ASF_RUN_DIR/update.lock"; echo "me pid-$$"',
    );
    expect(w.code, w.out).toBe(0);
    expect(Number(/waited (\d+)/.exec(w.out)?.[1])).toBeGreaterThanOrEqual(1);
    const lines = w.out.trim().split('\n');
    expect(lines.at(-2)).toBe(lines.at(-1)?.replace(/^me /, ''));
  });

  it('a lock that is not one of ours is removed after a 5 s grace', async () => {
    await mkdir(join(home, '.local/share/asf/run'), { recursive: true });
    await symlink('garbage', join(home, '.local/share/asf/run/update.lock'));
    const r = await sh('t0=$(date +%s); asf_update_lock; echo "waited $(( $(date +%s) - t0 ))"');
    expect(r.code, r.out).toBe(0);
    const waited = Number(/waited (\d+)/.exec(r.out)?.[1]);
    expect(waited).toBeGreaterThanOrEqual(4);
    expect(waited).toBeLessThanOrEqual(8);
  }, 15_000);

  it('a file or folder in place of the lock gets the same grace, not the 5 min wait', async () => {
    for (const plant of ['dir', 'file']) {
      const l = join(home, '.local/share/asf/run/update.lock');
      await mkdir(join(home, '.local/share/asf/run'), { recursive: true });
      if (plant === 'dir') await mkdir(join(l, 'inside'), { recursive: true });
      else await writeFile(l, 'not a lock');
      const r = await sh(
        'n=0; sleep() { n=$((n + 1)); }; asf_update_lock; echo "slept $n held $(readlink "$ASF_RUN_DIR/update.lock")"; asf_update_unlock',
      );
      expect(r.code, `${plant}: ${r.out}`).toBe(0);
      expect(r.out).toMatch(/slept 10 held pid-\d+/);
    }
  });

  it('a runner the VM reports as installed but whose hash differs is refused', async () => {
    await writeFile(join(fake, 'provision-lies'), '');
    const r = await sh('asf_poc_main restart');
    expect(r.code).toBe(1);
    expect(r.out).toContain('error: the VM runner was replaced but does not match vm/asf-runner');
    expect(r.out).not.toContain('STARTED');
  });

  it('a VM without a runner (never provisioned) is not provisioned here: a warning, and the service starts', async () => {
    await rm(join(fake, 'vm-runner'));
    const r = await sh('sleep() { echo "SLEPT $1"; }; asf_poc_main restart');
    expect(r.code, r.out).toBe(0);
    expect(r.out.match(/SLEPT 2/g)).toHaveLength(2); // tried three times before deciding
    expect(r.out).toContain('warning: the VM has no runner (/usr/local/lib/asf/asf-runner)');
    expect(await exists(join(fake, 'provision.script'))).toBe(false);
    expect(r.out).toContain('STARTED service');
  });

  it('a runner that exists but cannot be read, or a VM that does not answer: refused, not started', async () => {
    await writeFile(join(fake, 'hash-fails'), '');
    const r = await sh('sleep() { :; }; asf_poc_main restart');
    expect(r.code).toBe(1);
    expect(r.out).toContain(
      "error: cannot read the VM's runner (/usr/local/lib/asf/asf-runner) to compare it with vm/asf-runner: the service was not started",
    );
    expect(r.out).not.toContain('STARTED');
    await writeFile(join(fake, 'vm-silent'), '');
    await rm(join(fake, 'vm-runner'));
    const s = await sh('sleep() { :; }; asf_poc_main restart');
    expect(s.code).toBe(1);
    expect(s.out).toContain("error: cannot read the VM's runner");
    expect(s.out).not.toContain('STARTED');
  });

  it('no VM (or a stopped one Lima cannot start): migrations still apply, the runner is left alone', async () => {
    await writeFile(join(fake, 'no-vm'), '');
    const r = await sh('asf_poc_main restart');
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("the VM 'asf' does not exist");
    expect(r.out).toContain('database migrations');
    expect(await calls()).not.toContain('limactl shell');
  });

  it('node-pg-migrate missing: refused before anything is stopped', async () => {
    await rm(join(core, MIGRATE_JS));
    const r = await sh('asf_poc_main restart');
    expect(r.code).toBe(1);
    expect(r.out).toContain(
      'error: node-pg-migrate not found: run pnpm install --frozen-lockfile in core/ (nothing was stopped)',
    );
    expect(r.out).not.toContain('STOPPED');
  });

  it('with the user service installed, the update runs between its stop and its start', async () => {
    await mkdir(join(home, '.config/asf/setup'), { recursive: true, mode: 0o700 });
    await writeFile(join(home, '.config/asf/setup/user-service'), 'installed\n');
    // The old service is a process that exits a second after the stop (launchctl kill does not wait).
    const r = await sh(
      '(sleep 1) & OLD=$!; asf_unit_pid() { echo "$OLD"; }; ' +
        'asf_unit_stop_service() { echo "UNIT stop"; }; asf_unit_start() { echo "UNIT start"; }; ' +
        'asf_pg_migrate_pending() { kill -0 "$OLD" 2>/dev/null && echo "UPDATED UNDER THE OLD SERVICE"; echo "database migrations"; }; ' +
        'asf_poc_main restart',
    );
    expect(r.code, r.out).toBe(0);
    expect(r.out).not.toContain('UPDATED UNDER THE OLD SERVICE');
    const i = (s: string) => r.out.indexOf(s);
    expect(i('UNIT stop')).toBeGreaterThanOrEqual(0);
    expect(i('database migrations')).toBeGreaterThan(i('UNIT stop'));
    expect(i('VM runner updated')).toBeGreaterThan(i('database migrations'));
    expect(i('UNIT start')).toBeGreaterThan(i('VM runner updated'));
  });

  it('a user service that does not stop within 20 s: nothing updated, nothing started', async () => {
    await mkdir(join(home, '.config/asf/setup'), { recursive: true, mode: 0o700 });
    await writeFile(join(home, '.config/asf/setup/user-service'), 'installed\n');
    // The old service never exits; `sleep` is instant here so the 20 s pass at once.
    const r = await sh(
      '(exec sleep 30 </dev/null >/dev/null 2>&1) & OLD=$!; trap \'kill "$OLD" 2>/dev/null\' EXIT; ' +
        'asf_unit_pid() { echo "$OLD"; }; asf_unit_stop_service() { :; }; ' +
        'asf_unit_start() { echo "UNIT start"; }; sleep() { :; }; asf_poc_main restart',
    );
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/error: the service \(pid \d+\) did not stop within 20 s: nothing was updated or started/);
    expect(await calls()).not.toContain('node-pg-migrate');
    expect(r.out).not.toContain('UNIT start');
  });
});

describe.runIf(asOwner)('#33, #36: the other start paths', () => {
  it('run-service (the user service at login) updates the install before it becomes the service', async () => {
    const r = await sh('asf_poc_main run-service');
    expect(r.code, r.out).toBe(0);
    expect(r.out.indexOf('VM runner updated')).toBeGreaterThanOrEqual(0);
    expect(r.out.indexOf('EXEC service')).toBeGreaterThan(r.out.indexOf('VM runner updated'));
    expect(await applied()).toEqual(MIGRATIONS);
  });

  it('up updates a stopped install, and never one whose service is running', async () => {
    const running = await sh('asf_service_running() { return 0; }; asf_poc_main up');
    expect(running.code, running.out).toBe(0);
    expect(await calls()).not.toContain('node-pg-migrate');
    expect(await vmRunner()).toBe(RUNNER_OLD);
    const stopped = await sh('asf_poc_main up');
    expect(stopped.code, stopped.out).toBe(0);
    expect(stopped.out.indexOf('VM runner updated')).toBeGreaterThanOrEqual(0);
    expect(stopped.out.indexOf('STARTED service')).toBeGreaterThan(stopped.out.indexOf('VM runner updated'));
    expect(await applied()).toEqual(MIGRATIONS);
  });

  it('status names the pending migrations, then says the schema is up to date', async () => {
    const before = await sh('asf_poc_main status');
    expect(before.out).toContain(
      'schema    2 (20260102000000000_two … 20260103000000000_three) migrations pending: run scripts/poc.sh restart',
    );
    await writeFile(join(fake, 'applied'), `${MIGRATIONS.slice(0, 2).join('\n')}\n`);
    expect((await sh('asf_poc_main status')).out).toContain(
      'schema    1 (20260103000000000_three) migrations pending: run scripts/poc.sh restart',
    );
    await writeFile(join(fake, 'applied'), `${MIGRATIONS.join('\n')}\n`);
    expect((await sh('asf_poc_main status')).out).toContain('schema    up to date');
  });

  it('a database with no migrations table yet counts every migration as pending', async () => {
    await rm(join(fake, 'applied'));
    const r = await sh('asf_pg_pending');
    expect(r.out.trim().split('\n')).toEqual(MIGRATIONS);
  });

  it('nothing reached open, xdg-open, launchctl or systemctl', async () => {
    await sh('asf_poc_main restart');
    await sh('asf_poc_main status');
    expect(await calls()).not.toMatch(/^(open|xdg-open|launchctl|systemctl) /m);
  });
});

// vm/provision.sh's install_runner, the one way the runner is installed, run without root: its own
// text is cut out of provision.sh and run against a temporary $LIB, with an `install` stub that
// drops -o/-g (and can damage what it writes, to stand for a bad transfer or disk).
describe('#36: provision.sh install_runner checks the installed bytes before the rename', () => {
  const PROVISION = join(CORE, 'vm/provision.sh');
  const INSTALL = `#!/bin/sh
mode=0755
while [ $# -gt 2 ]; do case $1 in -m) mode=$2; shift 2 ;; -o | -g) shift 2 ;; *) shift ;; esac; done
if [ -e "$FAKE/install-alters" ]; then printf '#!/bin/bash\\necho "not the runner that was sent"\\n' > "$2"
elif [ -e "$FAKE/install-breaks" ]; then printf 'if then fi\\n' > "$2"
else cp "$1" "$2"; fi
chmod "$mode" "$2"
`;

  async function installRunner(sha: string | null): Promise<Ran> {
    await mkdir(join(root, 'lib'), { recursive: true });
    await mkdir(join(root, 'src'), { recursive: true });
    await writeFile(join(root, 'src/asf-runner'), RUNNER_NEW);
    await writeFile(join(bin, 'install'), INSTALL, { mode: 0o755 });
    const script = `set -euo pipefail
LIB="$T/lib"; SRC="$T/src"
die() { echo "die: $*"; exit 1; }
eval "$(awk '/^install_runner\\(\\) \\{/,/^\\}/' "$PROVISION")"
install_runner ${sha ?? ''}
echo installed`;
    try {
      const r = await promisify(execFile)('bash', ['-c', script], {
        env: { PATH: `${bin}:${process.env.PATH ?? ''}`, T: root, FAKE: fake, PROVISION },
      });
      return { code: 0, out: `${r.stdout}${r.stderr}` };
    } catch (e) {
      const err = e as { code?: number; stdout?: string; stderr?: string };
      return { code: typeof err.code === 'number' ? err.code : 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
    }
  }
  const sha256 = async (text: string) => (await import('node:crypto')).createHash('sha256').update(text).digest('hex');
  const leftovers = async () => (await import('node:fs/promises')).readdir(join(root, 'lib'));

  it('installs the runner by rename when the installed bytes have the SHA-256 sent, leaving no temp file', async () => {
    const r = await installRunner(await sha256(RUNNER_NEW));
    expect(r.code, r.out).toBe(0);
    expect(await readFile(join(root, 'lib/asf-runner'), 'utf8')).toBe(RUNNER_NEW);
    expect((await stat(join(root, 'lib/asf-runner'))).mode & 0o777).toBe(0o755);
    expect(await leftovers()).toEqual(['asf-runner']);
  });

  it('bytes that differ from the SHA-256 once installed: refused, the old runner kept, the temp file removed', async () => {
    await mkdir(join(root, 'lib'), { recursive: true });
    await writeFile(join(root, 'lib/asf-runner'), RUNNER_OLD);
    await writeFile(join(fake, 'install-alters'), '');
    const r = await installRunner(await sha256(RUNNER_NEW));
    expect(r.code).toBe(1);
    expect(r.out).toContain('die: asf-runner does not match the SHA-256 the host sent');
    expect(await readFile(join(root, 'lib/asf-runner'), 'utf8')).toBe(RUNNER_OLD);
    expect(await leftovers()).toEqual(['asf-runner']);
  });

  it('installed bytes that do not parse: refused before the rename, on the full path too (no SHA-256)', async () => {
    await mkdir(join(root, 'lib'), { recursive: true });
    await writeFile(join(root, 'lib/asf-runner'), RUNNER_OLD);
    await writeFile(join(fake, 'install-breaks'), '');
    const r = await installRunner(null);
    expect(r.code).toBe(1);
    expect(r.out).toContain('die: asf-runner does not parse');
    expect(await readFile(join(root, 'lib/asf-runner'), 'utf8')).toBe(RUNNER_OLD);
    expect(await leftovers()).toEqual(['asf-runner']);
  });
});

// Quickstart round 3: a user service installed before service.yaml had its deploy block restarted a
// service that refuses to start every 30 s. Each start path now names what is missing; the user
// service's own entry waits quietly (a clean exit launchd and systemd do not restart).
describe('no deploy block yet: every start path says so, and the user service waits quietly', () => {
  const NO_DEPLOY = 'has no deploy block, and the service refuses to start without one';
  beforeEach(async () => {
    await writeFile(join(home, '.config/asf/service.yaml'), 'version: 1\n# deploy: comes later\n');
  });

  it('up and restart refuse with the reason, before anything starts', async () => {
    for (const verb of ['up', 'restart']) {
      const r = await sh(`asf_poc_main ${verb}`);
      expect(r.code, verb).toBe(1);
      expect(r.out, verb).toContain(NO_DEPLOY);
      expect(r.out, verb).not.toContain('STARTED');
    }
  });

  it('install-service installs nothing and says what to add first', async () => {
    const r = await sh('asf_poc_main install-service');
    expect(r.code).toBe(1);
    expect(r.out).toContain(`no user service installed: ${home}/.config/asf/service.yaml ${NO_DEPLOY}`);
    expect(await calls()).not.toMatch(/launchctl|systemctl/);
    expect(await exists(join(home, 'Library/LaunchAgents'))).toBe(false);
  });

  it('run-service (the unit at login) prints one line and exits 0, so it is not restarted', async () => {
    const r = await sh('asf_poc_main run-service');
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain(`asf: not starting: ${home}/.config/asf/service.yaml ${NO_DEPLOY}`);
    expect(r.out).not.toContain('EXEC service');
  });

  it('an OFS install (host.yaml beside it) is not judged here: the service starts', async () => {
    await writeFile(join(home, '.config/asf/host.yaml'), 'version: 1\n');
    const r = await sh('asf_poc_main run-service');
    expect(r.code, r.out).toBe(0);
    expect(r.out).not.toContain(NO_DEPLOY);
    expect(r.out).toContain('EXEC service');
  });

  it('reads a top-level deploy key in any common form; a nested one does not count', async () => {
    const forms: [string, boolean][] = [
      ['version: 1\r\ndeploy:\r\n  mode: local\r\n', true],
      ['version: 1\ndeploy: { mode: local }\n', true],
      ['"deploy":\n  mode: local\n', true],
      ["'deploy' :\n  mode: local\n", true],
      ['\uFEFFdeploy:\n  mode: local\n', true],
      ['run:\n  deploy:\n    mode: local\n', false],
    ];
    for (const [text, present] of forms) {
      await writeFile(join(home, '.config/asf/service.yaml'), text);
      const r = await sh('asf_deploy_missing || echo PRESENT');
      expect(r.out.includes('PRESENT'), JSON.stringify(text)).toBe(present);
    }
  });
});
