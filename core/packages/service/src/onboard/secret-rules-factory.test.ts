// plan-ofs WP6c (§7.3): `@asf/factory`'s whole-tree scan (`scan.ts`) runs the same fixed rules as
// the service's onboarding scan. `@asf/factory` never imports the service, so the rules are copied
// there; this test keeps the two lists equal.
import { SECRET_SCAN_RULES } from '@asf/factory';
import { describe, expect, it } from 'vitest';
import { SECRET_RULES } from './secrets.js';

describe('the secret-scan rules of @asf/factory (WP6c)', () => {
  it('are the onboarding scan’s rules, line for line', () => {
    expect(SECRET_SCAN_RULES).toEqual(SECRET_RULES);
  });
});
