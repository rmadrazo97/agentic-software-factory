// Decision 82: read-only publish-time lookups at the npm registry and PyPI only; on fakes, no network.
import { describe, expect, it } from 'vitest';
import { NO_REGISTRY_META, publishTimeOf, REGISTRY_META_HOSTS, registryMeta, registryMetaUrl } from './registry.js';

function fakeFetch(answers: Record<string, unknown>, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (!Object.hasOwn(answers, url)) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify(answers[url]), { status });
  };
  return { f, calls };
}

describe('decision 82: registry metadata lookups', () => {
  it('builds the npm and PyPI URLs on the two fixed hosts only, one encoded segment per name', () => {
    expect(registryMetaUrl('npm', 'left-pad', '1.3.1')).toBe('https://registry.npmjs.org/left-pad');
    expect(registryMetaUrl('pnpm', '@scope/util', '2.0.0')).toBe('https://registry.npmjs.org/%40scope%2Futil');
    expect(registryMetaUrl('uv', 'Requests', '2.32.0')).toBe('https://pypi.org/pypi/Requests/2.32.0/json');
    for (const u of [registryMetaUrl('npm', 'left-pad', '1.3.1'), registryMetaUrl('uv', 'requests', '2.32.0')]) {
      expect(REGISTRY_META_HOSTS).toContain(new URL(u as string).host);
    }
  });

  it('refuses hostile names and versions (no traversal, no other host)', () => {
    for (const [name, version] of [
      ['../../evil', '1.0.0'],
      ['left-pad', '../1'],
      ['evil.example/x', '1.0.0'],
      ['left-pad', '1.0.0/../../x'],
      ['a b', '1'],
      ['left-pad', '1%2F2'],
      ['@scope/../x', '1'],
      ['LEFT-PAD', '1.0.0'],
    ] as const) {
      expect(registryMetaUrl('npm', name, version)).toBeNull();
    }
    expect(registryMetaUrl('uv', 'requests/../x', '1')).toBeNull();
    expect(registryMetaUrl('uv', 'requests', '1..2')).toBeNull();
  });

  it('reads npm `time[version]` and PyPI the earliest upload; anything else is unknown', async () => {
    const { f, calls } = fakeFetch({
      'https://registry.npmjs.org/left-pad': { time: { '1.3.1': '2026-11-01T10:00:00.000Z' }, readme: 'ignore me' },
      'https://pypi.org/pypi/requests/2.32.0/json': {
        urls: [{ upload_time_iso_8601: '2026-10-02T00:00:00Z' }, { upload_time_iso_8601: '2026-10-01T00:00:00Z' }],
      },
    });
    const r = registryMeta({ fetch: f });
    expect(await r.publishedAt('npm', 'left-pad', '1.3.1')).toEqual(new Date('2026-11-01T10:00:00.000Z'));
    expect(await r.publishedAt('uv', 'requests', '2.32.0')).toEqual(new Date('2026-10-01T00:00:00Z'));
    expect(await r.publishedAt('npm', 'left-pad', '9.9.9')).toBeNull();
    expect(await r.publishedAt('npm', 'unknown-pkg', '1.0.0')).toBeNull();
    // GET only, no redirect followed, no credential header.
    for (const c of calls) {
      expect(c.init.method).toBe('GET');
      expect(c.init.redirect).toBe('error');
      expect(JSON.stringify(c.init.headers)).not.toMatch(/authorization|cookie/i);
    }
  });

  it('fails closed: a thrown fetch, a non-200, bad JSON, an odd time, a hostile name never fetched', async () => {
    const calls: string[] = [];
    const boom = registryMeta({
      fetch: async (url) => {
        calls.push(url);
        throw new Error('down');
      },
    });
    expect(await boom.publishedAt('npm', 'left-pad', '1.0.0')).toBeNull();
    expect(await boom.publishedAt('npm', '../x', '1.0.0')).toBeNull();
    expect(calls).toEqual(['https://registry.npmjs.org/left-pad']);
    const notOk = registryMeta({ fetch: fakeFetch({ 'https://registry.npmjs.org/left-pad': {} }, 500).f });
    expect(await notOk.publishedAt('npm', 'left-pad', '1.0.0')).toBeNull();
    expect(publishTimeOf('npm', '1.0.0', { time: { '1.0.0': 'yesterday' } })).toBeNull();
    expect(publishTimeOf('uv', '1.0.0', { urls: [] })).toBeNull();
    expect(await NO_REGISTRY_META.publishedAt('npm', 'left-pad', '1.0.0')).toBeNull();
  });
});
