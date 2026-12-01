import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { factoryStart } from '@asf/launcher';
import { validateFactory } from '@asf/spec';
import { describe, expect, it } from 'vitest';
import { isInteractive, prompt, realDeps } from './real-deps.js';

describe('real dependencies', () => {
  it('start uses the launcher package; validate uses @asf/spec', async () => {
    const d = realDeps();
    expect(await d.loadLauncher()).toBe(factoryStart);
    expect(await d.loadValidator()).toBe(validateFactory);
  });

  it('never reads a typed key from piped input: `printf ASF-7 | factory accept` gets no answer (review M2)', async () => {
    const piped = Object.assign(new PassThrough(), { isTTY: undefined });
    piped.end('ASF-7\n');
    expect(await prompt('Type ASF-7: ', piped, { isTTY: true })).toBeNull();
    const tty = Object.assign(new PassThrough(), { isTTY: true });
    tty.end('ASF-7\n');
    // stdout piped (e.g. `| tee`) is refused too.
    expect(await prompt('Type ASF-7: ', tty, { isTTY: false })).toBeNull();
    expect(isInteractive({ isTTY: true }, { isTTY: true })).toBe(true);
    expect(isInteractive({}, { isTTY: true })).toBe(false);
    expect(isInteractive({ isTTY: true }, {})).toBe(false);
  });

  it('reads HEAD of a git checkout, and no origin outside one', async () => {
    const d = realDeps();
    expect(await d.readHead(fileURLToPath(new URL('.', import.meta.url)))).toMatch(/^[0-9a-f]{40,64}$/);
    expect(await d.readOrigin('/')).toBeNull();
  });
});
