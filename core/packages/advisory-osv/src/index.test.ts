import { AdvisoryUnavailable } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { osvScanner, osvSource } from './index.js';

describe('advisory-osv until VS-4: fail closed', () => {
  it('both seams throw AdvisoryUnavailable, never an empty answer', async () => {
    await expect(osvScanner().scan([])).rejects.toBeInstanceOf(AdvisoryUnavailable);
    await expect(osvSource().query([])).rejects.toBeInstanceOf(AdvisoryUnavailable);
  });
});
