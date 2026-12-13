// GH-121 spec 2: triage lists the network sources a brief needs (`network`), on the served,
// hashed brief body, and the build and fix steps get them in `get_step_input`.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { type AutoAcceptInput, type AutoAcceptRule, matchAutoAcceptRule } from './auto-accept.js';
import { briefSha256 } from './canonical.js';
import {
  BriefBodySchema,
  BriefInputSchema,
  briefInputOf,
  DraftBriefSchema,
  isGitSourceUrl,
  NETWORK_LIMITS,
  StoredBriefBodySchema,
} from './steps.js';

const SHA = '3f9c2a7b8d1e4f60a5b2c9d8e7f6a1b2c3d4e5f6';
const DRAFT = {
  route: 'direct' as const,
  title: 'Vendor the upstream icons',
  intent: 'Copy the upstream icons folder into vendor/icons.',
  acceptance: ['vendor/icons holds the upstream files.'],
  questions: [],
};
const SOURCE = { url: 'https://git.example.org/upstream/icons.git', pin: SHA };
const WITH = { ...DRAFT, network: { sources: [SOURCE] } };

const draftOk = (network: unknown) => DraftBriefSchema.safeParse({ ...DRAFT, network }).success;
const one = (url: string, pin = SHA) => ({ sources: [{ url, pin }] });

describe('GH-121 spec 2: DraftBriefSchema.network', () => {
  it('a draft with network sources parses, keeping each URL and pin', () => {
    const r = DraftBriefSchema.safeParse(WITH);
    expect(r.success).toBe(true);
    expect(r.data?.network).toEqual({ sources: [SOURCE] });
  });

  it('a draft without network parses unchanged (no network field, no flag)', () => {
    const r = DraftBriefSchema.safeParse(DRAFT);
    expect(r.success).toBe(true);
    expect(r.data).toEqual(DRAFT);
    expect(r.data && 'network' in r.data).toBe(false);
  });

  it('rejects an empty list, more than 5 sources, and an empty network object', () => {
    expect(draftOk({ sources: [] })).toBe(false);
    expect(draftOk({})).toBe(false);
    expect(draftOk({ sources: Array.from({ length: NETWORK_LIMITS.sourcesMax + 1 }, () => SOURCE) })).toBe(false);
    expect(draftOk({ sources: Array.from({ length: NETWORK_LIMITS.sourcesMax }, () => SOURCE) })).toBe(true);
  });

  it('rejects a URL that is not https', () => {
    for (const url of [
      'http://git.example.org/upstream/icons.git',
      'ftp://files.example.org/data.csv',
      'git://git.example.org/upstream/icons.git',
      'ssh://git@git.example.org/upstream/icons.git',
      'file:///etc/passwd',
      'HTTPS://files.example.org/data.csv',
      'git.example.org/upstream/icons.git',
      'https://',
    ]) {
      expect(draftOk(one(url)), url).toBe(false);
    }
  });

  it('rejects a URL with a user name or password', () => {
    expect(draftOk(one('https://user@git.example.org/upstream/icons.git'))).toBe(false);
    expect(draftOk(one('https://user:pass@git.example.org/upstream/icons.git'))).toBe(false);
    expect(draftOk(one('https://:pass@git.example.org/upstream/icons.git'))).toBe(false);
  });

  it('rejects a URL over 300 characters, or with spaces or control characters', () => {
    const base = 'https://files.example.org/';
    expect(draftOk(one(`${base}${'a'.repeat(NETWORK_LIMITS.url - base.length)}`, 'v1'))).toBe(true);
    expect(draftOk(one(`${base}${'a'.repeat(NETWORK_LIMITS.url - base.length + 1)}`, 'v1'))).toBe(false);
    expect(draftOk(one('https://files.example.org/a b', 'v1'))).toBe(false);
    expect(draftOk(one('https://files.example.org/a\u202eb', 'v1'))).toBe(false);
  });

  it('a pin is 1 to 100 characters; a git source pins a full 40-hex commit SHA', () => {
    expect(draftOk(one('https://files.example.org/data.csv', 'v2.1.0'))).toBe(true);
    expect(draftOk(one('https://files.example.org/data.csv', ''))).toBe(false);
    expect(draftOk(one('https://files.example.org/data.csv', 'x'.repeat(NETWORK_LIMITS.pin)))).toBe(true);
    expect(draftOk(one('https://files.example.org/data.csv', 'x'.repeat(NETWORK_LIMITS.pin + 1)))).toBe(false);
    // Git sources: a tag, a short SHA or an upper-case SHA is refused.
    for (const url of [
      'https://git.example.org/upstream/icons.git',
      'https://github.com/upstream/icons',
      'https://raw.githubusercontent.com/upstream/icons/main/LICENSE',
      'https://gitlab.com/upstream/icons',
    ]) {
      expect(isGitSourceUrl(url), url).toBe(true);
      expect(draftOk(one(url, SHA)), url).toBe(true);
      expect(draftOk(one(url, 'v1.2.3')), url).toBe(false);
      expect(draftOk(one(url, SHA.slice(0, 12))), url).toBe(false);
      expect(draftOk(one(url, SHA.toUpperCase())), url).toBe(false);
    }
    expect(isGitSourceUrl('https://files.example.org/data.csv')).toBe(false);
  });

  it('a source carries exactly url and pin', () => {
    expect(draftOk({ sources: [{ ...SOURCE, token: 'x' }] })).toBe(false);
    expect(draftOk({ sources: [SOURCE], allow: true })).toBe(false);
  });
});

describe('GH-121 spec 2: on the served, hashed brief body', () => {
  it('the brief bodies inherit network', () => {
    expect(BriefBodySchema.safeParse(WITH).success).toBe(true);
    expect(StoredBriefBodySchema.safeParse(WITH).success).toBe(true);
    expect(BriefBodySchema.safeParse({ ...DRAFT, network: { sources: [] } }).success).toBe(false);
  });

  it('a body without network hashes exactly as before (canonical JSON of the body)', () => {
    const before = createHash('sha256')
      .update(
        '{"acceptance":["vendor/icons holds the upstream files."],"intent":"Copy the upstream icons folder into vendor/icons.","questions":[],"route":"direct","title":"Vendor the upstream icons"}',
        'utf8',
      )
      .digest('hex');
    expect(briefSha256(DRAFT)).toBe(before);
  });

  it('adding or changing the sources changes briefSha256 (a new accept is needed)', () => {
    const h = briefSha256(WITH);
    expect(h).not.toBe(briefSha256(DRAFT));
    expect(briefSha256({ ...DRAFT, network: { sources: [{ ...SOURCE, pin: 'a'.repeat(40) }] } })).not.toBe(h);
    expect(briefSha256({ ...DRAFT, network: { sources: [{ ...SOURCE, url: `${SOURCE.url}x` }] } })).not.toBe(h);
  });
});

describe('GH-121 spec 2: briefInputOf (what build, fix, verify and spec steps get)', () => {
  it('a brief with network sources serves them', () => {
    const input = briefInputOf(WITH);
    expect(input).toEqual({
      title: DRAFT.title,
      intent: DRAFT.intent,
      acceptance: DRAFT.acceptance,
      network: { sources: [SOURCE] },
    });
    expect(BriefInputSchema.safeParse(input).success).toBe(true);
    // A copy: the stored body is not shared.
    expect(input.network?.sources).not.toBe(WITH.network.sources);
  });

  it('a brief without network is served exactly as before', () => {
    const input = briefInputOf(DRAFT);
    expect(input).toEqual({ title: DRAFT.title, intent: DRAFT.intent, acceptance: DRAFT.acceptance });
    expect(Object.keys(input)).toEqual(['title', 'intent', 'acceptance']);
    expect(BriefInputSchema.safeParse(input).success).toBe(true);
  });

  it('the step input schema refuses malformed sources', () => {
    const bad = { title: 't', intent: 'i', acceptance: ['a'], network: { sources: [] } };
    expect(BriefInputSchema.safeParse(bad).success).toBe(false);
  });
});

describe('GH-121 spec 2: never accepted by a standing rule', () => {
  const RULE: AutoAcceptRule = { app: 'my-app', routes: ['direct'], requesters: ['owner'], expires: '2027-01-01' };
  const INPUT: AutoAcceptInput = {
    app: 'my-app',
    route: 'direct',
    questions: 0,
    crossApp: false,
    undo: false,
    assumptions: false,
    origin: 'owner',
    private: false,
    gated: false,
    event: false,
    evidence: null,
    programChild: false,
    appTakesRequests: true,
  };
  const NOW = new Date('2026-12-05T12:00:00Z');

  it('a draft with network sources is refused (network); without, as before', () => {
    expect(matchAutoAcceptRule({ ...INPUT, network: true }, [RULE], NOW)).toEqual({ refused: 'network' });
    expect(matchAutoAcceptRule({ ...INPUT, network: false }, [RULE], NOW)).toEqual({ rule: RULE, index: 0 });
    expect(matchAutoAcceptRule(INPUT, [RULE], NOW)).toEqual({ rule: RULE, index: 0 });
  });
});
