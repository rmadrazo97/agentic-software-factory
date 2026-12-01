// The proxy's usage records (plan-v0.7 3.2; inv-58): a malformed record is charged at the highest
// row, never at $0 with tokens, and never with IDs from the line. Fixtures: test/usage-records/.
import { readFileSync } from 'node:fs';
import { highestRow, type Prices, priceCall, toMicros, type UsageReader, type UsageReading } from '@asf/seams';
import { FakeMeter } from '@asf/seams/fakes';
import { describe, expect, it } from 'vitest';
import { guardedReader, NO_READING, parseUsageLine, USAGE_LINE_MAX, usageRecordOf } from './usage.js';

const PRICES: Prices = {
  'model-1': { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, maxCallUsd: 2 },
  'model-2': { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75, maxCallUsd: 10 },
};
const IDS = { runId: '3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70', stepId: '7c9e6679-7425-40de-944b-e07fc1f90ae7' };
const lines = (name: string) =>
  readFileSync(new URL(`../test/usage-records/${name}.jsonl`, import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => l.length > 0);

describe('parseUsageLine over test/usage-records/records.jsonl', () => {
  const records = lines('records');
  it.each(records.map((l) => [JSON.parse(l)._row as string, l]))('%s: %s', (row, line) => {
    const r = parseUsageLine(line, IDS, 'usage');
    expect(r).not.toBeNull();
    if (!r) return;
    // IDs from the proxy's own configuration, never from the line.
    expect({ runId: r.runId, stepId: r.stepId }).toEqual(IDS);
    const price = priceCall(r, PRICES, 'usage', 'c0ffee');
    expect(price.row).toBe(row);
    if (row === 'max-call') {
      // A malformed record: unpriced at the highest row's maxCallUsd, all counts dropped.
      expect(price.micros).toBe(toMicros(highestRow(PRICES).maxCallUsd));
      expect(price.priced).toBe(false);
      expect([r.input, r.output, r.cacheRead, r.cacheWrite]).toEqual([null, null, null, null]);
    }
    if (row === 'highest' || row === 'own') expect(price.micros > 0n).toBe(true);
  });

  it('count mode reads no model and no count: $0, unpriced, still a call', () => {
    for (const line of records) {
      const r = parseUsageLine(line, IDS, 'count');
      expect(r?.model).toBeNull();
      expect([r?.input, r?.output]).toEqual([null, null]);
      expect(priceCall(r ?? ({} as never), PRICES, 'count', 'c').micros).toBe(0n);
    }
  });

  it('keeps drift, and only a true drift', () => {
    expect(parseUsageLine('{"seq":1,"status":200,"drift":true}', IDS, 'usage')?.drift).toBe(true);
    expect(parseUsageLine('{"seq":1,"status":200,"drift":"yes"}', IDS, 'usage')?.drift).toBeUndefined();
  });
});

describe('a line that cannot be read is dropped, and the admitted call is priced at close (inv-58)', () => {
  const garbage = [...lines('garbage'), `{"seq":1,"status":200,"x":"${'a'.repeat(USAGE_LINE_MAX)}"}`];
  it.each(garbage.map((l) => [l.slice(0, 60)]))('%s', async (head) => {
    const line = garbage.find((l) => l.slice(0, 60) === head) ?? '';
    expect(parseUsageLine(line, IDS, 'usage')).toBeNull();
    const meter = new FakeMeter({
      mode: 'usage',
      prices: PRICES,
      commit: 'c0ffee',
      steps: { [IDS.stepId]: { runId: IDS.runId, maxBudgetUsd: 100, callCap: 10 } },
    });
    expect(await meter.admit(IDS.stepId)).toEqual({ ok: true, seq: 1 });
    await meter.close(IDS.stepId);
    const [call] = meter.callsOf(IDS.stepId);
    expect(call?.price).toMatchObject({
      row: 'max-call',
      priced: false,
      micros: toMicros(highestRow(PRICES).maxCallUsd),
    });
  });
});

describe('usageRecordOf', () => {
  const ids = { ...IDS, seq: 3 };
  const full: UsageReading = {
    model: 'model-1',
    provider: null,
    input: 1,
    output: 2,
    cacheRead: 3,
    cacheWrite: 4,
    complete: true,
  };

  it('keeps a complete sane reading; an incomplete one keeps the model for the drift check only', () => {
    expect(usageRecordOf(ids, 200, full, 'usage')).toEqual({ ...ids, ...full, complete: undefined, status: 200 });
    const cut = usageRecordOf(ids, 200, { ...full, complete: false }, 'usage');
    expect(cut).toMatchObject({ model: 'model-1', input: null, output: null, cacheRead: null, cacheWrite: null });
  });

  it('one bad count drops all four; a bad status is 0', () => {
    expect(usageRecordOf(ids, 200, { ...full, cacheWrite: -1 }, 'usage').input).toBeNull();
    expect(usageRecordOf(ids, 99, full, 'usage').status).toBe(0);
    expect(usageRecordOf(ids, 600, full, 'usage').status).toBe(0);
  });

  it('count mode drops the reading whole', () => {
    expect(usageRecordOf(ids, 200, full, 'count')).toEqual({
      ...ids,
      model: null,
      provider: null,
      status: 200,
      input: null,
      output: null,
      cacheRead: null,
      cacheWrite: null,
    });
  });
});

describe('guardedReader: a reader that throws makes the call incomplete, never a crash', () => {
  const reader = (o: { push?: () => void; finish?: () => UsageReading }): UsageReader => ({
    push: o.push ?? (() => {}),
    finish:
      o.finish ??
      (() => ({ ...NO_READING, model: 'm', input: 1, output: 1, cacheRead: 0, cacheWrite: 0, complete: true })),
  });

  it('passes a good reading through, once', () => {
    let n = 0;
    const g = guardedReader(() =>
      reader({
        finish: () => {
          n += 1;
          return { ...NO_READING, complete: true };
        },
      }),
    );
    g.push('x');
    g.finish();
    g.finish();
    expect(n).toBe(1);
  });

  it('a throw from make, push or finish yields NO_READING', () => {
    expect(
      guardedReader(() => {
        throw new Error('x');
      }).finish(),
    ).toEqual(NO_READING);
    const p = guardedReader(() =>
      reader({
        push: () => {
          throw new Error('x');
        },
      }),
    );
    p.push('a');
    expect(p.finish()).toEqual(NO_READING);
    expect(
      guardedReader(() =>
        reader({
          finish: () => {
            throw new Error('x');
          },
        }),
      ).finish(),
    ).toEqual(NO_READING);
  });
});

describe('review fix S9: names the store would refuse are kept as null; the answer class is read', () => {
  const ids = { runId: null, stepId: 's-1', seq: 1 };
  const reading = (model: string, provider: string): UsageReading => ({
    model,
    provider,
    input: 1,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
    complete: true,
  });

  it('a model or provider with ~, + or another character outside the store pattern is null', () => {
    expect(usageRecordOf(ids, 200, reading('claude~x', 'Amazon Bedrock'), 'usage')).toMatchObject({
      model: null,
      provider: 'Amazon Bedrock',
    });
    expect(usageRecordOf(ids, 200, reading('claude-opus-5-5', 'a@b'), 'usage')).toMatchObject({
      model: 'claude-opus-5-5',
      provider: null,
    });
    expect(usageRecordOf(ids, 200, reading('vendor/model+1', 'x:y'), 'usage')).toMatchObject({
      model: null,
      provider: null,
    });
  });

  it('parseUsageLine keeps a known answer class and drops an unknown one', () => {
    const ids2 = { runId: null, stepId: 's-1' };
    expect(parseUsageLine('{"seq":1,"status":401,"answer":"auth"}', ids2, 'count')).toMatchObject({ answer: 'auth' });
    expect(parseUsageLine('{"seq":1,"status":401,"answer":"free"}', ids2, 'count')).not.toHaveProperty('answer');
  });
});
