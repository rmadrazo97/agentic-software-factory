import { describe, expect, it } from 'vitest';
import { decode, MAX_FILE_BYTES, parseYaml, splitFrontmatter } from './parse.js';

const rules = (text: string) => {
  const r = parseYaml('f.yaml', text);
  return r.ok ? [] : r.problems.map((p) => `${p.line} ${p.rule}`);
};

describe('parse layer', () => {
  it('parses YAML 1.2 (on is a string) and locates keys by line', () => {
    const r = parseYaml('f.yaml', 'a: on\nb:\n  c: [1, 2]\n  d:\n    - x\n    - y\n');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.parsed.value).toEqual({ a: 'on', b: { c: [1, 2], d: ['x', 'y'] } });
    expect(r.parsed.locate([])).toBe(1);
    expect(r.parsed.locate(['b', 'd'])).toBe(4);
    expect(r.parsed.locate(['b', 'd', 1])).toBe(6);
    expect(r.parsed.locate(['b', 'missing', 'deeper'])).toBe(2);
  });

  it('shifts lines for frontmatter', () => {
    const r = parseYaml('f.md', 'a: 1\nb: 2\n', 1);
    expect(r.ok && r.parsed.locate(['b'])).toBe(3);
  });

  it('refuses duplicate keys, anchors, aliases, tags and several documents', () => {
    expect(rules('a: 1\nb: 2\na: 3\n')).toEqual(['3 parse.duplicate-key']);
    expect(rules('a: &x 1\nb: *x\n')).toEqual(['1 parse.anchor', '2 parse.alias']);
    expect(rules('a: !!str 1\n')).toEqual(['1 parse.tag']);
    expect(rules('a: 1\n---\nb: 2\n')).toEqual(['2 parse.multiple-documents']);
  });

  it('reports syntax errors with a line and refuses an empty file', () => {
    expect(rules('a: 1\nb: [1\nc: 2\n')[0]).toMatch(/^\d+ parse\.yaml$/);
    expect(rules('')).toEqual(['null parse.empty']);
  });

  it('refuses invalid UTF-8 and oversized files', () => {
    const bad = decode('f.yaml', Buffer.from([0x61, 0x3a, 0x20, 0xff, 0x0a]));
    expect(!bad.ok && bad.problems[0]?.rule).toBe('parse.encoding');
    const big = decode('f.yaml', Buffer.alloc(MAX_FILE_BYTES + 1, 0x61));
    expect(!big.ok && big.problems[0]?.rule).toBe('parse.too-large');
  });

  it('splits Markdown frontmatter', () => {
    expect(splitFrontmatter('---\na: 1\n---\nbody\n')).toEqual({ yaml: 'a: 1', lineOffset: 1, body: 'body\n' });
    expect(splitFrontmatter('no frontmatter')).toBeNull();
  });
});
