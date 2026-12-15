// plan-ofs §7.3 (A3 `scan.ts`), §10 S19, §11.1 step 3 (WP6c): no secret values anywhere in the tree.
// The fixed secret-scan rules of the service's onboarding scan (`SV/onboard/secrets.ts`
// `SECRET_RULES`, copied here because `@asf/factory` never imports `@asf/service`; an e2e test keeps
// the two lists equal) run over every string leaf, every mapping key and every body of the tree,
// `x-asf` included. §7.3's URL rule runs over every string that is a URL. The secret-name slots are
// exempt from both, and only they; their values must be secret names.
//
// A hit is reported with its file, its path and the rule, never the value. `redactSecrets` is for a
// caller that prints text which may hold one (a refusal message that quotes an input).
//
// WP6c runs this in `factory migrate` before anything is written (§11.1 step 3). Wiring it into the
// service's apply (A3) is not part of WP6c (asked in the WP6c PR).
import { MASK_RULES } from '@asf/api';
import { diag, type FactoryDiagnostic } from './diagnostics.js';

/**
 * Rule and extended regular expression, matched per line: the same lines as `SECRET_RULES` in
 * `core/packages/service/src/onboard/secrets.ts` (and the core pack's `secret-scan` script).
 */
export const SECRET_SCAN_RULES: readonly (readonly [rule: string, pattern: string])[] = [
  ['private-key', '-----BEGIN ([A-Z0-9]+ )*PRIVATE KEY( BLOCK)?-----'],
  ['cloud-access-key', '(AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}'],
  ['forge-token', '(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,}|glpat-[A-Za-z0-9_-]{20,})'],
  ['chat-token', '(xox[abposr]-[A-Za-z0-9-]{10,}|xapp-[0-9]+-[A-Za-z0-9-]{10,})'],
  ['model-api-key', '(sk-ant-[A-Za-z0-9_-]{20,}|sk-proj-[A-Za-z0-9_-]{20,})'],
  ['cloud-api-key', 'AIza[0-9A-Za-z_-]{35}'],
  ['payment-live-key', '(sk|rk)_live_[0-9A-Za-z]{20,}'],
  ['package-token', 'npm_[A-Za-z0-9]{36}'],
];

/**
 * The secret-shaped rules of the one `mask` (invariant 15) the tree scan also runs, so the scan knows
 * every token shape the service masks (an OpenRouter key, a factory token, a shorter forge token, an
 * `Authorization` header or a bearer value). Left to `mask`: the personal-data rules (email, card,
 * phone), which are not secrets, and its PEM rules, which match any PEM block (a certificate, a
 * public key); a private key is the onboarding scan's `private-key` rule.
 */
export const MASK_SECRET_RULES: readonly string[] = [
  'anthropic-key',
  'openrouter-key',
  'github-token',
  'slack-token',
  'factory-token',
  'authorization-header',
  'bearer-value',
];

/**
 * The header rules: they match where a credential is sent, so a value that is only a template
 * filled in elsewhere (`Bearer ${token}`, as the security pack's vendored `monitor.mjs` builds its
 * header) is not a hit. They run on every file, vendored pack files included.
 */
export const HEADER_RULES: readonly string[] = ['authorization-header', 'bearer-value'];

/**
 * Mask's `authorization-header`, also when the value is quoted (`Authorization: "Bearer abc…"`,
 * `` authorization: `Bearer abc…` ``): mask's own pattern stops at the quote and matches nothing.
 */
const AUTHORIZATION_HEADER = /\b(authorization\s*[:=]\s*["'`]?)(?:(?:bearer|basic|token|bot)\s+)?[^\s"',;]{6,}/gi;

/** Shapes neither list has: a sandbox provider key, and a password in any URL (`postgres://u:pw@h`). */
export const EXTRA_SCAN_RULES: readonly (readonly [rule: string, pattern: string])[] = [
  ['sandbox-api-key', 'e2b_[A-Za-z0-9]{20,}'],
  ['url-password', '[A-Za-z][A-Za-z0-9+.-]*://[^\\s/:@]*:[^\\s/@]+@'],
];

interface CompiledRule {
  readonly rule: string;
  readonly global: RegExp;
}
const compile = (rule: string, source: string, flags: string): CompiledRule => ({
  rule,
  global: new RegExp(source, `${flags.replace(/g/g, '')}g`),
});
/** The tree scan's rules: the onboarding scan's, mask's secret shapes, then the extra ones. */
const COMPILED: readonly CompiledRule[] = [
  ...SECRET_SCAN_RULES.map(([rule, pattern]) => compile(rule, pattern, '')),
  ...MASK_RULES.filter((r) => MASK_SECRET_RULES.includes(r.name)).map((r) =>
    r.name === 'authorization-header'
      ? compile(r.name, AUTHORIZATION_HEADER.source, AUTHORIZATION_HEADER.flags)
      : compile(r.name, r.pattern.source, r.pattern.flags),
  ),
  ...EXTRA_SCAN_RULES.map(([rule, pattern]) => compile(rule, pattern, '')),
];

/** §7.3: the value of a secret-name slot. */
export const SECRET_NAME_VALUE = /^[A-Z][A-Z0-9_]*$/;

/**
 * A value that is entirely one template with no default: `${NAME}`, `{{ name }}`, `$NAME`. A default
 * (`${TOKEN:-q9Zk…}`) or a template inside a longer value (`my$ecret99`) is a value, so a hit.
 */
const WHOLE_TEMPLATE = /^(?:\$\{[A-Za-z_][\w.]*\}|\{\{\s*[\w.]+\s*\}\}|\$[A-Za-z_]\w*)$/;
/** A value with its quotes and trailing punctuation taken off. */
const bare = (v: string): string => v.replace(/^["'`]+/, '').replace(/["'`,;:.)\]]+$/, '');
/** Nothing, or only punctuation: prose (`Authorization: Bearer, checked …`), not a value. */
const noValue = (v: string): boolean => /^[^\p{L}\p{N}$_{}]*$/u.test(v);
/** The token prefixes the rules match; what follows is the token's own part. */
const TOKEN_PREFIX =
  /^(?:sk-ant-|sk-or-v1-|sk-proj-|gh[pousr]_|github_pat_|glpat-|xox[abposre]-|xapp-|e2b_|npm_|asfr_|AKIA|ASIA|ABIA|ACCA|AIza|(?:sk|rk)_live_)/;
/** A token's own part that is only filler (`xxxxxxxx`, `XXXX-XXXX`, `00000000`, `********`). */
const FILLER = /^[xX*0._-]+$/;
/** A password that is only a stand-in word, or a template. */
const PLACEHOLDER_PASSWORD = /^(?:password|passwd|pass|pw|secret|changeme|x+|\*+)$/i;
/** A host where a stand-in password means nothing (a local or documentation host). */
const PLACEHOLDER_HOST =
  /^(?:localhost|127\.0\.0\.1|\[::1\]|(?:[a-z0-9-]+\.)*example(?:\.(?:com|org|net))?|[a-z0-9.-]+\.(?:test|example|invalid|localhost))(?::\d+)?$/i;

/**
 * Whether a match is clearly not a secret: fail closed, so only these are skipped.
 * - a token whose own part is only filler (`sk-ant-xxxxxxxx`);
 * - a URL password that is entirely one template with no default, or a stand-in word on a local or
 *   documentation host (`user:password@localhost`);
 * - a header rule whose value is entirely one template with no default (`Authorization: Bearer
 *   ${token}`), or a scheme word followed by nothing or only punctuation (prose: `Authorization:
 *   Bearer, checked …`). A letters-only value, quoted or not, is a hit.
 */
function notASecret(rule: string, match: string, rest: string): boolean {
  if (rule === 'url-password') {
    const m = /:\/\/[^\s/:@]*:([^\s/@]+)@([^\s/?#]*)/.exec(`${match}${rest}`);
    if (!m) return false;
    const pw = m[1] as string;
    return WHOLE_TEMPLATE.test(pw) || (PLACEHOLDER_PASSWORD.test(pw) && PLACEHOLDER_HOST.test(m[2] as string));
  }
  if (HEADER_RULES.includes(rule)) {
    // The value after `Authorization:` and its quote, and after the scheme word when one is there.
    const after = rule === 'authorization-header' ? match.replace(/^authorization\s*[:=]\s*["'`]?/i, '') : match;
    const scheme = /^(?:bearer|basic|token|bot)(?:\s+|$)/i.exec(after);
    const value = scheme ? after.slice(scheme[0].length) : after;
    if (value === '' || /^(?:bearer|basic|token|bot)["'`]?$/i.test(after)) {
      // Only the scheme word matched: the value is the next word on the line.
      const line = rest.trimStart();
      const next = /^\{\{[^}]*\}\}/.exec(line)?.[0] ?? line.split(/\s/)[0] ?? '';
      return noValue(next) || WHOLE_TEMPLATE.test(bare(next));
    }
    return WHOLE_TEMPLATE.test(bare(value));
  }
  const own = match.replace(TOKEN_PREFIX, '');
  return own !== match && FILLER.test(own);
}

export interface RuleOptions {
  /** Rules not run (`url-password` over `service.yaml`'s host-only lines). */
  readonly skip?: readonly string[];
}

/** The first rule with a match that is a secret on `line`, or null. */
function ruleOfLine(line: string, o: RuleOptions): string | null {
  for (const { rule, global } of COMPILED) {
    if (o.skip?.includes(rule)) continue;
    for (const m of line.matchAll(global)) {
      const at = m.index ?? 0;
      if (!notASecret(rule, m[0], line.slice(at + m[0].length))) return rule;
    }
  }
  return null;
}

/** The first rule that matches a secret on any line of `text`, or null. */
export function secretRuleOf(text: string, o: RuleOptions = {}): string | null {
  for (const line of text.split('\n')) {
    const rule = ruleOfLine(line, o);
    if (rule) return rule;
  }
  return null;
}

/** `text` with every match of a rule replaced by `[secret]` (for printing a message that quotes input). */
export function redactSecrets(text: string): string {
  let out = text;
  for (const { global } of COMPILED) out = out.replace(global, '[secret]');
  return out;
}

/** A run of 20 or more characters a token is made of. */
const OPAQUE_RUN = /[A-Za-z0-9_-]{20,}/;
const OPAQUE_RUNS = /[A-Za-z0-9_-]{20,}/g;
/** A run that mixes lower case, upper case and digits: how a random token looks, not a word path. */
const looksRandom = (run: string): boolean => /[a-z]/.test(run) && /[A-Z]/.test(run) && /[0-9]/.test(run);

/**
 * §7.3's URL rule. A URL in code holds no userinfo, no query (an empty `?` too), no fragment (an
 * empty `#` too), and no path segment with a run of ≥20 `[A-Za-z0-9_-]` (per segment, as §7.3
 * says). A token split across segments, dots or percent-escapes (WP2c #199 Q16) is caught when the
 * joined run is ≥20 characters and mixes lower case, upper case and digits, as a random token does;
 * a path of words (`/acme-tools/agentic-factory`, `/report.final.version.pdf`) passes.
 *
 * `repository` (the pack-pin slots): the path is a repository name, so it is not checked, and the
 * `git` user of an `ssh://git@host/owner/repo` pin is allowed, as `git@host:owner/repo` (not a URL)
 * is. Null: the URL passes, or the string is not a URL.
 */
export function urlSecretProblem(value: string, o: { opaquePath?: boolean; repository?: boolean } = {}): string | null {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return null;
  }
  const sshGit = o.repository === true && u.protocol === 'ssh:' && u.username === 'git' && u.password === '';
  if ((u.username !== '' || u.password !== '') && !sshGit) return 'has userinfo';
  if (u.search !== '' || value.includes('?')) return 'has a query';
  if (u.hash !== '' || value.includes('#')) return 'has a fragment';
  if (o.opaquePath === false || o.repository === true) return null;
  if (u.pathname.split('/').some((seg) => OPAQUE_RUN.test(seg))) {
    return 'has a path segment with a long opaque run (≥20 token characters)';
  }
  const joined = u.pathname.replace(/%[0-9A-Fa-f]{2}|[/.]/g, '');
  if ((joined.match(OPAQUE_RUNS) ?? []).some(looksRandom)) {
    return 'has a path that joins into a long mixed-case token (≥20 characters across separators)';
  }
  return null;
}

/** The fix line for a URL hit: the URL may be benign, so both ways out are named. */
export const URL_HIT_FIX =
  'if the URL carries a secret, keep it on the host (host.yaml) and refer to it by name; if it does not, drop the userinfo, query or fragment, or shorten the path';

/** A string that is a URL (`<scheme>://…`), after leading and trailing whitespace. */
const isUrl = (s: string): boolean => /^[a-z][a-z0-9+.-]*:\/\/\S*$/i.test(s.trim());
/** The URLs inside a longer string (prose, a command line). */
const EMBEDDED_URL = /[a-z][a-z0-9+.-]*:\/\/[^\s"'<>`)\]]+/gi;

/**
 * A URL inside a longer string: userinfo and a query are refused there too (a fragment or a long
 * path in prose is not, so a link in a description passes).
 */
function embeddedUrlProblem(value: string): string | null {
  for (const m of value.matchAll(EMBEDDED_URL)) {
    const why = urlSecretProblem(m[0], { opaquePath: false });
    if (why === 'has userinfo' || why === 'has a query') return why;
  }
  return null;
}

/** One document of the tree: the parsed YAML (or a resource's frontmatter) and a resource body. */
export interface ScanDoc {
  /** The path relative to the OFS root (`factory.yaml`, `automations/a/automation.md`, `skills/s/SKILL.md`). */
  readonly file: string;
  /** The parsed document or frontmatter; absent for a plain text file. */
  readonly value?: unknown;
  /** A markdown resource's body, or a text file's whole content. */
  readonly body?: string;
}

/**
 * §7.3: the secret-name slots, and only they, are exempt (their values must be names). Each is a
 * file pattern and a dotted path in which `[]` stands for any array index.
 */
export const SECRET_NAME_SLOTS: readonly (readonly [file: RegExp, path: string])[] = [
  [/^factory\.yaml$/, 'secrets[]'],
  [/^factory\.yaml$/, 'workerDefaults.secrets[]'],
  [/^factory\.yaml$/, 'workerDefaults.harness.auth.secretName'],
  [/^factory\.yaml$/, 'x-asf.deployment.credentials[].secret'],
  [/^webhooks\/[^/]+\.yaml$/, 'secretName'],
];

/**
 * Pack pins name a repository, not a credential: `x-asf.packs.<alias>.git` and the `packs.allow`
 * lines (`install` checks both against `packs.allow`, a forge repository URL pattern, §8.4). A
 * repository path is often ≥20 token characters (`/acme-tools/agentic-factory`), so here the URL
 * rule checks userinfo, query and fragment only (asked in the WP6c PR).
 */
export const URL_REPOSITORY_SLOTS: readonly (readonly [file: RegExp, path: string])[] = [
  [/^factory\.yaml$/, 'x-asf.packs.*.git'],
  [/^factory\.yaml$/, 'x-asf.policy.packs.allow[]'],
];

const slotOf = (path: string): string => path.replace(/\[\d+\]/g, '[]');
/** `slot` (dotted, `*` = any one key) matches `path` with its array indexes as `[]`. */
function slotMatches(slot: string, path: string): boolean {
  const a = slot.split('.');
  const b = slotOf(path).split('.');
  return a.length === b.length && a.every((seg, k) => seg === '*' || seg === b[k]);
}
const isRepositorySlot = (file: string, path: string): boolean =>
  URL_REPOSITORY_SLOTS.some(([f, p]) => f.test(file) && slotMatches(p, path));
const isNameSlot = (file: string, path: string): boolean =>
  SECRET_NAME_SLOTS.some(([f, p]) => f.test(file) && p === slotOf(path));

const hit = (file: string, path: string, why: string, fix = SECRET_HIT_FIX): FactoryDiagnostic =>
  diag(
    'secret-in-tree',
    file,
    `${path === '' ? 'the file' : path} ${why}; a secret value may not be in the tree (§7.3)`,
    fix,
    {
      path,
    },
  );
const SECRET_HIT_FIX = 'name the secret instead and bind the name to its value in host.yaml secrets';

function walk(file: string, value: unknown, path: string, out: FactoryDiagnostic[]): void {
  if (typeof value === 'string') {
    if (isNameSlot(file, path)) {
      if (!SECRET_NAME_VALUE.test(value)) out.push(hit(file, path, 'is a secret-name slot that holds no secret name'));
      return;
    }
    const rule = secretRuleOf(value);
    if (rule) out.push(hit(file, path, `matches the secret rule ${rule}`));
    else if (isUrl(value)) {
      const why = urlSecretProblem(value.trim(), { repository: isRepositorySlot(file, path) });
      if (why) out.push(hit(file, path, `is a URL that ${why}`, URL_HIT_FIX));
    } else {
      const why = embeddedUrlProblem(value);
      if (why) out.push(hit(file, path, `holds a URL that ${why}`, URL_HIT_FIX));
    }
  } else if (Array.isArray(value)) {
    for (const [i, v] of value.entries()) walk(file, v, `${path}[${i}]`, out);
  } else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      // A key that is a secret is never part of a reported path: `<key>` stands for it.
      const rule = secretRuleOf(k);
      const at = `${path === '' ? '' : `${path}.`}${rule ? '<key>' : k}`;
      if (rule) out.push(hit(file, at, `is a key that matches the secret rule ${rule}`));
      walk(file, v, at, out);
    }
  }
}

/**
 * §7.3 over the documents of a tree: every string leaf and key of each document, and every body
 * line. One `secret-in-tree` error per hit, naming the file and path (or body line), never the value.
 */
export function scanTreeDocs(docs: readonly ScanDoc[]): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  for (const d of docs) {
    if (d.value !== undefined) walk(d.file, d.value, '', out);
    if (d.body !== undefined) {
      d.body.split('\n').forEach((line, i) => {
        const rule = secretRuleOf(line);
        if (rule) out.push(hit(d.file, `body line ${i + 1}`, `matches the secret rule ${rule}`));
      });
    }
  }
  return out;
}
