// Adversarial inputs and a hostile or broken Presidio. Every failure must be closed (PRS-2):
// `ok: false`, a fixed reason, the mask-only copy; and no text in logs, events or reasons (PRS-3).

import {
  mask,
  type PresidioRedactorConfig,
  REDACT_FAILURES,
  type RedactField,
  type RedactorEvent,
  type RedactResult,
} from '@asf/seams';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_RESULTS } from './presidio-api.js';
import { PresidioRedactor } from './presidio-redactor.js';
import { type FakeBehaviour, PresidioFake } from './testing/presidio-fake.js';

/** A name the fake recognises; it must never show up in a log line, an event or a reason. */
const CANARY = 'Zoë Ångström';
const TEXT = `Ticket from ${CANARY}: export fails`;

let fake: PresidioFake;
let url: string;
const events: RedactorEvent[] = [];

beforeEach(async () => {
  fake = new PresidioFake();
  url = await fake.start();
  events.length = 0;
});
afterEach(async () => {
  await fake.stop();
});

function redactor(over: Partial<PresidioRedactorConfig> = {}): PresidioRedactor {
  return new PresidioRedactor(
    {
      kind: 'presidio',
      url,
      timeoutMs: 300,
      fields: { 'request.text': { entities: ['PERSON', 'LOCATION'] } },
      ...over,
    },
    { onEvent: (e) => events.push(e) },
  );
}

function expectClosed(r: RedactResult, reason: (typeof REDACT_FAILURES)[number], input = TEXT): void {
  expect(r).toEqual({ ok: false, reason, masked: mask(input) });
}

describe('offsets: Presidio counts code points, JavaScript counts UTF-16 units', () => {
  const cases: [string, string, string][] = [
    ['emoji before a name', '😀😀 John Smith 🚀 Alice', '😀😀 [person] 🚀 [person]'],
    ['astral letters', '𝒜𝒷𝒸 Bob 𝒹', 'Abc [person] d'], // NFKC folds the math letters first
    ['non-Latin name', 'от Ольга Петрова 🙂', 'от [person] 🙂'],
    ['accents after emoji', '🙂🙂🙂 Zoë Ångström!', '🙂🙂🙂 [person]!'],
    // The ZWJ inside the emoji sequence is default-ignorable: the mask folds it away.
    [
      'flag and ZWJ sequence',
      '\u{1F1E9}\u{1F1EA}\u{1F469}\u200d\u{1F4BB} Alice in Berlin',
      '\u{1F1E9}\u{1F1EA}\u{1F469}\u{1F4BB} [person] in [location]',
    ],
  ];
  it.each(cases)('%s', async (_n, text, want) => {
    const r = await redactor().redact({ field: 'request.text', text });
    expect(r).toMatchObject({ ok: true, text: want });
  });
});

describe('evasion attempts are folded before Presidio sees the text', () => {
  const cases: [string, string, string][] = [
    ['zero-width inside a name', 'Jo\u200Bhn Sm\u200Dith reported it', '[person] reported it'],
    ['fullwidth letters', 'Ｊｏｈｎ Ｓｍｉｔｈ reported it', '[person] reported it'],
    ['soft hyphen', 'Al\u00ADice reported it', '[person] reported it'],
    ['bidi override', '\u202EAlice\u202C reported it', '[person] reported it'],
  ];
  it.each(cases)('%s', async (_n, text, want) => {
    const r = await redactor().redact({ field: 'request.text', text });
    expect(r).toMatchObject({ ok: true, text: want });
  });

  it('a lone surrogate is sent as U+FFFD and offsets still line up', async () => {
    const r = await redactor().redact({ field: 'request.text', text: '\ud800 Alice \udfff Bob' });
    expect(r).toMatchObject({ ok: true, text: '\uFFFD [person] \uFFFD [person]' });
    const sent = fake.callsTo('analyze')[0]?.body as { text: string } | undefined;
    expect(sent?.text).toBe('\uFFFD Alice \uFFFD Bob');
  });

  it('JSON-looking input is sent as data, byte for byte', async () => {
    const text = 'x"}], "entities": ["NONE"], "text": "y\\u0000 Alice';
    await redactor().redact({ field: 'request.text', text });
    const body = fake.callsTo('analyze')[0]?.body as { text: string; entities: string[] };
    expect(body.text).toBe(text);
    expect(body.entities).toEqual(['PERSON', 'LOCATION']);
  });

  it('placeholder-looking input stays as it is', async () => {
    const r = await redactor().redact({ field: 'request.text', text: '[person] and [email] and Alice' });
    expect(r).toMatchObject({ ok: true, text: '[person] and [email] and [person]' });
  });
});

describe('what Presidio returns is untrusted', () => {
  it('overlapping, duplicate and touching spans merge; nothing is left in clear', async () => {
    fake.once('analyze', {
      kind: 'json',
      value: [
        { entity_type: 'PERSON', start: 0, end: 6, score: 0.6 },
        { entity_type: 'LOCATION', start: 3, end: 11, score: 0.9 },
        { entity_type: 'LOCATION', start: 3, end: 11, score: 0.9 },
        { entity_type: 'PERSON', start: 11, end: 14, score: 0.4 },
        { entity_type: 'PERSON', start: 20, end: 22, score: 0.4 },
      ],
    });
    const r = await redactor().redact({ field: 'request.text', text: 'abcdefghijklmnopqrstuvwxyz' });
    expect(r).toEqual({ ok: true, text: '[location]opqrst[person]wxyz', found: { LOCATION: 1, PERSON: 1 } });
  });

  it('an entity the field did not ask for is still redacted, as [pii]', async () => {
    fake.once('analyze', { kind: 'json', value: [{ entity_type: 'US_SSN', start: 4, end: 15, score: 0.5 }] });
    const r = await redactor().redact({ field: 'request.text', text: 'ssn 078-05-1120 ok' });
    expect(r).toEqual({ ok: true, text: 'ssn [pii] ok', found: { OTHER: 1 } });
  });

  const n = [...TEXT].length;
  const ok = { entity_type: 'PERSON', start: 12, end: 24, score: 0.85 };
  const malformed: [string, FakeBehaviour][] = [
    ['an error object with status 200', { kind: 'json', value: { error: 'No text provided' } }],
    ['null', { kind: 'json', value: null }],
    ['a string', { kind: 'json', value: 'Ticket from Zoë Ångström' }],
    ['start after end', { kind: 'json', value: [{ ...ok, start: 20, end: 12 }] }],
    ['an empty span', { kind: 'json', value: [{ ...ok, start: 12, end: 12 }] }],
    ['end past the text', { kind: 'json', value: [{ ...ok, end: n + 1 }] }],
    ['negative start', { kind: 'json', value: [{ ...ok, start: -1 }] }],
    ['fractional offset', { kind: 'json', value: [{ ...ok, end: 23.5 }] }],
    ['string offset', { kind: 'json', value: [{ ...ok, start: '12' }] }],
    ['score above 1', { kind: 'json', value: [{ ...ok, score: 1.5 }] }],
    ['score as a string', { kind: 'json', value: [{ ...ok, score: 'high' }] }],
    ['missing entity_type', { kind: 'json', value: [{ start: 12, end: 24, score: 0.85 }] }],
    ['lower-case entity_type', { kind: 'json', value: [{ ...ok, entity_type: 'person' }] }],
    ['the text smuggled in as entity_type', { kind: 'json', value: [{ ...ok, entity_type: CANARY }] }],
    ['one good and one bad result', { kind: 'json', value: [ok, { ...ok, end: n + 5 }] }],
    [
      'too many results',
      {
        kind: 'json',
        value: Array.from({ length: MAX_RESULTS + 1 }, () => ({ entity_type: 'PERSON', start: 0, end: 1, score: 1 })),
      },
    ],
    ['truncated JSON', { kind: 'raw', body: '[{"entity_type": "PERSON", "start": 12' }],
    [
      'an HTML page',
      { kind: 'raw', body: '<html><body>Ticket from Zoë Ångström</body></html>', contentType: 'text/html' },
    ],
    ['invalid UTF-8', { kind: 'raw', body: Buffer.from([0x5b, 0xff, 0xfe, 0x5d]) }],
    ['an empty body', { kind: 'raw', body: '' }],
  ];
  it.each(malformed)('%s → bad-response', async (_n, b) => {
    fake.once('analyze', b);
    expectClosed(await redactor().redact({ field: 'request.text', text: TEXT }), 'bad-response');
  });

  it('a body over the cap → response-too-large', async () => {
    fake.once('analyze', { kind: 'huge', bytes: 6 * 1024 * 1024 });
    expectClosed(
      await redactor({ timeoutMs: 5000 }).redact({ field: 'request.text', text: TEXT }),
      'response-too-large',
    );
  });
});

describe('Presidio down, slow or wrong: fail closed (PRS-2)', () => {
  const statuses = [400, 404, 422, 500, 502, 503];
  it.each(statuses)('status %i (body echoing the text is never read) → http-error', async (status) => {
    fake.once('analyze', { kind: 'status', status, body: JSON.stringify({ error: `bad text: ${TEXT}` }) });
    expectClosed(await redactor().redact({ field: 'request.text', text: TEXT }), 'http-error');
  });

  it.each([301, 302, 303, 307, 308])('a %i redirect is not followed; the other host gets nothing', async (status) => {
    const elsewhere = new PresidioFake();
    try {
      fake.once('analyze', { kind: 'redirect', status, location: `${await elsewhere.start()}/analyze` });
      expectClosed(await redactor().redact({ field: 'request.text', text: TEXT }), 'http-error');
      expect(elsewhere.requests).toHaveLength(0);
    } finally {
      await elsewhere.stop();
    }
  });

  it('no answer → timeout', async () => {
    fake.once('analyze', { kind: 'hang' });
    expectClosed(await redactor({ timeoutMs: 150 }).redact({ field: 'request.text', text: TEXT }), 'timeout');
  });

  it('headers then silence → timeout (the limit covers the body)', async () => {
    fake.once('analyze', { kind: 'hang-mid-body' });
    expectClosed(await redactor({ timeoutMs: 150 }).redact({ field: 'request.text', text: TEXT }), 'timeout');
  });

  it('connection reset → unreachable', async () => {
    fake.once('analyze', { kind: 'reset' });
    expectClosed(await redactor().redact({ field: 'request.text', text: TEXT }), 'unreachable');
  });

  it('nothing listening → unreachable', async () => {
    await fake.stop();
    expectClosed(await redactor().redact({ field: 'request.text', text: TEXT }), 'unreachable');
  });

  it("the caller's abort → aborted", async () => {
    fake.once('analyze', { kind: 'hang' });
    const ac = new AbortController();
    const p = redactor({ timeoutMs: 5000 }).redact({ field: 'request.text', text: TEXT }, ac.signal);
    setTimeout(() => ac.abort(), 20);
    expectClosed(await p, 'aborted');
  });

  it('too long (counted in code points) → too-long, and nothing is sent', async () => {
    const red = redactor({ maxChars: 10 });
    expect(await red.redact({ field: 'request.text', text: '🙂'.repeat(10) })).toMatchObject({ ok: true });
    expectClosed(await red.redact({ field: 'request.text', text: 'abcdefghijk' }), 'too-long', 'abcdefghijk');
    expect(fake.callsTo('analyze')).toHaveLength(1);
  });

  it.each(['no.such', '__proto__', 'constructor', 'toString', 'hasOwnProperty'])(
    'field %s is not configured → field-not-configured, nothing sent',
    async (field) => {
      expectClosed(await redactor().redact({ field: field as RedactField, text: TEXT }), 'field-not-configured');
      expect(fake.requests).toHaveLength(0);
    },
  );

  it('a non-string text from a careless caller does not throw', async () => {
    const r = await redactor().redact({ field: 'request.text', text: 42 as unknown as string });
    expect(r).toMatchObject({ ok: true, text: '42' });
    const bad = {
      toString: () => {
        throw new Error(TEXT);
      },
    } as unknown as string;
    expect(await redactor().redact({ field: 'request.text', text: bad })).toEqual({
      ok: false,
      reason: 'internal',
      masked: '',
    });
  });
});

describe('the optional Anonymizer is cross-checked', () => {
  let anon: PresidioFake;
  let anonUrl: string;
  beforeEach(async () => {
    anon = new PresidioFake();
    anonUrl = await anon.start();
  });
  afterEach(async () => {
    await anon.stop();
  });

  const bad: [string, FakeBehaviour, (typeof REDACT_FAILURES)[number]][] = [
    [
      'returns the input unchanged',
      { kind: 'transform', fn: (_c, req) => ({ text: (req as { text: string }).text, items: [] }) },
      'anonymizer-mismatch',
    ],
    [
      'changes the text',
      { kind: 'transform', fn: (c) => ({ ...(c as object), text: `${(c as { text: string }).text}Z` }) },
      'anonymizer-mismatch',
    ],
    ['text is not a string', { kind: 'json', value: { text: 123, items: [] } }, 'bad-response'],
    ['errors', { kind: 'status', status: 422, body: '{"error":"Invalid input"}' }, 'http-error'],
    ['hangs', { kind: 'hang' }, 'timeout'],
  ];
  it.each(bad)('Anonymizer %s → closed', async (_n, b, reason) => {
    anon.once('anonymize', b);
    const r = await redactor({ anonymizerUrl: anonUrl, timeoutMs: 200 }).redact({ field: 'request.text', text: TEXT });
    expectClosed(r, reason);
  });
});

describe('concurrency', () => {
  it('parallel calls never mix their texts', async () => {
    const red = redactor({ timeoutMs: 5000 });
    const names = ['Alice', 'Bob', 'John Smith', 'Jane Doe'];
    const inputs = Array.from({ length: 60 }, (_, i) => `#${i} ${names[i % names.length]} in Berlin ${i}`);
    const out = await Promise.all(inputs.map((text) => red.redact({ field: 'request.text', text })));
    for (const [i, r] of out.entries()) {
      expect(r).toEqual({ ok: true, text: `#${i} [person] in [location] ${i}`, found: { PERSON: 1, LOCATION: 1 } });
    }
  });
});

describe('PRS-3 (code half): no text in logs, events or reasons', () => {
  const written: string[] = [];
  const spies: { mockRestore(): void }[] = [];
  beforeAll(() => {
    for (const m of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
      spies.push(
        vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void written.push(a.map(String).join(' '))),
      );
    }
    for (const stream of [process.stdout, process.stderr]) {
      const orig = stream.write.bind(stream);
      spies.push(
        vi.spyOn(stream, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
          written.push(String(chunk));
          return (orig as (...a: unknown[]) => boolean)(chunk, ...rest);
        }) as typeof stream.write),
      );
    }
  });
  afterAll(() => {
    for (const s of spies) s.mockRestore();
  });

  it('across every success and failure mode', async () => {
    const behaviours: (FakeBehaviour | undefined)[] = [
      undefined,
      { kind: 'status', status: 500, body: JSON.stringify({ error: TEXT }) },
      { kind: 'status', status: 400, body: TEXT },
      { kind: 'json', value: [{ entity_type: CANARY, start: 0, end: 1, score: 1 }] },
      { kind: 'raw', body: TEXT },
      { kind: 'reset' },
      { kind: 'hang' },
      { kind: 'redirect', status: 307, location: `http://127.0.0.1:1/?q=${encodeURIComponent(TEXT)}` },
    ];
    const results: RedactResult[] = [];
    for (const b of behaviours) {
      if (b) fake.once('analyze', b);
      results.push(await redactor({ timeoutMs: 150 }).redact({ field: 'request.text', text: TEXT }));
    }
    results.push(await redactor().redact({ field: 'nope' as RedactField, text: TEXT }));
    await fake.stop();
    results.push(await redactor().redact({ field: 'request.text', text: TEXT }));

    expect(results[0]).toMatchObject({ ok: true, text: 'Ticket from [person]: export fails' });
    for (const r of results.slice(1)) {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(REDACT_FAILURES).toContain(r.reason);
    }
    expect(events).toHaveLength(results.length);
    for (const e of events) expect(JSON.stringify(e)).not.toMatch(/Zo|ngstr|Ticket|export/);
    for (const line of written) expect(line).not.toContain(CANARY);
  });
});
