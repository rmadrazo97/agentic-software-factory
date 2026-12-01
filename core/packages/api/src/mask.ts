// The one `mask` (invariant 15). Applied by the service to every string it publishes, stores as
// text, or hands to triage, and again by the Slack door to every string it posts. Fixed patterns
// only; it errs toward masking. The rules run in table order; each replaces a whole match.
//
// Lives in `api` so every door can use the same function without importing `seams`
// (`seams` re-exports it, so `ServiceContext.mask` is this function).

export interface MaskRule {
  readonly name: string;
  readonly pattern: RegExp;
  /** Replacement text, or a function for rules that keep a prefix or check a match. */
  readonly replace: string | ((match: string, ...groups: string[]) => string);
}

function luhnValid(digits: string): boolean {
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

export const MASK_RULES: readonly MaskRule[] = [
  // PEM blocks first: they span lines and hold base64 the other rules would cut up.
  {
    name: 'pem-block',
    pattern: /-----BEGIN [A-Z0-9 ]{1,40}-----[\s\S]*?-----END [A-Z0-9 ]{1,40}-----/g,
    replace: '[pem]',
  },
  { name: 'pem-unterminated', pattern: /-----BEGIN [A-Z0-9 ]{1,40}-----[\s\S]*$/g, replace: '[pem]' },
  { name: 'anthropic-key', pattern: /sk-ant-[A-Za-z0-9_-]{8,}/g, replace: '[anthropic-key]' },
  // v0.7 (request ahead-v07-openrouter §3; inv-62): a bare OpenRouter key, wherever it appears.
  { name: 'openrouter-key', pattern: /sk-or-v1-[A-Za-z0-9]{8,}/g, replace: '[openrouter-key]' },
  {
    name: 'github-token',
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,255}|github_pat_[A-Za-z0-9_]{20,255})/g,
    replace: '[github-token]',
  },
  {
    name: 'slack-token',
    pattern: /\b(?:xox[abposre]-[A-Za-z0-9-]{6,}|xapp-[A-Za-z0-9-]{6,})/g,
    replace: '[slack-token]',
  },
  {
    name: 'factory-token',
    pattern: /\b(?:asfr_[A-Za-z0-9_-]{16,}|asfs\.[A-Z][A-Z0-9]{1,9}-[0-9]+\.[0-9]+\.[A-Za-z0-9_-]{16,})/g,
    replace: '[factory-token]',
  },
  {
    name: 'authorization-header',
    pattern: /\b(authorization\s*[:=]\s*)(?:(?:bearer|basic|token|bot)\s+)?[^\s"',;]{6,}/gi,
    replace: (_m, prefix) => `${prefix}[masked]`,
  },
  {
    name: 'bearer-value',
    pattern: /\b(bearer|token)(\s+)(?=[A-Za-z0-9._~+/=-]*[0-9])[A-Za-z0-9._~+/=-]{12,}/gi,
    replace: (_m, word, space) => `${word}${space}[masked]`,
  },
  { name: 'email', pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, replace: '[email]' },
  {
    name: 'card-number',
    pattern: /(?<![\w.-])\d(?:[ -]?\d){12,18}(?![\w.-])/g,
    replace: (m) => (luhnValid(m.replace(/[ -]/g, '')) ? '[card]' : m),
  },
  {
    name: 'phone-international',
    pattern: /(?<![\w+])\+\d{1,3}(?:[ .-]?\(?\d{1,4}\)?){2,5}(?![\w.])/g,
    replace: '[phone]',
  },
  {
    name: 'phone-national',
    pattern: /(?<![\w.(-])(?:\(\d{3}\) ?|\d{3}[ .-])\d{3}[ .-]\d{4}(?![\w.-])/g,
    replace: '[phone]',
  },
  { name: 'phone-trunk', pattern: /(?<![\w.-])0\d{2,4}[ .-]\d{3,4}[ .-]\d{3,4}(?![\w.-])/g, replace: '[phone]' },
];

const IGNORABLE_RE = /\p{Default_Ignorable_Code_Point}/gu;

/** Removes default-ignorable code points and applies NFKC until neither changes the text. */
function foldForMask(text: string): string {
  let cur = text;
  for (let i = 0; i < 4; i += 1) {
    const next = cur.replace(IGNORABLE_RE, '').normalize('NFKC');
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

/**
 * Masks every rule's matches in `text`. Idempotent: masking masked text changes nothing.
 * The text is first folded (NFKC, default-ignorable code points removed), so a zero-width
 * character or a fullwidth letter inside a token cannot hide it from the rules. The result is
 * the folded text: what is published never carries invisible characters either.
 */
export function mask(text: string): string {
  let out = foldForMask(text);
  for (const rule of MASK_RULES) {
    rule.pattern.lastIndex = 0;
    out =
      typeof rule.replace === 'string'
        ? out.replace(rule.pattern, rule.replace)
        : out.replace(rule.pattern, rule.replace as (m: string, ...g: string[]) => string);
  }
  return out;
}

/** Masks every string in a JSON-like value (structured step outputs, PR bodies built from them). */
export function maskDeep<T>(value: T): T {
  if (typeof value === 'string') return mask(value) as T;
  if (Array.isArray(value)) return value.map((v) => maskDeep(v)) as T;
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = maskDeep(v);
    return out as T;
  }
  return value;
}

/** Masks, collapses whitespace to single spaces, and caps at `max` code points (an ellipsis marks a cut). */
export function maskLine(text: string, max: number): string {
  const one = mask(text).replace(/\s+/g, ' ').trim();
  const cps = [...one];
  return cps.length <= max ? one : `${cps.slice(0, Math.max(0, max - 1)).join('')}…`;
}

export type Mask = (text: string) => string;
