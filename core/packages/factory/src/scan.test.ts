// plan-ofs WP6c (§7.3, S19): the whole-tree secret scan.
import { describe, expect, it } from 'vitest';
import { HEADER_RULES, redactSecrets, scanTreeDocs, secretRuleOf, URL_HIT_FIX, urlSecretProblem } from './scan.js';

// Built at run time: no secret-shaped literal sits in the repo.
const GH = `ghp_${'Ab1'.repeat(12)}`;
const AWS = `AKIA${'Q'.repeat(16)}`;
const OR = `sk-or-v1-${'a1'.repeat(16)}`;
const E2B = `e2b_${'0f'.repeat(20)}`;
const PG = `postgres://svc:${'Pw9'.repeat(4)}@db.example/asf`;

const codes = (docs: Parameters<typeof scanTreeDocs>[0]) =>
  scanTreeDocs(docs).map((d) => `${d.file} ${d.path} ${d.code}`);

describe('scanTreeDocs (§7.3)', () => {
  it('finds a rule match in any string leaf, x-asf included, naming the path only', () => {
    const ds = scanTreeDocs([
      { file: 'factory.yaml', value: { 'x-asf': { deployment: { tracker: { label: `x ${GH}` } } } } },
    ]);
    expect(ds.map((d) => [d.file, d.path, d.code, d.layer])).toEqual([
      ['factory.yaml', 'x-asf.deployment.tracker.label', 'secret-in-tree', 'resolve'],
    ]);
    expect(JSON.stringify(ds)).not.toContain(GH);
  });

  it('finds one in a mapping key, which is never part of the reported path', () => {
    const ds = scanTreeDocs([{ file: 'factory.yaml', value: { a: { [GH]: { b: 'x' } } } }]);
    expect(ds.map((d) => d.path)).toEqual(['a.<key>']);
    expect(JSON.stringify(ds)).not.toContain(GH);
  });

  it('finds one in a resource body or a text file, by line', () => {
    expect(
      codes([
        { file: 'automations/a/automation.md', value: {}, body: `one\n${AWS}\n` },
        { file: 'skills/s/SKILL.md', body: `-----BEGIN RSA PRIVATE KEY-----\n` },
      ]),
    ).toEqual([
      'automations/a/automation.md body line 2 secret-in-tree',
      'skills/s/SKILL.md body line 1 secret-in-tree',
    ]);
  });

  it('applies the URL rule to every URL string', () => {
    expect(
      codes([
        { file: 'factory.yaml', value: { integrations: [{ 'x-asf': { door: { url: 'https://h.example/a#t' } } }] } },
        { file: 'webhooks/w.yaml', value: { 'x-asf': { endpoint: 'https://u:p@h.example' } } },
        { file: 'runners/r.yaml', value: { description: 'https://h.example/docs' } },
      ]),
    ).toEqual([
      'factory.yaml integrations[0].x-asf.door.url secret-in-tree',
      'webhooks/w.yaml x-asf.endpoint secret-in-tree',
    ]);
  });

  it('exempts the secret-name slots, and only they; their values must be names', () => {
    const factory = {
      secrets: ['NPM_READ_TOKEN', AWS],
      workerDefaults: { secrets: ['lower-case'], harness: { auth: { secretName: 'ANTHROPIC_API_KEY' } } },
      'x-asf': { deployment: { credentials: [{ secret: 'NPM_READ_TOKEN' }] }, note: AWS },
    };
    // An AKIA… value is a valid secret name in a slot (upper case), and a hit everywhere else.
    expect(codes([{ file: 'factory.yaml', value: factory }])).toEqual([
      'factory.yaml workerDefaults.secrets[0] secret-in-tree',
      'factory.yaml x-asf.note secret-in-tree',
    ]);
    expect(codes([{ file: 'webhooks/w.yaml', value: { secretName: 'ALERTS_HOOK_SECRET' } }])).toEqual([]);
    expect(codes([{ file: 'runners/r.yaml', value: { secretName: AWS } }])).toEqual([
      'runners/r.yaml secretName secret-in-tree',
    ]);
  });

  it('checks a pack pin URL for userinfo, query and fragment, not for a long repository path', () => {
    const value = {
      'x-asf': {
        packs: {
          core: { git: 'https://github.com/acme-tools/agentic-software-factory', ref: 'v0.9.0' },
          bad: { git: 'https://github.com/acme/core?token=x' },
        },
        policy: { packs: { allow: ['https://github.com/acme-tools/agentic-software-factory'] } },
        deployment: { pages: { ours: { url: 'https://github.com/acme-tools/agentic-software-factory' } } },
      },
    };
    expect(codes([{ file: 'factory.yaml', value }])).toEqual([
      'factory.yaml x-asf.packs.bad.git secret-in-tree',
      'factory.yaml x-asf.deployment.pages.ours.url secret-in-tree',
    ]);
  });
});

describe('the URL rule and the helpers', () => {
  it('closes the WP2c gaps (#199 Q16) without refusing paths of words (WP6c review)', () => {
    expect(urlSecretProblem('https://h.example/Ab3DeFgH9j.KlMn0pQrStUv')).toMatch(/long mixed-case token/);
    expect(urlSecretProblem('https://h.example/Ab3DeFgH9j/KlMn0pQrStUv')).toMatch(/long mixed-case token/);
    expect(urlSecretProblem('https://h.example/ABCDEFGHIJ/KLMNOPQRSTUV')).toBeNull();
    expect(urlSecretProblem('https://h.example/acme-tools/agentic-factory')).toBeNull();
    expect(urlSecretProblem('https://h.example/x#frag')).toBe('has a fragment');
    expect(urlSecretProblem('https://h.example/short/path')).toBeNull();
    expect(urlSecretProblem('https://h.example/Ab3DeFgH9j/KlMn0pQrStUv', { opaquePath: false })).toBeNull();
  });

  it('secretRuleOf and redactSecrets', () => {
    expect(secretRuleOf(`a\nb ${GH}`)).toBe('forge-token');
    expect(secretRuleOf('nothing here')).toBeNull();
    expect(redactSecrets(`key ${AWS} and ${GH}`)).toBe('key [secret] and [secret]');
  });

  // WP6c review: the scan knows every token shape mask() knows, plus a sandbox key and a URL password.
  it.each([
    ['an OpenRouter key', OR, 'openrouter-key'],
    ['an E2B key', E2B, 'sandbox-api-key'],
    ['a password in a postgres URL', PG, 'url-password'],
    ['a shorter forge token (mask shape)', `ghp_${'Ab1'.repeat(8)}`, 'github-token'],
  ])('finds %s', (_n, value, rule) => {
    expect(secretRuleOf(`x ${value}`)).toBe(rule);
    expect(redactSecrets(`x ${value}`)).toMatch(/^x \[secret\]/);
    expect(redactSecrets(`x ${value}`)).not.toContain(value.slice(0, 24));
    const ds = scanTreeDocs([
      { file: 'factory.yaml', value: { 'x-asf': { models: { tiers: { 'tier/standard': value } } } } },
    ]);
    expect(ds.map((d) => d.path)).toEqual(['x-asf.models.tiers.tier/standard']);
    expect(JSON.stringify(ds)).not.toContain(value);
  });

  it('a URL with leading whitespace, or inside a longer string, is checked; a URL hit names both ways out', () => {
    const ds = scanTreeDocs([
      {
        file: 'factory.yaml',
        value: {
          a: '  https://h.example/x?token=1',
          b: 'run curl https://deploy@h.example/x then stop',
          c: 'see https://docs.example/guide?page=2 for more',
          d: 'see https://docs.example/guide#install for more',
        },
      },
    ]);
    expect(ds.map((d) => d.path)).toEqual(['a', 'b', 'c']);
    expect(ds.every((d) => d.fix === URL_HIT_FIX)).toBe(true);
  });
});

// WP6c follow-up: scan precision (fail closed: only what is clearly not a secret is skipped).
describe('scan precision', () => {
  const BEGIN = '-----BEGIN';
  /** A `${…}` template, built so no template-looking literal is in a plain string. */
  const tpl = (name: string) => `$${'{'}${name}}`;
  it('a certificate or a public key is no hit; a private key is', () => {
    expect(secretRuleOf(`${BEGIN} CERTIFICATE-----\nMIIB\n`)).toBeNull();
    expect(secretRuleOf(`${BEGIN} PUBLIC KEY-----`)).toBeNull();
    expect(secretRuleOf(`${BEGIN} OPENSSH PRIVATE KEY-----`)).toBe('private-key');
    expect(secretRuleOf(`${BEGIN} RSA PRIVATE KEY-----`)).toBe('private-key');
  });

  it('a token whose own part is only filler is a placeholder; anything else is a hit', () => {
    expect(secretRuleOf(`key: sk-ant-${'x'.repeat(8)}`)).toBeNull();
    expect(secretRuleOf(`key: sk-ant-${'x'.repeat(24)}`)).toBeNull();
    expect(secretRuleOf(`AKIA${'X'.repeat(16)}`)).toBeNull();
    expect(secretRuleOf(`xoxb-${'x'.repeat(4)}-${'x'.repeat(6)}`)).toBeNull();
    expect(secretRuleOf(`key: sk-ant-${'x'.repeat(7)}y`)).toBe('anthropic-key');
    expect(secretRuleOf(`key: sk-ant-${'Ab1'.repeat(8)}`)).toBe('model-api-key');
  });

  it('a URL password is a placeholder only as a stand-in word on a local or documentation host, or a template', () => {
    const at = (pw: string, host: string) => `postgres://user:${pw}@${host}/db`;
    expect(secretRuleOf(at('password', 'localhost'))).toBeNull();
    expect(secretRuleOf(at('password', 'localhost:5432'))).toBeNull();
    expect(secretRuleOf(at('changeme', 'db.example.com'))).toBeNull();
    expect(secretRuleOf(at(tpl('PG_PASSWORD'), 'db.prod.internal'))).toBeNull();
    expect(secretRuleOf(at('password', 'db.prod.internal'))).toBe('url-password');
    expect(secretRuleOf(at('hunter2', 'localhost'))).toBe('url-password');
  });

  it('a header rule matches a sent value, not a template or prose', () => {
    expect(secretRuleOf(`Authorization: Bearer ${tpl('token')}`)).toBeNull();
    expect(secretRuleOf(`  authorization: \`Bearer ${tpl('o.token')}\`,`)).toBeNull();
    expect(secretRuleOf('Authorization: {{ .Token }}')).toBeNull();
    expect(secretRuleOf('auth: token  # Authorization: Bearer, checked before the body is read')).toBeNull();
    expect(secretRuleOf(`Authorization: Bearer ${'ab12'.repeat(4)}`)).toBe('authorization-header');
    expect(secretRuleOf(`curl -H "x: y" token ${'ab12'.repeat(4)}`)).toBe('bearer-value');
  });

  it('skip leaves the named rules out and runs every other one', () => {
    const line = `Authorization: Bearer ${'ab12'.repeat(4)}`;
    expect(secretRuleOf(line, { skip: HEADER_RULES })).toBeNull();
    expect(secretRuleOf(`${line} ${GH}`, { skip: HEADER_RULES })).toBe('forge-token');
  });

  // Review of #209: a template is skipped only when it is the whole value, with no default.
  it.each([
    [
      'a header template with a default',
      `Authorization: Bearer ${tpl('TOKEN:-q9Zk3mXw7Lp2Vt8Rb4Ns6Yc1')}`,
      'authorization-header',
    ],
    ['a password with a dollar inside', 'redis://:my$ecret99@cache.internal:6379', 'url-password'],
    [
      'a password template with a default',
      `postgres://asf:${tpl('PGPASSWORD:-hunter2pw99')}@db.internal/asf`,
      'url-password',
    ],
    [
      'a header with a template inside a longer value',
      `Authorization: Bearer x${tpl('A')}q9Zk3m`,
      'authorization-header',
    ],
  ])('%s is a hit', (_n, line, rule) => {
    expect(secretRuleOf(line)).toBe(rule);
  });

  it.each([
    ['a dollar-brace name', `Authorization: Bearer ${tpl('TOKEN')}`],
    ['a dollar-brace dotted name', `authorization: \`Bearer ${tpl('o.token')}\`,`],
    ['$NAME', 'Authorization: Bearer $GITHUB_TOKEN'],
    ['{{ name }}', 'Authorization: Bearer {{ token }}'],
    ['a password as a dollar-brace name', `postgres://asf:${tpl('PGPASSWORD')}@db.internal/asf`],
    ['a password $NAME', 'postgres://asf:$PGPASSWORD@db.internal/asf'],
  ])('a value that is entirely one template (%s) is no hit', (_n, line) => {
    expect(secretRuleOf(line)).toBeNull();
  });

  it('prose is only a scheme word followed by nothing or punctuation; a letters-only value is a hit, quoted or not', () => {
    expect(secretRuleOf('Authorization: Bearer')).toBeNull();
    expect(secretRuleOf('Authorization: Bearer — see below')).toBeNull();
    expect(secretRuleOf('Authorization: Bearer abcdefghijkl')).toBe('authorization-header');
    expect(secretRuleOf('authorization: `Bearer abcdefghijkl`')).toBe('authorization-header');
    expect(secretRuleOf('Authorization: "Bearer abcdefghijkl"')).toBe('authorization-header');
    expect(secretRuleOf("Authorization: 'abcdefghijkl'")).toBe('authorization-header');
  });
});
