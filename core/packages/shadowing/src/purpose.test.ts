// No per-person scoring anywhere: shadowing describes work, never a worker.

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildDraftBundle } from './bundle.js';
import { assertNoPersonMeasures, findPersonMeasures, PERSON_MEASURE_KEY, PurposeLimitError } from './purpose.js';
import { draft } from './testing/draft.js';
import { gate, SUBJECT, TASK } from './testing/fixtures.js';

describe('the purpose-limit guard', () => {
  it('finds per-person measure keys at any depth', () => {
    const v = {
      steps: [{ text: 'x', durationSec: 12 }],
      people: { a: { productivityScore: 3, rank: 1 } },
      mood: 'tense',
      sentiment: 0.2,
      keystrokesPerMinute: 80,
    };
    expect(findPersonMeasures(v).sort()).toEqual(
      [
        '$.steps[0].durationSec',
        '$.people.a.productivityScore',
        '$.people.a.rank',
        '$.mood',
        '$.sentiment',
        '$.keystrokesPerMinute',
      ].sort(),
    );
    expect(() => assertNoPersonMeasures(v)).toThrow(PurposeLimitError);
  });

  it('allows a source timestamp and a struck-step count', () => {
    expect(findPersonMeasures({ source: { atSec: 61 }, struckSteps: 1, takes: 2 })).toEqual([]);
  });
});

describe('the bundle carries no per-person measure', () => {
  it('has no measure key anywhere', () => {
    const r = buildDraftBundle({ gate: gate(), task: TASK, draft: draft() });
    if (!r.ok) throw new Error('fixture');
    expect(findPersonMeasures(r.value)).toEqual([]);
  });

  it('refuses a draft that tries to add one (strict schemas)', () => {
    for (const extra of [{ score: 4 }, { durationSec: 300 }, { authorMetrics: { steps: 9 } }]) {
      const r = buildDraftBundle({ gate: gate(), task: TASK, draft: { ...draft(), ...extra } as never });
      expect(r.ok).toBe(false);
    }
    const step = { text: 'x', source: { kind: 'tool-call', ref: 't' }, elapsedMs: 900 };
    expect(buildDraftBundle({ gate: gate(), task: TASK, draft: draft({ steps: [step as never] }) }).ok).toBe(false);
  });

  it('labels variants A, B, never by name', () => {
    const r = buildDraftBundle({
      gate: gate(),
      task: TASK,
      draft: draft({ variants: [{ label: 'Ana', summary: 'her way' }] as never, chosenVariant: undefined }),
    });
    expect(r.ok).toBe(false);
  });

  it('keeps the person shadowed out of every file and pull-request text', () => {
    const r = buildDraftBundle({ gate: gate(), task: TASK, draft: draft() });
    if (!r.ok) throw new Error('fixture');
    for (const pr of r.value.pullRequests) {
      expect(pr.title).not.toContain(SUBJECT);
      expect(pr.body).not.toContain(SUBJECT);
      for (const f of pr.files) expect(f.content).not.toContain(SUBJECT);
    }
    expect(r.value.pullRequests[0]?.body).not.toMatch(/\b(duration|minutes taken|faster|slower|score)\b/i);
  });
});

describe('no shipped source declares a per-person measure', () => {
  it('holds for every identifier outside purpose.ts', async () => {
    const dir = fileURLToPath(new URL('.', import.meta.url));
    const files = (await readdir(dir)).filter(
      (f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'purpose.ts',
    );
    expect(files.length).toBeGreaterThan(5);
    const hits: string[] = [];
    for (const f of files) {
      const code = (await readFile(join(dir, f), 'utf8'))
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
        .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
        .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
        .replace(/`(?:[^`\\]|\\.)*`/g, '``');
      for (const id of code.match(/[A-Za-z_$][\w$]*/g) ?? []) {
        if (PERSON_MEASURE_KEY.test(id)) hits.push(`${f}: ${id}`);
      }
    }
    expect(hits).toEqual([]);
  });
});
