import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SpecApi } from '@asf/api';
import { factoryStart } from '@asf/launcher';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadSpecApi, realDeps } from './real-deps.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';

const examples = fileURLToPath(new URL('../../../../docs/factory-as-code/examples/', import.meta.url));

// Null until WP-2 exports its SpecApi from `@asf/spec`; the end-to-end case below then runs.
const realSpec: SpecApi | null = await loadSpecApi().catch(() => null);

describe('real dependencies', () => {
  it('start uses the launcher package and the core pack session kit', async () => {
    const d = realDeps();
    expect(await d.loadLauncher()).toBe(factoryStart);
    const kit = await d.loadSessionKit();
    expect(kit.length).toBeGreaterThan(20);
    expect(kit.endsWith('\n')).toBe(true);
  });

  it('reads origin and HEAD of a git checkout, and null elsewhere', async () => {
    const d = realDeps();
    expect(await d.readHead(fileURLToPath(new URL('.', import.meta.url)))).toMatch(/^[0-9a-f]{40,64}$/);
    expect(await d.readOrigin('/')).toBeNull();
  });
});

describe.skipIf(realSpec === null)('validate with @asf/spec on the spec examples', () => {
  let t: TestEnv;
  beforeEach(async () => {
    t = await makeTestEnv({ spec: realSpec ?? undefined, origin: null });
  });
  afterEach(async () => {
    await t.cleanup();
  });

  for (const name of readdirSync(examples)) {
    it(`${name}: reaches a verdict (exit 0 or 1)`, async () => {
      expect([0, 1]).toContain(await t.run('validate', join(examples, name)));
    });
  }
});
