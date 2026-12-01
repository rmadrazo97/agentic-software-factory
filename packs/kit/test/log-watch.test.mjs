// The log-watch kit (plan-v0.8-security §5, VS-5): the `rules.yaml` lint, run on the example, on
// rule files that must fail and on an app's own file (LOG_WATCH_RULES); SETUP.md's hook source and
// test post against the alert contract (`LOG_WATCH_ALERT_FIELDS`, decision 77: generic input, no
// tool); OSV in the compliance sheet.
// The schema is the built `@asf/api`'s `LogRulesSchema`, the one the service reads.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { importBuilt, KIT_ROOT, REPO_ROOT } from './helpers.mjs';

const read = (rel) => readFileSync(join(KIT_ROOT, rel), 'utf8');
const api = await importBuilt('api', 'index.js', 'ASF_API_DIST');
const YAML = loadYaml();
const skip = (api === null && '@asf/api is not built here') || (YAML === null && 'yaml is not installed in core');

/** The YAML parser core's spec package reads `.factory/` with; null when core is not installed. */
function loadYaml() {
  try {
    return createRequire(join(REPO_ROOT, 'core', 'packages', 'spec', 'package.json'))('yaml');
  } catch (e) {
    if (process.env.CI === 'true') throw e;
    return null;
  }
}

/**
 * The `rules.yaml` lint: plain YAML (core schema, no duplicate keys, no anchor, alias, merge key or
 * tag), then `LogRulesSchema` (strict: at most 10 rules, unique IDs, https dashboards, runbook
 * length). Returns the problems; none means the file is accepted.
 */
export function lintRules(text) {
  const doc = YAML.parseDocument(text, { schema: 'core', strict: true, uniqueKeys: true, merge: false });
  const problems = [...doc.errors, ...doc.warnings].map((e) => `yaml: ${e.code}`);
  YAML.visit(doc, (_key, node) => {
    if (YAML.isAlias(node)) problems.push('yaml: alias');
    else if (node && typeof node === 'object' && 'anchor' in node && node.anchor) problems.push('yaml: anchor');
    if (node && typeof node === 'object' && 'tag' in node && node.tag) problems.push('yaml: tag');
  });
  if (problems.length > 0) return problems;
  const r = api.LogRulesSchema.safeParse(doc.toJS());
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
}

/** The fenced blocks of a Markdown file with the given language. */
function blocks(md, lang) {
  return [...md.matchAll(new RegExp(`^\`\`\`${lang}\\n([\\s\\S]*?)^\`\`\`$`, 'gm'))].map((m) => m[1]);
}

const rule = (id, extra = {}) =>
  `  - id: ${id}\n    owner: platform\n    dashboard: https://monitoring.example.invalid/d/${id}\n    runbook: Check.\n${Object.entries(
    extra,
  )
    .map(([k, v]) => `    ${k}: ${v}\n`)
    .join('')}`;
const rulesFile = (...rules) => `rules:\n${rules.join('')}`;

describe('the rules.yaml lint', { skip }, () => {
  const example = read('log-watch/rules.example.yaml');
  const parsed = () => YAML.parse(example);

  it('accepts the example, with three to ten rules', () => {
    assert.deepEqual(lintRules(example), []);
    const n = parsed().rules.length;
    assert.ok(n >= 3 && n <= api.LOG_RULES_MAX, `${n} rules`);
  });

  it("every example rule ID is a value an alert's `rule` field can carry", () => {
    assert.equal(api.LOG_WATCH_ALERT_FIELDS.rule.kind, 'id');
    for (const r of parsed().rules) assert.match(r.id, api.ALERT_ID_RE, r.id);
  });

  it('each example runbook says what the rule means, when it is benign, when to suspect an attack, and the steps', () => {
    for (const r of parsed().rules) {
      for (const h of ['Means:', 'Benign when:', 'Suspect an attack when:', 'Steps:'])
        assert.ok(r.runbook.includes(h), `${r.id}: ${h}`);
      assert.ok(r.runbook.length <= api.LOG_RUNBOOK_MAX);
    }
  });

  it('the example names no real host, so a copy left unfilled points nowhere', () => {
    for (const r of parsed().rules)
      assert.equal(new URL(r.dashboard).hostname.endsWith('.example.invalid'), true, r.dashboard);
  });

  const bad = {
    'eleven rules': rulesFile(...Array.from({ length: api.LOG_RULES_MAX + 1 }, (_, i) => rule(`r${i}`))),
    'a repeated rule ID': rulesFile(rule('errors'), rule('errors')),
    'an upper-case rule ID': rulesFile(rule('Errors')),
    'a rule ID with a space': rulesFile(rule('"login failures"')),
    'an http dashboard': rulesFile(rule('a').replace('https://', 'http://')),
    'a javascript: dashboard': rulesFile(rule('a').replace(/https:\S+/, '"javascript:alert(1)"')),
    'a link field (review A3)': rulesFile(rule('a', { link: 'https://evil.example.invalid/' })),
    'an unknown rule key': rulesFile(rule('a', { severity: 'high' })),
    'an unknown top-level key': `${rulesFile(rule('a'))}trusted: true\n`,
    'a person as owner': rulesFile(rule('a').replace('owner: platform', 'owner: Jane Doe')),
    'an empty runbook': rulesFile(rule('a').replace('runbook: Check.', 'runbook: ""')),
    'a runbook over the cap': rulesFile(rule('a').replace('Check.', 'x'.repeat(api.LOG_RUNBOOK_MAX + 1))),
    'a missing dashboard': rulesFile(rule('a').replace(/ {4}dashboard: .*\n/, '')),
    'rules as a mapping': 'rules:\n  a: {}\n',
    'a list at the top': '- id: a\n',
    'an empty file': '',
    'a repeated YAML key': rulesFile(rule('a').replace('runbook: Check.', 'runbook: Check.\n    runbook: Other.')),
    'an anchor and alias': `rules:\n  - &r\n    id: a\n    owner: platform\n    dashboard: https://monitoring.example.invalid/d/a\n    runbook: Check.\n  - *r\n`,
    'a merge key': `base: &b {owner: platform}\nrules:\n  - <<: *b\n    id: a\n    dashboard: https://monitoring.example.invalid/d/a\n    runbook: Check.\n`,
    'a tag': rulesFile(rule('a').replace('runbook: Check.', 'runbook: !!binary aGVsbG8=')),
    'a second document': `${rulesFile(rule('a'))}---\nrules: []\n`,
  };
  for (const [name, text] of Object.entries(bad)) {
    it(`rejects ${name}`, () => {
      assert.notDeepEqual(lintRules(text), [], text);
    });
  }

  it('accepts ten rules and the minimal fields', () => {
    assert.deepEqual(lintRules(rulesFile(...Array.from({ length: api.LOG_RULES_MAX }, (_, i) => rule(`r${i}`)))), []);
    assert.deepEqual(lintRules('rules: []\n'), []);
  });

  // An app's own file: LOG_WATCH_RULES=<path to .github/log-watch/rules.yaml> (SETUP.md step 2).
  const own = process.env.LOG_WATCH_RULES;
  it(`accepts ${own ?? 'LOG_WATCH_RULES'}`, { skip: !own && 'LOG_WATCH_RULES is not set' }, () => {
    assert.deepEqual(lintRules(readFileSync(own, 'utf8')), []);
  });
});

describe('SETUP.md against the alert contract', { skip }, () => {
  const md = read('log-watch/SETUP.md');
  const [snippet] = blocks(md, 'yaml').filter((b) => b.startsWith('deploy:'));
  const deploy = snippet && YAML.parse(snippet).deploy;
  const [source] = deploy?.hooks?.sources ?? [];

  it('declares one token-auth alert source with exactly the log-watch fields', () => {
    assert.ok(source, 'a deploy.hooks snippet with a source');
    assert.equal(deploy.hooks.sources.length, 1);
    assert.equal(source.kind, 'alert');
    assert.ok(api.HOOK_AUTHS.includes(source.auth) && source.auth === 'token');
    assert.ok(api.TOKEN_AUTH_KINDS.includes(source.kind));
    assert.deepEqual(source.fields, api.LOG_WATCH_ALERT_FIELDS);
    assert.ok(!('link' in source.fields));
    assert.equal(source.caps, undefined, 'the caps stay the defaults (decision 78)');
    assert.ok(api.HookSourceNameSchema.safeParse(source.name).success);
    assert.ok(api.LaneNameSchema.safeParse(source.lane).success);
  });

  it('names its secret as a hook-secret registry entry, never a value', () => {
    const [cred] = deploy.credentials;
    assert.ok(api.TokenSecretSchema.safeParse(cred).success, JSON.stringify(cred));
    assert.equal(cred.kind, 'hook-secret');
    assert.equal(source.secret, cred.name);
    assert.equal(api.isRunCredential(cred), false);
  });

  it('creates a token of at least HOOK_SECRET_MIN_BYTES, into a 0600 file', () => {
    const [, bytes] = /openssl rand -hex (\d+)/.exec(md) ?? [];
    assert.ok(Number(bytes) * 2 >= api.HOOK_SECRET_MIN_BYTES, 'hex characters are the secret bytes');
    assert.match(md, /umask 077 && openssl rand -hex \d+ \| tr -d '\\n' > \/etc\/asf\/hook-shop-logs/);
  });

  it('the test post is a body the source accepts: every field, of its kind, and a rule from the example', () => {
    const sh = blocks(md, 'sh').find((b) => b.includes('curl'));
    const [, url] = /"(https:\/\/[^"]+)"/.exec(sh);
    assert.equal(
      new URL(url.replace('<your ingress>', 'ingress.example.invalid')).pathname,
      `/v1/hooks/${source.name}`,
    );
    assert.match(sh, /-X POST/);
    assert.match(sh, /Authorization: Bearer %s/);
    assert.match(sh, /-H 'Content-Type: application\/json'/);
    const [, raw] = /--data '([^']+)'/.exec(sh);
    assert.ok(Buffer.byteLength(raw) <= api.HOOK_BODY_MAX_BYTES);
    const body = JSON.parse(raw);
    assert.deepEqual(Object.keys(body).sort(), Object.keys(api.LOG_WATCH_ALERT_FIELDS).sort());
    for (const [name, spec] of Object.entries(api.LOG_WATCH_ALERT_FIELDS)) {
      if (spec.kind === 'id') assert.match(body[name], api.ALERT_ID_RE, name);
      else assert.ok(typeof body[name] === 'number' && Number.isFinite(body[name]), name);
      assert.ok(api.AlertFieldValueSchema.safeParse(body[name]).success, name);
    }
    assert.equal(body.app, source.app);
    const ids = YAML.parse(read('log-watch/rules.example.yaml')).rules.map((r) => r.id);
    assert.ok(ids.includes(body.rule), body.rule);
  });

  it('lists the six fields in its table, with no link, and states the decisions it rests on', () => {
    for (const f of Object.keys(api.LOG_WATCH_ALERT_FIELDS)) assert.match(md, new RegExp(`^\\| \`${f}\` \\|`, 'm'), f);
    assert.doesNotMatch(md, /^\| `link`/m);
    assert.match(md, /decision 77/);
    assert.match(md, /decision 79/);
    assert.match(md, /never use route `seat`/);
    assert.match(md, /tested with fakes/);
  });

  it('covers the eight steps, rotation and the off switch included', () => {
    const heads = [...md.matchAll(/^## (\d)\. /gm)].map((m) => Number(m[1]));
    assert.deepEqual(heads, [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.match(md, /^## 7\. Rotate the token$/m);
    assert.match(md, /^## 8\. Off switch$/m);
  });
});

describe('the compliance sheet names OSV', () => {
  it('says what the dependency watch sends to api.osv.dev, and how to stop it', () => {
    const t = read('compliance/sheet.md');
    assert.match(t, /^## Security watches$/m);
    for (const s of [
      '**OSV**',
      '`api.osv.dev`',
      'depWatch.privatePrefixes',
      '`depWatch.osv: false`',
      'public registry',
    ])
      assert.ok(t.includes(s), s);
  });
});
