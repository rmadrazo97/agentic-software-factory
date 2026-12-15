// plan-ofs WP2a (§6.3): the x-asf schemas. They compile with Ajv 2020, every object is closed
// (`additionalProperties: false`) with no nested `x-` key, the §4.2 example blocks validate, and the
// x-asf definitions that came from zod match the zod schemas copied into `@asf/api` `deploy.ts`.
import {
  ChatDeployConfigSchema,
  ClientSecretSchema,
  DeploySchema,
  RunCredentialSchema,
  SecretNameSchema,
  TokenSecretSchema,
} from '@asf/api';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { checkXAsf, DEPLOYMENT_SCHEMA_FILE, readXAsfSchema, X_ASF_SCHEMA_FILES, xAsfAjv } from './schemas.js';

function objects(node: unknown, at: string, out: { at: string; node: Record<string, unknown> }[]): void {
  if (Array.isArray(node)) {
    for (const [k, n] of node.entries()) objects(n, `${at}/${k}`, out);
  } else if (node !== null && typeof node === 'object') {
    const o = node as Record<string, unknown>;
    if (o.type === 'object' || o.properties !== undefined) out.push({ at, node: o });
    for (const [k, v] of Object.entries(o)) objects(v, `${at}/${k}`, out);
  }
}

describe('plan-ofs §6.3: the x-asf schema files', () => {
  it('all compile with Ajv 2020, registered under their file names', () => {
    const ajv = xAsfAjv();
    for (const f of X_ASF_SCHEMA_FILES) expect(ajv.getSchema(f), f).toBeTypeOf('function');
  });

  it('every object is closed (additionalProperties: false or a typed map), and no key is an x- key', () => {
    for (const f of X_ASF_SCHEMA_FILES) {
      const found: { at: string; node: Record<string, unknown> }[] = [];
      objects(readXAsfSchema(f), '', found);
      for (const { at, node } of found) {
        // The one open slot: x-asf.deployment, unchecked until the code-half schema (plan-ofs WP6a).
        if (f === 'factory.x-asf.schema.json' && at === '/properties/deployment') continue;
        const ap = node.additionalProperties;
        expect(ap === false || (ap !== null && typeof ap === 'object'), `${f}${at}`).toBe(true);
        expect(node.patternProperties, `${f}${at}`).toBeUndefined();
        for (const k of Object.keys((node.properties as object | undefined) ?? {}))
          expect(k.startsWith('x-'), `${f}${at}: ${k}`).toBe(false);
      }
    }
  });

  it('accepts the plan §4.2 example blocks', () => {
    const ok = (schema: (typeof X_ASF_SCHEMA_FILES)[number], v: unknown) =>
      expect(checkXAsf(schema, v, 'factory.yaml', 'x-asf'), schema).toEqual([]);
    ok('factory.x-asf.schema.json', {
      profile: 1,
      packs: { core: { git: 'https://github.com/acme/asf', ref: 'v0.9.0', path: 'packs/core' } },
      skills: ['core:verify'],
      models: { provider: 'anthropic', tiers: { 'tier/standard': 'model-1' }, monthlyBudgetUsd: 200 },
      policy: {
        levels: { ship: ['@acme/owners'] },
        mergeTiers: { autoMerge: { paths: ['docs/**'], maxLines: 40, mode: 'report-only' } },
        ceilings: { models: ['tier/standard'], maxTurns: 120, timeoutMinutes: 90, maxOpenPRs: 5 },
        dataBoundaries: { history: 'aggregates' },
        reviewAgent: { fixOn: ['high', 'medium'] },
      },
      deployment: { mode: 'local', clientWork: false, accept: {} },
      operations: { paused: false, pausedApps: [], dailyRunCap: 1000, liveSteps: 1 },
    });
    ok('repository.x-asf.schema.json', {
      apps: {
        web: {
          path: '.',
          triggers: ['request', 'schedule', 'ci-failure'],
          readers: ['console'],
          credentials: ['npm-read'],
          tracker: 'issues',
          skills: ['style', 'core:verify', 'visual:flow'],
        },
      },
    });
    ok('network.x-asf.schema.json', { packageMirrors: true });
    ok('integration.x-asf.schema.json', { history: false });
    ok('harness.x-asf.schema.json', { version: '2.1.30', digests: {} });
    ok('worker-defaults.x-asf.schema.json', { limits: { maxTurns: 80, timeoutMinutes: 60 } });
    ok('automation.x-asf.schema.json', { lane: 'request', maxOpenPRs: 3 });
    ok('runner.x-asf.schema.json', { isolation: 'vm' });
    ok('worker.x-asf.schema.json', { pack: 'core', agentRef: 'core:implementer', tools: ['raise'] });
    ok('stage.x-asf.schema.json', { compose: ['prompt', 'body', 'skill:core-kit-triage'] });
    ok('webhook.x-asf.schema.json', { kind: 'alert', app: 'web', lane: 'log-watch', fields: { rule: { kind: 'id' } } });
  });

  it('refuses what the legacy schemas refused, and keys that moved', () => {
    const bad = (schema: (typeof X_ASF_SCHEMA_FILES)[number], v: unknown) =>
      expect(checkXAsf(schema, v, 'factory.yaml', 'x-asf').length, JSON.stringify(v)).toBeGreaterThan(0);
    bad('factory.x-asf.schema.json', {});
    bad('factory.x-asf.schema.json', { profile: 2 });
    bad('factory.x-asf.schema.json', { profile: 1, policy: { apps: {} } });
    bad('factory.x-asf.schema.json', {
      profile: 1,
      models: { provider: 'anthropic', plan: 'seat', tiers: { 'tier/a': 'm' } },
    });
    bad('factory.x-asf.schema.json', { profile: 1, operations: { liveSteps: 5 } });
    bad('factory.x-asf.schema.json', { profile: 1, 'x-extra': true });
    bad('repository.x-asf.schema.json', { apps: {} });
    bad('repository.x-asf.schema.json', { apps: { web: { repo: '.' } } });
    bad('repository.x-asf.schema.json', { apps: { web: { environment: '.devcontainer/devcontainer.json' } } });
    bad('harness.x-asf.schema.json', { digests: {} });
    bad('stage.x-asf.schema.json', { compose: ['card'] });
    bad('automation.x-asf.schema.json', { lane: 'backlog' });
    bad('runner.x-asf.schema.json', { isolation: 'none' });
    bad('webhook.x-asf.schema.json', { kind: 'alert', maxBodyBytes: 10 });
  });

  it('reports A1 problems as x-asf-schema diagnostics with the block path, never the value', () => {
    const [d] = checkXAsf(
      'worker-defaults.x-asf.schema.json',
      { limits: { maxTurns: 0 } },
      'factory.yaml',
      'workerDefaults.x-asf',
    );
    expect(d).toMatchObject({
      code: 'x-asf-schema',
      layer: 'schema',
      file: 'factory.yaml',
      path: 'workerDefaults.x-asf.limits.maxTurns',
    });
  });
});

/**
 * WP2c: what `x-asf.deployment` holds beyond today's DeploySchema, per §7.1: `environment` (row 10)
 * and `spikeS3.settingsMayLoadMidRun` (row 35), top-level `service.yaml` keys today, and a run
 * credential's `secret` (row 18) in place of its `file`. The service-secret entries keep their
 * legacy shape so the profile table can name (and refuse) their fields. The cross-field refinements
 * of DeploySchema have no JSON Schema form, so the shape is enough here.
 */
const CODE_HALF_DEPLOY = z
  .object({
    ...DeploySchema.shape,
    environment: z.enum(['production', 'pilot', 'local']).optional(),
    spikeS3: z.object({ settingsMayLoadMidRun: z.boolean().optional() }).strict().optional(),
    credentials: z
      .array(
        z.union([
          RunCredentialSchema.extend({
            file: RunCredentialSchema.shape.file.optional(),
            secret: SecretNameSchema.optional(),
          }),
          ClientSecretSchema,
          TokenSecretSchema,
        ]),
      )
      .max(64)
      .optional(),
  })
  .strict();

describe('plan-ofs §6.3: the zod schemas copied into @asf/api deploy.ts match the x-asf definitions', () => {
  it.skipIf(process.env.UPDATE_DEPLOYMENT_SCHEMA !== '1')(
    'writes deployment.schema.json (UPDATE_DEPLOYMENT_SCHEMA=1)',
    async () => {
      const { writeFileSync } = await import('node:fs');
      const { X_ASF_SCHEMA_DIR } = await import('./schemas.js');
      const json = JSON.parse(
        JSON.stringify(z.toJSONSchema(CODE_HALF_DEPLOY, { unrepresentable: 'any', io: 'input' })),
      );
      writeFileSync(new URL(DEPLOYMENT_SCHEMA_FILE, X_ASF_SCHEMA_DIR), `${JSON.stringify(json, null, 2)}\n`);
    },
  );

  it('deployment.schema.json is the JSON Schema of the @asf/api DeploySchema plus the code-half keys of §7.1 (generated, docs only)', () => {
    expect(readXAsfSchema(DEPLOYMENT_SCHEMA_FILE)).toEqual(
      JSON.parse(JSON.stringify(z.toJSONSchema(CODE_HALF_DEPLOY, { unrepresentable: 'any', io: 'input' }))),
    );
  });

  const sameVerdict = (schema: (typeof X_ASF_SCHEMA_FILES)[number], zod: z.ZodType, samples: readonly unknown[]) => {
    const verdicts = samples.map((v) => {
      const json = checkXAsf(schema, v, 'f', 'x').length === 0;
      expect(json, `${schema}: ${JSON.stringify(v)}`).toBe(zod.safeParse(v).success);
      return json;
    });
    expect(verdicts).toContain(true);
    expect(verdicts).toContain(false);
  };

  it('integrations[].x-asf.door is ChatDeployConfigSchema (DeployConfig.chat, verbatim)', () => {
    const door = {
      kind: 'slack',
      workspace: 'T0TEAM01',
      install: { oauthClient: 'chat-oauth', botToken: 'chat-bot', appToken: 'chat-app' },
    };
    const wrap = (d: unknown) => ({ door: d });
    const samples = [
      door,
      { ...door, channels: ['C0CHAN01', 'G0GROUP1'] },
      { ...door, channels: ['D0DM00001'] },
      { ...door, workspace: 'acme' },
      { ...door, kind: 'teams' },
      { ...door, install: { ...door.install, botToken: 'xoxb-123' } },
      { ...door, install: { ...door.install, botToken: 'Bot' } },
      { ...door, secret: 'x' },
      { ...door, channels: Array.from({ length: 51 }, (_, k) => `C0CHAN${String(k).padStart(3, '0')}`) },
    ];
    sameVerdict(
      'integration.x-asf.schema.json',
      z.object({ door: ChatDeployConfigSchema }).strict(),
      samples.map(wrap),
    );
  });

  it('runner x-asf.sandbox is the settings half of DeploySchema.sandbox (e2bUrl and apiKeyPath go to the host)', () => {
    const sandboxSchema = DeploySchema.shape.sandbox.unwrap().omit({ e2bUrl: true, apiKeyPath: true });
    const sb = {
      adapter: 'e2b',
      templateId: 'asf-runner',
      templateDigest: 'build-1',
      maxConcurrent: 1,
      mirrors: ['registry.npmjs.org'],
    };
    const samples = [
      sb,
      { ...sb, mirrors: [] },
      { ...sb, mirrors: ['10.0.0.5'] },
      { ...sb, mirrors: ['*.npmjs.org'] },
      { ...sb, mirrors: ['Registry.npmjs.org'] },
      { ...sb, maxConcurrent: 0 },
      { ...sb, maxConcurrent: 65 },
      { ...sb, templateId: 'has space' },
      { ...sb, adapter: 'docker' },
      { ...sb, e2bUrl: 'http://127.0.0.1:3000' },
    ];
    sameVerdict(
      'runner.x-asf.schema.json',
      z.object({ sandbox: sandboxSchema }).strict(),
      samples.map((s) => ({ sandbox: s })),
    );
  });

  it('workerDefaults.harness.x-asf.digests is DeploySchema.harness.digests', () => {
    const harness = DeploySchema.shape.harness.unwrap();
    const pin = `sha256:${'a'.repeat(64)}`;
    const samples = [{}, { '2.1.3': pin }, { '2.1.3': 'abc' }, { latest: pin }, { '2.1': pin }];
    sameVerdict(
      'harness.x-asf.schema.json',
      z.object({ version: z.string(), digests: harness.shape.digests }).strict(),
      samples.map((d) => ({ version: '2.1.3', digests: d })),
    );
  });
});
