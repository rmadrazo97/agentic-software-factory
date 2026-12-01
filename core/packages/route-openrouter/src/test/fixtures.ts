// Test fixtures. Keys and tokens are built by concatenation so no fixture looks like a secret
// to a scanner (plan-v0.7 inv-63); none is real.
import type { OpenRouterRouteConfig } from '../config.js';
import type { PriceTable } from '../proposed-contract.js';

const HEX16 = '0123456789abcdef';

/** A well-formed OpenRouter key. */
export const GOOD_KEY = ['sk', 'or', 'v1', HEX16.repeat(4)].join('-');
/** A second well-formed key: the canary the hostile sandbox must never see. */
export const CANARY_KEY = ['sk', 'or', 'v1', 'fedcba9876543210'.repeat(4)].join('-');

/** Shapes the route must refuse, each with why. */
export const BAD_KEYS: ReadonlyArray<readonly [string, string]> = [
  ['subscription OAuth token', ['sk', 'ant', 'oat01', 'A'.repeat(40)].join('-')],
  ['OAuth refresh token', ['sk', 'ant', 'ort01', 'B'.repeat(40)].join('-')],
  ['Anthropic API key (BYOK belongs at OpenRouter)', ['sk', 'ant', 'api03', 'C'.repeat(40)].join('-')],
  ['JWT (federation is later)', ['eyJhbGciOiJSUzI1NiJ9', 'eyJzdWIiOiJ4In0', 'c2lnbmF0dXJl'].join('.')],
  ['upper-case hex', ['sk', 'or', 'v1', HEX16.toUpperCase().repeat(4)].join('-')],
  ['63 hex digits', ['sk', 'or', 'v1', HEX16.repeat(4).slice(1)].join('-')],
  ['65 hex digits', ['sk', 'or', 'v1', `${HEX16.repeat(4)}0`].join('-')],
  ['older version prefix', ['sk', 'or', 'v0', HEX16.repeat(4)].join('-')],
  ['trailing newline', `${GOOD_KEY}\n`],
  ['leading space', ` ${GOOD_KEY}`],
  ['bearer prefix kept', `Bearer ${GOOD_KEY}`],
  ['empty', ''],
  ['OpenAI-style key', ['sk', 'proj', 'D'.repeat(40)].join('-')],
];

export const FORBIDDEN_SLUGS: readonly string[] = [
  '~anthropic/claude-sonnet-latest',
  '@preset/claude-code',
  'anthropic/@preset/x',
  'openrouter/auto',
  'anthropic/claude-sonnet-5.5:floor',
  'anthropic/claude-sonnet-5.5:nitro',
  'anthropic/claude-sonnet-5.5:free',
  'anthropic/claude-sonnet-5.5:online',
  'anthropic/claude-opus-5.5[1m]',
  'Anthropic/Claude-Sonnet-5.5',
  'claude-sonnet-5.5',
  'anthropic/claude-sonnet-5.5,openai/gpt-5',
  '',
];

export const MODEL = 'anthropic/claude-sonnet-5.5';
export const HELPER = 'anthropic/claude-haiku-5.5';
export const OTHER_CONCRETE = 'anthropic/claude-opus-5.5';

export function goodConfig(over: Partial<OpenRouterRouteConfig> = {}): OpenRouterRouteConfig {
  return {
    enabled: true,
    spikes: { or1: 'passed', t1: 'passed' },
    model: MODEL,
    helperModels: [],
    upstream: { slug: 'anthropic', answersAs: 'Anthropic' },
    secretRef: 'openrouter-key',
    byok: { exclusive: true, includeInKeyLimit: true, includeInWorkspaceBudget: true },
    account: { training: 'off', promptLogging: 'off', responseCache: 'off', zdr: false, checkedOn: '2026-11-20' },
    ...over,
  };
}

export const NOW = new Date('2026-12-01T12:00:00Z');

/** List prices (S-487: Sonnet 5.5 $2 / $10, $0.10 read, $2.50 write; Haiku assumed lower). */
export const PRICES: PriceTable = {
  [MODEL]: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, maxCallUsd: 4 },
  [HELPER]: { input: 0.8, output: 4, cacheRead: 0.08, cacheWrite: 1, maxCallUsd: 1 },
};
