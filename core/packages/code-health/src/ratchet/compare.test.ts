// The one rule and the fail rules of inv-44, as a pure table, plus the summary text.
import { describe, expect, it } from 'vitest';
import { compareRatchet } from './compare.js';
import { renderSummary } from './summary.js';
import type { ToolComparison, ToolOutcome } from './types.js';

const ok = (o: Record<string, number>): ToolOutcome => ({ ok: true, counts: new Map(Object.entries(o)) });
const tool = (base: ToolOutcome, head: ToolOutcome, extra: Partial<ToolComparison> = {}): ToolComparison => ({
  tool: 'biome',
  reportOnly: false,
  base,
  head,
  headAsIs: null,
  ...extra,
});
const cmp = (...tools: ToolComparison[]) =>
  compareRatchet({ mergeBase: 'a'.repeat(40), head: 'b'.repeat(40), setup: [], tools });

describe('compareRatchet', () => {
  it.each([
    ['equal', { r: 2 }, { r: 2 }, 'green'],
    ['lower', { r: 2 }, { r: 1 }, 'green'],
    ['to zero', { r: 2 }, {}, 'green'],
    ['both empty', {}, {}, 'green'],
    ['higher', { r: 2 }, { r: 3 }, 'red'],
    ['new rule', {}, { r: 1 }, 'red'],
    ['rule at 0 at the base', { r: 0 }, { r: 1 }, 'red'],
    ['one down, one up', { r: 2, s: 1 }, { r: 1, s: 2 }, 'red'],
  ] as const)('%s -> %s', (_n, base, head, verdict) => {
    expect(cmp(tool(ok(base), ok(head))).verdict).toBe(verdict);
  });

  it('names each rising rule, up or new', () => {
    const r = cmp(tool(ok({ r: 1, s: 4 }), ok({ r: 2, s: 3, t: 1 })));
    expect(r.failures).toEqual([
      { code: 'rule-up', tool: 'biome', rule: 'r', detail: '1 -> 2' },
      { code: 'rule-new', tool: 'biome', rule: 't', detail: '0 -> 1' },
    ]);
    expect(r.rows.map((x) => [x.rule, x.verdict])).toEqual([
      ['r', 'up'],
      ['s', 'down'],
      ['t', 'new'],
    ]);
  });

  it.each([
    'tool-crash',
    'tool-timeout',
    'tool-unparsable',
    'tool-missing',
    'tool-error',
    'tool-version',
    'tool-config-missing',
  ] as const)('%s on either side is red', (failure) => {
    const bad: ToolOutcome = { ok: false, failure, detail: 'x' };
    expect(cmp(tool(bad, ok({}))).failures).toEqual([{ code: failure, tool: 'biome', side: 'base', detail: 'x' }]);
    expect(cmp(tool(ok({}), bad)).failures).toEqual([{ code: failure, tool: 'biome', side: 'head', detail: 'x' }]);
    expect(cmp(tool(ok({}), ok({}), { headAsIs: bad })).verdict).toBe('red');
  });

  it('a negative or fractional count is unparsable', () => {
    expect(cmp(tool(ok({ r: -1 }), ok({}))).failures[0]?.code).toBe('tool-unparsable');
    expect(cmp(tool(ok({}), ok({ r: 0.5 }))).failures[0]?.code).toBe('tool-unparsable');
  });

  it("the head's own protected files hiding findings is red; making more is not", () => {
    const hide = cmp(tool(ok({ r: 2 }), ok({ r: 2 }), { headAsIs: ok({ r: 0 }) }));
    expect(hide.failures).toEqual([
      { code: 'head-files-hide', tool: 'biome', rule: 'r', side: 'head-as-is', detail: '2 -> 0' },
    ]);
    expect(cmp(tool(ok({ r: 2 }), ok({ r: 2 }), { headAsIs: ok({ r: 5 }) })).verdict).toBe('green');
  });

  it('a report-only tool never fails: rises and failures are notes', () => {
    const r = cmp(
      tool(ok({ r: 1 }), ok({ r: 9 }), { tool: 'jscpd', reportOnly: true }),
      tool({ ok: false, failure: 'tool-crash', detail: 'x' }, ok({}), { tool: 'jscpd2', reportOnly: true }),
    );
    expect(r.verdict).toBe('green');
    expect(r.notes.map((n) => n.code)).toEqual(['rule-up', 'tool-crash']);
    expect(r.rows[0]).toMatchObject({ reportOnly: true, verdict: 'up' });
  });

  it('setup failures are red; no merge base is red; no tool is red', () => {
    expect(compareRatchet({ mergeBase: null, head: null, setup: [], tools: [] }).failures.map((f) => f.code)).toEqual([
      'no-base',
    ]);
    expect(
      compareRatchet({ mergeBase: 'a', head: 'b', setup: [{ code: 'no-config' }], tools: [] }).failures.map(
        (f) => f.code,
      ),
    ).toEqual(['no-config']);
    expect(compareRatchet({ mergeBase: 'a', head: 'b', setup: [], tools: [] }).failures.map((f) => f.code)).toEqual([
      'no-tools',
    ]);
  });
});

describe('renderSummary', () => {
  it('prints base -> head per rule, the verdict and each failure', () => {
    const text = renderSummary(
      cmp(
        tool(ok({ 'lint/a/b': 2, 'lint/c/d': 1 }), ok({ 'lint/a/b': 3 })),
        tool(ok({}), ok({ 'clones/typescript': 1 }), { tool: 'jscpd', reportOnly: true }),
      ),
    );
    expect(text).toBe(
      [
        '## code-health: fail',
        '',
        'Merge base `aaaaaaaaaaaa` → head `bbbbbbbbbbbb`.',
        '',
        '| Tool | Rule | Base | Head | |',
        '|---|---|---:|---:|---|',
        '| biome | `lint/a/b` | 2 | 3 | higher: fails |',
        '| biome | `lint/c/d` | 1 | 0 | lower |',
        '| jscpd | `clones/typescript` | 0 | 1 | new (report only) |',
        '',
        '**Fails:**',
        '- rule-up · biome · lint/a/b: 2 -> 3',
        '',
        '**Report only (does not fail):**',
        '- rule-new · jscpd · clones/typescript: 0 -> 1',
        '',
      ].join('\n'),
    );
  });

  it('says so when nothing was found', () => {
    expect(renderSummary(cmp(tool(ok({}), ok({}))))).toContain('## code-health: pass\n\nMerge base');
    expect(renderSummary(cmp(tool(ok({}), ok({}))))).toContain('No findings on either side.');
  });
});
