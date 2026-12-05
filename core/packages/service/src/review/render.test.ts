// The review brief comment and the verify diff cut.
import type { ReviewBrief } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { cutUtf8 } from './diff.js';
import { inline, renderReviewComment } from './render.js';

describe('cutUtf8', () => {
  it('keeps a short diff whole', () => {
    expect(cutUtf8(Buffer.from('a\nb\n'), 10)).toEqual({ diff: 'a\nb\n', truncated: false });
  });
  it('cuts at a line end within the limit', () => {
    expect(cutUtf8(Buffer.from('line1\nline2\nline3\n'), 14)).toEqual({ diff: 'line1\nline2\n', truncated: true });
  });
  it('never splits a character when no line end fits', () => {
    const r = cutUtf8(Buffer.from('ééééé'), 5);
    expect(r).toEqual({ diff: 'éé', truncated: true });
    expect(Buffer.byteLength(r.diff)).toBeLessThanOrEqual(5);
  });
});

describe('inline', () => {
  it('masks, flattens and neutralises mentions, HTML and table pipes', () => {
    const out = inline('Ping @octo <!-- hidden --> a|b\nnext ghp_abcdefghijklmnopqrstuvwxyz0123456789');
    expect(out).toBe('Ping ＠octo &lt;!-- hidden --&gt; a\\|b next [github-token]');
  });
  it('caps the length', () => {
    expect([...inline('x'.repeat(50), 10)]).toHaveLength(10);
  });
  // AU fixes S-L1
  it('escapes `&` before anything else: a spelled mention, reference or link stays text', () => {
    const out = inline('&#64;octo fixes &#35;1, see http&#58;//evil.example &lt;b&gt;');
    expect(out).toBe('&amp;#64;octo fixes &amp;#35;1, see http&amp;#58;//evil.example &amp;lt;b&amp;gt;');
    expect(out.replace(/&(?:amp|lt|gt);/g, '')).not.toContain('&');
  });
});

describe('renderReviewComment', () => {
  const brief: ReviewBrief = {
    verdict: 'concerns',
    summary: 'Looks fine. @everyone see <script>',
    acceptance: [{ criterion: 'prints JSON', met: 'unclear', evidence: 'no test' }],
    risks: ['parses large input'],
    focus: [],
  };
  it('stamps key and run, and lists the facts the service computed', () => {
    const body = renderReviewComment(brief, {
      key: 'ASF-3',
      runId: '00000000-0000-4000-8000-000000000001',
      headSha: 'c'.repeat(40),
      tier: { tier: 'full-review', reasons: ['never-auto-merge-path', 'no-checks'] },
      checks: [],
      additions: 12,
      deletions: 3,
      files: 2,
      neverAutoMerge: [{ path: 'package.json', class: 'dependency-manifest' }],
      areaCapped: [],
      coverage: { status: 'unknown', name: null },
      diffTruncated: false,
      verifyStatus: 'failure',
    });
    expect(body).toContain('### Review brief · ASF-3 · run 00000000-0000-4000-8000-000000000001');
    expect(body).toContain('tier **full review** (a never-auto-merge path is changed; no checks ran)');
    expect(body).toContain('- Lines: +12 −3 in 2 files');
    expect(body).toContain('`package.json` (dependency-manifest)');
    expect(body).toContain('- Coverage: unknown');
    expect(body).toContain('- `factory/verify`: failure');
    expect(body).toContain('| prints JSON | unclear | no test |');
    expect(body).not.toContain('@everyone');
    expect(body).not.toContain('<script>');
  });

  const facts = {
    key: 'ASF-4',
    runId: '00000000-0000-4000-8000-000000000002',
    headSha: 'd'.repeat(40),
    checks: [],
    additions: 1,
    deletions: 0,
    files: 1,
    neverAutoMerge: [],
    areaCapped: [],
    coverage: { status: 'unknown' as const, name: null },
    diffTruncated: false,
    verifyStatus: 'success' as const,
  };
  it('v0.3: names the route reasons, and says the factory never merges an onboarding pull request', () => {
    const program = renderReviewComment(brief, { ...facts, tier: { tier: 'full-review', reasons: ['program'] } });
    expect(program).toContain('tier **full review** (a Program run publishes specs only');
    expect(program).toContain('nothing merges without your approval on this head');
    const onboarding = renderReviewComment(brief, {
      ...facts,
      tier: { tier: 'full-review', reasons: ['onboarding'] },
    });
    expect(onboarding).toContain('an onboarding pull request, which only a person merges');
    expect(onboarding).toContain('the factory never merges an onboarding pull request');
  });
});
