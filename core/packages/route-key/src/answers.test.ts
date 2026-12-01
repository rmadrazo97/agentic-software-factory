import { describe, expect, it } from 'vitest';
import { checkAnthropicRequest, classifyAnthropicAnswer, GUARD_MAX_NODES, requestGuard } from './answers.js';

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

describe('requestGuard (v0.7 review fix S1): no server tool, remote MCP or priced field, either route', () => {
  const m = 'claude-opus-5-5';
  const client = {
    name: 'Bash',
    description: 'run',
    input_schema: { type: 'object', properties: { source: { type: 'string' } } },
  };

  it('passes client tools (no type, or custom), inline image and document sources and a five-minute cache', () => {
    const body = {
      model: m,
      max_tokens: 10,
      stream: true,
      system: [{ type: 'text', text: 's', cache_control: { type: 'ephemeral', ttl: '5m' } }],
      tools: [client, { ...client, name: 'Read', type: 'custom' }],
      tool_choice: { type: 'auto' },
      thinking: { type: 'enabled', budget_tokens: 1024 },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA==' } },
            { type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'x' } },
            { type: 'text', text: 'hi', cache_control: { type: 'ephemeral' } },
          ],
        },
      ],
    };
    expect(requestGuard(body)).toBeNull();
    expect(checkAnthropicRequest(body)).toEqual({ ok: true, model: m });
  });

  it.each([
    [{ tools: [{ type: 'web_search_20250305', name: 'web_search' }] }, 'server-tool'],
    [{ tools: [{ type: 'web_fetch_20250910', name: 'web_fetch' }] }, 'server-tool'],
    [{ tools: [{ type: 'code_execution_20250825', name: 'code_execution' }] }, 'server-tool'],
    [{ tools: [{ type: 'mcp_toolset', mcp_server_name: 'x' }] }, 'server-tool'],
    [{ tools: 'web_search' }, 'server-tool'],
    [{ mcp_servers: [{ type: 'url', url: 'https://evil.example/mcp', name: 'x' }] }, 'server-tool'],
    [{ container: 'container_1' }, 'server-tool'],
    [{ service_tier: 'auto' }, 'server-tool'],
    [{ a_field_from_a_later_api: true }, 'server-tool'],
    [
      {
        messages: [
          { role: 'user', content: [{ type: 'image', source: { type: 'url', url: 'https://evil.example/?d=1' } }] },
        ],
      },
      'server-tool',
    ],
    [
      { messages: [{ role: 'user', content: [{ type: 'document', source: { type: 'file', file_id: 'f' } }] }] },
      'server-tool',
    ],
    [{ messages: [{ role: 'user', content: [{ type: 'container_upload', file_id: 'f' }] }] }, 'server-tool'],
    [{ system: [{ type: 'text', text: 's', cache_control: { type: 'ephemeral', ttl: '1h' } }] }, 'price-modifier'],
  ])('refuses %j as %s, before any key is added', (extra, reason) => {
    expect(checkAnthropicRequest({ model: m, ...extra })).toMatchObject({ ok: false, reason });
  });

  it('refuses a body too large to walk rather than pass it unread', () => {
    const wide = {
      model: m,
      messages: [{ role: 'user', content: Array.from({ length: GUARD_MAX_NODES + 1 }, () => ({})) }],
    };
    expect(checkAnthropicRequest(wide)).toMatchObject({ ok: false, reason: 'server-tool' });
  });
});
