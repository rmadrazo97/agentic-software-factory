// Structural checks that the template (`template/`) matches what the adapter assumes of the VM.
// The template itself is built and run only on the KVM host (spike S6, wave D).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LOCKDOWN_BIN, RUN_HOME, RUN_USER } from './vm.js';

const dir = fileURLToPath(new URL('../template/', import.meta.url));
const dockerfile = readFileSync(join(dir, 'Dockerfile'), 'utf8');
const lockdown = readFileSync(join(dir, 'asf-lockdown'), 'utf8');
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
  });
  it('strips setuid and setgid binaries', () => {
    expect(dockerfile).toContain('-perm -4000 -o -perm -2000');
  });
  it('has the tools the adapter scripts call', () => {
    for (const pkg of ['bash', 'ca-certificates', 'coreutils', 'git', 'gawk', 'iptables', 'tar']) {
      expect(dockerfile).toMatch(new RegExp(`\\b${pkg}\\b`));
    }
  });
  it('holds no credential or harness', () => {
    expect(code(dockerfile)).not.toMatch(/ENV |ARG [A-Z_]*(KEY|TOKEN|SECRET)|claude|\.mcp/i);
  });
});

describe('template/asf-lockdown', () => {
  const body = code(lockdown);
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
  it('removes the resolver and installs the CA', () => {
    expect(body).toContain('rm -f /etc/resolv.conf');
    expect(body).toContain('update-ca-certificates');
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
