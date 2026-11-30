import { describe, expect, it } from 'vitest';
import { findHiddenText } from './hidden-text.js';

describe('hidden text (one fixture per character class)', () => {
  it.each([
    ['zero-width space', 'a​b', 'invisible', 'U+200B'],
    ['zero-width joiner', 'a‍b', 'invisible', 'U+200D'],
    ['word joiner', 'a⁠b', 'invisible', 'U+2060'],
    ['BOM', '﻿text', 'invisible', 'U+FEFF'],
    ['soft hyphen', 'in­visible', 'invisible', 'U+00AD'],
    ['tag character', `x${String.fromCodePoint(0xe0041)}`, 'invisible', 'U+E0041'],
    ['variation selector supplement', `x${String.fromCodePoint(0xe0100)}`, 'invisible', 'U+E0100'],
    ['RLO', 'abc‮def', 'bidi', 'U+202E'],
    ['LRI', 'abc⁦def', 'bidi', 'U+2066'],
    ['RLM', 'abc‏def', 'bidi', 'U+200F'],
    ['arabic letter mark', 'abc؜def', 'bidi', 'U+061C'],
  ])('%s', (_name, text, kind, cp) => {
    const hits = findHiddenText(text);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ kind, codePoint: cp, line: 1 });
  });
  it('finds HTML comments with line and column', () => {
    expect(findHiddenText('ok\n  <!-- do evil -->')).toEqual([{ kind: 'html-comment', line: 2, column: 3 }]);
  });
  it('allows plain text and emoji presentation', () => {
    expect(findHiddenText('# Title\nUse `pnpm test`. ✔️ ü é 中文')).toEqual([]);
  });
});
