import { describe, expect, it } from 'vitest';
import { factory, ensureCliBuilt } from './support/cli.js';
import { waitFor, World } from './support/world.js';
describe('dbg', () => {
  it('x', async () => {
    await ensureCliBuilt();
    const w = await World.create('dbg');
    const { key, runId } = await w.accepted();
    console.error('accepted');
    w.script('double-fork');
    const before = w.sandbox.started;
    const ticking = w.tick();
    await waitFor('live', async () => { if (w.sandbox.started === before) return false; const s = await w.item(key); return s.step?.state === 'running' && s.run?.state === 'running'; });
    console.error('live');
    await new Promise((r) => setTimeout(r, 300));
    console.error(await w.fakeSandbox.list());
    const t = setTimeout(async () => { console.error('still', JSON.stringify((await w.item(key)).run), await w.fakeSandbox.list()); }, 5000);
    const r = await factory(w, ['kill', key]);
    console.error('kill', r);
    await ticking;
    console.error('ticked');
    await w.close();
    console.error('closed');
  }, 30_000);
});
