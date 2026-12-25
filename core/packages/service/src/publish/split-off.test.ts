// Context pull request split (docs/context/context-pr-split.md, WP5; criterion 2, inv-X-2): with the
// setting off and no stored decision, a publish never loads the split module, reads no branch rules
// and writes no `context.*` row. The module is replaced by a spy that counts its loads.
import { randomUUID } from 'node:crypto';
import type { EffectiveConfig, StoredAnswers } from '@asf/api';
import type { TarEntry } from '@asf/seams';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadMap } from '../mounts.js';
import { type Env, file, REPO, setup } from './testing/helpers.js';

const loaded = vi.hoisted(() => ({ count: 0 }));
vi.mock('./split.js', () => {
  loaded.count += 1;
  const never = () => {
    throw new Error('the split module is not to be used');
  };
  return { decideSplit: never, contextBase: never, contextEntries: never, holdAndPush: never, lose: never };
});

await loadMap();

const ANSWERS: StoredAnswers = [
  { n: 1, question: 'Which currency? [Dollars]', answer: 'Euros.', remember: 'Amounts are in euros.' },
];

let env: Env | null = null;
afterEach(async () => {
  await env?.cleanup();
  env = null;
});

describe('2: the setting off, never turned on', () => {
  it.each([
    ['not set', undefined],
    ['set to false', false],
  ])('%s: no load of the split module, no rules read, no context row; the notes go in the change', async (_, on) => {
    const e = await setup({ files: { 'README.md': 'hello\n', 'src/a.ts': 'a\n' } });
    env = e;
    const c = e.config.current as EffectiveConfig;
    e.config.current = {
      ...c,
      policy: {
        ...c.policy,
        apps: { 'my-app': { triggers: ['request'], reviews: 'optional' } },
        ...(on === undefined ? {} : { context: { autoMerge: on } }),
      },
    } as EffectiveConfig;
    const id = randomUUID();
    e.store.texts.set(id, JSON.stringify(ANSWERS));
    await e.store.updateRun(e.runId, { answerTextId: id } as never);
    const brief = e.store.briefs.get(e.run().briefId);
    if (!brief) throw new Error('no brief');
    e.store.briefs.set(brief.id, { ...brief, body: { ...brief.body, questions: ['Which currency? [Dollars]'] } });
    let rulesRead = 0;
    e.forge.branchRules = async () => {
      rulesRead += 1;
      throw new Error('no rules read expected');
    };
    const edit = (f: Map<string, TarEntry>) => f.set('src/a.ts', file('src/a.ts', 'b\n'));
    expect(await e.step(edit)).toMatchObject({ kind: 'published' });
    expect(await e.step((f) => f.set('src/a.ts', file('src/a.ts', 'c\n')), 'fix')).toMatchObject({
      kind: 'published',
    });
    expect(loaded.count).toBe(0);
    expect(rulesRead).toBe(0);
    expect(e.store.logs.filter((l) => l.event.startsWith('context.'))).toEqual([]);
    expect(await e.headFile('context/decisions/ASF-7-1.md')).toContain('Amounts are in euros.');
    expect((await e.forge.listOpenPRs(REPO)).map((p) => p.headRef)).toEqual([e.run().branch]);
  });

  it('the control: with the setting on, the first publish loads it (last: a load is per file)', async () => {
    const e = await setup({ files: { 'README.md': 'hello\n', 'src/a.ts': 'a\n' } });
    env = e;
    const c = e.config.current as EffectiveConfig;
    e.config.current = { ...c, policy: { ...c.policy, context: { autoMerge: true } } } as EffectiveConfig;
    await expect(e.step((f) => f.set('src/a.ts', file('src/a.ts', 'b\n')))).rejects.toThrow('not to be used');
    expect(loaded.count).toBe(1);
  });
});
