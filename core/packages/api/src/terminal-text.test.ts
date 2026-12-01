import { describe, expect, it } from 'vitest';
import { terminalClean, terminalLine } from './terminal-text.js';

describe('terminal text (review M3)', () => {
  it('escapes an OSC-52 clipboard write and other escape sequences', () => {
    const title = 'Fix \u001b]52;c;cm0gLXJmIH4=\u0007 the build \u009b2J';
    const shown = terminalLine(title);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the test looks for them.
    expect(shown).not.toMatch(/[\u001b\u0007\u009b]/);
    expect(shown).toBe('Fix \\u{1b}]52;c;cm0gLXJmIH4=\\u{7} the build \\u{9b}2J');
  });

  it('escapes bidi, zero-width and tag characters; keeps ordinary text, tabs and newlines', () => {
    expect(terminalClean('a‮b​c⁦d\u{e0041}e')).toBe('a\\u{202e}b\\u{200b}c\\u{2066}d\\u{e0041}e');
    expect(terminalClean('Grüße\tdone\nnext 🙂')).toBe('Grüße\tdone\nnext 🙂');
    expect(terminalLine('one\r\ntwo\nthree')).toBe('one two three');
    expect(terminalLine('cr\ronly')).toBe('cr\\u{d}only');
  });
});
