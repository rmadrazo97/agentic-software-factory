// `envoy --mode validate -c` over every golden plan, only when an Envoy binary exists (ENVOY_BIN,
// or `envoy` on PATH). The build container has none: this is reported as skipped, never passed;
// the CI job that downloads Envoy pinned by digest runs it (plan-v0.6 §3.3, V6-4).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { EgressPlan } from './proposed-contract.js';
import { envoyRunFiles, renderEnvoyJson } from './render.js';
import { envoyValidate, findEnvoyBinary } from './validate.js';

const bin = await findEnvoyBinary();
const dir = mkdtempSync(join(tmpdir(), 'asf-envoy-validate-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const PLANS: [string, EgressPlan][] = [
  ['none', { runId: 'run-1', sandbox: { mirrors: [], tunnels: [], open: false, inject: [] }, seat: null }],
  [
    'mirrors-seat',
    {
      runId: 'run-1',
      sandbox: { mirrors: ['registry.npmjs.org'], tunnels: ['api.github.com'], open: false, inject: [] },
      seat: { passThrough: ['api.anthropic.com'] },
    },
  ],
  [
    'open-inject',
    {
      runId: 'run-1',
      sandbox: {
        mirrors: ['registry.npmjs.org'],
        tunnels: [],
        open: true,
        inject: [
          { host: 'api.github.com', methods: ['GET'], pathPrefix: '/repos/', header: 'authorization', secretRef: 'gh' },
        ],
      },
      seat: { passThrough: ['api.anthropic.com'] },
    },
  ],
];

describe.skipIf(!bin)('envoy --mode validate (needs ENVOY_BIN or envoy on PATH)', () => {
  it.each(PLANS)('%s validates', async (name, plan) => {
    const runDir = join(dir, name);
    mkdirSync(join(runDir, 'sds'), { recursive: true });
    const files = envoyRunFiles(runDir);
    // Placeholder SDS files so path-based secrets resolve; validate mode checks the config, not the PEM.
    writeFileSync(files.leafSds, 'resources: []\n');
    for (const r of plan.sandbox.inject) writeFileSync(files.secretSds(r.secretRef), 'resources: []\n');
    writeFileSync(
      files.config,
      renderEnvoyJson(plan, {
        runDir,
        sandboxListener: { address: '127.0.0.1', port: 15001 },
        seatListener: plan.seat ? { address: '127.0.0.1', port: 15002 } : null,
      }),
    );
    const r = await envoyValidate(bin as string, files.config);
    expect(r.output).toBeDefined();
    expect(r.ok, r.output).toBe(true);
  });
});

describe('findEnvoyBinary', () => {
  it('prefers ENVOY_BIN and returns null when nothing executable is found', async () => {
    expect(await findEnvoyBinary({ ENVOY_BIN: join(dir, 'missing-envoy') })).toBeNull();
    expect(await findEnvoyBinary({ PATH: dir })).toBeNull();
    expect(await findEnvoyBinary({ ENVOY_BIN: process.execPath })).toBe(process.execPath);
  });
});
