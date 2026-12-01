// The proxy's view of the meter fails closed (plan-v0.7 3.2; inv-59): only a well-formed admit
// passes, and `record` never throws.
import type { Meter, UsageRecord } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { meterClient } from './meter-client.js';

const REC: UsageRecord = {
  runId: null,
  stepId: 's',
  seq: 1,
  model: null,
  provider: null,
  status: 200,
  input: null,
  output: null,
  cacheRead: null,
  cacheWrite: null,
};

function meter(admit: () => unknown, record: () => unknown = async () => {}): Meter {
  return { admit: admit as Meter['admit'], record: record as Meter['record'], close: async () => {} };
}

describe('meterClient', () => {
  it('passes an admission and a known refusal through', async () => {
    expect(await meterClient(meter(async () => ({ ok: true, seq: 3 }))).admit('s')).toEqual({ ok: true, seq: 3 });
    for (const reason of ['run-cap', 'call-cap', 'open-calls'])
      expect(await meterClient(meter(async () => ({ ok: false, reason }))).admit('s')).toEqual({ ok: false, reason });
  });

  it.each([
    [
      'a throw',
      () => {
        throw new Error('down');
      },
    ],
    ['a rejection', () => Promise.reject(new Error('down'))],
    ['no answer', async () => undefined],
    ['seq 0', async () => ({ ok: true, seq: 0 })],
    ['a fractional seq', async () => ({ ok: true, seq: 1.5 })],
    ['a string seq', async () => ({ ok: true, seq: '1' })],
    ['ok "true"', async () => ({ ok: 'true', seq: 1 })],
    ['an unknown reason', async () => ({ ok: false, reason: 'try-later' })],
  ])('refuses on %s (fail closed)', async (_why, admit) => {
    expect(await meterClient(meter(admit)).admit('s')).toEqual({ ok: false, reason: 'meter-unavailable' });
  });

  it('refuses when the meter does not answer in time', async () => {
    const slow = meter(() => new Promise(() => {}));
    expect(await meterClient(slow, { admitTimeoutMs: 20 }).admit('s')).toEqual({
      ok: false,
      reason: 'meter-unavailable',
    });
  });

  it('record never throws or hangs', async () => {
    await expect(
      meterClient(
        meter(
          async () => ({}),
          () => {
            throw new Error('x');
          },
        ),
      ).record(REC),
    ).resolves.toBeUndefined();
    await expect(
      meterClient(
        meter(
          async () => ({}),
          () => new Promise(() => {}),
        ),
        { recordTimeoutMs: 20 },
      ).record(REC),
    ).resolves.toBeUndefined();
  });
});
