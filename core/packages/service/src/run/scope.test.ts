// The onboard step's write-scope pre-check (`scope.ts`): `AGENTS.md` files, 400 lines in all, and
// the context seed (`context/product.md`, `context/terms.md`), added only, each at most 80 lines.
import { STEP_LIMITS, STEP_WRITE_SCOPE } from '@asf/api';
import { type TarEntry, tarFromEntries } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { AGENTS_MD_LINES_MAX, CONTEXT_SEED, checkWriteScope } from './scope.js';

const file = (path: string, text: string): TarEntry => ({ path, type: 'file', content: Buffer.from(text) });
const lines = (n: number) => 'line\n'.repeat(n);
const PARENT = [file('README.md', '# app\n'), file('src/main.go', 'package main\n')];

async function check(parent: TarEntry[], after: TarEntry[]) {
  return checkWriteScope(tarFromEntries(after), parent, [...STEP_WRITE_SCOPE.onboard], {
    agentsMdLinesMax: AGENTS_MD_LINES_MAX,
    addOnly: CONTEXT_SEED,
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

  it('refuses a seed file over its cap', async () => {
    const r = await check(PARENT, [...PARENT, file('context/product.md', lines(STEP_LIMITS.contextSeedLinesMax + 1))]);
    expect(r).toMatchObject({ ok: false, reason: 'forbidden-path' });
  });

  it('refuses a change to a context file the app already has', async () => {
    const parent = [...PARENT, file('context/product.md', '# Ours\n')];
    const r = await check(parent, [...parent.slice(0, 2), file('context/product.md', '# Theirs\n')]);
    expect(r).toMatchObject({ ok: false, reason: 'forbidden-path', paths: ['context/product.md'] });
    // Unchanged, it is not a change at all.
    expect(await check(parent, [...parent, file('AGENTS.md', 'x\n')])).toMatchObject({ ok: true, changed: 1 });
  });

  it('refuses any other context file', async () => {
    for (const p of ['context/security.md', 'context/decisions/a-1.md', 'context/recent/2026-01-01-A-1.md']) {
      const r = await check(PARENT, [...PARENT, file(p, 'x\n')]);
      expect(r).toMatchObject({ ok: false, reason: 'forbidden-path', paths: [p] });
    }
  });
});
