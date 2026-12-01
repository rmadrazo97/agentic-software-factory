// V8-11 (plan-v0.8 3.1): the install kit, structurally. No Docker daemon here, so `docker` and
// `socat` are stubs that record their calls; the owner's dry-run install on a clean KVM VM is §10
// check 2. What this proves:
// - inv-84: install.sh on a scratch root adds no key, user or token of ours, and no `docker login`;
//   every host session the hook sees becomes one fixed-field line to the service's socket.
// - inv-82: an age identity in deploy.yaml, the config folder or the channel folder is refused; the
//   restore check's identity reaches the container on a pipe and never lands on the host.
// - The kit is idempotent, refuses a host with no KVM, and runs the image by digest, never a build.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const CORE = fileURLToPath(new URL('../../', import.meta.url));
const INSTALL = join(CORE, 'deploy/install.sh');
const HOOK = join(CORE, 'deploy/hook/asf-session-hook');
const DIGEST = `sha256:${'ab12'.repeat(16)}`;
const IDENTITY = ['AGE-SECRET-KEY-1', 'QZ'.repeat(29)].join('');
const PAM_LINE = 'session optional pam_exec.so quiet /usr/local/lib/asf/asf-session-hook';

interface Env {
  dir: string;
  root: string;
  stubs: string;
  dockerLog: string;
  dockerStdin: string;
  config: string;
}

function stub(path: string, body: string): void {
  writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(path, 0o755);
}

function makeEnv(): Env {
  const dir = mkdtempSync(join(tmpdir(), 'asf-kit-'));
  const root = join(dir, 'root');
  const stubs = join(dir, 'bin');
  for (const d of ['dev', 'etc/pam.d', 'etc/asf', 'etc/asf-e2b', 'root', 'home/admin'])
    mkdirSync(join(root, d), { recursive: true });
  mkdirSync(stubs);
  symlinkSync('/dev/null', join(root, 'dev/kvm')); // a character device, as /dev/kvm is
  writeFileSync(join(root, 'etc/pam.d/sshd'), '@include common-auth\n@include common-session\n');
  writeFileSync(join(root, 'etc/pam.d/login'), '@include common-session\n');
  writeFileSync(
    join(root, 'etc/passwd'),
    'root:x:0:0:root:/root:/bin/bash\nadmin:x:1000:1000::/home/admin:/bin/bash\n',
  );
  writeFileSync(join(root, 'etc/group'), 'root:x:0:\nadmin:x:1000:\n');
  writeFileSync(join(root, 'etc/shadow'), 'root:*:20000:0:99999:7:::\n');
  writeFileSync(join(root, 'etc/asf/service.yaml'), `deploy:\n  dump:\n    recipients: [age1${'q'.repeat(58)}]\n`);
  writeFileSync(join(root, 'etc/asf-e2b/e2b.key'), 'e2b-placeholder\n');
  const dockerLog = join(dir, 'docker.log');
  const dockerStdin = join(dir, 'docker.stdin');
  stub(
    join(stubs, 'docker'),
    [
      'printf "%s\\n" "$*" >> "$DOCKER_LOG"',
      'case "$*" in',
      '  *"factory-admin restore"*) cat > "$DOCKER_STDIN"; exit "$DOCKER_RESTORE_EXIT" ;;',
      'esac',
      'exit 0',
    ].join('\n'),
  );
  stub(join(stubs, 'socat'), 'cat > "$SOCAT_OUT"; printf "%s\\n" "$*" > "$SOCAT_OUT.args"');
  const config = join(dir, 'deploy.yaml');
  writeConfig({ dir, config } as Env, {});
  return { dir, root, stubs, dockerLog, dockerStdin, config };
}

function writeConfig(env: Pick<Env, 'config'>, over: Record<string, string | null>, extra = ''): void {
  const base: Record<string, string | null> = {
    image: `registry.acme.example/asf/service@${DIGEST}`,
    postgresImage: `registry.acme.example:5000/mirror/postgres:16-bookworm@${DIGEST}`,
    configDir: '/etc/asf',
    channelDir: '/etc/asf-e2b',
    ...over,
  };
  const lines = Object.entries(base)
    .filter(([, v]) => v !== null)
    .map(([k, v]) => `${k}: ${v}`);
  writeFileSync(env.config, `# test deploy.yaml\n${lines.join('\n')}\n${extra}`);
}

function run(
  env: Env,
  args: string[] = [],
  o: { input?: string; path?: string; extraEnv?: Record<string, string> } = {},
) {
  const r = spawnSync('bash', [INSTALL, '--config', env.config, '--root', env.root, ...args], {
    encoding: 'utf8',
    input: o.input ?? '',
    env: {
      PATH: o.path ?? `${env.stubs}:/usr/bin:/bin`,
      DOCKER_LOG: env.dockerLog,
      DOCKER_STDIN: env.dockerStdin,
      DOCKER_RESTORE_EXIT: '0',
      ...o.extraEnv,
    },
  });
  return { status: r.status, out: r.stdout, err: r.stderr };
}

function dockerCalls(env: Env): string[] {
  try {
    return readFileSync(env.dockerLog, 'utf8').trim().split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

/** path → kind, mode and content hash of every entry under `root`. */
function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string) => {
    const p = join(root, rel);
    const st = lstatSync(p);
    const mode = (st.mode & 0o7777).toString(8);
    if (st.isSymbolicLink()) out[rel] = `link ${readlinkSync(p)}`;
    else if (st.isDirectory()) {
      if (rel) out[rel] = `dir ${mode}`;
      for (const e of readdirSync(p)) walk(rel ? `${rel}/${e}` : e);
    } else out[rel] = `file ${mode} ${createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 16)}`;
  };
  walk('');
  return out;
}

describe('deploy/install.sh on a scratch root', () => {
  let env: Env;
  beforeEach(() => {
    env = makeEnv();
  });
  afterEach(() => {
    rmSync(env.dir, { recursive: true, force: true });
  });

  it('inv-84: installs the hook, Compose by digest and the first dump, and adds no user, key or token', () => {
    const before = snapshot(env.root);
    const r = run(env);
    expect(r.err).toBe('');
    expect(r.status).toBe(0);
    const after = snapshot(env.root);
    const added = Object.keys(after)
      .filter((k) => !(k in before))
      .sort();
    expect(added).toEqual([
      'etc/tmpfiles.d',
      'etc/tmpfiles.d/asf-access.conf',
      'opt',
      'opt/asf',
      'opt/asf/compose.env',
      'opt/asf/compose.yaml',
      'run',
      'run/asf-access',
      'usr',
      'usr/local',
      'usr/local/lib',
      'usr/local/lib/asf',
      'usr/local/lib/asf/asf-session-hook',
    ]);
    const modified = Object.keys(before)
      .filter((k) => after[k] !== before[k])
      .sort();
    expect(modified).toEqual(['etc/pam.d/login', 'etc/pam.d/sshd']);
    for (const f of ['etc/passwd', 'etc/group', 'etc/shadow']) expect(after[f]).toBe(before[f]);
    expect(Object.keys(after).some((k) => /(^|\/)(\.ssh|authorized_keys|sudoers\.d)(\/|$)/.test(k))).toBe(false);
    expect(after['opt/asf/compose.env']).toMatch(/^file 600 /);
    expect(after['run/asf-access']).toBe('dir 700');
    expect(after['usr/local/lib/asf/asf-session-hook']).toMatch(/^file 755 /);
    // compose.env: image references and folders only, no token, key or password.
    const envFile = readFileSync(join(env.root, 'opt/asf/compose.env'), 'utf8');
    const keys = envFile
      .split('\n')
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => l.split('=')[0]);
    expect(keys).toEqual(['ASF_SERVICE_IMAGE', 'ASF_POSTGRES_IMAGE', 'ASF_CONFIG_DIR', 'ASF_E2B_CHANNEL']);
    expect(envFile).toContain(`ASF_SERVICE_IMAGE=registry.acme.example/asf/service@${DIGEST}`);
    expect(readFileSync(join(env.root, 'opt/asf/compose.yaml'), 'utf8')).toBe(
      readFileSync(join(CORE, 'compose.yaml'), 'utf8'),
    );
    for (const pam of ['sshd', 'login']) {
      const lines = readFileSync(join(env.root, 'etc/pam.d', pam), 'utf8').split('\n');
      expect(lines.filter((l) => l === PAM_LINE)).toHaveLength(1);
    }
    // Docker: pull and up by digest, never a build, a login or a run; then the first dump.
    const dc = `compose --env-file ${env.root}/opt/asf/compose.env -f ${env.root}/opt/asf/compose.yaml`;
    expect(dockerCalls(env)).toEqual([
      'compose version',
      `${dc} pull --quiet`,
      `${dc} up --detach --wait --no-build --remove-orphans`,
      `${dc} exec -T service factory-admin dump --if-older-hours 20`,
    ]);
    expect(r.out).toContain("install incomplete: no lane but 'session' starts");
  });

  it("installs when service.yaml's deploy.image.digest is the pulled image's (request V8-F 6)", () => {
    writeFileSync(
      join(env.root, 'etc/asf/service.yaml'),
      `deploy:\n  image:\n    repository: registry.acme.example/asf/service\n    digest: ${DIGEST.replace(/^.*@/, '')}\n  dump:\n    recipients: [age1${'q'.repeat(58)}]\n`,
    );
    const r = run(env);
    expect(r.err).toBe('');
    expect(r.status).toBe(0);
  });

  it('is idempotent: a second run changes nothing on the host', () => {
    expect(run(env).status).toBe(0);
    const first = snapshot(env.root);
    const r = run(env);
    expect(r.status).toBe(0);
    expect(r.out).toContain('files unchanged');
    expect(snapshot(env.root)).toEqual(first);
  });

  it('inv-82: the restore check reads the identity from stdin, hands it on a pipe, and stores it nowhere', () => {
    const r = run(env, ['--restore-check'], { input: `${IDENTITY}\n` });
    expect(r.status).toBe(0);
    expect(r.out).toContain('restore check passed');
    expect(dockerCalls(env).at(-1)).toMatch(/exec -T service factory-admin restore --check --identity -$/);
    expect(readFileSync(env.dockerStdin, 'utf8')).toBe(`${IDENTITY}\n`);
    const r2 = spawnSync('grep', ['-rl', 'AGE-SECRET-KEY', env.root], { encoding: 'utf8' });
    expect(r2.stdout).toBe('');
    expect(r.out + r.err).not.toContain(IDENTITY);
  });

  it('a failed restore check fails the install', () => {
    const r = run(env, ['--restore-check'], { input: `${IDENTITY}\n`, extraEnv: { DOCKER_RESTORE_EXIT: '3' } });
    expect(r.status).not.toBe(0);
    expect(r.out).not.toContain('restore check passed');
  });

  const refusals: [string, (e: Env) => void, RegExp][] = [
    ['no KVM device', (e) => rmSync(join(e.root, 'dev/kvm')), /no KVM/],
    [
      'a KVM path that is not a device',
      (e) => {
        rmSync(join(e.root, 'dev/kvm'));
        writeFileSync(join(e.root, 'dev/kvm'), '');
      },
      /no KVM/,
    ],
    [
      'an image by tag',
      (e) => writeConfig(e, { image: 'registry.acme.example/asf/service:latest' }),
      /image must be pinned/,
    ],
    [
      'a Postgres image by tag',
      (e) => writeConfig(e, { postgresImage: 'postgres:16' }),
      /postgresImage must be pinned/,
    ],
    ['an unknown key (a token)', (e) => writeConfig(e, {}, 'token: abc\n'), /unknown key 'token'/],
    ['a nested value', (e) => writeConfig(e, {}, 'dump:\n  bucket: x\n'), /only flat/],
    ['a repeated key', (e) => writeConfig(e, {}, 'configDir: /etc/other\n'), /given twice/],
    ['a missing key', (e) => writeConfig(e, { channelDir: null }), /missing key 'channelDir'/],
    ['a relative folder', (e) => writeConfig(e, { configDir: 'etc/asf' }), /absolute path/],
    ['a folder with ..', (e) => writeConfig(e, { configDir: '/etc/asf/../asf' }), /absolute path/],
    ['no service.yaml', (e) => rmSync(join(e.root, 'etc/asf/service.yaml')), /no service.yaml/],
    [
      'a service.yaml with no deploy.dump (security review 6)',
      (e) => writeFileSync(join(e.root, 'etc/asf/service.yaml'), 'deploy:\n  tracker:\n    repo: a/b\ndump: x\n'),
      /no deploy\.dump/,
    ],
    [
      "an image whose digest is not service.yaml's deploy.image.digest (request V8-F 6)",
      (e) =>
        writeFileSync(
          join(e.root, 'etc/asf/service.yaml'),
          `deploy:\n  image:\n    repository: registry.acme.example/asf/service\n    digest: sha256:${'b'.repeat(64)}\n  dump:\n    recipients: [age1${'q'.repeat(58)}]\n`,
        ),
      /deploy\.image\.digest/,
    ],
    ['an identity in deploy.yaml', (e) => writeConfig(e, {}, `# ${IDENTITY.toLowerCase()}\n`), /age identity/],
    [
      'an identity in the config folder',
      (e) => writeFileSync(join(e.root, 'etc/asf/dump.key'), `${IDENTITY}\n`),
      /age identity/,
    ],
    [
      'an identity in service.yaml',
      (e) => writeFileSync(join(e.root, 'etc/asf/service.yaml'), `deploy:\n  dump:\n    identity: ${IDENTITY}\n`),
      /age identity/,
    ],
    [
      'an identity in the channel folder',
      (e) => {
        mkdirSync(join(e.root, 'etc/asf-e2b/sub'));
        writeFileSync(join(e.root, 'etc/asf-e2b/sub/k'), IDENTITY);
      },
      /age identity/,
    ],
  ];
  for (const [name, arrange, message] of refusals) {
    it(`refuses ${name}, and changes nothing`, () => {
      arrange(env);
      const before = snapshot(env.root);
      const r = run(env);
      expect(r.status).toBe(1);
      expect(r.err).toMatch(message);
      expect(r.err).not.toContain(IDENTITY);
      expect(snapshot(env.root)).toEqual(before);
      expect(dockerCalls(env).filter((c) => c !== 'compose version')).toEqual([]);
    });
  }

  it.skipIf(spawnSync('bash', ['-c', 'PATH=/usr/bin:/bin command -v socat']).status === 0)(
    'refuses a host with no socat',
    () => {
      const noSocat = join(env.dir, 'bin2');
      mkdirSync(noSocat);
      stub(join(noSocat, 'docker'), 'exit 0');
      const r = run(env, [], { path: `${noSocat}:/usr/bin:/bin` });
      expect(r.status).toBe(1);
      expect(r.err).toMatch(/socat is required/);
    },
  );

  it('deploy.example.yaml: the four keys, flat, and refused as shipped (placeholder digests)', () => {
    const example = readFileSync(join(CORE, 'deploy/deploy.example.yaml'), 'utf8');
    const parsed = parse(example) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(['channelDir', 'configDir', 'image', 'postgresImage']);
    for (const v of Object.values(parsed)) expect(typeof v).toBe('string');
    writeFileSync(env.config, example);
    const r = run(env);
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/image must be pinned/);
  });

  it('usage errors exit 2', () => {
    expect(spawnSync('bash', [INSTALL], { encoding: 'utf8' }).status).toBe(2);
    expect(spawnSync('bash', [INSTALL, '--config'], { encoding: 'utf8' }).status).toBe(2);
    expect(spawnSync('bash', [INSTALL, '--config', env.config, '--bogus'], { encoding: 'utf8' }).status).toBe(2);
  });
});

describe('inv-84: install.sh and the hook, structurally', () => {
  const code = readFileSync(INSTALL, 'utf8')
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');

  it('install.sh creates no user, key or token, logs in nowhere and fetches nothing of ours', () => {
    for (const bad of [
      /\buseradd\b/,
      /\badduser\b/,
      /\busermod\b/,
      /\bpasswd\b/,
      /authorized_keys/,
      /ssh-keygen/,
      /docker\s+login/,
      /\bcurl\b/,
      /\bwget\b/,
      /sudoers/,
      /(^|\s)build(\s|$)/,
      /--privileged/,
      /GITHUB_TOKEN|_TOKEN=|API_KEY/,
    ]) {
      expect(code, String(bad)).not.toMatch(bad);
    }
  });

  it('the hook reports open and close as one fixed-field line; hostile values become `?`', () => {
    const hook = (envs: Record<string, string>, extra: string[] = ['--print']) =>
      spawnSync('bash', [HOOK, ...extra], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', ...envs } });
    const open = hook({ PAM_TYPE: 'open_session', PAM_USER: 'asf-ops', PAM_SERVICE: 'sshd' });
    expect(open.stdout).toMatch(/^asf-access v1 open \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ asf-ops sshd \d+\n$/);
    const close = hook({ PAM_TYPE: 'close_session', PAM_USER: 'root', PAM_SERVICE: 'login' });
    expect(close.stdout).toMatch(/^asf-access v1 close \S+ root login \d+\n$/);
    for (const user of ['a b', 'x\nasf-access v1 close', '$(id)', 'A'.repeat(40), '']) {
      const r = hook({ PAM_TYPE: 'open_session', PAM_USER: user, PAM_SERVICE: 'sshd' });
      expect(r.stdout.split('\n').filter(Boolean)).toHaveLength(1);
      expect(r.stdout).toMatch(/^asf-access v1 open \S+ \? sshd \d+\n$/);
    }
    expect(hook({ PAM_TYPE: 'auth', PAM_USER: 'root', PAM_SERVICE: 'sshd' }).stdout).toBe('');
  });

  it('the hook sends to the service socket the compose file mounts, and never blocks a login', () => {
    const dir = mkdtempSync(join(tmpdir(), 'asf-hook-'));
    try {
      const out = join(dir, 'sent');
      stub(join(dir, 'socat'), 'cat > "$SOCAT_OUT"; printf "%s\\n" "$*" > "$SOCAT_OUT.args"');
      const r = spawnSync('bash', [HOOK], {
        encoding: 'utf8',
        env: {
          PATH: `${dir}:/usr/bin:/bin`,
          PAM_TYPE: 'open_session',
          PAM_USER: 'asf-read',
          PAM_SERVICE: 'sshd',
          SOCAT_OUT: out,
        },
      });
      expect(r.status).toBe(0);
      expect(readFileSync(out, 'utf8')).toMatch(/^asf-access v1 open \S+ asf-read sshd \d+\n$/);
      expect(readFileSync(`${out}.args`, 'utf8').trim()).toBe('-u - UNIX-CONNECT:/run/asf-access/access.sock');
      // No socat, no service: the login still succeeds.
      const none = spawnSync('bash', [HOOK], {
        env: { PATH: '/nonexistent:/usr/bin:/bin', PAM_TYPE: 'open_session', PAM_USER: 'x', PAM_SERVICE: 'sshd' },
      });
      expect(none.status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const compose = parse(readFileSync(join(CORE, 'compose.yaml'), 'utf8')) as {
      services: { service: { volumes: string[] } };
    };
    expect(compose.services.service.volumes).toContain('/run/asf-access:/run/asf/access');
    expect(readFileSync(INSTALL, 'utf8')).toContain(PAM_LINE);
  });
});
