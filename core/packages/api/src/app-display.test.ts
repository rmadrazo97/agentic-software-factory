// An app's display name (`apps.<app>.display.name`): text for people, trimmed, 1 to 60 characters,
// no control character. `/v1/config` carries it beside the colour; onboarding cannot set it (its
// input and the estimate's `onboardApp` stay colour-only).
import { describe, expect, it } from 'vitest';
import { ACTIONS } from './actions.js';
import { AppDisplayNameSchema, AppDisplaySchema } from './app-display.js';
import { BriefOnboardAppSchema } from './steps.js';

describe('AppDisplayNameSchema', () => {
  it.each(['Get Rusty', 'A', 'x'.repeat(60), 'é'.repeat(60), '🦀'.repeat(60), 'Café   del Mar'])('accepts %j', (n) => {
    expect(AppDisplayNameSchema.safeParse(n).success).toBe(true);
  });

  it.each([
    '',
    'x'.repeat(61),
    '🦀'.repeat(61),
    ' Get Rusty',
    'Get Rusty ',
    '\tGet',
    'Get\nRusty',
    'Get\u0000Rusty',
    'Get\u007fRusty',
    'Get\u0085Rusty',
  ])('refuses %j', (n) => {
    expect(AppDisplayNameSchema.safeParse(n).success).toBe(false);
  });
});

describe('where the name may appear', () => {
  it('AppDisplaySchema takes it with or without a colour, and nothing else', () => {
    expect(AppDisplaySchema.safeParse({ name: 'Get Rusty' }).success).toBe(true);
    expect(AppDisplaySchema.safeParse({ name: 'Get Rusty', color: 'teal' }).success).toBe(true);
    expect(AppDisplaySchema.safeParse({ name: 'Get Rusty', other: 1 }).success).toBe(false);
  });

  it('onboarding does not take it: the onboard input and the estimate stay colour-only', () => {
    const input = { repo: 'https://github.com/owner/shop', name: 'shop' };
    expect(ACTIONS.onboard.input.safeParse({ ...input, display: { color: 'teal' } }).success).toBe(true);
    expect(ACTIONS.onboard.input.safeParse({ ...input, display: { name: 'Shop' } }).success).toBe(false);
    expect(BriefOnboardAppSchema.safeParse({ display: { name: 'Shop' } }).success).toBe(false);
  });
});
