// The pipeline read's blueprint parse over many blueprints, not only the core pack's: any shape a
// factory could define is read without throwing, every answer validates against the action's schema,
// and every `lines` range really starts at its stage's key (or is null, never wrong).
import { readFileSync } from 'node:fs';
import { ApiError, mask, OPTIONAL_ACTIONS, PIPELINE_LIMITS, type PipelineOutput } from '@asf/api';
import { blueprintUnion } from '@asf/factory';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { cut, edgesOf, parseBlueprint, stageOf, workerOf } from './blueprint.js';
import { buildPipeline, type Read } from './index.js';

const PACKS = new URL('../../../../../packs/', import.meta.url);
const CORE = readFileSync(new URL('core/ofs/blueprint.yaml', PACKS), 'utf8');
const SECURITY = readFileSync(new URL('security/ofs/blueprint.yaml', PACKS), 'utf8');
const SHA = 'a'.repeat(40);

/** The whole answer for `text`, as the service builds it (masked), with no stats rows. */
function answer(text: string, at: readonly string[]): PipelineOutput {
  const parsed = parseBlueprint(text, at);
  if (!parsed) throw new Error('not parsed');
  const read: Read = {
    source: { path: 'packs/core/ofs/blueprint.yaml', repo: 'o/r', ref: SHA, url: null },
    text,
    at,
    parsed,
    workerText: () => null,
    fileText: () => null,
  };
  return buildPipeline(read, mask, { groups: [], reviewWaits: 0 });
}

/** Dedents `text` by its first line's indentation. */
function dedent(text: string): string {
  const lines = text.split('\n');
  const n = (lines[0] ?? '').length - (lines[0] ?? '').trimStart().length;
  return lines.map((l) => l.slice(Math.min(n, l.length - l.trimStart().length))).join('\n');
}

/**
 * Every non-null `lines` range (file numbering, `yaml` from `firstLine`) starts with its stage's key,
 * ends on a line with content, overlaps no other, and holds exactly the stage returned.
 */
function expectLinesTrue(out: PipelineOutput) {
  const yaml = out.yaml.split('\n');
  const at = (n: number) => yaml[n - out.firstLine];
  const ranges: [number, number][] = [];
  for (const s of out.stages) {
    if (s.lines === null) continue;
    const [from, to] = s.lines;
    expect(from, s.id).toBeGreaterThanOrEqual(out.firstLine);
    expect(from, s.id).toBeLessThanOrEqual(to);
    expect(at(to), s.id).toBeDefined();
    const first = (at(from) ?? '').trimStart();
    expect(
      first.startsWith(`${s.id}:`) || first.startsWith(`"${s.id}"`) || first.startsWith(`'${s.id}'`),
      `${s.id}: ${first}`,
    ).toBe(true);
    expect((at(to) ?? '').trim(), s.id).not.toBe('');
    expect((at(to) ?? '').trim().startsWith('#'), s.id).toBe(false);
    for (const r of ranges) expect(to < r[0] || from > r[1], s.id).toBe(true);
    ranges.push(s.lines);
    // The range holds the stage: parsed alone it is the one key `id`, normalised to what was returned.
    const slice = `${dedent(yaml.slice(from - out.firstLine, to - out.firstLine + 1).join('\n')).replace(/,\s*$/, '')}\n`;
    const one = parse(slice) as Record<string, unknown>;
    expect(Object.keys(one).map(String), s.id).toEqual([s.id]);
    expect({ ...stageOf(s.id, one[s.id]), lines: s.lines }, s.id).toEqual(s);
  }
}

const linear = (n: number) =>
  [
    'worker: foreman',
    'start: { to: s1 }',
    'stages:',
    ...Array.from({ length: n }, (_, i) =>
      [
        `  s${i + 1}:`,
        `    displayName: Stage ${i + 1}`,
        `    worker: w${(i % 3) + 1}`,
        `    to: ${i + 1 === n ? 'end' : `s${i + 2}`}`,
      ].join('\n'),
    ),
  ].join('\n');

const CASES: {
  name: string;
  text: string;
  at?: string[];
  stages: number;
  check?: (o: PipelineOutput) => void;
}[] = [
  {
    name: 'the core pack',
    text: CORE,
    stages: 15,
    check: (o) => {
      expect(o.worker).toBe('foreman');
      expect(o.start).toBe('triage');
      expect(o.stages.every((s) => s.lines !== null)).toBe(true);
      const triage = o.stages[0];
      expect(triage?.gates).toEqual([
        {
          id: 'accept',
          when: 'asf:no-standing-accept-rule',
          prompt: 'Accept, change or decline this brief.',
          outputs: 'accepted, declined, or a change request.',
        },
      ]);
      expect(triage?.compose).toEqual(['prompt', 'skill:core-kit-triage']);
      expect(triage?.prompt).toBe('stages/triage.md');
      // The slice ends on the stage's last line, before the next stage's comment.
      const conflict = o.stages.find((s) => s.id === 'conflict-fix');
      const lines = o.yaml.split('\n');
      expect(lines[(conflict?.lines?.[1] ?? 0) - 1]).toBe('    to: verify');
      expect(lines[(conflict?.lines?.[1] ?? 0) + 1 - 1]).toMatch(/^ {2}# ---- event runs/);
      expect(o.stages.find((s) => s.id === 'build')?.to).toEqual([{ stage: 'verify', when: null }]);
      expect(o.firstLine).toBe(1);
      expect(o.stats.merge).toEqual({ steps30d: 0, live: 0, medianMs: null, recent: [], wait: true, includes: [] });
      expect(o.stats.build).toEqual({ steps30d: 0, live: 0, medianMs: null, recent: [], wait: false, includes: [] });
      expect(o.stats.fix?.includes).toEqual(['conflict-fix']);
      expect(o.stats.verify?.includes).toEqual(['review']);
      expect(o.stats['context-review']).toBeNull();
    },
  },
  {
    name: 'a minimal one-stage blueprint (no displayName, description, to or gates)',
    text: 'stages:\n  only:\n    worker: solo\n',
    stages: 1,
    check: (o) => {
      expect(o.stages[0]).toEqual({
        id: 'only',
        displayName: 'only',
        description: '',
        worker: 'solo',
        prompt: null,
        compose: [],
        gates: [],
        to: [],
        lines: [2, 3],
      });
      expect(o.worker).toBe('');
      expect(o.start).toBe('');
      expect(o.workers).toEqual({ solo: { description: null, role: null, agentRef: null } });
      expect(o.stats).toEqual({ only: null });
    },
  },
  {
    name: 'a linear 10-stage blueprint',
    text: linear(10),
    stages: 10,
    check: (o) => expect(o.stages.every((s) => s.lines !== null)).toBe(true),
  },
  {
    name: 'a branching blueprint',
    text: [
      'worker: boss',
      'start: { to: a }',
      'stages:',
      '  a:',
      '    worker: x',
      '    to:',
      '      - { stage: b, when: "asf:left" }',
      '      - { stage: c, when: "asf:right" }',
      '      - stage: d',
      '  b: { worker: x, to: end }',
      '  c: { worker: y, to: end }',
      '  d: { worker: y, to: end }',
    ].join('\n'),
    stages: 4,
    check: (o) => {
      expect(o.stages[0]?.to).toEqual([
        { stage: 'b', when: 'asf:left' },
        { stage: 'c', when: 'asf:right' },
        { stage: 'd', when: null },
      ]);
      expect(o.stages.map((s) => s.lines)).toEqual([
        [4, 9],
        [10, 10],
        [11, 11],
        [12, 12],
      ]);
    },
  },
  {
    name: 'a cyclic blueprint with self-loops',
    text: [
      'start: { to: a }',
      'stages:',
      '  a:',
      '    to:',
      '      - { stage: a, when: "asf:again" }',
      '      - { stage: b }',
      '  b:',
      '    to: [{ stage: a, when: "asf:back" }, { stage: b, when: "asf:self" }]',
    ].join('\n'),
    stages: 2,
    check: (o) => {
      expect(o.stages[0]?.to[0]).toEqual({ stage: 'a', when: 'asf:again' });
      expect(o.stages[1]?.to).toEqual([
        { stage: 'a', when: 'asf:back' },
        { stage: 'b', when: 'asf:self' },
      ]);
    },
  },
  {
    name: 'a generated 60-stage blueprint',
    text: linear(60),
    stages: 60,
    check: (o) => {
      expect(o.stages.every((s) => s.lines !== null)).toBe(true);
      expect(o.stages[59]?.lines).toEqual([3 + 59 * 4 + 1, 3 + 60 * 4]);
    },
  },
  {
    name: 'a stage key given twice: the last one’s value, and no lines (no one range is truly it)',
    text: 'stages:\n  a:\n    worker: first\n  b:\n    worker: x\n  a:\n    worker: second\n',
    stages: 2,
    check: (o) => {
      expect(o.stages.map((s) => [s.id, s.worker, s.lines])).toEqual([
        ['a', 'second', null],
        ['b', 'x', [4, 5]],
      ]);
    },
  },
  {
    name: 'flow style for the whole stages mapping on one line: lines null, never wrong',
    text: 'worker: f\nstart: { to: a }\nstages: { a: { worker: x, to: b }, b: { worker: y, to: end } }\n',
    stages: 2,
    check: (o) => {
      expect(o.stages.map((s) => s.lines)).toEqual([null, null]);
      expect(o.stages[0]?.to).toEqual([{ stage: 'b', when: null }]);
    },
  },
  {
    name: 'flow style over several lines, one stage a line',
    text: 'stages: {\n  a: { worker: x, to: b },\n  b: { worker: y,\n    to: end }\n}\n',
    stages: 2,
    check: (o) => {
      expect(o.stages.map((s) => s.lines)).toEqual([
        [2, 2],
        [3, 4],
      ]);
    },
  },
  {
    name: 'comments, blank lines and another indentation between stages',
    text: [
      '# head',
      'stages:',
      '',
      '    # the first',
      '    a:',
      '        worker: x',
      '',
      '        to: b   # inline',
      '',
      '',
      '    # ---- the second ----',
      '    "b":',
      '        worker: y',
      '',
    ].join('\n'),
    stages: 2,
    check: (o) => {
      expect(o.stages.map((s) => s.lines)).toEqual([
        [5, 8],
        [12, 13],
      ]);
    },
  },
  {
    name: 'gates with several entries, unknown when keys, odd values',
    text: [
      'stages:',
      '  g:',
      '    displayName: 7',
      '    description: [not, text]',
      '    gates:',
      '      one: { when: "asf:never-heard-of-it", prompt: "P1" }',
      '      two: { when: "x:y", prompt: "P2", outputs: "O2" }',
      '      three: just-a-string',
      '    to:',
      '      - { stage: nowhere, when: "asf:made-up" }',
      '      - 42',
      '      - { when: "no stage" }',
    ].join('\n'),
    stages: 1,
    check: (o) => {
      const g = o.stages[0];
      expect(g?.displayName).toBe('7');
      expect(g?.description).toBe('');
      expect(g?.gates).toEqual([
        { id: 'one', when: 'asf:never-heard-of-it', prompt: 'P1', outputs: null },
        { id: 'two', when: 'x:y', prompt: 'P2', outputs: 'O2' },
        { id: 'three', when: '', prompt: '', outputs: null },
      ]);
      // A `to` naming a missing stage is returned as written: the screen draws what is there.
      expect(g?.to).toEqual([
        { stage: 'nowhere', when: 'asf:made-up' },
        { stage: '42', when: null },
      ]);
    },
  },
  {
    name: 'a stage that is not a mapping, and an empty stage',
    text: 'stages:\n  weird: 5\n  empty:\n  fine:\n    worker: w\n',
    stages: 3,
    check: (o) => {
      expect(o.stages.map((s) => [s.id, s.worker, s.to])).toEqual([
        ['weird', '', []],
        ['empty', '', []],
        ['fine', 'w', []],
      ]);
      expectLinesTrue(o);
    },
  },
  {
    name: "the union of two packs' fragments, as factory.yaml holds it under `blueprint`",
    text: stringify({
      schemaVersion: '0.1',
      blueprint: blueprintUnion([
        { pack: 'core', blueprint: parse(CORE) },
        { pack: 'security', blueprint: parse(SECURITY) },
      ]).blueprint,
    }),
    at: ['blueprint'],
    stages: 18,
    check: (o) => {
      // The union lists the entry stages by name: the security pack's among core's.
      expect(o.stages.map((s) => s.id).filter((id) => id.startsWith('scan-'))).toEqual([
        'scan-log-triage',
        'scan-scanner',
        'scan-script-triage',
      ]);
      expect(o.stages.every((s) => s.lines !== null)).toBe(true);
      // No agentRef read here: a scan stage is null.
      expect(o.stats['scan-scanner']).toBeNull();
    },
  },
  {
    name: 'a file over 64 KiB: truncated, every stage listed, lines past the cut null',
    text: `${CORE}\n# ${'x'.repeat(70 * 1024)}\n`.replace(
      'stages:\n',
      `stages:\n  early:\n    description: "${'y'.repeat(100)}"\n`,
    ),
    stages: 16,
    check: (o) => {
      expect(o.truncated).toBe(true);
      expect(new TextEncoder().encode(o.yaml).length).toBeLessThanOrEqual(PIPELINE_LIMITS.yamlBytes);
      expect(o.stages.every((s) => s.lines !== null)).toBe(true);
    },
  },
  {
    name: 'a file over 64 KiB whose stages run past the cut',
    text: linear(3).replace('  s3:', `  s2b:\n    description: "${'z'.repeat(70 * 1024)}"\n  s3:`),
    stages: 4,
    check: (o) => {
      expect(o.truncated).toBe(true);
      expect(o.stages.map((s) => s.id)).toEqual(['s1', 's2', 's2b', 's3']);
      expect(o.stages[0]?.lines).not.toBeNull();
      expect(o.stages[2]?.lines).toBeNull();
      expect(o.stages[3]?.lines).toBeNull();
    },
  },
  {
    name: 'numeric keys and numeric targets: `to: 2`, `to: [1]`, `start: 1`',
    text: 'start: 1\nstages:\n  1:\n    to: 2\n  2:\n    to: [1, { stage: 3, when: k }]\n  3: {}\n',
    stages: 3,
    check: (o) => {
      expect(o.start).toBe('1');
      expect(o.stages.map((s) => [s.id, s.to])).toEqual([
        ['1', [{ stage: '2', when: null }]],
        [
          '2',
          [
            { stage: '1', when: null },
            { stage: '3', when: 'k' },
          ],
        ],
        ['3', []],
      ]);
      expect(o.stages.map((s) => s.lines)).toEqual([
        [3, 4],
        [5, 6],
        [7, 7],
      ]);
    },
  },
  {
    name: 'CRLF line ends',
    text: 'worker: f\r\nstages:\r\n  a:\r\n    worker: x\r\n    to: b\r\n  b:\r\n    worker: y\r\n',
    stages: 2,
    check: (o) => {
      expect(o.stages.map((s) => [s.id, s.worker, s.lines])).toEqual([
        ['a', 'x', [3, 5]],
        ['b', 'y', [6, 7]],
      ]);
    },
  },
  {
    name: 'ids that are Object.prototype names: __proto__, constructor, toString',
    text: 'stages:\n  __proto__:\n    worker: p\n  constructor:\n    worker: c\n  toString:\n    worker: t\n  merge: {}\n',
    stages: 4,
    check: (o) => {
      expect(o.stages.map((s) => s.id)).toEqual(['__proto__', 'constructor', 'toString', 'merge']);
      for (const id of ['__proto__', 'constructor', 'toString']) {
        expect(Object.hasOwn(o.stats, id), id).toBe(true);
        expect(o.stats[id], id).toBeNull();
      }
      expect(Object.hasOwn(o.workers, 'constructor')).toBe(false);
      expect(Object.hasOwn(o.workers, 'p')).toBe(true);
      // Through the schema (as the HTTP layer checks it) a record cannot carry `__proto__`: it has no
      // entry there, which a door reads as null; the others stay.
      const r = OPTIONAL_ACTIONS.pipeline.output.parse(o);
      expect(Object.hasOwn(r.stats, '__proto__')).toBe(false);
      expect(Object.hasOwn(r.stats, 'constructor')).toBe(true);
      expect(r.stats.merge?.wait).toBe(true);
    },
  },
  {
    name: 'a duplicated ancestor key (`stages` twice): the last one’s stages, and no lines',
    text: 'stages:\n  a:\n    worker: x\nstages:\n  b:\n    worker: y\n  c:\n    worker: z\n',
    stages: 2,
    check: (o) => {
      expect(o.stages.map((s) => [s.id, s.lines])).toEqual([
        ['b', null],
        ['c', null],
      ]);
    },
  },
  {
    name: 'a secret and an email inside values: masked in every field and in the text, lines kept',
    text: [
      'worker: f',
      'stages:',
      '  a:',
      '    description: the token is ghp_abcdefghijklmnopqrstuvwxyz0123456789, ask ops@example.com',
      '    displayName: "mail owner@example.com"',
      '    worker: x',
      '    gates:',
      '      g: { when: "asf:x", prompt: "send to a@example.com" }',
    ].join('\n'),
    stages: 1,
    check: (o) => {
      const all = JSON.stringify(o);
      expect(all).not.toContain('ghp_abcdefghij');
      expect(all).not.toContain('@example.com');
      expect(o.stages[0]?.description).toContain('[email]');
      expect(o.stages[0]?.lines).toEqual([3, 8]);
    },
  },
  {
    name: 'a secret that masks away the rest of the text: no lines, nothing raw',
    text: 'stages:\n  a:\n    description: "-----BEGIN PRIVATE KEY----- abc"\n    worker: x\n  b:\n    worker: y\n',
    stages: 2,
    check: (o) => {
      expect(JSON.stringify(o)).not.toContain('BEGIN PRIVATE KEY');
      expect(o.stages.map((s) => s.lines)).toEqual([null, null]);
      expect(o.stages[1]?.worker).toBe('y');
    },
  },
  {
    name: "factory.yaml: only the `blueprint:` block is served, from `firstLine`, lines in the file's numbering",
    text: [
      'schemaVersion: "0.1"',
      'repositories:',
      '  - { name: secret-app, url: https://example.org/x }',
      'blueprint:',
      '  worker: foreman',
      '  start: { to: a }',
      '  stages:',
      '    a:',
      '      worker: x',
      'policy:',
      '  network: deny',
      '',
    ].join('\n'),
    at: ['blueprint'],
    stages: 1,
    check: (o) => {
      expect(o.firstLine).toBe(4);
      expect(o.yaml).toBe('blueprint:\n  worker: foreman\n  start: { to: a }\n  stages:\n    a:\n      worker: x\n');
      expect(o.stages[0]?.lines).toEqual([8, 9]);
    },
  },
  {
    name: 'integer-like ids keep file order (JS would put them first)',
    text: 'stages:\n  b: { to: 2 }\n  2: {}\n  a: {}\n  "1": { to: b }\n',
    stages: 4,
    check: (o) => {
      expect(o.stages.map((s) => s.id)).toEqual(['b', '2', 'a', '1']);
      expect(o.stages.map((s) => s.lines)).toEqual([
        [2, 2],
        [3, 3],
        [4, 4],
        [5, 5],
      ]);
      expect(o.stages[3]?.to).toEqual([{ stage: 'b', when: null }]);
    },
  },
  {
    name: 'integer-like ids keep file order in factory.yaml too',
    text: 'blueprint:\n  stages:\n    "10": {}\n    z: {}\n    3: {}\npolicy: {}\n',
    at: ['blueprint'],
    stages: 3,
    check: (o) => {
      expect(o.stages.map((s) => s.id)).toEqual(['10', 'z', '3']);
      expect(o.yaml).toBe('blueprint:\n  stages:\n    "10": {}\n    z: {}\n    3: {}\n');
    },
  },
  {
    name: 'boolean and float stage keys keep file order too',
    text: 'stages:\n  b: {}\n  true: {}\n  1.5: {}\n  a: {}\n',
    stages: 4,
    check: (o) => {
      expect(o.stages.map((s) => s.id)).toEqual(['b', 'true', '1.5', 'a']);
    },
  },
  {
    name: 'factory.yaml: a flow `blueprint` value with a trailing comment is served whole',
    text: 'schemaVersion: "0.1"\nblueprint: { stages: { a: { worker: x } } } # the pipeline\npolicy: {}\n',
    at: ['blueprint'],
    stages: 1,
    check: (o) => {
      expect(o.firstLine).toBe(2);
      expect(o.yaml).toBe('blueprint: { stages: { a: { worker: x } } } # the pipeline\n');
    },
  },
  {
    name: 'factory.yaml: CRLF, a comment after the last line and no final newline',
    text: 'blueprint:\r\n  stages:\r\n    a:\r\n      worker: x # w\r\npolicy: {}',
    at: ['blueprint'],
    stages: 1,
    check: (o) => {
      expect(o.yaml).toBe('blueprint:\r\n  stages:\r\n    a:\r\n      worker: x # w\r\n');
      expect(o.stages[0]?.lines).toEqual([3, 4]);
    },
  },
  {
    name: 'masks that lengthen values: a description at the cap full of emails, names of emails',
    text: [
      'worker: "x@b.co"',
      'stages:',
      `  "${'a@b.co '.repeat(28)}a":`,
      `    description: "${'a@b.co '.repeat(Math.floor(PIPELINE_LIMITS.text / 7))}"`,
      `    worker: "${'w@b.co '.repeat(28)}w"`,
      '    gates:',
      `      "${'g@b.co '.repeat(28)}g": { when: k }`,
      `    to: "${'t@b.co '.repeat(28)}t"`,
      '  "one@b.co": {}',
      '  "two@b.co": {}',
    ].join('\n'),
    stages: 3,
    check: (o) => {
      expect(JSON.stringify(o)).not.toContain('@b.co');
      expect(o.stages[0]?.description.length).toBeLessThanOrEqual(PIPELINE_LIMITS.text);
      for (const n of [o.stages[0]?.id, o.stages[0]?.worker, o.stages[0]?.gates[0]?.id, o.stages[0]?.to[0]?.stage])
        expect((n ?? '').length).toBeLessThanOrEqual(200);
      expect(Object.hasOwn(o.workers, o.stages[0]?.worker ?? '')).toBe(true);
      // Two ids that mask to the same text: both stages listed, one stats entry.
      expect(o.stages.slice(1).map((s) => s.id)).toEqual(['[email]', '[email]']);
    },
  },
];

describe('the blueprint parse, over many blueprints', () => {
  for (const c of CASES) {
    it(c.name, () => {
      const out = answer(c.text, c.at ?? []);
      expect(out.stages).toHaveLength(c.stages);
      const r = OPTIONAL_ACTIONS.pipeline.output.safeParse(out);
      expect(r.success, JSON.stringify(r.error?.issues?.slice(0, 3))).toBe(true);
      expect(Object.keys(out.stats).sort()).toEqual([...new Set(out.stages.map((s) => s.id))].sort());
      for (const s of out.stages) expect(Object.hasOwn(out.workers, s.worker) || s.worker === '').toBe(true);
      expectLinesTrue(out);
      c.check?.(out);
    });
  }

  it('null only for text that is not YAML or a blueprint that is not a mapping', () => {
    expect(parseBlueprint('stages: [', [])).toBeNull();
    expect(parseBlueprint('- a\n- b\n', [])).toBeNull();
    expect(parseBlueprint('schemaVersion: "0.1"\n', ['blueprint'])).toBeNull();
    // Anchors, aliases and explicit tags are refused: a blueprint never needs them.
    expect(parseBlueprint('a: &x 1\nb: *x\n', [])).toBeNull();
    expect(parseBlueprint('stages:\n  a: &x { worker: w }\n', [])).toBeNull();
    expect(parseBlueprint('stages:\n  a: !!map { worker: w }\n', [])).toBeNull();
    expect(parseBlueprint('worker: !!str f\n', [])).toBeNull();
    expect(parseBlueprint('worker: f\n', [])).toEqual({
      worker: 'f',
      start: '',
      stages: [],
      stagesTruncated: false,
      workerIds: ['f'],
      block: [1, 1],
    });
    expect(parseBlueprint('stages: 3\n', [])?.stages).toEqual([]);
  });

  it('caps what the schema caps: stages, edges and long text', () => {
    const many = linear(PIPELINE_LIMITS.stages + 5);
    const bp = parseBlueprint(many, []);
    expect(bp?.stages).toHaveLength(PIPELINE_LIMITS.stages);
    expect(bp?.stagesTruncated).toBe(true);
    const out = answer(many, []);
    expect(out.stagesTruncated).toBe(true);
    expect(OPTIONAL_ACTIONS.pipeline.output.safeParse(out).success).toBe(true);
    expect(parseBlueprint(linear(PIPELINE_LIMITS.stages), [])?.stagesTruncated).toBe(false);
    // The cap counts UTF-16 units, as the schema does, and never splits a pair.
    expect(cut('ab😀c', 3)).toBe('ab');
    expect(cut('😀😀', 3)).toBe('😀');
    expect(edgesOf(Array.from({ length: 80 }, (_, i) => ({ stage: `s${i}` })))).toHaveLength(PIPELINE_LIMITS.edges);
    const long = parseBlueprint(`stages:\n  a:\n    description: "${'d'.repeat(9000)}"\n`, []);
    expect(long?.stages[0]?.description).toHaveLength(PIPELINE_LIMITS.text);
  });

  it('`blueprint` given twice in factory.yaml: no block can be served truly, so unavailable', () => {
    const text = 'blueprint:\n  stages:\n    a: {}\nblueprint:\n  stages:\n    b: {}\n';
    expect(parseBlueprint(text, ['blueprint'])?.block).toBeNull();
    expect(() => answer(text, ['blueprint'])).toThrow(ApiError);
  });

  it("factory.yaml with a flow root: a sibling key on the blueprint's last line is never served, so unavailable", () => {
    for (const text of [
      '{\nblueprint: { stages: { a: {} } }, secrets: { k: NAME }\n}\n',
      '{\nblueprint: { stages: {\n  a: {} } }, secrets: { k: NAME }\n}\n',
      '{\nblueprint: { stages: { a: {} } }}\n',
      // Its own line, but the flow root's comma follows it: still null (a flow root is not served).
      '{\nblueprint: { stages: { a: {} } },\nsecrets: { k: NAME }\n}\n',
    ]) {
      expect(parseBlueprint(text, ['blueprint'])?.block, text).toBeNull();
      expect(() => answer(text, ['blueprint']), text).toThrow(ApiError);
    }
  });

  it('factory.yaml with a flow root: a sibling key before the blueprint on its first line is never served', () => {
    for (const text of [
      '{\nblueprint:x: { k: NAME }, blueprint: { stages: { a: {} } }\n}\n',
      '{\nsecrets: { k: NAME }, blueprint: { stages: { a: {} } }\n}\n',
      '{ secrets: { k: NAME },\n  blueprint: { stages: { a: {} } } }\n',
    ]) {
      expect(parseBlueprint(text, ['blueprint'])?.block, text).toBeNull();
      expect(() => answer(text, ['blueprint']), text).toThrow(ApiError);
    }
  });

  it("reads a worker.md's front matter, and nulls for anything else", () => {
    const md = readFileSync(new URL('core/ofs/workers/implement/worker.md', PACKS), 'utf8');
    expect(workerOf(md)).toEqual({
      description: "Turns one accepted brief into a tested change in the app's checkout.",
      role: 'implement',
      agentRef: 'core:implementer',
    });
    expect(workerOf('# no front matter')).toEqual({ description: null, role: null, agentRef: null });
    expect(workerOf('---\ndescription: [\n---\n')).toEqual({ description: null, role: null, agentRef: null });
    expect(workerOf(null)).toEqual({ description: null, role: null, agentRef: null });
  });
});
