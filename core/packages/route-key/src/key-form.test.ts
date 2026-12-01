// inv-63: only an API-key form is injected; a subscription token is rejected as a key.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mask } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { checkAnthropicKey, KEY_PLACEHOLDER } from './key-form.js';
import { adminKey, apiKey, badKeys, jwt, oauthToken, refreshToken, sessionKey } from './testing/anthropic-fixtures.js';

describe('checkAnthropicKey (inv-63)', () => {
  it('accepts the API-key form', () => {
    expect(checkAnthropicKey(apiKey())).toBeNull();
    expect(checkAnthropicKey(apiKey(99))).toBeNull();
  });

  it.each([
    ['subscription OAuth token', oauthToken(), /OAuth token/],
    ['refresh token', refreshToken(), /refresh token/],
    ['admin key', adminKey(), /Admin API key/],
    ['session credential', sessionKey(), /session/],
    ['JWT', jwt(), /JWT/],
  ])('refuses a %s as key-form', (_n, value, message) => {
    const r = checkAnthropicKey(value);
    expect(r).toEqual({ rule: 'key-form', message: expect.stringMatching(message) });
  });

  it('refuses every wrong form, and no refusal holds the value or a fragment of it', () => {
    for (const k of badKeys()) {
      const r = checkAnthropicKey(k);
      expect(r?.rule, JSON.stringify(k.slice(0, 12))).toBe('key-form');
      const text = JSON.stringify(r);
      // No 12-character window of the value appears in the refusal.
      for (let i = 0; i + 12 <= k.length; i += 6) expect(text).not.toContain(k.slice(i, i + 12));
    }
  });

  it('the harness placeholder is never a key, and the mask hides a real key form', () => {
    expect(checkAnthropicKey(KEY_PLACEHOLDER)?.rule).toBe('key-form');
    expect(mask(KEY_PLACEHOLDER)).toBe(KEY_PLACEHOLDER);
    expect(mask(`leaked ${apiKey()} here`)).not.toContain(apiKey().slice(14, 40));
  });
});

describe('no source opens a login path (inv-63)', () => {
  it('no shipped file names a subscription login or credentials file', () => {
    const dir = fileURLToPath(new URL('.', import.meta.url));
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter(
      (f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.startsWith('testing'),
    );
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) {
      const text = readFileSync(join(dir, f), 'utf8');
      expect(text, f).not.toMatch(
        /\.credentials\.json|CLAUDE_CODE_OAUTH_TOKEN|\/oauth\/|claude\.ai\/login|setup-token/,
      );
    }
  });
});
