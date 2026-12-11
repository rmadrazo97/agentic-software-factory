// VS-6 (plan-v0.8-security §5): the defence ports only when configured; security review 6 at the
// wiring (only public rows outside `privatePrefixes` reach api.osv.dev, and only on an explicit
// opt-in); inv-90 (an `alert` run's egress is model-only); the scan input rebuilt from the alert
// store; the package managers' step settings; the scanner's paths; `factory-admin depwatch`.
import type { DeployConfig, EffectiveConfig, Run, Store } from '@asf/api';
import type { DepRow, EgressPlan } from '@asf/seams';
import { FakeAdvisorySource, FakeProxy, FakeSandbox } from '@asf/seams/fakes';
import { describe, expect, it } from 'vitest';
import { ADMIN_EXIT } from './admin-command.js';
import { alertScanInput } from './run/alert-run.js';
import { modelOnly, planIsModelOnly } from './run/executor.js';
import { PM_DIR, stepPackageConfig } from './run/pm-files.js';
import { depWatchCommand } from './watch/admin.js';
import { mapReportedPath, sandboxScannerExec } from './watch/scanner-exec.js';
import { defencePortsFor, publicRowsOnly } from './wiring.js';

const ports = { triggers: { tag: 'triggers' }, depWatch: { tag: 'depWatch' }, pagedKeys: { tag: 'pagedKeys' } };
const pg = ports as unknown as Store;
const o = { sandbox: () => new FakeSandbox(), proxy: () => new FakeProxy() };
const DIGEST = `sha256:${'a'.repeat(64)}`;
const HOOKS = {
  listen: { host: '127.0.0.1', port: 0 },
  sources: [{ name: 'logs', kind: 'alert', auth: 'token', secretRef: 'hook-logs', app: 'shop', lane: 'log-watch' }],
} as unknown as DeployConfig['hooks'];

describe('VS-6: DefencePorts only when configured', () => {
  it('off by default: no hooks, no watch → only the watch store (a read port that turns nothing on)', () => {
    const p = defencePortsFor({ deploy: { sandbox: null, proxy: null } }, pg, undefined, o);
    expect(p).toEqual({ depWatch: ports.depWatch as unknown });
    expect(defencePortsFor({}, {} as Store, undefined, o)).toBeUndefined();
  });

  it('hooks bring the trigger store and paged keys; the watch needs a scanner digest', () => {
    const hooks = defencePortsFor({ deploy: { sandbox: null, proxy: null, hooks: HOOKS } }, pg, undefined, o);
    expect(hooks?.triggers).toBe(ports.triggers as unknown);
    expect(hooks?.pagedKeys).toBe(ports.pagedKeys as unknown);
    expect(hooks?.dependencyScanner).toBeUndefined();
    const noDigest = defencePortsFor(
      { deploy: { sandbox: null, proxy: null, depWatch: { hourUtc: 4, osv: true, privatePrefixes: [] } } },
      pg,
      undefined,
      o,
    );
    expect(noDigest?.dependencyScanner).toBeUndefined();
    const on = defencePortsFor(
      {
        deploy: {
          sandbox: null,
          proxy: null,
          depWatch: { hourUtc: 4, osv: false, privatePrefixes: [], scannerDigest: DIGEST },
        },
      },
      pg,
      undefined,
      o,
    );
    expect(on?.dependencyScanner).toBeDefined();
    expect(on?.triggers).toBeUndefined();
  });

  it('security review 6: api.osv.dev only with osv: true, and only public rows outside privatePrefixes', async () => {
    const fake = new FakeAdvisorySource();
    const off = defencePortsFor(
      {
        deploy: {
          sandbox: null,
          proxy: null,
          depWatch: { hourUtc: 4, osv: false, privatePrefixes: [], scannerDigest: DIGEST },
        },
      },
      pg,
      { advisories: fake },
      o,
    );
    expect(off?.advisories).toBeUndefined();
    const on = defencePortsFor(
      {
        deploy: {
          sandbox: null,
          proxy: null,
          depWatch: { hourUtc: 4, osv: true, privatePrefixes: ['@acme/', 'Acme_Internal'], scannerDigest: DIGEST },
        },
      },
      pg,
      { advisories: fake },
      o,
    );
    const rows: DepRow[] = [
      { ecosystem: 'npm', name: 'lodash', version: '4.17.20', publicRegistry: true },
      { ecosystem: 'npm', name: '@acme/secret', version: '1.0.0', publicRegistry: true },
      { ecosystem: 'npm', name: '@ACME/other', version: '1.0.0', publicRegistry: true },
      { ecosystem: 'pip', name: 'acme-internal-tools', version: '1.0', publicRegistry: true },
      { ecosystem: 'npm', name: 'private-registry-pkg', version: '1.0.0', publicRegistry: false },
    ];
    await on?.advisories?.query(rows);
    expect(fake.queried.map((r) => r.name)).toEqual(['lodash']);
    const none = new FakeAdvisorySource();
    await publicRowsOnly(none, []).query([rows[4] as DepRow]);
    expect(none.queried).toEqual([]);
  });
});

describe('inv-90: an alert run is model-only', () => {
  const config = {
    lane: {
      name: 'development',
      sandbox: { isolation: 'vm', egress: 'package-mirrors', allowHosts: ['x.example.com'] },
    },
  } as unknown as EffectiveConfig;
  it('its sandbox block has no egress of its own', () => {
    expect(modelOnly(config).lane.sandbox).toMatchObject({ egress: 'none', allowHosts: [] });
  });
  it('a plan with a mirror, tunnel, open egress, inject rule or seat listener is not model-only', () => {
    const plan: EgressPlan = {
      runId: 'r',
      sandbox: { mirrors: [], tunnels: [], open: false, inject: [] },
      seat: null,
      model: null,
    };
    expect(planIsModelOnly(plan)).toBe(true);
    expect(planIsModelOnly({ ...plan, sandbox: { ...plan.sandbox, mirrors: ['registry.npmjs.org'] } })).toBe(false);
    expect(planIsModelOnly({ ...plan, sandbox: { ...plan.sandbox, tunnels: ['x.example.com'] } })).toBe(false);
    expect(planIsModelOnly({ ...plan, sandbox: { ...plan.sandbox, open: true } })).toBe(false);
    expect(planIsModelOnly({ ...plan, seat: { passThrough: ['api.anthropic.com'] } })).toBe(false);
    expect(
      planIsModelOnly({
        ...plan,
        sandbox: {
          ...plan.sandbox,
          inject: [{ host: 'h', methods: ['GET'], pathPrefix: '/', header: 'authorization', secretRef: 's' }],
        },
      }),
    ).toBe(false);
  });
});

describe('the alert run’s scan input (TRG-4, inv-90)', () => {
  const run = { id: 'r', app: 'shop', agent: 'security:log-triage', appCommit: 'a'.repeat(40) } as Run;
  const sources = HOOKS?.sources ?? [];
  const fields = { app: 'shop', rule: 'login-spike', severity: 'high', count: 900, window: 300, alert_id: 'a-1' };
  it('rebuilds exactly the fixed fields from the alert store', () => {
    const input = alertScanInput(run, sources, { deliveryId: 'a-1', source: 'logs', fields }, new Date());
    expect(input).toMatchObject({ kind: 'scan', app: 'shop', lane: 'log-watch', trigger: 'alert', alert: { fields } });
  });
  it('no input: no alert row, another app, an extra field, an unknown source, no agent', () => {
    const now = new Date();
    expect(alertScanInput(run, sources, null, now)).toBeNull();
    expect(
      alertScanInput(run, sources, { deliveryId: 'a-1', source: 'logs', fields: { ...fields, app: 'blog' } }, now),
    ).toBeNull();
    expect(
      alertScanInput(run, sources, { deliveryId: 'a-1', source: 'logs', fields: { ...fields, link: 'x' } }, now),
    ).toBeNull();
    expect(alertScanInput(run, sources, { deliveryId: 'a-1', source: 'other', fields }, now)).toBeNull();
    expect(
      alertScanInput(
        { ...run, agent: 'core:implementer' },
        sources,
        { deliveryId: 'a-1', source: 'logs', fields },
        now,
      ),
    ).toBeNull();
  });
});

describe('VS-3/VS-6: the package managers’ step settings', () => {
  it('every step: scripts off, the release age, the user files beside the worktree', () => {
    const pm = stepPackageConfig(null);
    expect(pm.cooldownVersion).toBeNull();
    expect(pm.env).toMatchObject({
      npm_config_ignore_scripts: 'true',
      npm_config_userconfig: `../${PM_DIR}/.npmrc`,
      UV_CONFIG_FILE: `../${PM_DIR}/.config/uv/uv.toml`,
    });
    expect(Object.keys(pm.files).sort()).toEqual(['.config/uv/uv.toml', '.npmrc']);
    expect(pm.files['.npmrc']).not.toContain('minimum-release-age-exclude');
    expect(pm.env).toMatchObject({ pnpm_config_ignore_scripts: 'true', pnpm_config_minimum_release_age: '10080' });
    expect(pm.env).not.toHaveProperty('pnpm_config_minimum_release_age_exclude');
  });
  it('the exception names exactly the one version (pnpm)', () => {
    const pm = stepPackageConfig({ manager: 'pnpm', package: 'lodash', version: '4.17.21' });
    expect(pm.cooldownVersion).toBe('4.17.21');
    expect(pm.files['.npmrc']).toContain('lodash@4.17.21');
    // pnpm 11 reads the exception only from its variable, as a JSON array.
    expect(pm.env.pnpm_config_minimum_release_age_exclude).toBe('["lodash@4.17.21"]');
  });
});

describe('the scanner exec (DW-1 fallback): no egress, the job’s own paths back', () => {
  it('maps a reported path to the job’s form and nothing else', () => {
    expect(mapReportedPath('/home/asf/step/scan/in/0/package-lock.json')).toBe('/scan/in/0/package-lock.json');
    expect(mapReportedPath('in/3/uv.lock')).toBe('/scan/in/3/uv.lock');
    expect(mapReportedPath('lodash')).toBe('lodash');
  });
  it('refuses any host and any file outside /scan', async () => {
    const exec = sandboxScannerExec({ sandbox: () => new FakeSandbox(), proxy: () => new FakeProxy() });
    const job = { image: 'img', argv: [], files: [], allowHosts: ['api.osv.dev'], timeoutMs: 1000 };
    await expect(exec.run(job)).rejects.toThrow(/no egress/);
    await expect(
      exec.run({ ...job, allowHosts: [], files: [{ path: '/etc/passwd', bytes: Buffer.from('') }] }),
    ).rejects.toThrow(/outside/);
  });
});

describe('factory-admin depwatch', () => {
  const io = () => {
    const out: string[] = [];
    return { out, d: { io: { out: (l: string) => out.push(l), err: (l: string) => out.push(l) } } };
  };
  it('off without the wired watch; usage on bad arguments; counts and keys only', async () => {
    const off = io();
    expect((await depWatchCommand.run([], off.d as never)).code).toBe(ADMIN_EXIT.failed);
    expect((await depWatchCommand.run(['--app'], off.d as never)).code).toBe(ADMIN_EXIT.usage);
    const report = {
      app: 'shop',
      failed: false,
      packages: 12,
      notWatched: 1,
      notChecked: 0,
      opened: ['GH-4'],
      occurrences: 0,
      started: 1,
      waiting: 0,
      blocked: 0,
      malicious: [],
    };
    const asked: unknown[] = [];
    const r = await depWatchCommand.run(['--app', 'shop'], {
      ...off.d,
      depWatch: async (w: unknown) => {
        asked.push(w);
        return [report];
      },
    } as never);
    expect(r.code).toBe(ADMIN_EXIT.ok);
    expect(asked).toEqual([{ apps: ['shop'] }]);
    expect(r.out).toContain('shop: checked; packages 12; not watched 1');
    expect(r.out).toContain('GH-4');
  });
});
