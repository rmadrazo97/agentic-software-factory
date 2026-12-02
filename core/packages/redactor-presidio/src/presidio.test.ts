import { mask, type RedactField } from '@asf/seams';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkPresidio,
  maskRedactor,
  PresidioRedactor,
  type PresidioRedactorConfig,
  RedactorConfigError,
  type RedactorEvent,
  redactorFromConfig,
} from './index.js';
import { PresidioFake } from './testing/presidio-fake.js';

let fake: PresidioFake;
let url: string;

beforeEach(async () => {
  fake = new PresidioFake();
  url = await fake.start();
});
afterEach(async () => {
  await fake.stop();
});

function config(over: Partial<PresidioRedactorConfig> = {}): PresidioRedactorConfig {
  return {
    kind: 'presidio',
    url,
    timeoutMs: 1000,
    fields: {
      'request.text': { entities: ['PERSON', 'LOCATION', 'NRP'] },
      'item.title': { entities: ['PERSON'], scoreThreshold: 0.6 },
    },
    ...over,
  };
}

describe('off unless configured', () => {
  it('no config gives the built-in mask only', async () => {
    expect(redactorFromConfig(undefined)).toBe(maskRedactor);
    expect(redactorFromConfig(null)).toBe(maskRedactor);
    const r = await maskRedactor.redact({ field: 'request.text', text: 'John Smith <john@example.com>' });
    expect(r).toEqual({ ok: true, text: 'John Smith <[email]>', found: {} });
    expect(fake.requests).toHaveLength(0);
  });

  it('a config gives the Presidio redactor', () => {
    expect(redactorFromConfig(config()).name).toBe('presidio');
  });
});

describe('X-4: a misconfigured redactor refuses to start and names itself', () => {
  const bad: [string, unknown][] = [
    ['wrong kind', { kind: 'other', url: 'http://x', fields: { a: { entities: ['PERSON'] } } }],
    ['no fields', { kind: 'presidio', url: 'http://x', fields: {} }],
    ['empty allow-list', { kind: 'presidio', url: 'http://x', fields: { a: { entities: [] } } }],
    ['bad entity name', { kind: 'presidio', url: 'http://x', fields: { a: { entities: ['person'] } } }],
    ['duplicate entity', { kind: 'presidio', url: 'http://x', fields: { a: { entities: ['PERSON', 'PERSON'] } } }],
    [
      'prototype field name',
      JSON.parse('{"kind":"presidio","url":"http://x","fields":{"__proto__":{"entities":["PERSON"]}}}'),
    ],
    ['credentials in url', { kind: 'presidio', url: 'http://u:p@x', fields: { a: { entities: ['PERSON'] } } }],
    ['query in url', { kind: 'presidio', url: 'http://x/?k=v', fields: { a: { entities: ['PERSON'] } } }],
    ['file url', { kind: 'presidio', url: 'file:///etc/passwd', fields: { a: { entities: ['PERSON'] } } }],
    ['unknown key', { kind: 'presidio', url: 'http://x', fields: { a: { entities: ['PERSON'] } }, log: true }],
    [
      'threshold > 1',
      { kind: 'presidio', url: 'http://x', fields: { a: { entities: ['PERSON'], scoreThreshold: 2 } } },
    ],
    ['timeout 0', { kind: 'presidio', url: 'http://x', timeoutMs: 0, fields: { a: { entities: ['PERSON'] } } }],
  ];
  it.each(bad)('%s', (_name, c) => {
    expect(() => new PresidioRedactor(c)).toThrow(RedactorConfigError);
    expect(() => new PresidioRedactor(c)).toThrow(/^redactor presidio: invalid config at /);
  });
});

describe('redaction', () => {
  it('redacts the allow-listed entities and the built-in mask runs as well (PRS-1)', async () => {
    const r = await new PresidioRedactor(config()).redact({
      field: 'request.text',
      text: 'John Smith in Berlin says the Norwegian invoice export breaks; mail john@example.com, call +49 30 1234567',
    });
    expect(r).toEqual({
      ok: true,
      text: '[person] in [location] says the [nrp] invoice export breaks; mail [email], call [phone]',
      found: { PERSON: 1, LOCATION: 1, NRP: 1 },
    });
  });

  it('applies the allow-list per field: item.title redacts PERSON only', async () => {
    const r = await new PresidioRedactor(config()).redact({ field: 'item.title', text: 'Alice in Paris yesterday' });
    expect(r).toEqual({ ok: true, text: '[person] in Paris yesterday', found: { PERSON: 1 } });
    const sent = fake.callsTo('analyze')[0]?.body as Record<string, unknown>;
    expect(sent).toEqual({
      text: 'Alice in Paris yesterday',
      language: 'en',
      entities: ['PERSON'],
      score_threshold: 0.6,
      return_decision_process: false,
    });
  });

  it('Presidio receives only masked text: secrets never reach it', async () => {
    await new PresidioRedactor(config()).redact({
      field: 'request.text',
      text: 'Bob: token ghp_abcdefghijklmnopqrstuvwxyz0123456789 and bob@corp.example',
    });
    const raw = fake.callsTo('analyze')[0]?.rawBody ?? '';
    expect(raw).not.toContain('ghp_');
    expect(raw).not.toContain('bob@corp');
    expect(raw).toContain('[github-token]');
  });

  it('empty text is not sent (Presidio refuses empty text with a 500)', async () => {
    const r = await new PresidioRedactor(config()).redact({ field: 'request.text', text: '' });
    expect(r).toEqual({ ok: true, text: '', found: {} });
    expect(fake.callsTo('analyze')).toHaveLength(0);
  });

  it('reports one event per call, codes and numbers only', async () => {
    const events: RedactorEvent[] = [];
    const red = new PresidioRedactor(config(), { onEvent: (e) => events.push(e) });
    await red.redact({ field: 'request.text', text: 'Alice and Bob' });
    await red.redact({ field: 'nope' as RedactField, text: 'Alice' });
    expect(events.map(({ ms: _ms, ...e }) => e)).toEqual([
      { redactor: 'presidio', field: 'request.text', ok: true, spans: 2 },
      { redactor: 'presidio', field: '(unknown)', ok: false, reason: 'field-not-configured', spans: 0 },
    ]);
  });

  it('PRS-2 retry needs no raw text: redacting the mask-only copy gives the same result', async () => {
    const red = new PresidioRedactor(config());
    const raw = 'Alice (alice@example.com, ghp_abcdefghijklmnopqrstuvwxyz0123456789) in Berlin, Ｊｏｈｎ Ｓｍｉｔｈ';
    fake.once('analyze', { kind: 'status', status: 503 });
    const failed = await red.redact({ field: 'request.text', text: raw });
    expect(failed.ok).toBe(false);
    if (failed.ok) return;
    const fromMasked = await red.redact({ field: 'request.text', text: failed.masked });
    const fromRaw = await red.redact({ field: 'request.text', text: raw });
    expect(fromMasked).toEqual(fromRaw);
    expect(fromMasked).toMatchObject({ ok: true, text: '[person] ([email], [github-token]) in [location], [person]' });
  });

  it('a throwing event hook does not change the result', async () => {
    const red = new PresidioRedactor(config(), {
      onEvent: () => {
        throw new Error('hook');
      },
    });
    expect(await red.redact({ field: 'request.text', text: 'Alice' })).toMatchObject({ ok: true, text: '[person]' });
  });

  it('with the Anonymizer configured, its answer is used only when it matches the local splice', async () => {
    const anon = new PresidioFake();
    try {
      const red = new PresidioRedactor(config({ anonymizerUrl: await anon.start() }));
      const r = await red.redact({ field: 'request.text', text: '🚀 Jane Doe from Paris' });
      expect(r).toEqual({ ok: true, text: '🚀 [person] from [location]', found: { PERSON: 1, LOCATION: 1 } });
      const body = anon.callsTo('anonymize')[0]?.body as Record<string, unknown>;
      expect(body.analyzer_results).toEqual([
        { entity_type: 'PERSON', start: 2, end: 10, score: 0.85 },
        { entity_type: 'LOCATION', start: 16, end: 21, score: 0.85 },
      ]);
      expect(body.anonymizers).toMatchObject({
        DEFAULT: { type: 'replace', new_value: '[pii]' },
        PERSON: { type: 'replace', new_value: '[person]' },
      });
      // No spans → no Anonymizer call.
      await red.redact({ field: 'request.text', text: 'nothing here' });
      expect(anon.callsTo('anonymize')).toHaveLength(1);
    } finally {
      await anon.stop();
    }
  });
});

describe('start-up check', () => {
  it('passes against a healthy Analyzer whose entities cover the allow-lists', async () => {
    expect(await checkPresidio(config())).toEqual({ ok: true });
    expect(fake.callsTo('supportedentities')).toHaveLength(1);
  });

  it('names an allow-listed entity the Analyzer does not support', async () => {
    const c = config({ fields: { 'request.text': { entities: ['PERSON', 'MEDICAL_LICENSE'] } } });
    expect(await checkPresidio(c)).toEqual({
      ok: false,
      service: 'analyzer',
      reason: 'unsupported-entity',
      entity: 'MEDICAL_LICENSE',
      language: 'en',
    });
  });

  it('fails when the Analyzer is down', async () => {
    await fake.stop();
    expect(await checkPresidio(config())).toEqual({ ok: false, service: 'analyzer', reason: 'unreachable' });
  });

  it('fails when the configured Anonymizer is down', async () => {
    expect(await new PresidioRedactor(config({ anonymizerUrl: 'http://127.0.0.1:1' })).check()).toEqual({
      ok: false,
      service: 'anonymizer',
      reason: 'unreachable',
    });
  });

  it('fails on an unhealthy answer', async () => {
    fake.once('health', { kind: 'status', status: 503 });
    expect(await checkPresidio(config())).toMatchObject({ ok: false, reason: 'http-error' });
    fake.once('supportedentities', { kind: 'json', value: { PERSON: true } });
    expect(await checkPresidio(config())).toMatchObject({ ok: false, reason: 'bad-response' });
  });
});

it('mask is idempotent on every placeholder the adapter writes', () => {
  for (const p of ['[person]', '[location]', '[email-address]', '[pii]', '[us-ssn]']) expect(mask(p)).toBe(p);
});
