import { describe, expect, it } from 'vitest';
import { parseClaudeResult } from './parse.js';

const ok = (over: Record<string, unknown>) =>
  JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: false,
    num_turns: 4,
    result: 'Done.',
    total_cost_usd: 0.25,
    permission_denials: [],
    structured_output: { summary: 's', testsRun: [] },
    ...over,
  });

describe('parseResult beyond the fixtures', () => {
  it('requires the structured output to be an object', () => {
    for (const s of [[], 'text', 3, null]) {
      expect(parseClaudeResult(ok({ structured_output: s }))).toMatchObject({ ok: false, errorCode: 'bad-output' });
    }
  });

  it('falls back to the result text only when structured_output is absent', () => {
    expect(parseClaudeResult(ok({ structured_output: undefined, result: '{"summary":"x"}' }))).toMatchObject({
      ok: true,
      structured: { summary: 'x' },
    });
    expect(parseClaudeResult(ok({ structured_output: undefined, result: '[1]' }))).toMatchObject({ ok: false });
    expect(parseClaudeResult(ok({ structured_output: undefined, result: 'All done!' }))).toMatchObject({
      ok: false,
      errorCode: 'bad-output',
    });
  });

  it('drops a malformed cost and turn count instead of trusting it', () => {
    const r = parseClaudeResult(ok({ total_cost_usd: -1, num_turns: 1.5 }));
    expect(r).toEqual({ ok: true, turns: 0, permissionDenials: 0, structured: { summary: 's', testsRun: [] } });
    expect(parseClaudeResult(ok({ total_cost_usd: '0.3' })).reportedCostUsd).toBeUndefined();
  });

  it('counts permission denials and keeps the run ok', () => {
    const r = parseClaudeResult(ok({ permission_denials: [{ tool_name: 'WebFetch' }, { tool_name: 'Bash' }] }));
    expect(r).toMatchObject({ ok: true, permissionDenials: 2 });
  });

  it('maps an error result with a success subtype to plan-limit or crash, with no text', () => {
    expect(parseClaudeResult(ok({ is_error: true, result: 'Claude AI usage limit reached|1700000000' }))).toEqual({
      ok: false,
      turns: 4,
      permissionDenials: 0,
      reportedCostUsd: 0.25,
      errorCode: 'plan-limit',
    });
    expect(parseClaudeResult(ok({ is_error: true, result: 'API Error: 500' })).errorCode).toBe('crash');
  });

  it('an unknown subtype is a crash; a non-result line is bad output', () => {
    expect(parseClaudeResult(ok({ subtype: 'error_during_execution' })).errorCode).toBe('crash');
    expect(parseClaudeResult(ok({ type: 'assistant' })).errorCode).toBe('bad-output');
    expect(parseClaudeResult(`${ok({})}\n${ok({})}`).errorCode).toBe('bad-output');
  });

  it('never throws on hostile input', () => {
    for (const s of ['['.repeat(100_000), '﻿{}', '{"__proto__":{"type":"result"}}', undefined as unknown as string]) {
      expect(() => parseClaudeResult(s)).not.toThrow();
      expect(parseClaudeResult(s).ok).toBe(false);
    }
  });
});
