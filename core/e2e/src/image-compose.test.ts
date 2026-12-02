// Inv-57 (plan-v0.6 §7, runtime 10): only the service holds the runtime channel. A structural test
// of `core/compose.yaml` and `core/Dockerfile` (no Docker daemon here; the owner's `docker compose
// up` on a clean host is §10 check 4): the E2B channel is mounted into `service` only, nothing is
// privileged or holds the Docker socket, Postgres publishes no port, every image is pinned.
// v0.8 (V8-11, plan-v0.8 3.1): the host runs the image by digest and never builds (the build is the
// overlay `compose.build.yaml`); the image carries the dump tools; the session hook's socket folder
// is mounted into `service` only.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const CORE = fileURLToPath(new URL('../../', import.meta.url));
const composeText = readFileSync(`${CORE}compose.yaml`, 'utf8');
const dockerfile = readFileSync(`${CORE}Dockerfile`, 'utf8');
const ignore = readFileSync(`${CORE}Dockerfile.dockerignore`, 'utf8');
const buildOverlay = parse(readFileSync(`${CORE}compose.build.yaml`, 'utf8')) as {
  services: Record<string, { build?: { context?: string; dockerfile?: string; args?: Record<string, string> } }>;
};

interface Service {
  image?: string;
  pull_policy?: string;
  build?: { context?: string; dockerfile?: string; args?: Record<string, string> };
  volumes?: string[];
  ports?: unknown[];
  privileged?: boolean;
  network_mode?: string;
  cap_add?: string[];
  cap_drop?: string[];
  devices?: unknown[];
  security_opt?: string[];
  pid?: string;
  ipc?: string;
  userns_mode?: string;
  environment?: Record<string, string> | string[];
}
const compose = parse(composeText) as { services: Record<string, Service>; volumes?: Record<string, unknown> };
const services = Object.entries(compose.services);
const CHANNEL = '${ASF_E2B_CHANNEL';

describe('inv-57: only the service holds the runtime channel (compose.yaml, Dockerfile)', () => {
  it('two services: the service and Postgres 16', () => {
    expect(Object.keys(compose.services).sort()).toEqual(['postgres', 'service']);
  });

  it('the E2B channel is mounted into `service` only, read-only', () => {
    const holders = services.filter(([, s]) => (s.volumes ?? []).some((v) => v.includes(CHANNEL))).map(([n]) => n);
    expect(holders).toEqual(['service']);
    const mount = compose.services.service?.volumes?.find((v) => v.includes(CHANNEL));
    expect(mount).toMatch(/:ro$/);
  });

  it('no container is privileged, holds the Docker socket or a device, or shares the host PID or IPC', () => {
    for (const [name, s] of services) {
      expect(s.privileged ?? false, name).toBe(false);
      expect(s.devices, name).toBeUndefined();
      expect(s.pid, name).toBeUndefined();
      expect(s.ipc, name).toBeUndefined();
      expect(s.userns_mode, name).toBeUndefined();
      expect(s.cap_drop, name).toEqual(['ALL']);
      expect(s.cap_add ?? [], name).not.toContain('SYS_ADMIN');
      expect(s.cap_add ?? [], name).not.toContain('NET_ADMIN');
      expect(s.security_opt, name).toContain('no-new-privileges:true');
    }
    expect(composeText).not.toMatch(/docker\.sock|\/dev\/kvm|privileged:\s*true/);
    expect(dockerfile).not.toMatch(/docker\.sock|privileged|sudo /);
  });

  it('Postgres publishes no port and has no network: the service reaches it on its unix socket', () => {
    const pg = compose.services.postgres as Service;
    expect(pg.ports).toBeUndefined();
    expect(pg.network_mode).toBe('none');
    expect(JSON.stringify(pg)).toContain('listen_addresses=');
    expect(pg.volumes).toContain('pgsocket:/var/run/postgresql');
    expect(compose.services.service?.volumes).toContain('pgsocket:/run/postgresql');
  });

  it('every image is pinned through a required variable; the Dockerfile builds from pinned args only', () => {
    expect(compose.services.postgres?.image).toMatch(/^\$\{ASF_POSTGRES_IMAGE:\?/);
    expect(compose.services.service?.image).toMatch(/^\$\{ASF_SERVICE_IMAGE:\?/);
    const args = buildOverlay.services.service?.build?.args ?? {};
    expect(args.NODE_IMAGE).toMatch(/^\$\{ASF_NODE_IMAGE:\?/);
    expect(args.ENVOY_IMAGE).toMatch(/^\$\{ASF_ENVOY_IMAGE:\?/);
    expect(args.POSTGRES_IMAGE).toMatch(/^\$\{ASF_POSTGRES_IMAGE:\?/);
    expect(Object.keys(buildOverlay.services)).toEqual(['service']);
    expect(buildOverlay.services.service?.build?.dockerfile).toBe('core/Dockerfile');
    const froms = dockerfile.split('\n').filter((l) => /^FROM\s/.test(l));
    expect(froms.map((l) => l.replace(/\$\{([A-Z_]+)\}/, 'ARG:$1'))).toEqual([
      'FROM ARG:ENVOY_IMAGE AS envoy',
      'FROM ARG:POSTGRES_IMAGE AS pg',
      'FROM ARG:NODE_IMAGE AS build',
      'FROM ARG:NODE_IMAGE',
    ]);
    expect(dockerfile).toContain('pnpm install --frozen-lockfile');
  });

  it('v0.8: a host never builds: compose.yaml has no build, the image comes by digest', () => {
    for (const [name, s] of services) expect(s.build, name).toBeUndefined();
    expect(compose.services.service?.pull_policy).toBe('missing');
  });

  it('v0.8: the dump tools match the server: PG_MAJOR is the major compose.yaml pins, from PGDG, with age', () => {
    const major = /^ARG PG_MAJOR=(\d+)$/m.exec(dockerfile)?.[1];
    expect(major).toBe('16');
    expect(compose.services.postgres?.image).toContain(`postgres:${major}`);
    expect(dockerfile).toMatch(/apt-get install [^\n]*\bage\b[^\n]*"postgresql-client-\$\{PG_MAJOR\}"/);
    // The PGDG source must be for this release and this major, or the build fails.
    const v = (name: string) => `$\{${name}}`; // a shell expansion, as written in the Dockerfile
    expect(dockerfile).toContain(`${v('VERSION_CODENAME')}-pgdg main ${v('PG_MAJOR')}`);
    expect(dockerfile).toContain(`pg_dump --version | grep -q " ${v('PG_MAJOR')}`);
    // No identity, key or recipient is built in; factory-admin listens on nothing.
    expect(dockerfile).not.toMatch(/AGE-SECRET-KEY|age1[0-9a-z]{58}/);
    expect(dockerfile).toContain('/usr/local/bin/factory-admin');
  });

  it('v0.8 inv-84: the session hook socket folder is mounted into `service` only', () => {
    const holders = services
      .filter(([, s]) => (s.volumes ?? []).some((v) => v.includes('/run/asf-access')))
      .map(([n]) => n);
    expect(holders).toEqual(['service']);
    expect(compose.services.service?.volumes).toContain('/run/asf-access:/run/asf/access');
  });

  // Request V8-11 §7: what V8-11 added to the Compose file and the image.
  it("v0.8: the host's update stamps reach `service` only, read-only (health's host-update age)", () => {
    const holders = services
      .filter(([, s]) => (s.volumes ?? []).some((v) => v.startsWith('/var/lib/apt/periodic')))
      .map(([n]) => n);
    expect(holders).toEqual(['service']);
    expect(compose.services.service?.volumes).toContain('/var/lib/apt/periodic:/run/asf/host-apt:ro');
  });

  it("v0.8: `service`'s environment holds the image reference only: no key, token or secret", () => {
    const env = compose.services.service?.environment ?? {};
    const names = Array.isArray(env) ? env.map((e) => e.split('=')[0]) : Object.keys(env);
    expect(names).toEqual(['ASF_SERVICE_IMAGE']);
    for (const n of names) expect(n).not.toMatch(/KEY|TOKEN|SECRET|PASSWORD/);
  });

  it('v0.8: factory-admin runs the built entry; the release facts are build args with no secret', () => {
    expect(dockerfile).toMatch(/exec node \S*\/packages\/service\/dist\/ops\/factory-admin\.js "\$@"/);
    expect(dockerfile).toMatch(/^ARG ASF_RELEASE=/m);
    expect(dockerfile).toMatch(/^ARG ASF_BUILT_AT=/m);
    expect(dockerfile).not.toMatch(/^(ENV|ARG)\s+\S*(KEY|TOKEN|SECRET|PASSWORD)/m);
    const args = buildOverlay.services.service?.build?.args ?? {};
    expect(Object.keys(args)).toEqual(expect.arrayContaining(['ASF_RELEASE', 'ASF_BUILT_AT']));
  });

  it('no secret is built into the image: only core/ and the packs are copied, without local state', () => {
    const copies = dockerfile.split('\n').filter((l) => /^COPY\s/.test(l));
    expect(copies).toEqual([
      'COPY core/ core/',
      'COPY packs/core/ packs/core/',
      // v1.x D5: the add-on packs are workspace members; the image builds them, the lock switches them.
      'COPY packs/security/ packs/security/',
      'COPY packs/new-product/ packs/new-product/',
      'COPY --from=pg /usr/local/share/keyrings/postgres.gpg.asc /usr/local/share/keyrings/postgres.gpg.asc',
      'COPY --from=pg /etc/apt/sources.list.d/pgdg.list /etc/apt/sources.list.d/pgdg.list',
      'COPY --from=envoy /usr/local/bin/envoy /opt/asf/envoy/envoy',
      'COPY --from=build /src /opt/asf/src',
    ]);
    for (const line of [
      '**',
      '!core/',
      '!packs/core/',
      '!packs/security/',
      '!packs/new-product/',
      '**/node_modules',
      '**/.git',
      'core/.build',
    ])
      expect(ignore.split('\n')).toContain(line);
    expect(dockerfile).not.toMatch(/\b(ENV|ARG)\s+\S*(KEY|TOKEN|SECRET|PASSWORD)/i);
  });

  it('review m2: local secrets and state are excluded from the context (keys, .env, a dev database, logins)', () => {
    const lines = ignore.split('\n');
    for (const line of [
      '**/.env',
      '**/.env.*',
      '**/*.pem',
      '**/*.key',
      '**/*_ed25519',
      '**/id_*',
      '**/.npmrc',
      '**/.pg-*',
      '**/.claude',
    ])
      expect(lines, line).toContain(line);
    // Every exclusion comes after the two re-inclusions, so none of them is undone.
    const lastInclude = Math.max(...lines.map((l, i) => (l.startsWith('!') ? i : -1)));
    expect(lines.indexOf('**/*.pem')).toBeGreaterThan(lastInclude);
  });

  it('review m3: the service runs as root in the container is a recorded, capped risk (no other capability)', () => {
    expect(compose.services.service?.cap_add?.sort()).toEqual([
      'CHOWN',
      'DAC_OVERRIDE',
      'FOWNER',
      'KILL',
      'SETGID',
      'SETUID',
    ]);
    expect(dockerfile).toContain('Accepted risk (review m3)');
  });
});
