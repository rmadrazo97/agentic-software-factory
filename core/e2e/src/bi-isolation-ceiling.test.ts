// Scenario (bi), plan-v0.6 §9, §3.6, inv-50: isolation ceilings combine by min (the strongest
// wins, default `vm`), and a Runner may not be weaker than its ceiling. A Runner with `isolation:
// container` and no local ceiling fails `factory validate` (and the service refuses to apply it);
// with a local `ceilings.isolation: container` it runs, and gets `vm` (stronger is always allowed:
// the E2B adapter delivers `vm` or nothing).
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ensureCliBuilt, factory } from './support/cli.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import { BOTH_ROUTES, factoryYaml, modelsYaml, policyYaml } from './support/repo.js';
import { World } from './support/world.js';

describe.skipIf(!hasDatabase).each(BOTH_ROUTES)('(bi) the isolation ceiling, route %s', (route) => {
  const CONTAINER_RUNNER = { route, sandbox: { isolation: 'container' } } as const;
  let w: World;
  let dir: string | undefined;
  beforeAll(ensureCliBuilt, 180_000);
  afterEach(async () => {
    await w?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  }, 30_000);
  afterAll(dropTemplates);

  async function tree(policy: string): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), 'asf-e2e-bi-'));
    await mkdir(join(root, '.factory', 'policies'), { recursive: true });
    await writeFile(join(root, '.factory', 'factory.yaml'), factoryYaml(CONTAINER_RUNNER));
    await writeFile(join(root, '.factory', 'policies', 'local.yaml'), policy);
    await writeFile(join(root, '.factory', 'models.yaml'), modelsYaml(CONTAINER_RUNNER));
    return root;
  }

  it('(bi) a container Runner fails validate without a local ceiling; with one it runs, delivered vm', async () => {
    w = await World.create(`bi_refused_${route.replace('-', '_')}`, CONTAINER_RUNNER);
    // `factory validate`: the built-in ceiling is `vm`, and `container` is weaker.
    dir = await tree(policyYaml({ route }));
    const refused = await factory(w, ['validate', dir]);
    expect(refused.code).toBe(1);
    expect(`${refused.stdout}${refused.stderr}`).toContain('ceiling-isolation');
    // The service applies nothing weaker either: its config check fails and no run could start.
    const health = await w.client.status({});
    if (health.kind !== 'factory') throw new Error('status answered without health');
    expect(health.health.config.status).toBe('fail');
    await rm(dir, { recursive: true, force: true });

    // A local policy may lower its own ceiling (a pack policy may not, inv-25): validate passes.
    dir = await tree(policyYaml({ route, sandboxCeilings: { isolation: 'container' } }));
    const ok = await factory(w, ['validate', dir]);
    expect(`${ok.stdout}${ok.stderr}`).not.toContain('ceiling-isolation');
    expect(ok.code).toBe(0);
    await w.close();

    // The run: stronger is always allowed, so the container Runner gets the microVM (`vm`).
    w = await World.create(`bi_runs_${route.replace('-', '_')}`, {
      ...CONTAINER_RUNNER,
      sandboxCeilings: { isolation: 'container' },
    });
    const { key, runId } = await w.accepted();
    await w.tick();
    const waiting = await w.item(key);
    expect(waiting.run).toMatchObject({ id: runId, state: 'waiting', waitKind: 'ci', isolation: 'vm' });
    // `config`'s sandbox block: what the adapter delivers, the lane's own value, the read-only mirror.
    expect((await w.client.config({})).sandbox).toEqual({
      adapter: w.sandbox.adapter,
      delivers: { isolation: 'vm', egress: 'package-mirrors' },
      // v0.7 (3.5): on a key route the harness runs in the microVM; on `seat`, candidate A.
      containment: route === 'seat' ? 'candidate-a' : 'in-sandbox',
      lane: { isolation: 'container', egress: 'package-mirrors', allowHosts: [] },
      mirrors: [{ host: 'registry.npmjs.org', readOnly: true }],
      injection: 'off',
    });
    await w.mergeOnApproval(key);
    expect((await w.item(key)).item.state).toBe('merged');
  }, 180_000);
});
