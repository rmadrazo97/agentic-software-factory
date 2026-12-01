import { generateKeyPairSync } from 'node:crypto';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseServiceConfig } from './config.js';
import type { Module, ServiceContext } from './context.js';
import {
  createAdapters,
  defaultServiceParts,
  importServiceModule,
  MODULE_EXPORTS,
  type ModuleImporter,
  ModuleWiringError,
  SEAT_ROUTE,
  vmChannel,
} from './wiring.js';

let dir: string;
let keyPath: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'asf-wp10-wiring-'));
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  keyPath = join(dir, 'app.pem');
  await writeFile(keyPath, privateKey.export({ type: 'pkcs1', format: 'pem' }));
  await chmod(keyPath, 0o600);
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const config = (privateKeyPath: string) =>
  parseServiceConfig({
    controlRepo: 'octo/my-app',
    owner: { login: 'octo', id: 4242 },
    githubApp: { appId: 12, clientId: 'Iv1.abc123', privateKeyPath },
    postgres: { url: 'postgresql://asf@localhost/asf?host=/run/pg' },
    vm: { sshTarget: 'asf-ctl@lima-asf', sshKeyPath: '/home/octo/.lima/_config/user' },
    harnessBinaryPath: '/opt/asf/harness/2.1.7/claude',
    apiTokenPath: '/home/octo/.config/asf/api-token',
  });

describe('createAdapters', () => {
  it('maps the config to the poc-vm sandbox, the claude harness and route seat, with no network call', async () => {
    const a = await createAdapters(config(keyPath), { mirrorRoot: join(dir, 'mirrors') });
    expect(a.sandbox.adapter).toBe('poc-vm');
    expect(a.sandbox.delivers()).toEqual({ isolation: 'poc-vm', egress: 'open' });
    expect(a.harness.type).toBe('claude-code');
    expect(a.route).toBe(SEAT_ROUTE);
    expect(a.route.countsSpend).toBe(false);
    expect(await a.route.prepare({ runId: 'r' })).toEqual({ env: {} });
    expect(a.apiToken).toBeUndefined();
  });

  it('without an identity client every user session is refused before any call (review M1)', async () => {
    const a = await createAdapters(config(keyPath), { mirrorRoot: join(dir, 'mirrors') });
    await expect(a.forge.verifyUserSession('ghu_ownerDeviceFlowToken0001')).rejects.toMatchObject({
      code: 'bad-token',
    });
  });

  it("isolation review 8: the VM channel reads the factory's ssh config, never the owner's ~/.ssh/config", () => {
    const flag = (argv: readonly string[]) => argv[argv.indexOf('-F') + 1];
    const withFile = config(keyPath);
    const factoryFile = vmChannel({
      ...withFile,
      vm: { ...withFile.vm, sshConfigPath: '/home/octo/.config/asf/ssh_config' },
    }).prefix;
    expect(factoryFile).toContain('-F');
    expect(flag(factoryFile)).toBe('/home/octo/.config/asf/ssh_config');
    // No config path: no config file at all (`-F none`), so a `Host *` block cannot apply.
    const none = vmChannel(config(keyPath)).prefix;
    expect(flag(none)).toBe('none');
    expect(none.filter((a) => a === '-F')).toHaveLength(1);
    expect(none.at(-1)).toBe('asf-ctl@lima-asf');
  });

  it('refuses an App key file wider than 0600', async () => {
    const wide = join(dir, 'wide.pem');
    await writeFile(wide, 'not a key');
    await chmod(wide, 0o644);
    await expect(createAdapters(config(wide))).rejects.toMatchObject({ code: 'mode' });
  });
});

const theCtx = {} as ServiceContext;
const ctx = () => theCtx;
const aModule = (name: Module['name']): Module => ({ name, register() {} });
const run = {
  module: aModule('run'),
  steps: { runStep: async () => ({}), holdLive: async () => ({}) },
  control: { kill: async () => {}, pause: async () => {}, resume: async () => {}, paused: async () => false },
  stepInputs: { forRunToken: async () => null, forSession: async () => null },
  parked: { park: async () => {} },
  isLive: () => false,
};
const recovery = { sweep: async () => ({ requeued: 0, failed: 0 }) };
const controlPublisher = { publishOnboarding: async () => ({}) };
const programs = { spawn: async () => ({ keys: [] }) };
const session = {
  module: aModule('session'),
  sessionLane: { snapshot: async () => ({}) },
  handover: { resolveStart: async () => ({}) },
};
const reviewer = { reviewHead: async () => ({}) };

function importer(over: Record<string, Record<string, unknown>> = {}): ModuleImporter {
  const table: Record<string, Record<string, unknown>> = {
    [MODULE_EXPORTS.intake.path]: { intakeModule: aModule('intake') },
    [MODULE_EXPORTS.run.path]: {
      createRunParts: (c: unknown) => {
        expect(c).toBe(ctx);
        return run;
      },
    },
    [MODULE_EXPORTS.publish.path]: {
      createPublisher: (c: unknown) => {
        expect(c).toBe(theCtx);
        return { checkout: async () => {}, publishStep: async () => {} };
      },
    },
    [MODULE_EXPORTS.review.path]: {
      createReviewModule: () => aModule('review'),
      createReviewer: (c: unknown) => {
        expect(c).toBe(theCtx);
        return reviewer;
      },
    },
    [MODULE_EXPORTS.session.path]: {
      createSessionParts: (c: unknown) => {
        // A getter, like the run parts: the session parts read the context only when they work.
        expect(c).toBe(ctx);
        return session;
      },
    },
    [MODULE_EXPORTS.gates.path]: {
      createGates: (c: unknown) => {
        expect(c).toBe(theCtx);
        return { ciCheck: async () => {}, tier: () => {} };
      },
    },
    [MODULE_EXPORTS.recovery.path]: {
      recoveryModule: aModule('recovery'),
      createRecovery: (c: unknown, live: unknown) => {
        // A getter, and the run parts' live check: the sweep never touches a live run.
        expect(c).toBe(ctx);
        expect(live).toBe(run.isLive);
        return recovery;
      },
    },
    [MODULE_EXPORTS.onboard.path]: {
      onboardModule: aModule('onboard'),
      createControlPublisher: () => controlPublisher,
    },
    [MODULE_EXPORTS.program.path]: {
      createPrograms: (d: { specs: unknown }) => {
        expect(d.specs).toBe('spec-source');
        return programs;
      },
      textSpecSource: () => 'spec-source',
    },
    [MODULE_EXPORTS.observe.path]: { observeModule: aModule('observe') },
    ...over,
  };
  return async (path) => {
    const m = table[path];
    if (!m) throw new Error('not found');
    return m;
  };
}

describe('defaultServiceParts', () => {
  it('assembles WP-11..14 and the v0.2 session parts from their exports', async () => {
    const parts = await defaultServiceParts(importer())(ctx);
    expect(parts.modules.map((m) => m.name)).toEqual([
      'recovery',
      'intake',
      'run',
      'session',
      'review',
      'onboard',
      'observe',
    ]);
    expect(parts.steps).toBe(run.steps);
    expect(parts.control).toBe(run.control);
    expect(parts.stepInputs).toBe(run.stepInputs);
    expect(parts.sessionLane).toBe(session.sessionLane);
    expect(parts.handover).toBe(session.handover);
    expect(parts.reviewer).toBe(reviewer);
    // v0.3: the six parts, never NotWired placeholders.
    expect(parts.recovery).toBe(recovery);
    expect(parts.parked).toBe(run.parked);
    expect(parts.controlPublisher).toBe(controlPublisher);
    expect(parts.programs).toBe(programs);
  });

  it('v0.3: fails closed without the recovery, onboard or program parts, or the live check', async () => {
    await expect(defaultServiceParts(importer({ [MODULE_EXPORTS.recovery.path]: {} }))(ctx)).rejects.toThrow(
      /does not export recoveryModule/,
    );
    await expect(
      defaultServiceParts(importer({ [MODULE_EXPORTS.onboard.path]: { onboardModule: aModule('onboard') } }))(ctx),
    ).rejects.toThrow(/does not export createControlPublisher/);
    await expect(
      defaultServiceParts(importer({ [MODULE_EXPORTS.program.path]: { createPrograms: () => programs } }))(ctx),
    ).rejects.toThrow(/does not export textSpecSource/);
    await expect(
      defaultServiceParts(importer({ [MODULE_EXPORTS.run.path]: { createRunParts: () => ({ ...run, isLive: 1 }) } }))(
        ctx,
      ),
    ).rejects.toThrow(/isLive/);
  });

  it('takes a module object as well as a module factory', async () => {
    const parts = await defaultServiceParts(
      importer({
        [MODULE_EXPORTS.review.path]: { createReviewModule: aModule('review'), createReviewer: () => reviewer },
      }),
    )(ctx);
    expect(parts.modules.map((m) => m.name)).toEqual([
      'recovery',
      'intake',
      'run',
      'session',
      'review',
      'onboard',
      'observe',
    ]);
  });

  it('fails closed on a missing folder, export or method', async () => {
    await expect(defaultServiceParts(importer({ [MODULE_EXPORTS.review.path]: {} }))(ctx)).rejects.toThrow(
      /does not export createReviewModule/,
    );
    await expect(
      defaultServiceParts(importer({ [MODULE_EXPORTS.gates.path]: { createGates: () => ({ tier: () => {} }) } }))(ctx),
    ).rejects.toBeInstanceOf(ModuleWiringError);
    await expect(
      defaultServiceParts(async (p) => {
        if (p === MODULE_EXPORTS.run.path) throw new Error('missing');
        return importer()(p);
      })(ctx),
    ).rejects.toThrow(/could not be loaded/);
  });

  it('v0.2: fails closed without the session parts or the Reviewer (never NotWired placeholders)', async () => {
    await expect(defaultServiceParts(importer({ [MODULE_EXPORTS.session.path]: {} }))(ctx)).rejects.toThrow(
      /does not export createSessionParts/,
    );
    await expect(
      defaultServiceParts(
        importer({ [MODULE_EXPORTS.session.path]: { createSessionParts: () => ({ ...session, handover: {} }) } }),
      )(ctx),
    ).rejects.toThrow(/handover does not implement resolveStart/);
    await expect(
      defaultServiceParts(
        importer({ [MODULE_EXPORTS.session.path]: { createSessionParts: () => ({ ...session, module: {} }) } }),
      )(ctx),
    ).rejects.toThrow(/createSessionParts\(\)\.module is not a Module/);
    await expect(
      defaultServiceParts(importer({ [MODULE_EXPORTS.review.path]: { createReviewModule: aModule('review') } }))(ctx),
    ).rejects.toThrow(/does not export createReviewer/);
    await expect(
      defaultServiceParts(
        importer({
          [MODULE_EXPORTS.review.path]: { createReviewModule: aModule('review'), createReviewer: () => ({}) },
        }),
      )(ctx),
    ).rejects.toThrow(/reviewer does not implement reviewHead/);
  });

  it('serves each module folder by its MODULE_EXPORTS path, and nothing else', async () => {
    const intake = await importServiceModule(MODULE_EXPORTS.intake.path);
    expect((intake.intakeModule as Module | undefined)?.name).toBe('intake');
    await expect(importServiceModule('./wiring.js')).rejects.toThrow(/not a module folder/);
  });

  it('assembles the real WP-11..14 modules and the v0.2 session parts', async () => {
    const parts = await defaultServiceParts()(ctx);
    expect(parts.modules.map((m) => m.name).sort()).toEqual([
      'intake',
      'observe',
      'onboard',
      'recovery',
      'review',
      'run',
      'session',
    ]);
    expect(typeof parts.sessionLane.snapshot).toBe('function');
    expect(typeof parts.handover.resolveStart).toBe('function');
    expect(typeof parts.reviewer.reviewHead).toBe('function');
  });
});
