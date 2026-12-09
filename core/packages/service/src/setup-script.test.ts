// AU-11: the owner's setup script (core/scripts/poc-setup.sh) and start script (poc.sh), driven
// step by step. Each case sources the script into a fresh bash with a temporary HOME, a stub `gh`
// and `xdg-open` on PATH, and the answers in a file (ASF_SETUP_TTY), then calls one step.
//   #2   a GitHub App value is kept as soon as it is valid; a bad key path is asked again; a
//        rerun asks only for what is missing and never reopens the new-App page.
//   plan rulesets on a private repo on GitHub Free: said plainly, nothing applied.
//   cap  the daily run cap lives in service.yaml alone; local mode's default is generous.
//   #18  named instances: own folders, VM, services and port block; a claimed port is refused
//        with the other instance named; `default` is today's install.
//   #4   the core pack defaults to the factory checkout's own packs/core.
//   P-H1 autopilot on a fresh install: asked (default no), --autopilot or ASF_AUTOPILOT=1, never --yes;
//        it writes `autopilot: true` only and relaxes no review.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { DEFAULT_DAILY_RUN_CAP, LOCAL_DAILY_RUN_CAP, parseServiceConfig } from './config.js';

const CORE = fileURLToPath(new URL('../../../', import.meta.url));
const SETUP = join(CORE, 'scripts/poc-setup.sh');
const POC = join(CORE, 'scripts/poc.sh');
const KEY_TEXT = 'AU11-CANARY-KEY-BODY';

const GH_STUB = `#!/bin/sh
printf '%s\\n' "$*" >> "$HOME/gh.log"
case "$*" in
  *plan.name*) printf '%s\\n' "\${GH_PLAN:-}" ;;
  *.login*) echo owner ;;
  *.id*) echo 42 ;;
  *) exit 1 ;;
esac
`;
const OPEN_STUB = '#!/bin/sh\nprintf \'%s\\n\' "$1" >> "$HOME/opened"\n';

let root: string;
let home: string;
let bin: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'asf-au11-setup-'));
  home = join(root, 'home');
  bin = join(root, 'bin');
  await mkdir(home, { recursive: true });
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, 'gh'), GH_STUB, { mode: 0o755 });
  await writeFile(join(bin, 'xdg-open'), OPEN_STUB, { mode: 0o755 });
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

interface Ran {
  code: number;
  /** stdout then stderr. */
  out: string;
  stdout: string;
}

/** Sources `file` (setup or poc.sh) and runs `body`; `answers` are what the owner types. */
async function sh(
  body: string,
  o: { answers?: string; env?: Record<string, string>; file?: string } = {},
): Promise<Ran> {
  const env: Record<string, string> = {
    HOME: home,
    PATH: `${bin}:${process.env.PATH ?? ''}`,
    TMPDIR: root,
    LANG: 'C.UTF-8',
    ...o.env,
  };
  if (o.answers !== undefined) {
    const f = join(root, `answers-${Math.random().toString(36).slice(2)}`);
    await writeFile(f, o.answers);
    env.ASF_SETUP_TTY = f;
  } else {
    env.ASF_NONINTERACTIVE = '1';
  }
  const script = `. ${JSON.stringify(o.file ?? SETUP)}\n${body}`;
  try {
    const r = await promisify(execFile)('bash', ['-c', script], { env, timeout: 30_000 });
    return { code: 0, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
  } catch (e) {
    const err = e as { code?: number; stdout?: string; stderr?: string };
    return {
      code: typeof err.code === 'number' ? err.code : 1,
      out: `${err.stdout ?? ''}${err.stderr ?? ''}`,
      stdout: err.stdout ?? '',
    };
  }
}

const state = (name: string, inst = '') =>
  readFile(join(home, '.config/asf', inst ? `instances/${inst}/` : '', 'setup', name), 'utf8').then(
    (t) => t.trim(),
    () => null,
  );
const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

async function pem(name = 'my key.pem'): Promise<string> {
  const p = join(home, name);
  await writeFile(p, `-----BEGIN PRIVATE KEY-----\n${KEY_TEXT}\n-----END PRIVATE KEY-----\n`);
  return p;
}

describe('AU-11 #2: setup keeps each GitHub App value as soon as it is valid', () => {
  it('a wrong key path is asked again in the same run; a dragged path with quotes and a blank works', async () => {
    const key = await pem();
    const r = await sh('asf_private_dir "$ASF_STATE_DIR"; step_github; summary', {
      answers: `12345\nIv1.factory\n/nope/key.pem\n'${key}' \nIv1.identity\n`,
    });
    expect(r.code).toBe(0);
    expect(r.out).toContain('no file at /nope/key.pem');
    expect(r.out).toContain('App key copied to');
    expect(r.out).not.toContain('error:');
    // No secret printed.
    expect(r.out).not.toContain(KEY_TEXT);
    expect(await state('app-id')).toBe('12345');
    expect(await state('client-id')).toBe('Iv1.factory');
    expect(await state('identity-client-id')).toBe('Iv1.identity');
    const copy = join(home, '.config/asf/github-app.pem');
    expect((await stat(copy)).mode & 0o777).toBe(0o600);
    expect(await readFile(copy, 'utf8')).toContain(KEY_TEXT);
    // The new-App page opened once, and the sign-in App's once.
    expect((await readFile(join(home, 'opened'), 'utf8')).trim().split('\n')).toHaveLength(2);
  });

  it('a file that is not a PEM key is refused without printing it, then asked again', async () => {
    const key = await pem();
    await writeFile(join(home, 'notes.txt'), 'NOT-A-KEY-CANARY\n');
    const r = await sh('asf_private_dir "$ASF_STATE_DIR"; step_github', {
      answers: `12345\nIv1.factory\n~/notes.txt\n~/my\\ key.pem\nIv1.identity\n`,
    });
    expect(r.code).toBe(0);
    expect(r.out).toContain('is not a PEM private key');
    expect(r.out).not.toContain('NOT-A-KEY-CANARY');
    expect(await state('app-key-path')).toBe(join(home, '.config/asf/github-app.pem'));
    expect(key).toContain(home);
  });

  it('after an exit, the rerun asks only for what is missing and does not reopen the new-App page', async () => {
    // Run 1: the App ID is typed, then input ends: setup stops at the Client ID.
    const first = await sh('asf_private_dir "$ASF_STATE_DIR"; step_github', { answers: '12345\n' });
    expect(first.code).not.toBe(0);
    expect(await state('app-id')).toBe('12345');
    expect(await state('app-page-opened')).not.toBeNull();
    const opened = (await readFile(join(home, 'opened'), 'utf8')).trim().split('\n');
    expect(opened).toHaveLength(1);

    // Run 2: only the Client ID and the key are typed (an App ID question would eat the Client ID).
    const key = await pem();
    const second = await sh('step_github', { answers: `Iv1.factory\n${key}\nIv1.identity\n` });
    expect(second.code).toBe(0);
    expect(second.out).toContain('Using App 12345');
    expect(second.out).toContain('--redo github');
    expect(second.out).not.toContain("Create the factory's GitHub App");
    expect(await state('app-id')).toBe('12345');
    expect(await state('client-id')).toBe('Iv1.factory');
    // The factory App's page was not opened again (the second line is the sign-in App's page).
    const after = (await readFile(join(home, 'opened'), 'utf8')).trim().split('\n');
    expect(after).toHaveLength(2);
    expect(after[1]).not.toBe(opened[0]);

    // Run 3: everything is held: nothing is asked.
    const third = await sh('step_github', { answers: '' });
    expect(third.code).toBe(0);
    expect(third.out).toContain('ok: App 12345 (client ID Iv1.factory)');
  });

  it('three bad key paths keep the App ID and Client ID and leave a to-do (setup does not exit)', async () => {
    const r = await sh('asf_private_dir "$ASF_STATE_DIR"; step_github; summary', {
      answers: '12345\nIv1.factory\n/a.pem\n/b.pem\n/c.pem\nIv1.identity\n',
    });
    expect(r.code).toBe(0);
    expect(r.out).toContain('copy in the App');
    expect(await state('app-id')).toBe('12345');
    expect(await state('client-id')).toBe('Iv1.factory');
    expect(await state('app-key-path')).toBeNull();
  });

  it('a malformed App ID is asked again, not fatal', async () => {
    const key = await pem();
    const r = await sh('asf_private_dir "$ASF_STATE_DIR"; step_github', {
      answers: `my-app\n12345\nIv1.factory\n${key}\nIv1.identity\n`,
    });
    expect(r.code).toBe(0);
    expect(r.out).toContain('my-app is not an App ID');
    expect(await state('app-id')).toBe('12345');
  });

  it('the identity App: its page is never reopened once opened; the factory client ID is refused', async () => {
    const key = await pem();
    // The factory App's client ID typed for the sign-in App three times: a to-do, no exit.
    const r = await sh('asf_private_dir "$ASF_STATE_DIR"; step_github; summary', {
      answers: `12345\nIv1.factory\n${key}\nIv1.factory\nIv1.factory\nIv1.factory\n`,
    });
    expect(r.code).toBe(0);
    expect(r.out).toContain("that is the factory App's client ID");
    expect(await state('identity-client-id')).toBeNull();
    expect(await state('identity-page-opened')).not.toBeNull();
    const r2 = await sh('step_github', { answers: 'Iv1.identity\n' });
    expect(r2.code).toBe(0);
    expect(r2.out).toContain('The sign-in App page was opened on');
    expect(await state('identity-client-id')).toBe('Iv1.identity');
    expect((await readFile(join(home, 'opened'), 'utf8')).trim().split('\n')).toHaveLength(2);
  });

  it('a bad ASF_GITHUB_APP_KEY from the environment still stops setup (scripted runs fail loudly)', async () => {
    const r = await sh('asf_private_dir "$ASF_STATE_DIR"; step_github', {
      env: {
        ASF_GITHUB_APP_ID: '12345',
        ASF_GITHUB_CLIENT_ID: 'Iv1.factory',
        ASF_GITHUB_APP_KEY: '/missing.pem',
      },
    });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('ASF_GITHUB_APP_KEY: no PEM private key at /missing.pem');
  });
});

describe('AU-11: rulesets and the GitHub plan', () => {
  const body = (priv: string, slug = 'owner/app') =>
    `asf_private_dir "$ASF_STATE_DIR"; asf_state_set owner-login Owner; repo_private=${priv}; slug=${slug}; init_path=https://github.com/${slug}; if rulesets_plan_ok; then echo PLAN-OK; else echo PLAN-NO; fi; summary`;

  it("an organisation's private repo does not depend on your personal plan (gh is not asked)", async () => {
    const r = await sh(body('true', 'acme/app'), { env: { GH_PLAN: 'free' } });
    expect(r.out).toContain('PLAN-OK');
    expect(await exists(join(home, 'gh.log'))).toBe(false);
  });

  it('a private repo on GitHub Free: said plainly before anything is applied; a to-do, not a failure', async () => {
    const r = await sh(body('true'), { env: { GH_PLAN: 'free' } });
    expect(r.code).toBe(0);
    expect(r.out).toContain('PLAN-NO');
    expect(r.out).toContain('rulesets on a private repository need GitHub Pro (or make the repository public)');
    expect(r.out).toContain('upgrade to GitHub Pro or make owner/app public');
    // Only the plan was read: no ruleset call was made.
    expect(await readFile(join(home, 'gh.log'), 'utf8')).not.toContain('rulesets');
  });

  it('a private repo on Pro, or a plan GitHub does not show, goes on as before', async () => {
    expect((await sh(body('true'), { env: { GH_PLAN: 'pro' } })).out).toContain('PLAN-OK');
    expect((await sh(body('true'), { env: { GH_PLAN: '' } })).out).toContain('PLAN-OK');
  });

  it('a public repo needs no plan check (gh is not asked)', async () => {
    const r = await sh(body('false'), { env: { GH_PLAN: 'free' } });
    expect(r.out).toContain('PLAN-OK');
    expect(await exists(join(home, 'gh.log'))).toBe(false);
  });
});

describe('AU-11: the daily run cap has one source of truth (service.yaml)', () => {
  const yamlPath = () => join(home, '.config/asf/service.yaml');
  const capOf = async (env: Record<string, string> = {}) => (await sh('daily_run_cap_value', { env })).out.trim();

  async function writeYaml(line: string | null): Promise<void> {
    await mkdir(join(home, '.config/asf/setup'), { recursive: true, mode: 0o700 });
    await writeFile(yamlPath(), `controlRepo: "owner/app"\n${line === null ? '' : `${line}\n`}`, { mode: 0o600 });
  }

  it('nothing chosen: no line, so the service default applies (1000 in local mode, 10 in the cloud)', async () => {
    expect(await capOf()).toBe('');
    expect(LOCAL_DAILY_RUN_CAP).toBe(1000);
    expect(DEFAULT_DAILY_RUN_CAP).toBe(10);
  });

  it('a line the owner set in service.yaml is kept on every rerun', async () => {
    await writeYaml(
      'dailyRunCap: 250 # yours: setup keeps this line; delete it for the default (1000 local, 10 cloud)',
    );
    expect(await capOf()).toBe('250');
    await writeYaml('dailyRunCap: 10 # yours: setup keeps this line');
    expect(await capOf()).toBe('10');
    // Edited by hand without the marker: still the owner's.
    await writeYaml('dailyRunCap: 400');
    expect(await capOf()).toBe('400');
  });

  it("an older setup's own default (`dailyRunCap: 10`, no state file) is dropped, so local mode gets 1000", async () => {
    await writeYaml('dailyRunCap: 10');
    expect(await capOf()).toBe('');
  });

  it("an older setup's state file is moved into service.yaml once, then deleted", async () => {
    await writeYaml('dailyRunCap: 30');
    await writeFile(join(home, '.config/asf/setup/daily-run-cap'), '30\n', { mode: 0o600 });
    expect(await capOf()).toBe('30');
    await writeYaml(null);
    expect(await capOf()).toBe('30');
  });

  it('ASF_DAILY_RUN_CAP wins and is validated (0 to 1000)', async () => {
    await writeYaml('dailyRunCap: 250 # yours');
    expect(await capOf({ ASF_DAILY_RUN_CAP: '50' })).toBe('50');
    const bad = await sh('true', { env: { ASF_DAILY_RUN_CAP: '5000' } });
    expect(bad.code).not.toBe(0);
    expect(bad.out).toContain('ASF_DAILY_RUN_CAP must be a whole number from 0 to 1000');
  });

  it('the rendered service.yaml carries the cap only when chosen; the service reads either', async () => {
    const seed = [
      'controlRepo=owner/app',
      'owner-login=owner',
      'owner-id=42',
      'app-id=12345',
      'client-id=Iv1.factory',
      `app-key-path=${home}/.config/asf/github-app.pem`,
      'identity-client-id=Iv1.identity',
      'claude-version=2.1.3',
      'extra-usage-off=2026-12-01',
    ]
      .map((kv) => `asf_state_set ${kv.replace('=', ' ')}`)
      .join('; ')
      .replace('controlRepo', 'control-repo');
    const none = await sh(`asf_private_dir "$ASF_STATE_DIR"; ${seed}; render_service_yaml`);
    expect(none.code).toBe(0);
    expect(none.out).not.toContain('dailyRunCap');
    const doc = parse(none.out) as Record<string, unknown>;
    expect(parseServiceConfig(doc).dailyRunCap).toBe(DEFAULT_DAILY_RUN_CAP);
    expect(parseServiceConfig({ ...doc, deploy: { mode: 'local' } }).dailyRunCap).toBe(LOCAL_DAILY_RUN_CAP);

    const set = await sh(`asf_private_dir "$ASF_STATE_DIR"; ${seed}; render_service_yaml`, {
      env: { ASF_DAILY_RUN_CAP: '75' },
    });
    const withCap = parse(set.out) as Record<string, unknown>;
    expect(set.out).toMatch(/^dailyRunCap: 75 # yours/m);
    expect(parseServiceConfig({ ...withCap, deploy: { mode: 'local' } }).dailyRunCap).toBe(75);
    // A named instance's own folders are written; the default instance's file is as before.
    expect(none.out).not.toContain('mirrorRoot');
    const named = await sh(`asf_private_dir "$ASF_STATE_DIR"; ${seed}; render_service_yaml`, {
      env: { ASF_INSTANCE: 'acme' },
    });
    const n = parseServiceConfig(parse(named.out));
    expect(n.mirrorRoot).toBe(join(home, '.local/share/asf/instances/acme/mirrors'));
    expect(n.packCacheDir).toBe(join(home, '.local/share/asf/instances/acme/packs'));
    expect(n.apiTokenPath).toBe(join(home, '.config/asf/instances/acme/api-token'));
    expect(n.slackTeamApiTokenPath).toBe(join(home, '.config/asf/instances/acme/api-token-slack-team'));
  });
});

describe('AU-11 #18: named instances', () => {
  const vars =
    'printf "%s|" "$ASF_INSTANCE" "$ASF_CONFIG_DIR" "$ASF_DATA_DIR" "$ASF_VM_NAME" "$ASF_VM_ALIAS" "$ASF_UNIT_SERVICE" "$ASF_LAUNCHD_SERVICE" "$ASF_PG_PORT" "$(asf_api_port)" "$(asf_mcp_port)"';

  it("`default` is today's install: same folders, VM, services and ports", async () => {
    const r = await sh(vars, { file: POC });
    expect(r.out.split('|')).toEqual([
      'default',
      `${home}/.config/asf`,
      `${home}/.local/share/asf`,
      'asf',
      'asf-vm',
      'asf-service',
      'dev.asf.service',
      '7463',
      '7461',
      '7462',
      '',
    ]);
  });

  it('a named instance has its own folders, VM, services and, once setup picks it, a port block', async () => {
    const r = await sh(`asf_private_dir "$ASF_STATE_DIR"; step_ports >/dev/null; ${vars}`, {
      env: { ASF_INSTANCE: 'acme' },
    });
    expect(r.code).toBe(0);
    expect(r.out.split('|')).toEqual([
      'acme',
      `${home}/.config/asf/instances/acme`,
      `${home}/.local/share/asf/instances/acme`,
      'asf-acme',
      'asf-acme-vm',
      'asf-acme-service',
      'dev.asf.acme.service',
      '7474',
      '7471',
      '7472',
      '',
    ]);
    expect(await state('port-base', 'acme')).toBe('7471');
  });

  it('a second named instance takes the next free block; --instance works like ASF_INSTANCE', async () => {
    await sh('asf_private_dir "$ASF_STATE_DIR"; step_ports', { env: { ASF_INSTANCE: 'acme' } });
    const setup = await sh('asf_private_dir "$ASF_STATE_DIR"; step_ports');
    expect(setup.out).toContain('instance default: API 7461, MCP 7462, Postgres socket 7463');
    const r = await sh('ASF_INSTANCE=beta; asf_instance_paths; asf_private_dir "$ASF_STATE_DIR"; step_ports');
    expect(r.out).toContain('instance beta: API 7481, MCP 7482, Postgres socket 7484');
  });

  it("setup refuses a port another instance's service.yaml claims, naming that instance", async () => {
    await mkdir(join(home, '.config/asf/setup'), { recursive: true });
    await writeFile(
      join(home, '.config/asf/service.yaml'),
      'ports:\n  api: 7461\n  mcp: 7462\npostgres:\n  url: "postgresql://asf_svc@localhost:7463/asf?host=/x"\n',
    );
    const r = await sh('asf_private_dir "$ASF_STATE_DIR"; step_ports', {
      env: { ASF_INSTANCE: 'acme', ASF_API_PORT: '7462' },
    });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("port 7462 (api) is instance 'default''s");
  });

  it("`up` refuses this instance's port when another instance claims it, naming it (not a bare listen error)", async () => {
    await mkdir(join(home, '.config/asf/instances/acme/setup'), { recursive: true, mode: 0o700 });
    await writeFile(join(home, '.config/asf/instances/acme/setup/port-base'), '7471\n');
    // A hand-edited default that moved onto acme's block.
    await mkdir(join(home, '.config/asf/setup'), { recursive: true });
    await writeFile(join(home, '.config/asf/setup/api-port'), '7471\n');
    await writeFile(join(home, '.config/asf/service.yaml'), 'ports:\n  api: 7471\n  mcp: 7462\n', { mode: 0o600 });
    const r = await sh('asf_check_ports', { file: POC });
    expect(r.code).not.toBe(0);
    expect(r.out).toMatch(/port 7471 \(api\) is also instance 'acme''s/);
  });

  it("`up` claims the accept page's port too: a named instance on the page's default port is refused, naming the fix", async () => {
    await mkdir(join(home, '.config/asf/setup'), { recursive: true, mode: 0o700 });
    const acme = join(home, '.config/asf/instances/acme');
    await mkdir(join(acme, 'setup'), { recursive: true, mode: 0o700 });
    await writeFile(join(acme, 'setup/port-base'), '7471\n');
    const yaml = (accept: string) =>
      `ports:\n  api: 7471\n  mcp: 7472\n# deploy.accept.listen.port: 7463 (a comment is not a port)\ndeploy:\n  mode: local\n${accept}`;
    // No accept page: nothing more is claimed, and up goes on as before.
    await writeFile(join(acme, 'service.yaml'), yaml(''), { mode: 0o600 });
    expect((await sh('asf_check_ports', { env: { ASF_INSTANCE: 'acme' }, file: POC })).code).toBe(0);
    // The page on, with no port: it would bind 7463, the default instance's.
    await writeFile(join(acme, 'service.yaml'), yaml('  accept:\n    url: "http://127.0.0.1:7473"\n'), {
      mode: 0o600,
    });
    const r = await sh('asf_check_ports', { env: { ASF_INSTANCE: 'acme' }, file: POC });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("port 7463 (accept) is also instance 'default''s");
    expect(r.out).toContain("set deploy.accept.listen.port: 7473 (this instance's block)");
    // acme claims only a port it wrote: its mistake never blocks the default's own page on 7463.
    const own = await sh('asf_instance_claims acme', { file: POC });
    expect(own.out).not.toMatch(/ accept$/m);
    await writeFile(
      join(home, '.config/asf/service.yaml'),
      'ports:\n  api: 7461\n  mcp: 7462\ndeploy:\n  accept: {}\n',
      {
        mode: 0o600,
      },
    );
    expect((await sh('asf_check_ports', { file: POC })).code).toBe(0);
    // Its own block's port: accepted, and another instance now sees 7473 as acme's.
    await writeFile(
      join(acme, 'service.yaml'),
      yaml('  accept:\n    url: "http://127.0.0.1:7473"\n    listen:\n      host: 127.0.0.1\n      port: 7473\n'),
      { mode: 0o600 },
    );
    expect((await sh('asf_check_ports', { env: { ASF_INSTANCE: 'acme' }, file: POC })).code).toBe(0);
    expect((await sh('asf_port_claimed_by_other 7473', { file: POC })).out.trim()).toBe('acme accept');
    // The default instance's own page on 7463 is still no clash with itself.
    expect((await sh('asf_check_ports', { file: POC })).code).toBe(0);
  });

  it("a named instance's service.yaml names only its own folders and VM", async () => {
    const seed = [
      'control-repo owner/app',
      'owner-login owner',
      'owner-id 42',
      'app-id 12345',
      'client-id Iv1.factory',
      `app-key-path ${home}/.config/asf/instances/acme/github-app.pem`,
      'identity-client-id Iv1.identity',
      'claude-version 2.1.3',
      'extra-usage-off 2026-12-01',
    ]
      .map((kv) => `asf_state_set ${kv}`)
      .join('; ');
    const r = await sh(`asf_private_dir "$ASF_STATE_DIR"; step_ports >/dev/null; ${seed}; render_service_yaml`, {
      env: { ASF_INSTANCE: 'acme' },
    });
    expect(r.code).toBe(0);
    const paths = r.stdout.match(/\/\.(?:config|local\/share|cache)\/asf[^"\s]*/g) ?? [];
    expect(paths.length).toBeGreaterThan(5);
    for (const p of paths) expect(p, p).toMatch(/^\/\.(?:config|local\/share)\/asf\/instances\/acme(?:\/|$)/);
    const doc = parse(r.stdout) as {
      vm: { sshTarget: string };
      ports: { api: number; mcp: number };
      postgres: { url: string };
    };
    expect(doc.vm.sshTarget).toBe('asf-ctl@asf-acme-vm');
    expect(doc.ports).toEqual({ api: 7471, mcp: 7472 });
    expect(doc.postgres.url).toContain('localhost:7474/');
    // As a user: under ~/.local/share/asf/instances/acme; as root (CI containers): /var/lib/asf/instances/acme.
    expect(doc.postgres.url).toMatch(/\/asf\/instances\/acme\/pg\/run$/);
  });

  it('an empty --instance is refused, not taken for the default instance', async () => {
    const r = await sh('asf_poc_main --instance "" status', { file: POC });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('--instance needs a name');
  });

  it('a port in use by another program is refused at up, and a free block skips it', async () => {
    const net = await import('node:net');
    const server = net.createServer();
    // Already in use by something else on this machine is as good: the port is taken either way.
    const bound = await new Promise<boolean>((res, rej) => {
      server.once('error', (e: NodeJS.ErrnoException) => (e.code === 'EADDRINUSE' ? res(false) : rej(e)));
      server.listen({ host: '127.0.0.1', port: 7471 }, () => res(true));
    });
    try {
      const r = await sh('asf_check_ports_free', { env: { ASF_INSTANCE: 'acme', ASF_API_PORT: '7471' }, file: POC });
      // poc.sh alone does not read ASF_API_PORT: the state does; write it the way setup does.
      expect(r.code).toBe(0);
      await mkdir(join(home, '.config/asf/instances/acme/setup'), { recursive: true, mode: 0o700 });
      await writeFile(join(home, '.config/asf/instances/acme/setup/port-base'), '7471\n');
      const up = await sh('asf_check_ports_free', { env: { ASF_INSTANCE: 'acme' }, file: POC });
      expect(up.code).not.toBe(0);
      expect(up.out).toContain("port 7471 (api) of instance 'acme' is in use by another program");
      await rm(join(home, '.config/asf/instances/acme'), { recursive: true });
      const picked = await sh('asf_private_dir "$ASF_STATE_DIR"; step_ports', { env: { ASF_INSTANCE: 'acme' } });
      expect(picked.out).toContain('instance acme: API 7481');
    } finally {
      if (bound) await new Promise((res) => server.close(res));
    }
  });

  it('an instance name is checked (a path or an upper-case name is refused)', async () => {
    for (const bad of ['../x', 'Acme', 'a b', 'x'.repeat(17), '-a']) {
      const r = await sh('true', { env: { ASF_INSTANCE: bad }, file: POC });
      expect(r.code, bad).toBe(2);
      expect(r.out).toContain('the instance name must be');
    }
  });

  it("a named instance's user services carry --instance; default's are unchanged", async () => {
    const plist = await sh('asf_launchd_plist dev.asf.service run-service /x.log', { file: POC });
    expect(plist.out).not.toContain('--instance');
    expect(plist.out).toContain('<string>run-service</string>');
    const named = await sh(
      'asf_launchd_plist dev.asf.acme.service run-service /x.log; asf_systemd_unit d run-service ""',
      {
        file: POC,
        env: { ASF_INSTANCE: 'acme' },
      },
    );
    expect(named.out).toContain(
      '<string>--instance</string>\n    <string>acme</string>\n    <string>run-service</string>',
    );
    expect(named.out).toMatch(/ExecStart=\/bin\/bash ".*poc\.sh" --instance acme run-service/);
  });

  it('`poc.sh --instance acme status` and `instances` name each instance and its ports', async () => {
    await mkdir(join(home, '.config/asf/setup'), { recursive: true, mode: 0o700 });
    await mkdir(join(home, '.config/asf/instances/acme/setup'), { recursive: true, mode: 0o700 });
    await writeFile(join(home, '.config/asf/instances/acme/setup/port-base'), '7471\n');
    const st = await sh('asf_poc_main --instance acme status', { file: POC });
    expect(st.out).toContain('instance  acme (api 7471, mcp 7472, postgres socket 7474)');
    const list = await sh('asf_poc_main instances', { file: POC });
    expect(list.out).toMatch(/^default +api 7461 +mcp 7462 +postgres 7463 +vm asf +service stopped$/m);
    expect(list.out).toMatch(/^acme +api 7471 +mcp 7472 +postgres 7474 +vm asf-acme +service stopped$/m);
  });

  // Autonomy review fixes (C-L3): the conflict fix needs git >= 2.38 (merge-tree --write-tree).
  it('poc.sh status names the host git, and says when it is too old for the conflict fix', async () => {
    const ok = await sh('for v in 2.38.0 2.43.1 3.0; do asf_git_merge_tree_ok "$v" && echo "ok $v"; done', {
      file: POC,
    });
    expect(ok.out.trim().split('\n')).toEqual(['ok 2.38.0', 'ok 2.43.1', 'ok 3.0']);
    const old = await sh('for v in 2.37.9 1.99 junk; do asf_git_merge_tree_ok "$v" || echo "old [$v]"; done', {
      file: POC,
    });
    expect(old.out.trim().split('\n')).toEqual(['old [2.37.9]', 'old [1.99]', 'old [junk]']);
    await writeFile(join(bin, 'git'), '#!/bin/sh\necho "git version 2.34.1"\n', { mode: 0o755 });
    try {
      const st = await sh('asf_poc_main status', { file: POC });
      expect(st.out).toContain('git       2.34.1: the conflict fix needs git >= 2.38 (merge-tree --write-tree)');
    } finally {
      await rm(join(bin, 'git'), { force: true });
    }
    const now = await sh('asf_poc_main status', { file: POC });
    expect(now.out).toMatch(/^git {7}\d+\.\d+/m);
  });

  it('setup links factory-<name> for a named instance and leaves `factory` alone', async () => {
    await mkdir(join(home, '.local/bin'), { recursive: true });
    await writeFile(join(home, '.local/bin/factory'), '#!/bin/sh\n# the first install\n', { mode: 0o755 });
    const r = await sh('link_factory_cmd', { env: { ASF_INSTANCE: 'acme' } });
    expect(r.code).toBe(0);
    expect(await readFile(join(home, '.local/bin/factory'), 'utf8')).toContain('the first install');
    const w = await readFile(join(home, '.local/bin/factory-acme'), 'utf8');
    expect(w).toContain('ASF_INSTANCE=acme exec node');
    expect((await stat(join(home, '.local/bin/factory-acme'))).mode & 0o111).not.toBe(0);
    // `default` still writes (and owns) `factory`, exactly as before.
    const d = await sh('link_factory_cmd');
    expect(d.out).toContain('factory →');
    expect(await readFile(join(home, '.local/bin/factory'), 'utf8')).toMatch(
      /^#!\/bin\/sh\n# Written by core\/scripts\/poc-setup\.sh\.\nexec node /,
    );
  });
});

describe('AU-11 #4: the core pack defaults to the factory checkout', () => {
  const GIT = (cwd: string, ...args: string[]) =>
    promisify(execFile)('git', ['-C', cwd, ...args], {
      env: {
        PATH: process.env.PATH,
        HOME: home,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_AUTHOR_NAME: 'T',
        GIT_AUTHOR_EMAIL: 't@example.invalid',
        GIT_COMMITTER_NAME: 'T',
        GIT_COMMITTER_EMAIL: 't@example.invalid',
      },
    });

  async function fakeFactory(): Promise<{ dir: string; head: string }> {
    const dir = join(root, 'factory');
    await mkdir(join(dir, 'core'), { recursive: true });
    await mkdir(join(dir, 'packs/core'), { recursive: true });
    await writeFile(join(dir, 'packs/core/pack.yaml'), 'kind: Pack\n');
    await GIT(dir, 'init', '-q', '-b', 'main');
    await GIT(dir, 'remote', 'add', 'origin', 'git@github.com:someone/agentic-software-factory.git');
    await GIT(dir, 'add', '.');
    await GIT(dir, 'commit', '-qm', 'one');
    const head = (await GIT(dir, 'rev-parse', 'HEAD')).stdout.trim();
    // origin has this commit.
    await GIT(dir, 'update-ref', 'refs/remotes/origin/main', head);
    return { dir, head };
  }

  it('pins packs/core of the checkout’s GitHub origin at the commit it runs', async () => {
    const f = await fakeFactory();
    const r = await sh(`ASF_CORE_DIR=${JSON.stringify(join(f.dir, 'core'))}; slug=owner/app; pick_pack`);
    expect(r.code).toBe(0);
    expect(r.stdout.trim()).toBe(`https://github.com/someone/agentic-software-factory ${f.head} packs/core`);
    expect(r.out).toContain('the factory you run (no pack repo of yours)');
  });

  it('prefers a vX.Y.Z tag on HEAD; a local-only commit falls back to the newest commit origin has', async () => {
    const f = await fakeFactory();
    await GIT(f.dir, 'tag', 'v0.9.0');
    const tagged = await sh(`ASF_CORE_DIR=${JSON.stringify(join(f.dir, 'core'))}; pick_pack`);
    expect(tagged.stdout.trim()).toBe('https://github.com/someone/agentic-software-factory v0.9.0 packs/core');
    await GIT(f.dir, 'tag', '-d', 'v0.9.0');
    await writeFile(join(f.dir, 'local.txt'), 'x\n');
    await GIT(f.dir, 'add', '.');
    await GIT(f.dir, 'commit', '-qm', 'local');
    const local = await sh(`ASF_CORE_DIR=${JSON.stringify(join(f.dir, 'core'))}; pick_pack`);
    expect(local.out).toContain('is not on GitHub yet');
    expect(local.stdout.trim()).toBe(`https://github.com/someone/agentic-software-factory ${f.head} packs/core`);
  });

  it('--pack-url/--pack-ref keep the old shape (the repo root); a checkout with no origin keeps the old default', async () => {
    const own = await sh('pick_pack', {
      env: { ASF_PACK_URL: 'https://github.com/owner/asf-pack-core', ASF_PACK_REF: 'v0.5.0' },
    });
    expect(own.stdout.trim()).toBe('https://github.com/owner/asf-pack-core v0.5.0 -');
    const bare = join(root, 'bare');
    await mkdir(join(bare, 'core'), { recursive: true });
    const none = await sh(`ASF_CORE_DIR=${JSON.stringify(join(bare, 'core'))}; slug=owner/app; pick_pack`);
    expect(none.stdout.trim()).toBe('https://github.com/owner/asf-pack-core v0.5.0 -');
  });

  it('factory.yaml carries the path only for a folder pin', async () => {
    const withPath = await sh('factory_yaml app owner 2.1.3 2 https://github.com/x/f v1.0.0 packs/core');
    expect(withPath.out).toContain('packs: { core: { git: "https://github.com/x/f", ref: v1.0.0, path: packs/core } }');
    const root0 = await sh('factory_yaml app owner 2.1.3 2 https://github.com/x/p v1.0.0');
    expect(root0.out).toContain('packs: { core: { git: "https://github.com/x/p", ref: v1.0.0 } }');
  });

  it('refuses a pack folder with .. (or a hidden segment)', async () => {
    for (const bad of ['../x', 'packs/../core', '.git', 'packs/.hidden']) {
      const r = await sh('true', { env: { ASF_PACK_PATH: bad } });
      expect(r.code, bad).not.toBe(0);
      expect(r.out).toContain('--pack-path (or ASF_PACK_PATH) must be a folder');
    }
  });
});

describe('P-H1: autopilot on a fresh install', () => {
  it('policy_yaml writes autopilot: true only when asked, and never reviews: optional', async () => {
    const off = await sh('policy_yaml app https://github.com/x/f');
    expect(off.out).not.toContain('autopilot');
    const on = await sh('policy_yaml app https://github.com/x/f 1');
    const doc = parse(on.stdout) as { spec: Record<string, unknown> };
    expect(doc.spec.autopilot).toBe(true);
    expect(doc.spec.apps).toEqual({ app: { triggers: ['request'] } });
    expect(doc.spec.mergeTiers).toEqual({ approveMerge: { maxLines: 200, require: ['factory/verify'] } });
    expect(on.out).not.toContain('reviews');
  });

  it('asked with a terminal (default no); --autopilot and ASF_AUTOPILOT=1 say yes; --yes or no terminal says no', async () => {
    expect((await sh('pick_autopilot')).stdout.trim()).toBe('0');
    expect((await sh('assume_yes=1; pick_autopilot')).stdout.trim()).toBe('0');
    expect((await sh('pick_autopilot', { answers: '\n' })).stdout.trim()).toBe('0');
    expect((await sh('assume_yes=1; pick_autopilot', { answers: '\n' })).stdout.trim()).toBe('0');
    const yes = await sh('pick_autopilot', { answers: 'y\n' });
    expect(yes.stdout.trim()).toBe('1');
    expect(yes.out).toContain('No review is relaxed here');
    expect((await sh('pick_autopilot', { env: { ASF_AUTOPILOT: '1' } })).stdout.trim()).toBe('1');
    const bad = await sh('true', { env: { ASF_AUTOPILOT: 'yes' } });
    expect(bad.code).not.toBe(0);
    expect(bad.out).toContain('ASF_AUTOPILOT must be 1 (on) or 0 (off)');
  });
});
