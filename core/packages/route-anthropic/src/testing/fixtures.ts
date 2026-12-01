// Test fixtures. Credential-shaped values are assembled at run time from parts, so no file holds a
// literal that looks like a secret (inv-63). Prices are list prices for fixtures only (Anthropic's
// pricing page as cached on 2026-11-03); a deployment's rows come from its own `.factory/models.yaml`.
import type { PriceTable } from '../price.js';

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** A deterministic base64url body of `n` characters. */
export function body(n: number, seed = 7): string {
  let s = '';
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) % 2147483648;
    s += B64URL[x % 64];
  }
  return s;
}

const P = ['sk', 'ant'].join('-');

/** An API-key-shaped value (the form the proxy may inject). Fake: no provider ever issued it. */
export const apiKey = (seed = 7) => `${P}-${'api'}03-${body(93, seed)}AA`;
/** A subscription OAuth token shape (`claude setup-token`). */
export const oauthToken = () => `${P}-${'oat'}01-${body(93)}AA`;
export const refreshToken = () => `${P}-${'ort'}01-${body(93)}AA`;
export const adminKey = () => `${P}-${'admin'}01-${body(93)}AA`;
export const sessionKey = () => `${P}-${'sid'}01-${body(93)}AA`;
export const jwt = () => `${['ey', 'J'].join('')}${body(30)}.${body(40)}.${body(43)}`;

/** Every wrong form the route must refuse as `key-form`. */
export function badKeys(): string[] {
  const k = apiKey();
  return [
    '',
    oauthToken(),
    refreshToken(),
    adminKey(),
    sessionKey(),
    jwt(),
    `Bearer ${k}`,
    `${k}\r\nx-evil: 1`,
    ` ${k}`,
    `${k}\n`,
    `${P}-api03-short`,
    `${P}-api03-${body(60)}!`,
    `sk-proj-${body(80)}`,
    body(100),
  ];
}

export const OPUS = 'claude-opus-5-5';
export const SONNET = 'claude-sonnet-5-5';
export const HAIKU = 'claude-haiku-5-5';

/** USD per million tokens; cache write at 1.25 × input (five-minute TTL); `maxCallUsd`: 1M in + 128K out. */
export const PRICES: PriceTable = {
  [OPUS]: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5, maxCallUsd: 6.56 },
  [SONNET]: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, maxCallUsd: 3.28 },
  [HAIKU]: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125, maxCallUsd: 0.164 },
};

export const COMMIT = 'a'.repeat(40);
export const RUN_ID = '3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70';
export const STEP_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
