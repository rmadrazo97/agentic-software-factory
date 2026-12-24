// Structural checks that the template (`template/`) matches what the adapter assumes of the VM.
// The template itself is built and run only on the KVM host (spike S6, wave D).
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { LOCKDOWN_BIN, RUN_HOME, RUN_USER } from './vm.js';

const dir = fileURLToPath(new URL('../template/', import.meta.url));
const dockerfile = readFileSync(join(dir, 'Dockerfile'), 'utf8');
const lockdown = readFileSync(join(dir, 'asf-lockdown'), 'utf8');
const managed = readFileSync(join(dir, 'managed-settings.json'), 'utf8');
const code = (s: string) =>
  s
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');

describe('template/Dockerfile', () => {
  it('installs the lockdown where the adapter calls it, root-only', () => {
    expect(dockerfile).toContain(`COPY asf-lockdown ${LOCKDOWN_BIN}`);
    expect(dockerfile).toContain(`chmod 0700 ${LOCKDOWN_BIN}`);
  });
  it('creates the run user with the home the adapter uses, locked, without sudo', () => {
    expect(dockerfile).toMatch(new RegExp(`useradd [^\\n]*--home-dir ${RUN_HOME} [^\\n]*${RUN_USER}`));
    expect(dockerfile).toContain(`passwd -l ${RUN_USER}`);
    expect(code(dockerfile)).not.toMatch(/sudo|docker|usermod -aG/i);
    // E2B's own `user` takes uid 1000 before these steps run: `useradd --uid 1000` fails the build.
    expect(dockerfile).toMatch(/useradd [^\n]*--uid 2000 /);
  });
  it('strips setuid and setgid binaries', () => {
    expect(dockerfile).toContain('-perm -4000 -o -perm -2000');
  });
  it('has the tools the adapter scripts call', () => {
    for (const pkg of ['bash', 'ca-certificates', 'coreutils', 'git', 'gawk', 'iptables', 'tar']) {
      expect(dockerfile).toMatch(new RegExp(`\\b${pkg}\\b`));
    }
  });
  it('holds no credential, login or MCP config', () => {
    expect(code(dockerfile)).not.toMatch(/ENV |ARG [A-Z_]*(KEY|TOKEN|SECRET)|ANTHROPIC|OAUTH|\.mcp/i);
    expect(managed).not.toMatch(/KEY|TOKEN|SECRET|ANTHROPIC_|apiKeyHelper/i);
  });
  // v0.7 (plan-v0.7 3.5, inv-66; V7-7): the pinned harness, root-owned, where `harness-claude`'s
  // pinned root expects it (`/opt/asf/harness/<version>/claude`); the run user can run it only.
  it('installs the pinned harness root-owned under /opt/asf/harness/<version>/, never writable by the run user', () => {
    const body = code(dockerfile);
    expect(body).toMatch(/^ARG HARNESS_VERSION=$/m);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a Dockerfile build argument
    expect(body).toContain('COPY harness/claude /opt/asf/harness/${HARNESS_VERSION}/claude');
    expect(body).toContain("grep -Eq '^[0-9]+\\.[0-9]+\\.[0-9]+$'");
    expect(body).toContain('chown -R root:root /opt/asf');
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a Dockerfile build argument
    expect(body).toContain('chmod 0755 "/opt/asf/harness/${HARNESS_VERSION}/claude"');
    // Nothing is fetched at build time, nothing is given to the run user, nothing is group- or world-writable.
    expect(body).not.toMatch(/chown (?:-R )?asf|curl|wget|npm /);
    const modes = [...body.matchAll(/chmod (?:-R )?([0-7]{3,4}) /g)].map((m) => m[1]);
    expect(modes.length).toBeGreaterThan(0);
    for (const m of modes) expect(['0700', '0755', '0644']).toContain(m);
  });
  it('managed settings: bypass mode off, auto-update and nonessential traffic off, root-owned', () => {
    expect(JSON.parse(managed)).toEqual({
      permissions: { disableBypassPermissionsMode: 'disable' },
      env: { DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
    });
    expect(code(dockerfile)).toContain('COPY managed-settings.json /etc/claude-code/managed-settings.json');
    expect(code(dockerfile)).toContain('chmod 0644 /etc/claude-code/managed-settings.json');
  });
});

describe('template/build.sh (v0.7: the harness binary)', () => {
  const run = (env: Record<string, string>) => {
    const bin = mkdtempSync(join(tmpdir(), 'asf-e2b-cli-'));
    // A stand-in `e2b` CLI: records that a build ran, builds nothing.
    writeFileSync(
      join(bin, 'e2b'),
      `#!/bin/sh\necho "$@" >"${bin}/ran"\nwhile [ $# -gt 0 ]; do [ "$1" = --path ] && cp "$2/Dockerfile" "${bin}/Dockerfile"; shift; done\n`,
      { mode: 0o755 },
    );
    try {
      const r = spawnSync('bash', [join(dir, 'build.sh')], {
        env: { PATH: `${bin}:/usr/bin:/bin`, ...env },
        encoding: 'utf8',
      });
      const built = existsSync(join(bin, 'ran'));
      const read = (f: string) => (built ? readFileSync(join(bin, f), 'utf8') : '');
      return { code: r.status, out: r.stdout, err: r.stderr, built, args: read('ran'), dockerfile: read('Dockerfile') };
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  };
  const work = mkdtempSync(join(tmpdir(), 'asf-e2b-harness-'));
  const binary = join(work, 'claude');
  writeFileSync(binary, 'not really a harness\n');
  const sha = createHash('sha256').update(readFileSync(binary)).digest('hex');
  const good = {
    ASF_TEMPLATE_BASE: `debian:bookworm-slim@sha256:${'0'.repeat(64)}`,
    ASF_HARNESS_VERSION: '2.1.332',
    ASF_HARNESS_BINARY: binary,
    ASF_HARNESS_SHA256: sha,
  };
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  it('builds with the checked binary and prints the digest to record', () => {
    const r = run(good);
    expect(r.code).toBe(0);
    expect(r.built).toBe(true);
    expect(r.out).toContain(`harness.digests: { "2.1.332": "sha256:${sha}" }`);
  });
  it('calls the CLI as it is today, on a Dockerfile with both values written out', () => {
    // `e2b template build` is gone, and the CLI reads FROM without expanding an ARG.
    const r = run(good);
    expect(r.args).toMatch(/^template create asf-step --path \S+ --dockerfile Dockerfile\n$/);
    expect(r.dockerfile).toContain(`\nFROM ${good.ASF_TEMPLATE_BASE}\n`);
    expect(r.dockerfile).toContain('COPY harness/claude /opt/asf/harness/2.1.332/claude\n');
    expect(code(r.dockerfile)).not.toMatch(/^ARG |BASE\}|HARNESS_VERSION\}/m);
  });
  it('a binary whose SHA-256 is not the given one never enters a build', () => {
    const r = run({ ...good, ASF_HARNESS_SHA256: 'f'.repeat(64) });
    expect(r.code).toBe(2);
    expect(r.built).toBe(false);
  });
  it.each([
    ['ASF_HARNESS_VERSION', 'latest'],
    ['ASF_HARNESS_BINARY', join(work, 'missing')],
    ['ASF_HARNESS_SHA256', 'abc'],
    ['ASF_TEMPLATE_BASE', 'debian:bookworm-slim'],
  ])('refuses a bad %s', (k, v) => {
    const r = run({ ...good, [k]: v });
    expect(r.code).toBe(2);
    expect(r.built).toBe(false);
  });
});

describe('template/asf-lockdown', () => {
  const body = code(lockdown);
  it('starts connection tracking first, with replies of envd’s port only, and flushes that before the drop', () => {
    // Without it the kernel calls envd's answer on its open connection NEW and drops it for 28 s.
    const early = body.slice(0, body.indexOf('"$t" -F'));
    expect(early.match(/^iptables -I .*$/gm)).toEqual([
      'iptables -I INPUT -p tcp --dport "$envd_port" -m conntrack --ctstate ESTABLISHED -j ACCEPT',
      'iptables -I OUTPUT -p tcp --sport "$envd_port" -m conntrack --ctstate ESTABLISHED -j ACCEPT',
    ]);
    expect(early.indexOf('iptables -I')).toBeLessThan(early.indexOf('update-ca-certificates'));
    expect(body.slice(early.length)).not.toMatch(/iptables -I/);
  });
  it('drops everything by default, IPv4 and IPv6, after adding its rules', () => {
    for (const t of ['"$t" -P INPUT DROP', '"$t" -P FORWARD DROP', '"$t" -P OUTPUT DROP']) expect(body).toContain(t);
    expect(body.indexOf('-P OUTPUT DROP')).toBeGreaterThan(body.indexOf('--dport "$port" -j ACCEPT'));
  });
  it('lets out only the proxy address and port (and loopback, and envd replies)', () => {
    const accepts = body.split('\n').filter((l) => /-A OUTPUT/.test(l) && /ACCEPT/.test(l));
    expect(accepts).toEqual([
      '  "$t" -A OUTPUT -o lo -j ACCEPT',
      'iptables -A OUTPUT -p tcp --sport "$envd_port" -m conntrack --ctstate ESTABLISHED -j ACCEPT',
      'iptables -A OUTPUT -p tcp -d "$ip" --dport "$port" -j ACCEPT',
    ]);
  });
  it('closes the way to envd over loopback, ahead of what lets loopback through', () => {
    const rule = '"$t" -A OUTPUT -o lo -p tcp --dport "$envd_port" -j DROP';
    expect(body.indexOf(rule)).toBeGreaterThan(-1);
    expect(body.indexOf(rule)).toBeLessThan(body.indexOf('"$t" -A OUTPUT -o lo -j ACCEPT'));
  });
  it('the search for file capabilities: an error is an answer too, a file that went away is none', () => {
    const search = /^caps=\$\(find \/ -xdev -ignore_readdir_race[\s\S]*?\n(?=\[)/m.exec(body)?.[0] ?? 'exit 9';
    const dir = mkdtempSync(join(tmpdir(), 'asf-caps-'));
    const found = (out: string, err: string, code = 0) => {
      writeFileSync(join(dir, 'find'), `#!/bin/sh\nprintf '${out}'\nprintf '${err}' >&2\nexit ${code}\n`, {
        mode: 0o755,
      });
      return execFileSync('bash', ['-c', `set -euo pipefail\n${search}printf '%s' "$caps"`], {
        env: { PATH: `${dir}:/usr/bin:/bin` },
        encoding: 'utf8',
      });
    };
    try {
      const failed = (why: string) => `Failed to get capabilities of file \`/a b\` (${why})\\n`.replaceAll('`', '"');
      expect(found('', '')).toBe('');
      expect(found('', failed('No such file or directory'))).toBe('');
      expect(found('', failed('Operation not permitted'))).toContain('Operation not permitted');
      expect(found('/bin/x cap_setuid=ep\\n', failed('No such file or directory'))).toBe('/bin/x cap_setuid=ep');
      expect(found('', '', 1)).toContain('the search failed');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('removes the resolver and installs the CA', () => {
    expect(body).toContain('rm -f /etc/resolv.conf');
    expect(body).toContain('update-ca-certificates');
  });
  it('closes the ways to root after the firewall is up, then checks each one and refuses (exit 4)', () => {
    const at = (s: string) => {
      const i = body.indexOf(s);
      expect(i, s).toBeGreaterThan(-1);
      return i;
    };
    const firewall = at('"$t" -P OUTPUT DROP');
    const check = at('bad=()');
    for (const fix of [
      'systemctl mask --now',
      'pkill -KILL -x sshd',
      'rm -rf /etc/sudoers /etc/sudoers.d',
      '-perm /022 -exec chmod go-w',
      'chmod 0700 "$self"',
      '-perm /6000 -exec chmod ug-s',
      'setcap -r "$file"',
    ]) {
      expect(at(fix), fix).toBeGreaterThan(firewall);
      expect(at(fix), fix).toBeLessThan(check);
    }
    // Every step above has a check that reads the VM, and nothing after the checks but the verdict.
    for (const why of [
      'the run user is root',
      'the run user is in another group',
      'sshd runs',
      'port 22 listens',
      'an account has a usable password',
      'an account has no shadow password',
      'sudo is configured',
      'a setuid or setgid file is left',
      'a file capability is left',
      "$self is not root's alone",
      'not owned by root',
      'the run user can write',
    ])
      expect(at(`bad+=("${why}`), why).toBeGreaterThan(check);
    expect(body.trimEnd().endsWith('  exit 4\nfi')).toBe(true);
  });
  it('passes shellcheck (when installed)', () => {
    try {
      execFileSync('shellcheck', ['--version'], { stdio: 'ignore' });
    } catch {
      return;
    }
    execFileSync('shellcheck', ['--severity=style', join(dir, 'asf-lockdown'), join(dir, 'build.sh')]);
  });
});
