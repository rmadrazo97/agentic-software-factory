import type { BriefView } from '@asf/api';
import { describe, expect, it } from 'vitest';
import type { AcceptBriefView } from './backend.js';
import { briefPage, escapeHtml, messagePage, show, signInPage } from './page.js';

const brief = (over: Partial<BriefView> = {}): BriefView => ({
  route: 'direct',
  title: 'T',
  intent: 'I',
  acceptance: ['A'],
  questions: [],
  version: 1,
  status: 'draft',
  sha256: 'a'.repeat(64),
  acceptable: true,
  expiresAt: '2030-01-01T00:00:00.000Z',
  ...over,
});
// Built from code points: hidden characters never sit in the source.
const RLO = String.fromCodePoint(0x202e);
const ZWSP = String.fromCodePoint(0x200b);
const view = (b: BriefView): AcceptBriefView => ({ key: 'ASF-3', app: 'shop', brief: b, credentials: ['stripe-test'] });

describe('untrusted brief text (ACC-3)', () => {
  it('escapes every HTML metacharacter', () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe(
      '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;',
    );
  });

  it('shows bidi, invisible and control characters instead of hiding them', () => {
    expect(show(`safe${RLO}exe.txt`)).toBe('safe\\u{202e}exe.txt');
    expect(show(`a${ZWSP}b\u0007c\u001b[2J`)).toBe('a\\u{200b}b\\u{7}c\\u{1b}[2J');
  });

  it('renders a hostile brief as text: no markup, no script, nothing hidden', () => {
    const hostile = brief({
      title: '<script>alert(1)</script>',
      intent: '</p><form action="https://evil.example"><button>Accept</button></form><!--',
      acceptance: ['<img src=x onerror=alert(1)>', `ok${RLO}gnp.exe`],
      questions: ['"><iframe src=//evil>'],
    });
    const { html, csp } = briefPage({ view: view(hostile), login: 'o', csrf: 'c', nonce: 'n', why: null });
    expect(html).not.toMatch(/<script|<img|<iframe|<!--|action="https:\/\/evil/i);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('\\u{202e}');
    expect(html.match(/<form /g)).toHaveLength(2); // sign-out and accept, both ours
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toContain('script-src');
  });

  it('shows the whole brief: every fixed field and the credential names', () => {
    const b = brief({ title: 'Title X', intent: 'Intent Y', acceptance: ['C1', 'C2'], questions: ['Q1'] });
    const { html } = briefPage({ view: view(b), login: 'o', csrf: 'c', nonce: 'n', why: null });
    for (const s of ['Title X', 'Intent Y', 'C1', 'C2', 'Q1', 'stripe-test', 'shop', 'direct', b.sha256, 'version 1'])
      expect(html).toContain(s);
  });

  it('says that accepting takes the suggested answers, only where it does', () => {
    const page = (over: Partial<BriefView>, nonce: string | null = 'n') =>
      briefPage({ view: view(brief(over)), login: 'o', csrf: 'c', nonce, why: null }).html;
    const questions = ['Which format? [JSON]'];
    for (const route of ['direct', 'brief'] as const) {
      expect(page({ route, questions })).toContain('Accepting takes the suggested answers (in [brackets])');
      expect(page({ route, questions })).toContain('<code>factory adjust ASF-3 --answer</code>');
    }
    for (const html of [page({}), page({ route: 'spec', questions }), page({ questions }, null)]) {
      expect(html).not.toContain('suggested answers');
    }
  });

  it('GH-121 spec 2: lists every network source, URL and pin, under a fixed heading', () => {
    const network = {
      sources: [
        { url: 'https://git.example.org/upstream/icons.git', pin: '3f9c2a7b8d1e4f60a5b2c9d8e7f6a1b2c3d4e5f6' },
        { url: 'https://files.example.org/data.csv', pin: 'v2.1.0' },
      ],
    };
    const { html } = briefPage({ view: view(brief({ network })), login: 'o', csrf: 'c', nonce: 'n', why: null });
    expect(html).toContain('<h2>Needs a network read</h2>');
    for (const s of network.sources) {
      expect(html).toContain(s.url);
      expect(html).toContain(s.pin);
    }
    const plain = briefPage({ view: view(brief()), login: 'o', csrf: 'c', nonce: 'n', why: null }).html;
    expect(plain).not.toContain('Needs a network read');
  });

  it('offers no form when the brief cannot be accepted', () => {
    const { html } = briefPage({
      view: view(brief({ status: 'accepted' })),
      login: 'o',
      csrf: 'c',
      nonce: null,
      why: 'nothing to accept',
    });
    expect(html).not.toContain('name="nonce"');
    expect(html).toContain('nothing to accept');
  });
});

describe('the sign-in page', () => {
  it('has no script and allows the form to reach the IdP only', () => {
    const { html, csp } = signInPage('ASF-3', 'https://github.com');
    expect(html).not.toMatch(/<script/i);
    expect(csp).toContain("form-action 'self' https://github.com");
    expect(html).toContain('action="/sign-in"');
  });

  it('message pages escape too', () => {
    expect(messagePage('<b>', '<i>').html).not.toMatch(/<b>|<i>/);
  });
});
