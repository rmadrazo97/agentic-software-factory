// The onboard step's write-scope pre-check (`scope.ts`): `AGENTS.md` files, 400 lines in all, and
// the context seed (`context/product.md`, `context/terms.md`): never over a file the app had at its
// start commit, a regular file, each at most 80 lines and 16 KB (`too-large`, as publish names it).
import { STEP_LIMITS, STEP_WRITE_SCOPE } from '@asf/api';
import { type TarEntry, tarFromEntries } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { AGENTS_MD_LINES_MAX, CONTEXT_SEED, checkWriteScope, seedExistingIn } from './scope.js';

const file = (path: string, text: string): TarEntry => ({ path, type: 'file', content: Buffer.from(text) });
const lines = (n: number) => 'line\n'.repeat(n);
const PARENT = [file('README.md', '# app\n'), file('src/main.go', 'package main\n')];

/** `start`: the app commit's checkout (the seed paths it holds are the app's own); `parent` by default. */
async function check(parent: TarEntry[], after: TarEntry[], start: TarEntry[] = parent) {
  return checkWriteScope(tarFromEntries(after), parent, [...STEP_WRITE_SCOPE.onboard], {
    agentsMdLinesMax: AGENTS_MD_LINES_MAX,
    addOnly: { ...CONTEXT_SEED, existing: seedExistingIn(start, CONTEXT_SEED.paths) },
  });
}

describe('the onboard pre-check and the context seed', () => {
  it('lets AGENTS.md and both seed files through; the seed is not in the AGENTS.md sum', async () => {
    const r = await check(PARENT, [
      ...PARENT,
      file('AGENTS.md', lines(STEP_LIMITS.agentsMdLinesMax)),
      file('context/product.md', lines(STEP_LIMITS.contextSeedLinesMax)),
      file('context/terms.md', lines(3)),
    ]);
    expect(r).toMatchObject({ ok: true, changed: 3 });
  });

  it('refuses a seed file over its line or byte cap as too-large', async () => {
    const long = await check(PARENT, [
      ...PARENT,
      file('context/product.md', lines(STEP_LIMITS.contextSeedLinesMax + 1)),
    ]);
    expect(long).toMatchObject({ ok: false, reason: 'too-large' });
    const wide = await check(PARENT, [
      ...PARENT,
      file('context/terms.md', `${'x'.repeat(STEP_LIMITS.contextSeedBytesMax)}\n`),
    ]);
    expect(wide).toMatchObject({ ok: false, reason: 'too-large' });
  });

  it('refuses a change to a context file the app already has, in any letter case', async () => {
    const parent = [...PARENT, file('context/product.md', '# Ours\n')];
    const r = await check(parent, [...PARENT, file('context/product.md', '# Theirs\n')]);
    expect(r).toMatchObject({ ok: false, reason: 'forbidden-path', paths: ['context/product.md'] });
    // Unchanged, it is not a change at all.
    expect(await check(parent, [...parent, file('AGENTS.md', 'x\n')])).toMatchObject({ ok: true, changed: 1 });
    const upper = [...PARENT, file('Context/Product.md', '# Ours\n')];
    const u = await check(upper, [...upper, file('context/product.md', '# Theirs\n')]);
    expect(u).toMatchObject({ ok: false, reason: 'forbidden-path', paths: ['context/product.md'] });
  });

  it('refuses removing the app’s own seed file', async () => {
    const parent = [...PARENT, file('context/terms.md', '# Ours\n')];
    const r = await check(parent, [...PARENT, file('AGENTS.md', 'x\n')]);
    expect(r).toMatchObject({ ok: false, reason: 'forbidden-path', paths: ['context/terms.md'] });
  });

  it('a redo may rewrite its own earlier seed: existing means at the app commit, not the parent', async () => {
    const head = [...PARENT, file('context/product.md', '# One\n')];
    const r = await check(head, [...PARENT, file('context/product.md', '# Two\n')], PARENT);
    expect(r).toMatchObject({ ok: true, changed: 1 });
  });

  it('refuses a seed symlink', async () => {
    const link: TarEntry = { path: 'context/product.md', type: 'symlink', linkTarget: '../README.md' };
    const r = await check(PARENT, [...PARENT, link]);
    expect(r).toMatchObject({ ok: false, reason: 'forbidden-path', paths: ['context/product.md'] });
  });

  it('refuses any other context file', async () => {
    for (const p of ['context/security.md', 'context/decisions/a-1.md', 'context/recent/2026-01-01-A-1.md']) {
      const r = await check(PARENT, [...PARENT, file(p, 'x\n')]);
      expect(r).toMatchObject({ ok: false, reason: 'forbidden-path', paths: [p] });
    }
  });
});
