import { fileURLToPath } from 'node:url';
import { factoryStart } from '@asf/launcher';
import { validateFactory } from '@asf/spec';
import { describe, expect, it } from 'vitest';
import { realDeps } from './real-deps.js';

describe('real dependencies', () => {
  it('start uses the launcher package; validate uses @asf/spec', async () => {
    const d = realDeps();
    expect(await d.loadLauncher()).toBe(factoryStart);
    expect(await d.loadValidator()).toBe(validateFactory);
  });

  it('reads HEAD of a git checkout, and no origin outside one', async () => {
    const d = realDeps();
    expect(await d.readHead(fileURLToPath(new URL('.', import.meta.url)))).toMatch(/^[0-9a-f]{40,64}$/);
    expect(await d.readOrigin('/')).toBeNull();
  });
});
