// plan-ofs WP6c (§7.3, S19): the whole-tree secret scan.
import { describe, expect, it } from 'vitest';
import { redactSecrets, scanTreeDocs, secretRuleOf, urlSecretProblem } from './scan.js';

// Built at run time: no secret-shaped literal sits in the repo.
const GH = `ghp_${'Ab1'.repeat(12)}`;
const AWS = `AKIA${'Q'.repeat(16)}`;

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
  it('closes the WP2c gaps (#199 Q16)', () => {
    expect(urlSecretProblem('https://h.example/ABCDEFGHIJ.KLMNOPQRSTUV')).toMatch(/long opaque path/);
    expect(urlSecretProblem('https://h.example/ABCDEFGHIJ/KLMNOPQRSTUV')).toMatch(/long opaque path/);
    expect(urlSecretProblem('https://h.example/x#frag')).toBe('has a fragment');
    expect(urlSecretProblem('https://h.example/short/path')).toBeNull();
    expect(urlSecretProblem('https://h.example/ABCDEFGHIJ/KLMNOPQRSTUV', { opaquePath: false })).toBeNull();
  });

  it('secretRuleOf and redactSecrets', () => {
    expect(secretRuleOf(`a\nb ${GH}`)).toBe('forge-token');
    expect(secretRuleOf('nothing here')).toBeNull();
    expect(redactSecrets(`key ${AWS} and ${GH}`)).toBe('key [secret] and [secret]');
  });
});
