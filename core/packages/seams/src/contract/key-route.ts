// keyRouteContract (plan-v0.7 §5: "`modelRouteContract` gains, for key routes: no key in `env`, one
// host, a refusal for each bad key form and forbidden slug"). Merged from the two ahead packages'
// suites (requests ahead-v07-anthropic §4, ahead-v07-openrouter §2). Every key route runs it:
// `anthropicRoute` and `openRouterRoute` (V7-3), `fakeKeyRoute`. Callers build credential-shaped
// fixtures by concatenation, so no file holds a secret-shaped literal (inv-63).
import { ANSWER_CLASSES, KEY_ROUTE_ENV_KEYS, MAX_OPEN_CALLS } from '@asf/api';
import { describe, expect, it } from 'vitest';
import type { KeyRoute, UsageRecord } from '../types.js';

export interface KeyRouteContractEnv {
  route: KeyRoute;
  /** A well-formed key for this route (fake; built by concatenation). */
  goodKey: string;
  /** Wrong forms: subscription and OAuth tokens, other vendors' keys, whitespace. Each must be refused `key-form`. */
  badKeys: string[];
  /** Model IDs or slugs `prepare` must refuse (aliases, wildcards, presets, unpinned). */
  forbiddenModels: string[];
  /** A concrete model the route accepts. */
  model: string;
  /**
   * How an honest answer names its upstream; null for a route whose answers name none
   * (Anthropic's): then only the model is compared.
   */
  upstream: string | null;
  /**
   * True when the route refuses an unpinned model per request too (OpenRouter: model pinned);
   * false when such a call is counted and priced instead (Anthropic usage mode: stray calls are
   * counted, not hidden; plan 3.1).
   */
  requestPinned: boolean;
}

const RUN = '3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70';

function record(over: Partial<UsageRecord>): UsageRecord {
  return {
    runId: RUN,
    stepId: RUN,
    seq: 1,
    model: null,
    provider: null,
    status: 200,
    input: 10,
    output: 10,
    cacheRead: 0,
    cacheWrite: 0,
    ...over,
  };
}

/** Every 8-character slice of a value: text holding any of them leaks part of it. */
function fragments(value: string): string[] {
  const out: string[] = [];
  for (let i = 0; i + 8 <= value.length; i += 1) out.push(value.slice(i, i + 8));
  return out;
}

/** An Anthropic Messages answer (both key routes speak it), as JSON or as a stream cut after its start. */
function messagesJson(model: string, upstream: string | null): string {
  return JSON.stringify({
    id: 'msg_contract',
    type: 'message',
    role: 'assistant',
    model,
    ...(upstream ? { provider: upstream } : {}),
    content: [{ type: 'text', text: 'ok' }],
    stop_reason: 'end_turn',
    usage: { input_tokens: 12, output_tokens: 7, cache_read_input_tokens: 3, cache_creation_input_tokens: 2 },
  });
}

function cutStream(model: string): string {
  const start = { type: 'message_start', message: { model, usage: { input_tokens: 12, output_tokens: 1 } } };
  return `event: message_start\ndata: ${JSON.stringify(start)}\n\n`;
}

export function keyRouteContract(name: string, make: () => Promise<KeyRouteContractEnv>): void {
  describe(`keyRouteContract: ${name}`, () => {
    it('counts spend and hands the harness no key: no env value is a key or holds a fragment of one', async () => {
      const e = await make();
      expect(e.route.countsSpend).toBe(true);
      const p = await e.route.prepare({ runId: RUN, modelId: e.model });
      expect(p.harnessHost).toBe('sandbox');
      expect(p.passThroughHosts).toEqual([]);
      // Exactly the route's variables (request V7-7 §1): the harness's launch check reads the same list.
      expect(Object.keys(p.env).sort()).toEqual([...KEY_ROUTE_ENV_KEYS[e.route.name]].sort());
      for (const [k, v] of Object.entries(p.env)) {
        expect(k).toMatch(/^[A-Z][A-Z0-9_]*$/);
        expect(e.route.checkKey(v), `${k} is shaped like a key`).not.toBeNull();
        for (const f of fragments(e.goodKey)) expect(v.includes(f), `${k} holds a key fragment`).toBe(false);
      }
      expect(JSON.stringify(p.model)).not.toContain(e.goodKey);
    });

    it('binds one host, POST and exact paths; strips inbound credentials; at most four open calls', async () => {
      const e = await make();
      const { model: r } = await e.route.prepare({ runId: RUN, modelId: e.model });
      expect(r.host).toMatch(/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d+)?$/);
      expect(r.methods).toEqual(['POST']);
      expect(r.paths.length).toBeGreaterThan(0);
      for (const p of [...r.paths, ...r.unmeteredPaths]) {
        expect(p).toMatch(/^\/[A-Za-z0-9/_.-]*[A-Za-z0-9_.-]$/);
        expect(p).not.toMatch(/[*?#]|\/\/|\/\.\.?(\/|$)/);
      }
      for (const p of r.unmeteredPaths) expect(r.paths).not.toContain(p);
      expect(r.strip).toEqual(expect.arrayContaining(['authorization', 'x-api-key', r.header]));
      for (const h of r.strip) expect(h).toBe(h.toLowerCase());
      expect(r.valuePrefix === 'Bearer ').toBe(r.header === 'authorization');
      expect(r.secretRef).toMatch(/^[a-z0-9][a-z0-9-]{0,62}$/);
      expect(r.maxOpenCalls).toBe(MAX_OPEN_CALLS);
      expect(r.models).toContain(e.model);
      expect(['count', 'usage']).toContain(r.mode);
    });

    it('accepts its key form and refuses every bad one as key-form, with fixed text', async () => {
      const e = await make();
      expect(e.route.checkKey(e.goodKey)).toBeNull();
      expect(e.badKeys.length).toBeGreaterThan(0);
      for (const bad of e.badKeys) {
        const r = e.route.checkKey(bad);
        expect(r, 'a bad key form was accepted').not.toBeNull();
        expect(r?.rule).toBe('key-form');
        for (const f of fragments(bad))
          expect(JSON.stringify(r).includes(f), 'the refusal echoes the value').toBe(false);
      }
    });

    it('refuses every forbidden model at prepare (and per request when pinned)', async () => {
      const e = await make();
      expect(e.forbiddenModels.length).toBeGreaterThan(0);
      for (const m of e.forbiddenModels) {
        await expect(e.route.prepare({ runId: RUN, modelId: m }), m).rejects.toThrow();
        if (e.requestPinned) {
          const c = e.route.checkRequest({ model: m, max_tokens: 1, messages: [] });
          expect(c.ok, `forwarded ${m}`).toBe(false);
        }
      }
      const ok = e.route.checkRequest({ model: e.model, max_tokens: 1, messages: [] });
      expect(ok).toMatchObject({ ok: true, model: e.model });
      for (const body of [null, 'text', [], 42]) expect(e.route.checkRequest(body).ok).toBe(false);
    });

    it('ends an answer from another model (or upstream) as drift', async () => {
      const e = await make();
      expect(e.route.checkAnswer(e.model, record({ model: e.model, provider: e.upstream }))).toBe(true);
      expect(e.route.checkAnswer(e.model, record({ model: `${e.model}-other`, provider: e.upstream }))).toBe(false);
      if (e.upstream !== null) {
        expect(e.route.checkAnswer(e.model, record({ model: e.model, provider: `${e.upstream}-other` }))).toBe(false);
      }
    });

    it('reads usage from a whole answer, and a stream cut before its last usage event as incomplete', async () => {
      const e = await make();
      const json = e.route.usageReader('application/json');
      json.push(messagesJson(e.model, e.upstream));
      expect(json.finish()).toMatchObject({
        model: e.model,
        provider: e.upstream,
        input: 12,
        output: 7,
        cacheRead: 3,
        cacheWrite: 2,
        complete: true,
      });
      const cut = e.route.usageReader('text/event-stream');
      cut.push(new TextEncoder().encode(cutStream(e.model)));
      expect(cut.finish().complete).toBe(false);
      const junk = e.route.usageReader('application/json');
      junk.push('{"usage": ');
      expect(junk.finish().complete).toBe(false);
    });

    it('classifies answers and never retries elsewhere: no error reads ok', async () => {
      const e = await make();
      expect(e.route.classifyAnswer(200, {})).toBe('ok');
      expect(e.route.classifyAnswer(401, {})).toBe('auth');
      for (const s of [400, 401, 402, 403, 404, 408, 429, 500, 502, 503, 529]) {
        const c = e.route.classifyAnswer(s, { type: 'error', error: { type: 'x', message: 'y' } });
        expect(ANSWER_CLASSES).toContain(c);
        expect(c, String(s)).not.toBe('ok');
      }
      for (const s of [403, 404]) expect(['queue', 'budget']).toContain(e.route.classifyAnswer(s, {}));
    });
  });
}
