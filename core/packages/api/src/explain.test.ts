// AU-20: the `visual:explain` data. Each refusal of `explainProblem` (one case per rule), the
// depth-unrolled JSON Schema (no recursive reference, equal to the file the pack ships), the
// output-field split (absent = untouched, so a default install validates as before), and the data
// block escaping the viewer page relies on.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createApiClient } from './client.js';
import {
  EXPLAIN_LIMITS,
  EXPLAIN_OUTPUT_PROPERTY,
  EXPLAIN_RULES,
  type ExplainDoc,
  type ExplainNode,
  type ExplainRule,
  embedJson,
  explainJsonSchema,
  explainOutputJsonSchema,
  explainProblem,
  explainRefs,
  explainSchemaDocument,
  explainTextProblem,
  splitExplain,
  withExplainOutput,
} from './explain.js';
import { stepOutputJsonSchema } from './steps.js';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const LS = String.fromCharCode(0x2028);

const leaf = (id: string, extra: Partial<ExplainNode> = {}): ExplainNode => ({
  id,
  label: `Box ${id}`,
  kind: 'step',
  explain: 'Does one thing.',
  ...extra,
});
function doc(root: Partial<ExplainNode> = {}, top: Partial<ExplainDoc> = {}): ExplainDoc {
  return {
    version: 1,
    title: 'Pay an invoice',
    summary: 'A customer pays an open invoice.',
    root: {
      id: 'root',
      label: 'Pay',
      kind: 'block',
      explain: 'The whole feature.',
      children: [leaf('a'), leaf('b')],
      flow: [{ from: 'a', to: 'b' }],
      ...root,
    },
    ...top,
  };
}
const ok = { prFiles: null };
const rule = (raw: unknown, opts: { prFiles: readonly string[] | null } = ok): ExplainRule | null =>
  explainProblem(raw, opts)?.rule ?? null;

/** A chain of `n` levels: root > c1 > c2 ... */
function chain(levels: number): ExplainDoc {
  let n: ExplainNode = leaf(`l${levels}`);
  for (let i = levels - 1; i >= 2; i--) n = { ...leaf(`l${i}`, { kind: 'block' }), children: [n] };
  return doc({ children: [n], flow: undefined });
}

describe('explainProblem: a document that keeps every rule', () => {
  it('passes, with or without a pull request', () => {
    expect(explainProblem(doc(), ok)).toBeNull();
    expect(explainProblem(doc(), { prFiles: ['src/a.ts'] })).toBeNull();
    expect(explainProblem(chain(EXPLAIN_LIMITS.depth), ok)).toBeNull();
  });

  it('the skill’s own example and the shipped autonomy example pass', () => {
    const skill = readFileSync(`${ROOT}packs/visual/skills/explain/SKILL.md`, 'utf8');
    const example = /```json\n([\s\S]*?)\n```/.exec(skill)?.[1] ?? '';
    expect(explainProblem(JSON.parse(example), ok)).toBeNull();
    const autonomy = JSON.parse(readFileSync(`${ROOT}packs/visual/examples/autonomy.explain.json`, 'utf8'));
    const files = [...new Set(explainRefs(autonomy).map((r) => r.file))];
    expect(explainProblem(autonomy, { prFiles: files })).toBeNull();
    // Real files and lines of this repository.
    for (const r of explainRefs(autonomy)) {
      const lines = readFileSync(`${ROOT}${r.file}`, 'utf8').split('\n');
      expect(r.end, r.file).toBeLessThanOrEqual(lines.length);
    }
  });
});

describe('explainProblem: each refusal', () => {
  const cases: [ExplainRule, unknown, { prFiles: readonly string[] | null }?][] = [
    ['not-an-object', '{"version":1}'],
    [
      'too-large',
      doc({
        detail: 'x'.repeat(1200),
        children: Array.from({ length: 60 }, (_, i) => leaf(`n${i}`, { detail: 'y'.repeat(1200) })),
        flow: undefined,
      }),
    ],
    ['too-deep', chain(EXPLAIN_LIMITS.depth + 1)],
    [
      'too-many-nodes',
      doc({ children: Array.from({ length: EXPLAIN_LIMITS.nodes }, (_, i) => leaf(`n${i}`)), flow: undefined }),
    ],
    ['unknown-field', { ...doc(), html: '<b>x</b>' }],
    ['unknown-field', doc({ children: [{ ...leaf('a'), code: 'const x = 1;' } as ExplainNode, leaf('b')] })],
    ['too-long', doc({ label: 'x'.repeat(EXPLAIN_LIMITS.label + 1) })],
    ['shape', doc({ kind: 'diagram' as never })],
    ['shape', doc({ id: 'Not A Slug' })],
    ['unsafe-char', doc({ explain: 'hidden\u200bspace' })],
    ['unsafe-char', doc({ explain: `line${LS}separator` })],
    ['unsafe-char', doc({ explain: 'bidi \u202e trick' })],
    ['line-break', doc({ label: 'two\nlines' })],
    ['html', doc({ explain: 'Shows <b>bold</b> text.' })],
    ['html', doc({ label: '</script><img src=x onerror=alert(1)>' })],
    ['html', doc({ explain: 'Tom &amp; Jerry' })],
    ['markdown-link', doc({ explain: 'See [the docs](docs/x.md).' })],
    ['markdown-link', doc({ explain: 'See [the docs][ref].' })],
    ['url', doc({ explain: 'Calls https://api.example.com/pay.' })],
    ['url', doc({ detail: 'Visit www.example.com' })],
    ['url', doc({ explain: 'javascript:alert(1)' })],
    ['mention', doc({ explain: 'Ask @octocat to review.' })],
    ['mention', doc({ detail: 'Owned by @org/team.' })],
    ['duplicate-id', doc({ children: [leaf('a'), leaf('a')], flow: undefined })],
    ['flow-endpoint', doc({ flow: [{ from: 'a', to: 'nowhere' }] })],
    [
      'flow-endpoint',
      doc({
        children: [{ ...leaf('a', { kind: 'block' }), children: [leaf('a1')] }, leaf('b')],
        flow: [{ from: 'a1', to: 'b' }],
      }),
    ],
    ['flow-self', doc({ flow: [{ from: 'a', to: 'a' }] })],
    [
      'flow-duplicate',
      doc({
        flow: [
          { from: 'a', to: 'b' },
          { from: 'a', to: 'b' },
        ],
      }),
    ],
    ['html', doc({ flow: [{ from: 'a', to: 'b', label: '<i>then</i>' }] })],
    [
      'too-many-refs',
      doc({
        children: Array.from({ length: 11 }, (_, i) =>
          leaf(`n${i}`, {
            refs: Array.from({ length: 6 }, (_, j) => ({ file: 'src/a.ts', start: j + 1, end: j + 1 })),
          }),
        ),
        flow: undefined,
      }),
      { prFiles: ['src/a.ts'] },
    ],
    ['ref-path', doc({ refs: [{ file: '../etc/passwd', start: 1, end: 2 }] }), { prFiles: ['../etc/passwd'] }],
    ['ref-path', doc({ refs: [{ file: '/abs/path.ts', start: 1, end: 2 }] }), { prFiles: ['/abs/path.ts'] }],
    ['ref-range', doc({ refs: [{ file: 'src/a.ts', start: 9, end: 3 }] }), { prFiles: ['src/a.ts'] }],
    [
      'ref-range',
      doc({ refs: [{ file: 'src/a.ts', start: 1, end: 1 + EXPLAIN_LIMITS.refLines }] }),
      { prFiles: ['src/a.ts'] },
    ],
    ['shape', doc({ refs: [{ file: 'src/a.ts', start: 0, end: 3 }] }), { prFiles: ['src/a.ts'] }],
    ['ref-without-pr', doc({ refs: [{ file: 'src/a.ts', start: 1, end: 3 }] })],
    ['ref-not-in-pr', doc({ refs: [{ file: 'src/other.ts', start: 1, end: 3 }] }), { prFiles: ['src/a.ts'] }],
  ];
  it.each(cases)('%s', (expected, raw, opts) => {
    expect(rule(raw, opts ?? ok)).toBe(expected);
  });

  it('covers every rule code', () => {
    expect(new Set(cases.map((c) => c[0]))).toEqual(new Set(EXPLAIN_RULES));
  });

  it('says where, as a fixed path of keys and indexes', () => {
    expect(explainProblem(doc({ children: [leaf('a'), leaf('b', { label: 'a <b>' })] }), ok)).toEqual({
      rule: 'html',
      at: 'root.children.1.label',
    });
  });

  it('a plain email address, a scoped word and arrows in prose are not refused', () => {
    expect(explainTextProblem('Mail support at help@example.org, then a -> b.', true)).toBeNull();
    expect(explainTextProblem('Fails when x < 3 or y > 4.', true)).toBeNull();
  });
});

describe('the output field', () => {
  it('absent (not offered): the output is untouched, so the strict parse refuses `explain` as today', () => {
    const out = { verdict: 'pass', explain: doc() };
    expect(splitExplain(out, false)).toEqual({ rest: out, explain: null });
  });

  it('offered: `explain` is split off, raw', () => {
    const d = doc();
    expect(splitExplain({ a: 1, explain: d }, true)).toEqual({ rest: { a: 1 }, explain: d });
    expect(splitExplain({ a: 1 }, true)).toEqual({ rest: { a: 1 }, explain: null });
  });

  it('the schema adds one optional property to the step’s own, with no recursive reference', () => {
    for (const kind of ['triage', 'spec', 'verify'] as const) {
      const base = stepOutputJsonSchema(kind);
      const s = explainOutputJsonSchema(kind);
      expect(Object.keys(s.properties as object).sort()).toEqual(
        [...Object.keys(base.properties as object), 'explain'].sort(),
      );
      expect(s.required).toEqual(base.required);
    }
    expect(JSON.stringify(explainJsonSchema())).not.toContain('$ref');
    // AU-20 review L4: the harness gets `explain` loosely typed (any value), never the strict schema:
    // an explainer that breaks a cap must not fail the step at the harness; the service checks it.
    expect(withExplainOutput({ type: 'object' }).properties).toEqual({ explain: { ...EXPLAIN_OUTPUT_PROPERTY } });
    expect(Object.keys(EXPLAIN_OUTPUT_PROPERTY)).toEqual(['description']);
  });

  it('the pack ships the same schema as a file', () => {
    const file = JSON.parse(readFileSync(`${ROOT}packs/visual/viewer/explain.schema.json`, 'utf8'));
    expect(file).toEqual(explainSchemaDocument());
  });
});

describe('embedJson (the viewer page’s data block)', () => {
  it('nothing in a string can end the block, open a comment or break a script line', () => {
    const nasty = `</script><img src=x onerror=alert(1)><!-- & ${LS} ${String.fromCharCode(0x2029)} $' $&`;
    const out = embedJson({ label: nasty });
    expect(out).not.toMatch(/[<>&]/);
    expect(out).not.toContain(LS);
    expect(out).not.toContain(String.fromCharCode(0x2029));
    expect(JSON.parse(out)).toEqual({ label: nasty });
  });
});

describe('the client’s explainPage (GET, HTML only)', () => {
  const client = (res: () => Response, seen: { url?: string; auth?: string } = {}) =>
    createApiClient({
      baseUrl: 'http://127.0.0.1:7461',
      apiToken: 'T'.repeat(48),
      door: { kind: 'cli' },
      fetch: (async (url: URL, init: RequestInit) => {
        seen.url = String(url);
        seen.auth = (init.headers as Record<string, string>).authorization;
        return res();
      }) as unknown as typeof fetch,
    });

  it('fetches the page with the door token and returns its HTML', async () => {
    const seen: { url?: string; auth?: string } = {};
    const c = client(
      () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html; charset=utf-8' } }),
      seen,
    );
    expect(await c.explainPage?.('ASF-7')).toBe('<!doctype html>');
    expect(seen.url).toBe('http://127.0.0.1:7461/v1/items/ASF-7/explain');
    expect(seen.auth).toBe(`Bearer ${'T'.repeat(48)}`);
  });

  it('refuses a bad key before sending, a non-HTML answer, and passes the service’s error', async () => {
    const html = client(() => new Response('x', { headers: { 'content-type': 'text/html' } }));
    await expect(html.explainPage?.('../x')).rejects.toMatchObject({ code: 'invalid-input' });
    const json = client(() => new Response('{}', { headers: { 'content-type': 'application/json' } }));
    await expect(json.explainPage?.('ASF-7')).rejects.toMatchObject({ code: 'internal' });
    const missing = client(
      () =>
        new Response(JSON.stringify({ error: { code: 'not-found', message: 'no explainer for this item' } }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        }),
    );
    await expect(missing.explainPage?.('ASF-7')).rejects.toMatchObject({ code: 'not-found' });
  });
});
