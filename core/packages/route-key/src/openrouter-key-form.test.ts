import { describe, expect, it } from 'vitest';
import { checkOpenRouterKey, checkSlug } from './key-form.js';
import { PLACEHOLDER_CREDENTIAL } from './openrouter.js';
import { BAD_KEYS, FORBIDDEN_SLUGS, GOOD_KEY, HELPER, MODEL } from './testing/openrouter-fixtures.js';

describe('inv-63: only an OpenRouter API-key form is accepted', () => {
  it('accepts the OpenRouter key shape', () => {
    expect(checkOpenRouterKey(GOOD_KEY)).toBeNull();
  });

  it.each(BAD_KEYS)('refuses %s with rule key-form and text that holds none of it', (_why, value) => {
    const r = checkOpenRouterKey(value);
    expect(r?.rule).toBe('key-form');
    for (let i = 0; i + 6 <= value.length; i += 1) expect(r?.message).not.toContain(value.slice(i, i + 6));
  });

  it('names a subscription token as such (model access invariant 1)', () => {
    const [, sub] = BAD_KEYS[0] ?? ['', ''];
    expect(checkOpenRouterKey(sub)?.message).toMatch(/subscription/);
  });

  it('refuses the harness placeholder: it is not a key', () => {
    expect(checkOpenRouterKey(PLACEHOLDER_CREDENTIAL)?.rule).toBe('key-form');
  });
});

describe('inv-65: only a concrete slug is pinned', () => {
  it.each([MODEL, HELPER, 'openai/gpt-5.1', 'google/gemini-3-pro', 'meta-llama/llama-4-70b'])('accepts %s', (s) => {
    expect(checkSlug(s)).toBeNull();
  });

  it.each(FORBIDDEN_SLUGS.map((s) => [s]))('refuses %j', (s) => {
    expect(checkSlug(s)?.rule).toBe('slug-forbidden');
  });
});
