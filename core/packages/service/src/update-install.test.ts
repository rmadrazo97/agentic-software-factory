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
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const CORE = fileURLToPath(new URL('../../../', import.meta.url));
const POC = join(CORE, 'scripts/poc.sh');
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
const MIGRATE = `#!/bin/sh
printf '%s\\n' "node-pg-migrate $*" >> "$FAKE/calls"
[ -e "$FAKE/migrate-fails" ] && { echo "Error: syntax error at or near \\"oops\\"" >&2; exit 1; }
for f in migrations/*.sql; do
  n=$(basename "$f" .sql)
  grep -qx "$n" "$FAKE/applied" 2>/dev/null || printf '%s\\n' "$n" >> "$FAKE/applied"
done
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
      [ -e "$FAKE/vm-runner" ] || exit 1
      echo "$(sum256 "$FAKE/vm-runner")  $2"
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
  await mkdir(join(core, 'packages/store/node_modules/.bin'), { recursive: true });
  await mkdir(join(core, 'packages/service/dist'), { recursive: true });
  await mkdir(join(core, 'vm'), { recursive: true });
  for (const m of MIGRATIONS) await writeFile(join(core, 'packages/store/migrations', `${m}.sql`), 'SELECT 1;\n');
  await writeFile(join(core, 'packages/store/node_modules/.bin/node-pg-migrate'), MIGRATE, { mode: 0o755 });
  await writeFile(join(core, 'packages/service/dist/main.js'), '');
  await writeFile(join(core, 'vm/asf-runner'), RUNNER_NEW, { mode: 0o755 });
  await writeFile(join(core, 'vm/provision.sh'), '#!/bin/bash\n', { mode: 0o755 });
  // An installed factory: service.yaml, the database at the first migration, the first runner.
  await mkdir(join(home, '.config/asf'), { recursive: true, mode: 0o700 });
  await writeFile(join(home, '.config/asf/service.yaml'), 'version: 1\n');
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
    expect(script.trim()).toMatch(new RegExp(`exec bash "\\$d/provision\\.sh" --src "\\$d" --runner-only ${want}$`));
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
      `error: 2 (20260102000000000_two … 20260103000000000_three) database migrations did not apply (log: ${home}/.local/share/asf/run/migrate.log): the service was not started; fix it, then scripts/poc.sh restart`,
    ]);
    expect(r.out).not.toContain('Error: syntax error');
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

  it('a lock left by a start that died is taken over; a live one is waited for', async () => {
    await mkdir(join(home, '.local/share/asf/run/update.lock'), { recursive: true });
    await writeFile(join(home, '.local/share/asf/run/update.lock/pid'), '999999\n');
    const r = await sh('asf_poc_main restart');
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('STARTED service');
    expect(await exists(join(home, '.local/share/asf/run/update.lock'))).toBe(false);
    // A live holder (this test's own bash, $$ of a background sleeper) is waited for, then released.
    const w = await sh(
      'asf_private_dir "$ASF_RUN_DIR"; mkdir "$ASF_RUN_DIR/update.lock"; (sleep 2; rm -rf "$ASF_RUN_DIR/update.lock") & ' +
        'echo "$!" > "$ASF_RUN_DIR/update.lock/pid"; t0=$(date +%s); asf_update_lock; echo "waited $(( $(date +%s) - t0 ))"',
    );
    expect(w.code, w.out).toBe(0);
    expect(Number(/waited (\d+)/.exec(w.out)?.[1])).toBeGreaterThanOrEqual(1);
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
    const r = await sh('asf_poc_main restart');
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("warning: cannot read the VM's runner (/usr/local/lib/asf/asf-runner)");
    expect(await exists(join(fake, 'provision.script'))).toBe(false);
    expect(r.out).toContain('STARTED service');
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
    await rm(join(core, 'packages/store/node_modules/.bin/node-pg-migrate'));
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
    const r = await sh(
      'asf_unit_active() { :; }; asf_unit_stop_service() { echo "UNIT stop"; }; asf_unit_start() { echo "UNIT start"; }; asf_poc_main restart',
    );
    expect(r.code, r.out).toBe(0);
    const i = (s: string) => r.out.indexOf(s);
    expect(i('UNIT stop')).toBeGreaterThanOrEqual(0);
    expect(i('database migrations')).toBeGreaterThan(i('UNIT stop'));
    expect(i('VM runner updated')).toBeGreaterThan(i('database migrations'));
    expect(i('UNIT start')).toBeGreaterThan(i('VM runner updated'));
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
