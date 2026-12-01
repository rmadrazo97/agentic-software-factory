// Proposed addition to `@asf/seams/contract` small.ts (plan §5: "`modelRouteContract` gains, for key
// routes: no key in `env`, one host, a refusal for each bad key form and forbidden slug"). Defined here
// until V7-0; the request file carries it. Fixtures that look like credentials are built by
// concatenation at run time, so no file holds a secret-shaped literal (inv-63).
import { describe, expect, it } from 'vitest';
import type { KeyModelRoute } from '../proposed-contract.js';

export interface KeyRouteContractEnv {
  route: KeyModelRoute;
  /** A well-formed key for this route (built by concatenation by the caller). */
  goodKey: string;
  /** Wrong forms for this route: subscription tokens and the like. Each must be refused `key-form`. */
  badKeys: string[];
  /** Model IDs or slugs `prepare` must refuse (aliases, wildcards). */
  forbiddenModels: string[];
  /** A concrete model ID the route accepts. */
  model: string;
}

const RUN = '3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70';

export function keyRouteContract(name: string, make: () => Promise<KeyRouteContractEnv>): void {
  describe(`keyRouteContract: ${name}`, () => {
    it('counts spend and holds no key: env carries no value of key form', async () => {
      const e = await make();
      expect(e.route.countsSpend).toBe(true);
      const p = await e.route.prepare({ runId: RUN, modelId: e.model });
      for (const v of Object.values(p.env)) {
        expect(e.route.checkKey(v)).not.toBeNull();
        expect(v).not.toContain(e.goodKey);
      }
      expect(JSON.stringify(p.model)).not.toContain(e.goodKey);
    });

    it('binds one host, POST and exact paths, and strips inbound credentials', async () => {
      const e = await make();
      const { model: r } = await e.route.prepare({ runId: RUN, modelId: e.model });
      expect(r.host).toMatch(/^[a-z0-9.-]+(:\d+)?$/);
      expect(r.methods).toEqual(['POST']);
      expect(r.paths.length).toBeGreaterThan(0);
      for (const p of [...r.paths, ...r.unmeteredPaths]) {
        expect(p).toMatch(/^\/[A-Za-z0-9/_-]+$/);
        expect(p).not.toMatch(/[*]|\/$/);
      }
      expect(r.strip).toEqual(expect.arrayContaining(['x-api-key', 'authorization']));
      expect(r.models).toEqual([e.model]);
      expect(r.maxOpenCalls).toBe(4);
      expect(r.secretRef).toMatch(/^[a-z0-9-]+$/);
    });

    it('accepts the API-key form and refuses every other form, without echoing it', async () => {
      const e = await make();
      expect(e.route.checkKey(e.goodKey)).toBeNull();
      expect(e.badKeys.length).toBeGreaterThan(0);
      for (const k of e.badKeys) {
        const r = e.route.checkKey(k);
        expect(r?.rule).toBe('key-form');
        if (k.length >= 6) expect(JSON.stringify(r)).not.toContain(k);
      }
    });

    it('refuses forbidden model IDs', async () => {
      const e = await make();
      for (const m of e.forbiddenModels) {
        await expect(e.route.prepare({ runId: RUN, modelId: m })).rejects.toThrow();
      }
    });

    it('flags an answer from another model as drift and accepts the asked one', async () => {
      const e = await make();
      const rec = {
        runId: RUN,
        stepId: RUN,
        seq: 1,
        provider: null,
        status: 200,
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
      };
      expect(e.route.checkAnswer(e.model, { ...rec, model: e.model })).toBe(true);
      expect(e.route.checkAnswer(e.model, { ...rec, model: `${e.model}-other` })).toBe(false);
    });
  });
}
