// Proposed addition to `@asf/seams/contract` (plan-v0.7 §5: "`modelRouteContract` gains, for key
// routes: no key in `env`, one host, a refusal for each bad key form and forbidden slug").
// Written here because seams is wave A's; the request file proposes moving it into
// `seams/src/contract/small.ts` unchanged. Any key route (Anthropic's too) can run it.
import { describe, expect, it } from 'vitest';
import type { KeyModelRoute, UsageRecord } from '../proposed-contract.js';

export interface KeyRouteContractEnv {
  route: KeyModelRoute;
  /** A key the route accepts (built by concatenation in the test, never a real one). */
  validKey: string;
  /** Shapes the route must refuse as `key-form`. */
  badKeys: string[];
  /** Model IDs the route must never forward. */
  forbiddenModels: string[];
  /** The upstream name an honest answer carries; null for a route whose answers name none (Anthropic's). */
  upstream: string | null;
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

/** Every 8-character slice of a secret: a refusal or env value holding any of them leaks part of it. */
function fragments(value: string): string[] {
  const out: string[] = [];
  for (let i = 0; i + 8 <= value.length; i += 1) out.push(value.slice(i, i + 8));
  return out;
}

export function keyRouteContract(name: string, make: () => Promise<KeyRouteContractEnv>): void {
  describe(`keyRouteContract: ${name}`, () => {
    it('hands the harness no key: no env value is a key or holds a fragment of one', async () => {
      const { route, validKey } = await make();
      const p = await route.prepare({ runId: RUN });
      for (const [k, v] of Object.entries(p.env)) {
        expect(k).toMatch(/^[A-Z][A-Z0-9_]*$/);
        expect(route.checkKey(v)).not.toBeNull();
        for (const f of fragments(validKey)) expect(v.includes(f), `${k} holds a key fragment`).toBe(false);
      }
      expect(JSON.stringify(p.model)).not.toContain(validKey);
    });

    it('binds one host, POST, exact paths, a credential header that is stripped first, at most four open calls', async () => {
      const { route } = await make();
      const { model: rule } = await route.prepare({ runId: RUN });
      expect(rule.host).toMatch(/^[a-z0-9.-]+$/);
      expect(rule.host).not.toContain('*');
      expect(rule.methods).toEqual(['POST']);
      expect(rule.paths.length).toBeGreaterThan(0);
      for (const p of rule.paths) {
        expect(p).toMatch(/^\/[A-Za-z0-9/_.-]*[A-Za-z0-9_.-]$/);
        expect(p).not.toMatch(/[*?#]/);
      }
      expect(rule.strip).toEqual(expect.arrayContaining(['authorization', 'x-api-key', rule.header]));
      expect(rule.valuePrefix === 'Bearer ').toBe(rule.header === 'authorization');
      expect(rule.secretRef).toMatch(/^[a-z0-9][a-z0-9-]*$/);
      expect(rule.maxOpenCalls).toBe(4);
      expect(rule.models.length).toBeGreaterThan(0);
    });

    it('accepts its key form and refuses every bad one with fixed text', async () => {
      const { route, validKey, badKeys } = await make();
      expect(route.checkKey(validKey)).toBeNull();
      expect(badKeys.length).toBeGreaterThan(0);
      for (const bad of badKeys) {
        const r = route.checkKey(bad);
        expect(r, 'a bad key form was accepted').not.toBeNull();
        expect(r?.rule).toBe('key-form');
        for (const f of fragments(bad)) expect(r?.message.includes(f)).toBe(false);
      }
    });

    it('refuses every forbidden model, at prepare and per request, before any key is added', async () => {
      const { route, forbiddenModels } = await make();
      const { model: rule } = await route.prepare({ runId: RUN });
      expect(forbiddenModels.length).toBeGreaterThan(0);
      for (const m of forbiddenModels) {
        await expect(route.prepare({ runId: RUN, modelId: m })).rejects.toThrow();
        const f = route.filterRequest({
          method: 'POST',
          path: rule.paths[0] ?? '/',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: m, max_tokens: 1, messages: [] }),
        });
        expect(f.ok, `forwarded ${m}`).toBe(false);
      }
    });

    it('ends an answer from another upstream or model as drift', async () => {
      const { route, upstream } = await make();
      const { model: rule } = await route.prepare({ runId: RUN });
      const asked = rule.models[0] ?? '';
      expect(route.checkAnswer(asked, record({ model: asked, provider: upstream }))).toBe(true);
      if (upstream !== null) {
        expect(route.checkAnswer(asked, record({ model: asked, provider: `${upstream}-other` }))).toBe(false);
      }
      expect(route.checkAnswer(asked, record({ model: `${asked}-other`, provider: upstream }))).toBe(false);
    });

    it('never retries an error elsewhere', async () => {
      const { route } = await make();
      for (const s of [400, 401, 402, 403, 404, 408, 429, 500, 502, 503, 529]) {
        expect(route.onError(s).retry).toBe(false);
      }
    });
  });
}
