// VS-6 (inv-91, review A4; call 4, call 7): the `alert.raise` and `security.fix` pages. The client
// gets the line (unfurling off); ours gets `{kind, count}` only. Once per item key.
import type { RunLogEntry } from '@asf/api';
import { MemoryPagedKeys } from '@asf/script-monitor';
import { describe, expect, it } from 'vitest';
import { createPager, type DefencePageDeps, defencePageOf, safeDashboard } from './pages.js';

const log = { info: () => undefined, warn: () => undefined, error: () => undefined };

function deps(o: { trigger?: string; startClass?: string; dashboard?: string | null } = {}): DefencePageDeps {
  return {
    store: {
      getRun: async (id: string) => ({
        id,
        trigger: o.trigger ?? 'alert',
        startClass: o.startClass ?? 'security',
        app: 'shop',
      }),
      getWorkItem: async (id: string) => ({ id, key: 'GH-9', app: 'shop' }),
    } as unknown as DefencePageDeps['store'],
    pagedKeys: new MemoryPagedKeys(),
    alertRule: async () => ({ app: 'shop', rule: 'login-spike' }),
    dashboard: async () => (o.dashboard === undefined ? 'https://grafana.example.com/d/login' : o.dashboard),
  };
}
const row = (event: string, data: unknown, extra: Partial<RunLogEntry> = {}) =>
  ({ event, data, runId: 'r1', workItemId: 'w1', decision: 'ok', ...extra }) as unknown as RunLogEntry;

describe('VS-6: defence pages', () => {
  it('a private raise from an alert run pages the client once, linking the rule’s dashboard', async () => {
    const d = deps();
    const admitted = row('raise.admitted', { evidence: 'pending', private: true, occurrence: false });
    const p = await defencePageOf(d, admitted);
    expect(p).toEqual({
      kind: 'alert.raise',
      text: expect.stringContaining('Dashboard: https://grafana.example.com/d/login'),
    });
    expect(p?.text).toContain('GH-9');
    // A second admission on the same key (or an occurrence) pages nothing.
    expect(await defencePageOf(d, admitted)).toBeNull();
    expect(await defencePageOf(deps(), row('raise.admitted', { private: true, occurrence: true }))).toBeNull();
    expect(await defencePageOf(deps(), row('raise.admitted', { private: false, occurrence: false }))).toBeNull();
    expect(await defencePageOf(deps({ trigger: 'request' }), admitted)).toBeNull();
  });

  it('a hostile or missing dashboard is dropped, never a link from the alert', async () => {
    for (const bad of [
      null,
      'http://x.example.com',
      'https://u:p@x.example.com',
      'javascript:alert(1)',
      'https://x.example.com/a b',
    ]) {
      const p = await defencePageOf(
        deps({ dashboard: bad }),
        row('raise.admitted', { private: true, occurrence: false }),
      );
      expect(p?.text).not.toContain('Dashboard');
    }
    expect(safeDashboard('https://ok.example.com/d')).toBe('https://ok.example.com/d');
  });

  it('security.fix: a MAL- item at once (rotate secrets); a fast-lane fix PR once ready', async () => {
    const mal = await defencePageOf(deps(), row('event.item_opened', { kind: 'security-update', malicious: true }));
    expect(mal?.kind).toBe('security.fix');
    expect(mal?.text).toContain('Rotate CI secrets');
    const ready = row('run.transition', { from: 'running', to: 'waiting', waitKind: 'ci' });
    expect((await defencePageOf(deps({ trigger: 'security-update' }), ready))?.kind).toBe('security.fix');
    // Not the fast lane (medium), or not a watch item: no page.
    expect(await defencePageOf(deps({ trigger: 'security-update', startClass: 'background' }), ready)).toBeNull();
    expect(await defencePageOf(deps({ trigger: 'request', startClass: 'person-accepted' }), ready)).toBeNull();
  });

  it('ours gets {kind, count} only; the client the line with unfurling off', async () => {
    const sent: { url: string; body: string }[] = [];
    const pager = createPager({
      pages: { ours: { url: 'https://ours.example.com/hook' }, client: { url: 'https://client.example.com/hook' } },
      store: { appendLog: async () => 1 },
      now: () => new Date('2026-12-01T00:00:00Z'),
      log,
      fetch: (async (url: URL, init: RequestInit) => {
        sent.push({ url: String(url), body: String(init.body) });
        return new Response(null, { status: 200 });
      }) as unknown as typeof fetch,
    });
    await pager.page('alert.raise', { text: 'Security: an alert run raised a private request on shop (GH-9).' });
    const ours = sent.find((s) => s.url.startsWith('https://ours'));
    const client = sent.find((s) => s.url.startsWith('https://client'));
    expect(JSON.parse(ours?.body ?? '')).toEqual({ kind: 'alert.raise', count: 1 });
    expect(JSON.parse(client?.body ?? '')).toMatchObject({
      kind: 'alert.raise',
      text: expect.stringContaining('GH-9'),
      unfurl_links: false,
      unfurl_media: false,
    });
  });
});
