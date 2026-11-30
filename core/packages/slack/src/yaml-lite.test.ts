import { describe, expect, it } from 'vitest';
import { parseYamlLite, YamlLiteError } from './yaml-lite.js';

describe('yaml-lite', () => {
  it('reads nested mappings, scalar sequences, quotes, booleans, integers and comments', () => {
    const text = `# top
a: 1
b: "two # not a comment"
c: 'it''s'
d: true # comment
e:
  f:
    - x:y
    - "z"
  g: null
h:
`;
    expect(parseYamlLite(text)).toEqual({
      a: 1,
      b: 'two # not a comment',
      c: "it's",
      d: true,
      e: { f: ['x:y', 'z'], g: null },
      h: null,
    });
  });

  it('empty input is null', () => {
    expect(parseYamlLite('# nothing\n\n')).toBeNull();
  });

  const refused: [string, string][] = [
    ['a: &x 1', 'unsupported-syntax'],
    ['a: *x', 'unsupported-syntax'],
    ['a: !!str 1', 'unsupported-syntax'],
    ['a: {b: 1}', 'unsupported-syntax'],
    ['a: [1]', 'unsupported-syntax'],
    ['a: |\n  x', 'unsupported-syntax'],
    ['a: 1\na: 2', 'duplicate-key'],
    ['---\na: 1', 'document-marker'],
    ['a:\n\t- x', 'tab-indent'],
    ['a:\n  - b: 1', 'sequence-items-must-be-scalars'],
    ['a: "x', 'unterminated-quote'],
    ['- x', 'mixed-block'],
    ['  a: 1', 'bad-indent'],
    ['a:\n    b: 1\n  c: 2', 'bad-indent'],
    ['__proto__: 1', 'bad-key'],
    ['a: b: c', 'nested-mapping-on-one-line'],
    ['just text', 'expected-key'],
  ];
  for (const [text, rule] of refused) {
    it(`refuses ${JSON.stringify(text)} (${rule})`, () => {
      const e = (() => {
        try {
          parseYamlLite(text);
        } catch (x) {
          return x;
        }
        return null;
      })();
      expect(e).toBeInstanceOf(YamlLiteError);
      expect((e as YamlLiteError).rule).toBe(rule);
    });
  }
});
