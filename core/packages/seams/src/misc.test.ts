import { describe, expect, it } from 'vitest';
import { FakeClock } from './fakes/clock.js';
import { mask, noopTelemetry, readTar, systemClock, tarFromEntries } from './index.js';

describe('seams misc', () => {
  it('re-exports the one mask', () => {
    expect(mask('ghp_0123456789abcdefghijABCDEFGHIJ')).toBe('[github-token]');
  });
  it('noop telemetry accepts every call', () => {
    expect(() => noopTelemetry.event({ event: 'gate.refused' })).not.toThrow();
  });
  it('fake clock drives sleep', async () => {
    const c = new FakeClock('2026-11-30T00:00:00Z');
    let woke = false;
    const p = c.sleep(1000).then(() => {
      woke = true;
    });
    c.advance(999);
    await Promise.resolve();
    expect(woke).toBe(false);
    c.advance(1);
    await p;
    expect(c.now().toISOString()).toBe('2026-11-30T00:00:01.000Z');
    expect(systemClock.now()).toBeInstanceOf(Date);
  });
  it('tar round-trips files, links and directories', async () => {
    const entries = await readTar(
      tarFromEntries([
        { path: 'd', type: 'directory' },
        { path: 'd/a', type: 'file', content: Buffer.from([0, 1, 2]), mode: 0o755 },
        { path: 'l', type: 'symlink', linkTarget: 'd/a' },
      ]),
    );
    expect(entries.map((e) => [e.path, e.type])).toEqual([
      ['d', 'directory'],
      ['d/a', 'file'],
      ['l', 'symlink'],
    ]);
  });
});
