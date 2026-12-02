// inv-X-1 and X-2 as far as this package can hold them alone: importing it starts nothing (no
// socket, timer or request), it adds no third-party production dependency beyond what the default
// image already has (zod, via api), and it imports no Slack SDK. The snapshot halves of X-1 and the
// start-up test of X-2 belong to the wiring agent (request file §7).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

describe('off by default', () => {
  it('importing the package makes no request and sets no timer', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const timer = vi.spyOn(globalThis, 'setTimeout');
    const interval = vi.spyOn(globalThis, 'setInterval');
    const mod = await import('./index.js');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(timer).not.toHaveBeenCalled();
    expect(interval).not.toHaveBeenCalled();
    expect(mod.resolveChat(undefined, { accept: undefined, credentialKind: () => null })).toBeNull();
    vi.restoreAllMocks();
  });

  it('depends on api and zod only (both already in the default image)', () => {
    const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(Object.keys(pkg.dependencies).sort()).toEqual(['@asf/api', 'zod']);
  });

  it('imports no Slack SDK and no other workspace package in shipped code', () => {
    const files = [
      'channels',
      'commands',
      'config',
      'door',
      'external-status',
      'inbound',
      'index',
      'install',
      'link',
      'link-page',
      'contract',
      'secrets',
      'slack-web',
      'templates',
    ];
    for (const f of files) {
      const src = readFileSync(fileURLToPath(new URL(`./${f}.ts`, import.meta.url)), 'utf8');
      const imports = [...src.matchAll(/from '([^']+)'/g)].map((m) => m[1] as string);
      for (const i of imports)
        expect(i.startsWith('.') || i === '@asf/api' || i === 'zod' || i.startsWith('node:')).toBe(true);
    }
  });
});
