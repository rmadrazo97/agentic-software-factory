// inv-59 (the exact path), inv-62 (the key only at the bound rule), inv-65 (no fallback).
import { describe, expect, it } from 'vitest';
import { anthropicRule, decide, keptBetas, METERED_BETA_PREFIXES, onlyValues, pathOf } from './rules.js';

const rule = anthropicRule({
  host: 'api.anthropic.com',
  secretRef: 'model-key',
  models: ['claude-opus-5-5'],
  mode: 'usage',
});
const CANARY = 'canary-key-value';
const req = (over: Partial<Parameters<typeof decide>[1]> = {}) => ({
  method: 'POST',
  host: 'api.anthropic.com',
  target: '/v1/messages',
  headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
  ...over,
});

describe('decide: the key goes only on the bound host, method and exact path', () => {
  it('injects the key on POST /v1/messages, with or without a query', () => {
    for (const target of ['/v1/messages', '/v1/messages?beta=true']) {
      const d = decide(rule, req({ target }), CANARY);
      expect(d).toMatchObject({ ok: true, metered: true });
      if (d.ok) expect(d.headers['x-api-key']).toBe(CANARY);
    }
  });

  it.each([
    '/v1/messages/batches',
    '/v1/messages/batches/msgbatch_1/results',
    '/v1/messages/count_tokens',
    '/v1/messages/',
    '/v1//messages',
    '/V1/messages',
    '/v1/Messages',
    '/v1/messages/../messages/batches',
    '/v1/messages%2Fbatches',
    '/v1/%6Dessages',
    '/v1/messages;batches',
    '/v1/models',
    '/v1/files',
    '//api.anthropic.com/v1/messages',
    'http://api.anthropic.com/v1/messages/batches',
    '',
  ])('refuses %j with 403 and no key', (target) => {
    expect(decide(rule, req({ target }), CANARY)).toEqual({ ok: false, status: 403, why: 'path' });
  });

  it.each(['GET', 'PUT', 'DELETE', 'OPTIONS', 'post', 'CONNECT'])('refuses method %s', (method) => {
    expect(decide(rule, req({ method }), CANARY)).toMatchObject({ ok: false, why: 'method' });
  });

  it.each(['api.anthropic.com.evil.test', 'evil.test', 'API.anthropic.com:8443', 'anthropic.com', ''])(
    'refuses host %j',
    (host) => {
      expect(decide(rule, req({ host }), CANARY)).toMatchObject({ ok: false, why: 'host' });
    },
  );

  it('accepts the default HTTPS port and any letter case in the host', () => {
    expect(decide(rule, req({ host: 'API.Anthropic.com:443' }), CANARY).ok).toBe(true);
  });

  it('token counting carries the key only when configured, and is never metered', () => {
    const r2 = anthropicRule({
      host: 'api.anthropic.com',
      secretRef: 'k',
      models: ['m'],
      mode: 'count',
      countTokens: true,
    });
    expect(decide(r2, req({ target: '/v1/messages/count_tokens' }), CANARY)).toMatchObject({
      ok: true,
      metered: false,
    });
    expect(decide(r2, req({ target: '/v1/messages/batches' }), CANARY).ok).toBe(false);
  });

  it('strips every inbound credential header, whatever its case, and the sandbox value never arrives', () => {
    const d = decide(
      rule,
      req({
        headers: {
          'X-Api-Key': 'sandbox-own-key',
          Authorization: 'Bearer sandbox-token',
          'Proxy-Authorization': 'Basic x',
          Cookie: 'session=1',
          'anthropic-version': '2023-06-01',
        },
      }),
      CANARY,
    );
    expect(d.ok).toBe(true);
    if (!d.ok) return;
    expect(d.headers).toEqual({ 'anthropic-version': '2023-06-01', 'x-api-key': CANARY });
    expect(JSON.stringify(d.headers)).not.toMatch(/sandbox/);
  });

  it('removes the fallback, fallback-credit and fast-mode betas and keeps the rest', () => {
    expect(keptBetas('server-side-fallback-2026-07-01')).toBeNull();
    expect(keptBetas('context-management-2025-06-27, server-side-fallback-2026-06-01,fast-mode-2026-02-01')).toBe(
      'context-management-2025-06-27',
    );
    expect(keptBetas(['fallback-credit-2026-07-01', 'compact-2026-01-12'])).toBe('compact-2026-01-12');
    const d = decide(rule, req({ headers: { 'anthropic-beta': 'Server-Side-Fallback-2026-07-01' } }), CANARY);
    expect(d.ok && 'anthropic-beta' in d.headers).toBe(false);
  });

  it('pathOf drops the query and fragment only', () => {
    expect(pathOf('/v1/messages?x=/batches')).toBe('/v1/messages');
    expect(pathOf('/v1/messages#frag')).toBe('/v1/messages');
  });

  it('S1: forwards only the metered betas, in both meter modes (default deny)', () => {
    for (const mode of ['count', 'usage'] as const) {
      const r = anthropicRule({ host: 'api.anthropic.com', secretRef: 'model-key', models: ['claude-opus-5-5'], mode });
      const d = decide(
        r,
        req({
          headers: {
            'anthropic-beta':
              'claude-code-20250219, mcp-client-2025-04-04,web-fetch-2025-09-10,code-execution-2025-08-25,' +
              'context-1m-2025-08-07,files-api-2025-04-14,skills-2025-10-02,Interleaved-Thinking-2025-05-14,' +
              'extended-cache-ttl-2025-04-11,a-beta-from-next-year-2027-01-01',
          },
        }),
        CANARY,
      );
      expect(d.ok && d.headers['anthropic-beta']).toBe('claude-code-20250219,Interleaved-Thinking-2025-05-14');
      const none = decide(
        r,
        req({ headers: { 'anthropic-beta': ['mcp-client-2025-04-04', 'skills-2025-10-02'] } }),
        CANARY,
      );
      expect(none.ok && 'anthropic-beta' in none.headers).toBe(false);
    }
    expect(onlyValues('a-1, b-2', ['B-'])).toBe('b-2');
    expect(METERED_BETA_PREFIXES.some((p) => /mcp|fetch|code-exec|context-1m|files|skills|cache-ttl/.test(p))).toBe(
      false,
    );
  });

  it('S8: a target with a fragment is refused, not cut at the #', () => {
    expect(decide(rule, req({ target: '/v1/messages#/batches' }), CANARY)).toEqual({
      ok: false,
      status: 403,
      why: 'fragment',
    });
    expect(decide(rule, req({ target: '/v1/messages?x=1#y' }), CANARY)).toMatchObject({ ok: false, why: 'fragment' });
  });
});
