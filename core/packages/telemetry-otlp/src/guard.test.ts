// inv-29: one refusal per key class; random `data` objects yield no unknown key.
import { describe, expect, it } from 'vitest';
import { ATTRIBUTE_ALLOW_LIST } from './allow-list.js';
import { checkValue, emptyDropCounts, guardAttributes, guardResource } from './guard.js';

const UUID = '6a1f0c3e-2b4d-4e5f-8a9b-0c1d2e3f4a5b';

describe('guardAttributes', () => {
  it('keeps allow-listed keys whose values pass', () => {
    const counts = emptyDropCounts();
    const out = guardAttributes(
      {
        'session.id': 'ASF-12',
        'user.id': UUID,
        'factory.app_commit': 'a'.repeat(40),
        'factory.commits_exported': 1,
        'factory.timed_out': false,
        'gen_ai.usage.cost': 0.25,
        'factory.host': 'api.github.com',
        'langfuse.observation.level': 'WARNING',
      },
      counts,
    );
    expect(Object.keys(out)).toHaveLength(8);
    expect(counts).toEqual(emptyDropCounts());
  });

  it('drops and counts a key outside the list', () => {
    const counts = emptyDropCounts();
    const out = guardAttributes({ 'host.name': 'build-01', 'factory.brief': 'x', 'gen_ai.prompt': 'hi' }, counts);
    expect(out).toEqual({});
    expect(counts['unknown-key']).toBe(3);
  });

  // One case per value class: each holds a value of the right type that is not allowed.
  const refusals: [string, unknown, 'bad-value' | 'bad-type' | 'masked'][] = [
    ['user.id', '1001', 'bad-value'], // a forge ID is not an opaque ID
    ['user.id', 'octocat', 'bad-value'], // nor is a login
    ['session.id', 'fix the login page', 'bad-value'],
    ['factory.app_commit', 'HEAD', 'bad-value'],
    ['factory.reason', 'the build broke because', 'bad-value'],
    ['factory.reason', 'Owner@example.com', 'bad-value'],
    ['factory.app', 'my app', 'bad-value'],
    ['factory.agent', '../../etc/passwd', 'bad-value'],
    ['factory.provider_plan', 'https://x/y', 'bad-value'],
    ['gen_ai.request.model', '/home/owner/model', 'bad-value'],
    ['factory.host', 'example.com/api/v1/users', 'bad-value'],
    ['factory.host', 'example.com:8443', 'bad-value'],
    ['factory.credentials_shown', 'sk-ant-api03-abcdefgh', 'bad-value'],
    ['factory.count', -1, 'bad-value'],
    ['factory.count', 1.5, 'bad-value'],
    ['factory.port', 70000, 'bad-value'],
    ['gen_ai.usage.cost', Number.POSITIVE_INFINITY, 'bad-value'],
    ['factory.outcome', 'exploded', 'bad-value'],
    ['deployment.environment.name', 'staging', 'bad-value'],
    ['factory.count', '3', 'bad-type'],
    ['factory.timed_out', 'false', 'bad-type'],
    ['factory.app', 42, 'bad-type'],
    ['factory.app', { a: 1 }, 'bad-type'],
    ['factory.app', ['a'], 'bad-type'],
    // Passes the code pattern but is a credential: `mask` changes it, so it is dropped.
    ['factory.tool', 'ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'masked'],
  ];
  for (const [key, value, reason] of refusals) {
    it(`drops ${key}=${JSON.stringify(value)} as ${reason}`, () => {
      const counts = emptyDropCounts();
      expect(guardAttributes({ [key]: value }, counts)).toEqual({});
      expect(counts[reason]).toBe(1);
    });
  }

  it('ignores undefined values without counting them', () => {
    const counts = emptyDropCounts();
    expect(guardAttributes({ 'user.id': undefined }, counts)).toEqual({});
    expect(counts).toEqual(emptyDropCounts());
  });

  it('does not read inherited keys', () => {
    const counts = emptyDropCounts();
    expect(guardAttributes({ toString: 'x', constructor: 'y' }, counts)).toEqual({});
    expect(counts['unknown-key']).toBe(2);
  });

  it('random data objects yield no unknown key and no failing value', () => {
    let seed = 1234567;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    const keys = [
      ...Object.keys(ATTRIBUTE_ALLOW_LIST),
      'host.name',
      'process.pid',
      'user.email',
      'factory.title',
      'body',
    ];
    const values: unknown[] = [
      'ASF-1',
      UUID,
      'a'.repeat(40),
      'octocat',
      'a sentence with spaces',
      'owner@example.com',
      'sk-ant-api03-0123456789',
      '/srv/repo/src/index.ts',
      'https://example.com/path?q=1',
      0,
      -3,
      7,
      2.5,
      true,
      null,
      {},
      [],
      'DEFAULT',
      'guardrail',
      'local',
    ];
    for (let i = 0; i < 500; i += 1) {
      const obj: Record<string, unknown> = {};
      for (let j = 0; j < 12; j += 1) {
        obj[keys[Math.floor(rnd() * keys.length)] as string] = values[Math.floor(rnd() * values.length)];
      }
      const out = guardAttributes(obj, emptyDropCounts());
      for (const [k, v] of Object.entries(out)) {
        const cls = ATTRIBUTE_ALLOW_LIST[k];
        expect(cls).toBeDefined();
        expect(cls && checkValue(cls, v)).toBeNull();
        if (typeof v === 'string') {
          expect(v).not.toMatch(/\s|@|\/srv|https?:/);
        }
      }
    }
  });
});

describe('guardResource', () => {
  it('keeps service.name and deployment.environment.name only', () => {
    const counts = emptyDropCounts();
    const out = guardResource(
      {
        'service.name': 'asf-factory',
        'deployment.environment.name': 'pilot',
        'host.name': 'owner-laptop',
        'process.owner': 'owner',
        'telemetry.sdk.name': 'opentelemetry',
      },
      counts,
    );
    expect(out).toEqual({ 'service.name': 'asf-factory', 'deployment.environment.name': 'pilot' });
    expect(counts['unknown-key']).toBe(3);
  });
});
