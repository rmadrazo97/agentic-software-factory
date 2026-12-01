import { describe, expect, it } from 'vitest';
import { checkAnthropicRequest, classifyAnthropicAnswer } from './answers.js';

const err = (type: string, message = 'x', code?: string) => ({
  type: 'error',
  error: { type, message, ...(code ? { details: { error_code: code } } : {}) },
});

describe('classifyAnthropicAnswer', () => {
  it.each([
    [200, {}, 'ok'],
    [429, err('rate_limit_error', 'limit', 'enforced_spend_limit_reached'), 'budget'],
    [402, err('billing_error'), 'budget'],
    [400, err('invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'), 'budget'],
    [401, err('authentication_error'), 'auth'],
    [403, err('permission_error'), 'queue'],
    [404, err('not_found_error'), 'queue'],
    [429, err('rate_limit_error'), 'retryable'],
    [500, err('api_error'), 'retryable'],
    [529, err('overloaded_error'), 'retryable'],
    [400, err('invalid_request_error'), 'refused'],
    [413, null, 'refused'],
    [429, 'not json', 'retryable'],
  ] as const)('%s %j → %s', (status, body, expected) => {
    expect(classifyAnthropicAnswer(status, body)).toBe(expected);
  });
});

describe('checkAnthropicRequest (usage mode)', () => {
  it('returns the asked model; a stray model is counted, not refused', () => {
    expect(checkAnthropicRequest({ model: 'claude-opus-5-5', messages: [] })).toEqual({
      ok: true,
      model: 'claude-opus-5-5',
    });
    expect(checkAnthropicRequest({ model: 'claude-haiku-5-5', speed: 'standard', inference_geo: 'global' })).toEqual({
      ok: true,
      model: 'claude-haiku-5-5',
    });
  });

  it.each([
    [null, 'drift'],
    [[], 'drift'],
    [{ messages: [] }, 'drift'],
    [{ model: '' }, 'drift'],
    [{ model: 'claude-opus-5-5', fallbacks: 'default' }, 'drift'],
    [{ model: 'claude-opus-5-5', fallbacks: [{ model: 'claude-opus-4-8' }] }, 'drift'],
    [{ model: 'claude-opus-5-5', speed: 'fast' }, 'price-modifier'],
    [{ model: 'claude-opus-5-5', inference_geo: 'us' }, 'price-modifier'],
  ])('refuses %j as %s', (body, reason) => {
    expect(checkAnthropicRequest(body)).toMatchObject({ ok: false, reason });
  });
});
