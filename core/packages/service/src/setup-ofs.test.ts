// plan-ofs WP8b: setup and poc.sh on OFS. Each case sources core/scripts/poc-setup.sh (or poc.sh)
// into a fresh bash with a temporary HOME, a stub `gh` and no-op `open`/`xdg-open` on PATH, and
// runs one step; nothing real is reached. GitHub is two bare repos on disk that git reaches through
// `insteadOf` (the control repo, and a pack repo holding this checkout's packs/core at its own version).
//   legacy  a legacy install (service.yaml alone) gets the same service.yaml, output, state and port
//           claims from this setup as from origin/main's, and no host.yaml.
//   host    an OFS install gets host.yaml: setup's keys split as migrate splits them, the owner's
//           keys and bindings kept, accepted by the service's loader, no key that moved to code.
//   init    --init-repo writes an OFS tree with `factory init` (answers into the asf-init pull
//           request, not setup's state); --no-github writes no .factory/.
//   poc.sh  an OFS install's host.yaml ports are claimed; `status` names both files.
import { execFile, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { HostConfigSchema } from '@asf/api';
import { loadFactory } from '@asf/factory';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { loadHostConfig } from './config.js';

const CORE = fileURLToPath(new URL('../../../', import.meta.url));
const REPO_ROOT = join(CORE, '..');
const SETUP = join(CORE, 'scripts/poc-setup.sh');
const POC = join(CORE, 'scripts/poc.sh');
const NOOP = '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$HOME/opened"\n';
// `gh`: logged in; the control repo is public, its default branch main, you its admin; rulesets are
// listed empty and every write is accepted. Every call is logged.
const GH_STUB = `#!/bin/sh
printf '%s\\n' "$*" >> "$HOME/gh.log"
case "$*" in
  "auth status") exit 0 ;;
  *"repos/owner/app --jq"*) echo "false main true" ;;
  *"repos/owner/app/rulesets --jq"*) ;;
  *"-X POST repos/owner/app/rulesets"*) ;;
  *) exit 1 ;;
esac
`;

let root: string;
let home: string;
let bin: string;
let gitEnv: Record<string, string>;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'asf-wp8b-setup-'));
  home = join(root, 'home');
  bin = join(root, 'bin');
  await mkdir(home, { recursive: true });
  await mkdir(bin, { recursive: true });
  for (const b of ['open', 'xdg-open', 'limactl', 'launchctl', 'systemctl']) {
    await writeFile(join(bin, b), NOOP, { mode: 0o755 });
  }
  await writeFile(join(bin, 'gh'), GH_STUB, { mode: 0o755 });
  gitEnv = {
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'T',
    GIT_AUTHOR_EMAIL: 't@example.invalid',
    GIT_COMMITTER_NAME: 'T',
    GIT_COMMITTER_EMAIL: 't@example.invalid',
  };
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

interface Ran {
  code: number;
  out: string;
  stdout: string;
}

async function sh(body: string, o: { env?: Record<string, string>; file?: string } = {}): Promise<Ran> {
  const env: Record<string, string> = {
    HOME: home,
    PATH: `${bin}:${process.env.PATH ?? ''}`,
    TMPDIR: root,
    LANG: 'C.UTF-8',
    ASF_NONINTERACTIVE: '1',
    ...gitEnv,
    ...o.env,
  };
  const script = `. ${JSON.stringify(o.file ?? SETUP)}\n${body}`;
  try {
    const r = await promisify(execFile)('bash', ['-c', script], { env, timeout: 120_000, maxBuffer: 16 << 20 });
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

const conf = (p = '') => join(home, '.config/asf', p);
const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

async function setState(values: Record<string, string>): Promise<void> {
  const dir = conf('setup');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(conf(), 0o700);
  for (const [k, v] of Object.entries(values)) await writeFile(join(dir, k), `${v}\n`, { mode: 0o600 });
}

/** A finished setup's state: every value service.yaml needs (no file holds a secret here). */
async function finishedState(extra: Record<string, string> = {}): Promise<void> {
  await setState({
    'control-repo': 'owner/app',
    'owner-login': 'owner',
    'owner-id': '42',
    'app-id': '123',
    'client-id': 'Iv1.factoryclient00',
    'app-key-path': conf('github-app.pem'),
    'identity-client-id': 'Iv1.identityclient0',
    'claude-version': '2.1.7',
    'extra-usage-off': '2026-12-01',
    'vm-slots': '2',
    ...extra,
  });
}

/** The owner's service.yaml before a rerun: their cap and their hand-written deploy and run blocks. */
const OWNER_SERVICE_YAML = [
  'dailyRunCap: 250 # yours: setup keeps this line; delete it for the default (1000 local, 10 cloud)',
  'deploy:',
  '  mode: local',
  '  clientWork: false',
  'run:',
  '  maxLiveSteps: 2',
  '',
].join('\n');

async function listState(): Promise<string[]> {
  return (await readdir(conf('setup'))).sort();
}

// What origin/main's scripts (the owner's install today) give a legacy install, with the temporary
// folder as <ROOT>. Rewritten from origin/main by `ASF_WP8B_GOLDEN=write` (a full clone is needed);
// otherwise only read, so the comparison holds in a shallow CI checkout and after the merge.
const GOLDEN = join(CORE, 'packages/service/src/testdata/setup-legacy.golden.json');
interface Golden {
  setup: { code: number; out: string; serviceYaml: string; state: string[] };
  claims: string;
}
const SETUP_BODY = () =>
  `ASF_CORE_DIR=${JSON.stringify(CORE.replace(/\/$/, ''))}; step_service_config; echo; asf_instance_claims default; asf_instance_names`;
const CLAIMS_BODY = () =>
  `ASF_CORE_DIR=${JSON.stringify(CORE.replace(/\/$/, ''))}; asf_instance_claims default; asf_instance_names`;
const norm = (t: string) => t.split(root).join('<ROOT>');

async function legacyRun(setupFile: string, pocFile: string): Promise<Golden> {
  await finishedState();
  await writeFile(conf('service.yaml'), OWNER_SERVICE_YAML, { mode: 0o600 });
  const r = await sh(SETUP_BODY(), { file: setupFile });
  const serviceYaml = await readFile(conf('service.yaml'), 'utf8');
  const state = await listState();
  const claims = await sh(CLAIMS_BODY(), { file: pocFile });
  return {
    setup: { code: r.code, out: norm(r.out), serviceYaml: norm(serviceYaml), state },
    claims: norm(claims.out),
  };
}

describe('plan-ofs WP8b legacy: a legacy install is set up exactly as before', () => {
  it('service.yaml, the output, setup state and port claims equal origin/main’s; no host.yaml', async () => {
    if (process.env.ASF_WP8B_GOLDEN === 'write') {
      const dir = join(root, 'main-core', 'scripts');
      await mkdir(dir, { recursive: true });
      for (const f of ['poc-setup.sh', 'poc.sh']) {
        const text = execFileSync('git', ['-C', REPO_ROOT, 'show', `origin/main:core/scripts/${f}`], {
          encoding: 'utf8',
        });
        await writeFile(join(dir, f), text, { mode: 0o755 });
      }
      const main = await legacyRun(join(dir, 'poc-setup.sh'), join(dir, 'poc.sh'));
      await mkdir(join(GOLDEN, '..'), { recursive: true });
      await writeFile(GOLDEN, `${JSON.stringify(main, null, 2)}\n`);
      await rm(conf(), { recursive: true, force: true });
    }
    const golden = JSON.parse(await readFile(GOLDEN, 'utf8')) as Golden;
    const now = await legacyRun(SETUP, POC);
    expect(now.setup.code, now.setup.out).toBe(golden.setup.code);
    expect(now.setup.out).toBe(golden.setup.out);
    expect(now.setup.serviceYaml).toBe(golden.setup.serviceYaml);
    expect(now.setup.state).toEqual(golden.setup.state);
    expect(now.claims).toBe(golden.claims);
    expect(await exists(conf('host.yaml'))).toBe(false);
    expect(now.setup.out).not.toContain('Host config');
  });

  it('poc.sh status: no host.yaml line for a legacy install', async () => {
    await finishedState();
    await writeFile(conf('service.yaml'), OWNER_SERVICE_YAML, { mode: 0o600 });
    const r = await sh('asf_cmd_status 2>&1 || true', { file: POC });
    expect(r.out).not.toContain('host.yaml');
  });
});

describe('plan-ofs WP8b host: an OFS install gets host.yaml', () => {
  it('written 0600 beside service.yaml, accepted by the service; settings stay out of it', async () => {
    await finishedState({ 'factory-format': 'ofs' });
    await writeFile(conf('service.yaml'), OWNER_SERVICE_YAML, { mode: 0o600 });
    const r = await sh('step_service_config');
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain(`Host config (${conf('host.yaml')})`);
    expect(r.out).toContain('the service accepts it (read at start once the applied factory is an OFS tree)');
    expect((await stat(conf('host.yaml'))).mode & 0o777).toBe(0o600);
    const text = await readFile(conf('host.yaml'), 'utf8');
    const doc = parse(text) as Record<string, unknown>;
    expect(HostConfigSchema.safeParse(doc).success).toBe(true);
    expect(doc).toMatchObject({
      controlRepo: 'owner/app',
      owner: { login: 'owner', id: 42 },
      githubApp: { appId: 123, clientId: 'Iv1.factoryclient00' },
      harnessBinaryPath: '/opt/asf/harness/2.1.7/bin/claude',
      secrets: {
        GITHUB_APP_PRIVATE_KEY: { file: conf('github-app.pem'), use: 'github-app' },
        ASF_DOOR_CLI_TOKEN: { file: conf('api-token'), use: 'door-cli' },
      },
    });
    expect((doc.vm as { slots?: unknown[] }).slots).toHaveLength(1);
    for (const moved of ['dailyRunCap', 'extraUsageOffConfirmedAt', 'run', 'deploy'])
      expect(doc, moved).not.toHaveProperty(moved);
    // service.yaml is written as before (start reads it first in R1).
    expect(await readFile(conf('service.yaml'), 'utf8')).toContain('dailyRunCap: 250 # yours');
    // A rerun with nothing changed leaves it alone.
    const again = await sh('step_service_config');
    expect(again.out).toMatch(/Host config[^\n]*\n[^\n]*unchanged/);
  });

  it('keeps the owner’s keys and bindings (trust, a run credential, oauth.mode); rewrites its own', async () => {
    await finishedState({ 'factory-format': 'ofs', 'oauth-client-id': 'Iv1.identityclient0' });
    await writeFile(conf('service.yaml'), OWNER_SERVICE_YAML, { mode: 0o600 });
    expect((await sh('step_service_config')).code).toBe(0);
    const doc = parse(await readFile(conf('host.yaml'), 'utf8')) as Record<string, Record<string, unknown>>;
    expect(doc.oauth).toMatchObject({ mode: 'direct' });
    doc.trust = { pageOrigins: ['https://pages.example.com'] };
    (doc.secrets as Record<string, unknown>).NPM_READ_TOKEN = {
      file: conf('keys/npm-read'),
      use: 'run',
      hosts: ['registry.npmjs.org'],
    };
    (doc.oauth as Record<string, unknown>).mode = 'proxy';
    // The owner's own mirror and pack cache folders (setup renders none here).
    (doc as Record<string, unknown>).mirrorRoot = conf('mirrors');
    (doc as Record<string, unknown>).packCacheDir = conf('pack-cache');
    await writeFile(conf('host.yaml'), stringify(doc), { mode: 0o600 });
    await setState({ 'client-id': 'Iv1.newfactoryclient' });
    const r = await sh('step_service_config');
    expect(r.code, r.out).toBe(0);
    const now = parse(await readFile(conf('host.yaml'), 'utf8')) as Record<string, Record<string, unknown>>;
    expect(now.trust).toEqual({ pageOrigins: ['https://pages.example.com'] });
    expect(now.secrets?.NPM_READ_TOKEN).toEqual({
      file: conf('keys/npm-read'),
      use: 'run',
      hosts: ['registry.npmjs.org'],
    });
    expect(now.oauth).toMatchObject({ mode: 'proxy' });
    expect((now as Record<string, unknown>).mirrorRoot).toBe(conf('mirrors'));
    expect((now as Record<string, unknown>).packCacheDir).toBe(conf('pack-cache'));
    expect(await readFile(conf('host.yaml'), 'utf8')).toContain('Comments are not kept');
    expect(now.githubApp).toMatchObject({ clientId: 'Iv1.newfactoryclient' });
    // ASF_MCP_AUTH_MODE given: that mode.
    await sh('step_service_config', { env: { ASF_MCP_AUTH_MODE: 'direct' } });
    expect(
      (parse(await readFile(conf('host.yaml'), 'utf8')) as Record<string, Record<string, unknown>>).oauth,
    ).toMatchObject({
      mode: 'direct',
    });
  });

  it('a host.yaml that is not a mapping is never overwritten: a to-do says so', async () => {
    await finishedState();
    await writeFile(conf('service.yaml'), OWNER_SERVICE_YAML, { mode: 0o600 });
    await writeFile(conf('host.yaml'), '- not\n- a mapping\n', { mode: 0o600 });
    const r = await sh('step_service_config; summary');
    expect(r.out).toContain('is not a mapping');
    expect(r.out).toContain(`fix ${conf('host.yaml')}`);
    expect(await readFile(conf('host.yaml'), 'utf8')).toBe('- not\n- a mapping\n');
    // Nor one whose secrets is not a mapping (its bindings would be lost).
    const listed = 'controlRepo: owner/app\nsecrets:\n  - GITHUB_APP_PRIVATE_KEY\n';
    await writeFile(conf('host.yaml'), listed, { mode: 0o600 });
    const s2 = await sh('step_service_config; summary');
    expect(s2.out).toContain('secrets in');
    expect(s2.out).toContain('is not a mapping');
    expect(await readFile(conf('host.yaml'), 'utf8')).toBe(listed);
  });
});

// The core pack's own version (a tag at it is what init locks).
const PACK_TAG = `v${(parse(readFileSync(join(REPO_ROOT, 'packs/core/ofs/pack.ofs.yaml'), 'utf8')) as { version: string }).version}`;
const files0 = (t: string) => t.trim().split('\n').filter(Boolean);

describe('plan-ofs WP8b init: --init-repo writes an OFS tree with factory init', () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-C', cwd, ...args], { env: { ...process.env, ...gitEnv }, encoding: 'utf8' });

  /** The control repo (a checkout with origin https://github.com/owner/app) and the pack repo. */
  async function fakeGitHub(): Promise<{ work: string; bare: string }> {
    const bare = join(root, 'app.git');
    const work = join(root, 'app');
    const packBare = join(root, 'pack.git');
    const pack = join(root, 'pack');
    await mkdir(work, { recursive: true });
    git(root, 'init', '-q', '--bare', bare);
    git(work, 'init', '-q', '-b', 'main');
    await writeFile(join(work, 'README.md'), 'the app\n');
    git(work, 'add', '.');
    git(work, 'commit', '-qm', 'one');
    git(work, 'remote', 'add', 'origin', 'https://github.com/owner/app');
    // This checkout's packs/core, as committed, published at the pack's own version.
    await mkdir(pack, { recursive: true });
    execFileSync('sh', ['-c', `git -C "${REPO_ROOT}" archive HEAD packs/core | tar -x -C "${pack}"`]);
    git(pack, 'init', '-q', '-b', 'main');
    git(pack, 'add', '.');
    git(pack, 'commit', '-qm', 'packs');
    git(pack, 'tag', PACK_TAG);
    git(root, 'clone', '-q', '--bare', '--no-local', pack, packBare);
    gitEnv.GIT_CONFIG_COUNT = '2';
    gitEnv.GIT_CONFIG_KEY_0 = `url.file://${bare}.insteadOf`;
    gitEnv.GIT_CONFIG_VALUE_0 = 'https://github.com/owner/app';
    gitEnv.GIT_CONFIG_KEY_1 = `url.file://${packBare}.insteadOf`;
    gitEnv.GIT_CONFIG_VALUE_1 = 'https://github.com/someone/asf-factory';
    git(work, 'push', '-q', 'origin', 'main');
    return { work, bare };
  }

  const ENV = {
    ASF_OWNER_LOGIN: 'owner',
    ASF_OWNER_ID: '42',
    ASF_CLAUDE_VERSION: '2.1.7',
    ASF_MODEL_ID: 'model-from-setup',
    ASF_PACK_URL: 'https://github.com/someone/asf-factory',
    ASF_PACK_REF: PACK_TAG,
    ASF_PACK_PATH: 'packs/core',
    ASF_DAILY_RUN_CAP: '250',
    ASF_LANE_NUMBER: '1',
  };

  it('asf-init holds the OFS tree, locked; the settings are in it, not in setup state; host.yaml follows', async () => {
    const { work, bare } = await fakeGitHub();
    await setState({ 'extra-usage-off': '2026-12-01', 'model-id': 'stale-model', 'pack-ref': 'v0.0.1' });
    // The owner's service.yaml: its live-step count moves into the tree (operations.liveSteps).
    await writeFile(conf('service.yaml'), OWNER_SERVICE_YAML, { mode: 0o600 });
    const r = await sh(`init_path=${JSON.stringify(work)}; repo_arg=owner/app; assume_yes=1; push=1; main`, {
      env: ENV,
    });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain(".factory/ (OFS profile 1: app 'app', claude 2.1.7, tier/coding-mid → model-from-setup");
    const files = git(bare, 'ls-tree', '-r', '--name-only', 'asf-init', '--', '.factory').trim().split('\n');
    expect(files).toContain('.factory/factory.yaml');
    expect(files).toContain('.factory/factory.lock');
    expect(files).toContain('.factory/automations/attended/automation.md');
    expect(files).toContain('.factory/workers/triage/worker.md');
    expect(files).not.toContain('.factory/models.yaml');
    expect(files).not.toContain('.factory/policies/local.yaml');
    const fy = parse(git(bare, 'show', 'asf-init:.factory/factory.yaml')) as Record<string, Record<string, unknown>>;
    expect(fy.schemaVersion).toBe('0.1');
    expect(fy['x-asf']).toMatchObject({
      packs: { core: { git: 'https://github.com/someone/asf-factory', ref: PACK_TAG, path: 'packs/core' } },
      models: { tiers: { 'tier/coding-mid': 'model-from-setup' }, seat: { extraUsageOffConfirmedAt: '2026-12-01' } },
      deployment: { mode: 'local', clientWork: false },
      operations: { dailyRunCap: 250, liveSteps: 2 },
      policy: { packs: { allow: ['https://github.com/someone/asf-factory'] } },
    });
    expect(git(bare, 'show', 'asf-init:.factory/automations/attended/automation.md')).toContain('maxOpenPRs: 1');
    expect(git(bare, 'show', 'asf-init:CODEOWNERS')).toContain('* @owner');
    // The answers are code now: setup wrote no model ID or pin, and marked the install OFS.
    const st = (n: string) =>
      readFile(conf(`setup/${n}`), 'utf8').then(
        (t) => t.trim(),
        () => null,
      );
    expect(await st('model-id')).toBe('stale-model');
    expect(await st('pack-ref')).toBe('v0.0.1');
    expect(await st('pack-url')).toBe(null);
    expect(await st('factory-format')).toBe('ofs');
    expect(await st('control-repo')).toBe('owner/app');
    // A rerun keeps the earlier asf-init's session lane number and writes the same commit.
    const head = git(bare, 'rev-parse', 'asf-init').trim();
    const { ASF_LANE_NUMBER: _l, ...noLane } = ENV;
    const again = await sh(`init_path=${JSON.stringify(work)}; repo_arg=owner/app; assume_yes=1; push=1; main`, {
      env: noLane,
    });
    expect(again.code, again.out).toBe(0);
    expect(git(bare, 'rev-parse', 'asf-init').trim()).toBe(head);
    // A rerun where init writes nothing (a pin it cannot fetch; --no-github) keeps the earlier
    // asf-init's .factory/: the open pull request is never replaced by a tree without one.
    const badPin = await sh(`init_path=${JSON.stringify(work)}; repo_arg=owner/app; assume_yes=1; push=1; main`, {
      env: { ...ENV, ASF_PACK_REF: 'v0.0.1' },
    });
    expect(badPin.code, badPin.out).toBe(0);
    expect(badPin.out).toContain('factory init refused');
    expect(badPin.out).toContain('.factory/ of the earlier asf-init');
    expect(git(bare, 'rev-parse', 'asf-init').trim()).toBe(head);
    const offline = await sh(`init_path=${JSON.stringify(work)}; repo_arg=owner/app; no_github=1; main`, { env: ENV });
    expect(offline.code, offline.out).toBe(0);
    expect(offline.out).toContain('.factory/ of the earlier asf-init');
    expect(git(work, 'rev-parse', 'asf-init').trim()).toBe(head);
    // Once the rest of setup is done, step 10 writes host.yaml too.
    await finishedState({ 'factory-format': 'ofs' });
    expect((await sh('step_service_config')).code).toBe(0);
    expect(await exists(conf('host.yaml'))).toBe(true);
    // Setup's two outputs compose: the asf-init tree loads as apply loads it, with host.yaml as the
    // host half (its bindings and trust), and its settings are the answers.
    const host = await loadHostConfig(conf('host.yaml'), home);
    const tree = new Map<string, Uint8Array>();
    for (const f of files0(git(bare, 'ls-tree', '-r', '--name-only', 'asf-init', '--', '.factory'))) {
      tree.set(
        f.slice('.factory/'.length),
        execFileSync('git', ['-C', bare, 'show', `asf-init:${f}`], { env: { ...process.env, ...gitEnv } }),
      );
    }
    const loaded = loadFactory({
      files: tree,
      commit: head,
      controlRepo: { owner: 'owner', name: 'app' },
      host: { secrets: host.secrets, trust: host.trust },
    });
    expect(loaded.ok, JSON.stringify(loaded.ok ? null : loaded.problems)).toBe(true);
    if (loaded.ok) {
      expect(loaded.loaded.extraUsageOffConfirmedAt).toBe('2026-12-01');
      expect(loaded.loaded.lock).not.toBeNull();
    }
  }, 120_000);

  it('a default branch that already holds an OFS tree: left as it is; the install is marked OFS', async () => {
    const { work, bare } = await fakeGitHub();
    expect(
      (await sh(`init_path=${JSON.stringify(work)}; repo_arg=owner/app; assume_yes=1; push=1; main`, { env: ENV }))
        .code,
    ).toBe(0);
    // The owner merges asf-init; this machine's setup state starts again.
    git(bare, 'update-ref', 'refs/heads/main', 'asf-init');
    git(bare, 'update-ref', '-d', 'refs/heads/asf-init');
    git(work, 'fetch', '-q', 'origin', '+main:refs/remotes/origin/main');
    git(work, 'reset', '-q', '--hard', 'origin/main');
    git(work, 'branch', '-q', '-D', 'asf-init');
    await rm(conf('setup'), { recursive: true, force: true });
    const r = await sh(`init_path=${JSON.stringify(work)}; repo_arg=owner/app; assume_yes=1; push=1; main`, {
      env: ENV,
    });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('.factory/ exists on main: left as it is');
    expect(r.out).toContain('.factory/ there is an OFS tree: this install gets host.yaml');
    expect(r.out).not.toContain('factory init');
    expect((await readFile(conf('setup/factory-format'), 'utf8')).trim()).toBe('ofs');
    expect(git(bare, 'rev-parse', 'main').trim()).toBe(git(work, 'rev-parse', 'HEAD').trim());
  }, 120_000);

  it('an error inside init_tree stops setup: a daily run cap out of range writes no asf-init', async () => {
    const { work, bare } = await fakeGitHub();
    await mkdir(conf(), { recursive: true, mode: 0o700 });
    await writeFile(
      conf('service.yaml'),
      `dailyRunCap: 99999999 # yours\n${OWNER_SERVICE_YAML.split('\n').slice(1).join('\n')}`,
      {
        mode: 0o600,
      },
    );
    const { ASF_DAILY_RUN_CAP: _c, ...noCap } = ENV;
    const r = await sh(`init_path=${JSON.stringify(work)}; repo_arg=owner/app; assume_yes=1; push=1; main`, {
      env: noCap,
    });
    expect(r.code, r.out).not.toBe(0);
    expect(r.out).toContain('must be a whole number');
    expect(r.out).not.toContain('.factory/ (OFS profile 1');
    expect(git(bare, 'branch', '--list', 'asf-init').trim()).toBe('');
    expect(git(work, 'branch', '--list', 'asf-init').trim()).toBe('');
  }, 120_000);

  it('--no-github writes no .factory/ (no pack fetch) and says how to finish', async () => {
    const { work } = await fakeGitHub();
    const r = await sh(`init_path=${JSON.stringify(work)}; repo_arg=owner/app; no_github=1; main`, { env: ENV });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('.factory/ (--no-github: factory init fetches and locks the core pack');
    expect(r.out).toContain('run --init-repo');
    expect(git(work, 'ls-tree', '-r', '--name-only', 'asf-init')).not.toContain('.factory/');
    expect(await exists(conf('setup/factory-format'))).toBe(false);
  }, 120_000);
});

describe('plan-ofs WP8b poc.sh: an OFS install', () => {
  it('claims host.yaml’s ports and Postgres socket; status names both host files', async () => {
    await finishedState();
    await writeFile(conf('service.yaml'), 'ports:\n  api: 7461\n  mcp: 7462\n', { mode: 0o600 });
    await writeFile(
      conf('host.yaml'),
      'ports:\n  api: 7501\n  mcp: 7502\npostgres:\n  url: "postgresql://asf_svc@localhost:7503/asf?host=/x"\n',
      { mode: 0o600 },
    );
    const r = await sh('asf_instance_claims default; asf_cmd_status 2>&1 | head -n 3', { file: POC });
    expect(r.out).toContain('7501 api');
    expect(r.out).toContain('7502 mcp');
    expect(r.out).toContain('7503 postgres');
    expect(r.out).toContain('7461 api');
    expect(r.out).toContain(`config    ${conf('service.yaml')} and ${conf('host.yaml')}`);
  });
});
