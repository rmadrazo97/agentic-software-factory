// Server-rendered HTML, no script, no client framework (plan-v1.x ACC deltas, ours). The brief is
// untrusted text (ACC-3): every string goes through `show`, which first makes control, bidi and
// invisible characters visible (`\u{…}`, as terminals get them) and then escapes the five HTML
// metacharacters, so nothing in it is ever markup. Only fixed fields are shown; their lengths are
// capped by the catalogue's schemas, which the routes check before rendering.
import { createHash } from 'node:crypto';
import { terminalClean } from '@asf/api';
import type { AcceptBriefView } from './backend.js';

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;',
  );
}

/** Untrusted text → safe HTML text (never markup, nothing hidden). */
export function show(s: string): string {
  return escapeHtml(terminalClean(s));
}

const CSS = [
  'body{font:16px/1.5 system-ui,sans-serif;margin:0 auto;max-width:46rem;padding:1rem;color:#111;background:#fff}',
  'h1{font-size:1.3rem}h2{font-size:1.05rem;margin-top:1.5rem}',
  '.pre{white-space:pre-wrap;overflow-wrap:anywhere}',
  'dl{display:grid;grid-template-columns:max-content 1fr;gap:.25rem 1rem}dt{font-weight:600}dd{margin:0;overflow-wrap:anywhere}',
  '.note{padding:.5rem .75rem;border:1px solid #999;border-radius:4px}',
  'label{display:block;margin:1rem 0 .25rem}input[type=text]{font:inherit;padding:.3rem}',
  'button{font:inherit;padding:.4rem 1rem;margin-top:.75rem}',
  '@media (prefers-color-scheme:dark){body{color:#eee;background:#111}.note{border-color:#666}}',
].join('');

const STYLE_HASH = `'sha256-${createHash('sha256').update(CSS, 'utf8').digest('base64')}'`;

export interface Rendered {
  html: string;
  /** The Content-Security-Policy for this page. */
  csp: string;
}

/**
 * No script at all, the one stylesheet by hash, no framing (ACC-3), forms only to this origin
 * (and, on the sign-in page, the redirect to the IdP's authorize page, which `form-action` covers).
 */
export function csp(formActionExtra: string | null): string {
  return [
    "default-src 'none'",
    `style-src ${STYLE_HASH}`,
    `form-action 'self'${formActionExtra ? ` ${formActionExtra}` : ''}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join('; ');
}

function layout(title: string, body: string, formActionExtra: string | null = null): Rendered {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="same-origin"><title>${escapeHtml(title)}</title><style>${CSS}</style></head>
<body>${body}</body></html>`;
  return { html, csp: csp(formActionExtra) };
}

/**
 * Before sign-in: no brief text and no hint whether the key exists (a chat unfurler or a stranger
 * learns nothing). The button is a POST, so a GET of the link starts nothing.
 */
export function signInPage(key: string | null, idpOrigin: string, notice: string | null = null): Rendered {
  const k = key ? `<input type="hidden" name="key" value="${escapeHtml(key)}">` : '';
  return layout(
    'Accept a brief',
    `<h1>Accept a brief${key ? ` · ${escapeHtml(key)}` : ''}</h1>
${notice ? `<p class="note">${escapeHtml(notice)}</p>` : ''}
<p>Sign in with GitHub to see the whole brief. Accepting needs a GitHub session; a chat click alone is not enough.</p>
<form method="post" action="/sign-in">${k}<button type="submit">Sign in with GitHub</button></form>`,
    idpOrigin,
  );
}

export interface BriefPageInput {
  view: AcceptBriefView;
  login: string;
  csrf: string;
  /** Null when the brief cannot be accepted now (not a draft, expired, route not acceptable). */
  nonce: string | null;
  why: string | null;
  /** The session's URL prefix (`/s/<path key>` on a loopback origin, else ''): its forms post there. */
  base?: string;
}

export function briefPage(p: BriefPageInput): Rendered {
  const { view } = p;
  const b = view.brief;
  const base = p.base ?? '';
  const who = `<p>Signed in as <strong>${show(p.login)}</strong>.</p>${signOutForm(p.csrf, base)}`;
  if (!b) {
    return layout(
      `${view.key}`,
      `<h1>${escapeHtml(view.key)}</h1>${who}<p class="note">This item has no brief yet. Come back once triage is done.</p>`,
    );
  }
  const list = (xs: readonly string[]) =>
    xs.length === 0 ? '<p>None.</p>' : `<ol>${xs.map((x) => `<li class="pre">${show(x)}</li>`).join('')}</ol>`;
  const creds =
    view.credentials.length === 0
      ? '<p>None. The run gets no credential.</p>'
      : `<ul>${view.credentials.map((c) => `<li><code>${show(c)}</code></li>`).join('')}</ul>`;
  // GH-121 spec 2: the outside sources the work reads, each URL and pin, so they are accepted knowingly.
  const network = b.network
    ? `<h2>Needs a network read</h2><ol>${b.network.sources
        .map((s) => `<li><code>${show(s.url)}</code> pin <code>${show(s.pin)}</code></li>`)
        .join('')}</ol>\n`
    : '';
  // What the service stores for a plain accept when the build is the first step; other routes answer nothing.
  const taken =
    p.nonce && b.questions.length > 0 && (b.route === 'direct' || b.route === 'brief')
      ? `<p class="note">Accepting takes the suggested answers (in [brackets]); a question without one is left to the builder. To change them, use the CLI: <code>factory adjust ${escapeHtml(view.key)} --answer</code></p>\n`
      : '';
  const form = p.nonce
    ? `<form method="post" action="${escapeHtml(base)}/accept/${escapeHtml(view.key)}">
<input type="hidden" name="csrf" value="${escapeHtml(p.csrf)}">
<input type="hidden" name="nonce" value="${escapeHtml(p.nonce)}">
<input type="hidden" name="version" value="${b.version}">
<input type="hidden" name="sha256" value="${escapeHtml(b.sha256)}">
<label for="confirmKey">To accept, type the key <strong>${escapeHtml(view.key)}</strong></label>
<input type="text" id="confirmKey" name="confirmKey" required autocomplete="off" spellcheck="false" maxlength="16">
<button type="submit">Accept this brief</button>
</form>
<p>Accepting makes you accountable for this work. The run starts from exactly this brief (version ${b.version}).</p>`
    : `<p class="note">${escapeHtml(p.why ?? 'This brief cannot be accepted now.')}</p>`;
  return layout(
    `${view.key} · brief`,
    `<h1>${escapeHtml(view.key)} · <span class="pre">${show(b.title)}</span></h1>
${who}
<dl><dt>App</dt><dd>${show(view.app)}</dd><dt>Route</dt><dd>${show(b.route)}</dd>
<dt>Version</dt><dd>${b.version} (${escapeHtml(b.status)})</dd><dt>Expires</dt><dd>${escapeHtml(b.expiresAt)}</dd>
<dt>SHA-256</dt><dd><code>${escapeHtml(b.sha256)}</code></dd></dl>
<h2>Intent</h2><p class="pre">${show(b.intent)}</p>
<h2>Acceptance criteria</h2>${list(b.acceptance)}
<h2>Open questions</h2>${list(b.questions)}
${taken}${network}<h2>Credentials the run will get</h2>${creds}
${form}`,
  );
}

function signOutForm(csrf: string, base: string): string {
  return `<form method="post" action="${escapeHtml(base)}/sign-out"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><button type="submit">Sign out</button></form>`;
}

export function messagePage(
  title: string,
  message: string,
  link: { href: string; text: string } | null = null,
): Rendered {
  return layout(
    title,
    `<h1>${escapeHtml(title)}</h1><p class="note">${escapeHtml(message)}</p>${
      link ? `<p><a href="${escapeHtml(link.href)}">${escapeHtml(link.text)}</a></p>` : ''
    }`,
  );
}

// ---- v1.x CHT (wave 2): the chat pages' sign-in ----
/**
 * Sign-in for the team chat pages: `link` (any forge identity, a link session that can only link a
 * chat account) or `install` (the owner, to install the client's Slack app). No item, no brief.
 */
export function chatSignInPage(purpose: 'link' | 'install', idpOrigin: string): Rendered {
  const title = purpose === 'link' ? 'Link your chat account' : 'Install the chat app';
  const why =
    purpose === 'link'
      ? 'Sign in with GitHub, then type the code the factory sent to your chat DM. This session can only link a chat account.'
      : 'Sign in with GitHub as the factory owner to install the Slack app your admin created.';
  return layout(
    title,
    `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(why)}</p>
<form method="post" action="/sign-in"><input type="hidden" name="for" value="${purpose}"><button type="submit">Sign in with GitHub</button></form>`,
    idpOrigin,
  );
}

/** A chat page's own HTML (built and escaped by the chat port), with this server's policy. */
export function chatPage(html: string): Rendered {
  return { html, csp: csp(null) };
}
// ---- end v1.x CHT ----
