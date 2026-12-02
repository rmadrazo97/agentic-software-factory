// The link page (CHT-2), served by ACC's page server inside its forge session (ACC's routes mount
// `GET` and `POST` `CHAT_PATHS.link`; its CSP, framing and Host checks apply). Three forms, all
// POST with the session's CSRF token: type the code; confirm or refuse what it names; done. Every
// value shown is escaped; the labels came from Slack and are the account holder's to choose, so
// the IDs are shown beside them.

import type { ForgeSession } from './contract.js';
import type { ChatLinks, ConfirmRefusal, LinkPreview, PreviewRefusal } from './link.js';

export interface PageAnswer {
  status: 200 | 400 | 403;
  html: string;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"'`]/g, (c) => `&#${c.charCodeAt(0)};`);
}

const REFUSAL_TEXT: Record<PreviewRefusal | ConfirmRefusal, string> = {
  csrf: 'This form has expired. Reload the page and try again.',
  locked: 'Too many wrong codes. Wait ten minutes, then ask for a new code in chat.',
  'bad-code':
    'That code is not valid. Codes expire after ten minutes and work once; ask for a new one in chat with /factory link.',
  'bad-nonce': 'This confirmation has expired. Type the code again.',
  'already-linked': 'That chat account is already linked. Unlink it in chat first (/factory unlink).',
  'forge-taken': 'Your forge login is already linked to a chat account. Unlink that one first.',
  'not-member': 'Your forge login is not a member of this factory, so a link would give it nothing.',
};

function page(title: string, body: string): string {
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title></head><body><main>`,
    `<h1>${escapeHtml(title)}</h1>`,
    body,
    '</main></body></html>',
  ].join('');
}

function hidden(name: string, value: string): string {
  return `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`;
}

export function codeForm(session: ForgeSession, problem: string | null = null): string {
  return page(
    'Link your chat account',
    [
      `<p>Signed in as forge login <strong>${escapeHtml(session.user.login)}</strong>.</p>`,
      problem === null ? '' : `<p role="alert">${escapeHtml(problem)}</p>`,
      '<form method="post">',
      hidden('csrf', session.csrf),
      hidden('step', 'preview'),
      '<label>Code from your chat DM <input name="code" autocomplete="off" spellcheck="false" maxlength="16" required></label>',
      '<button type="submit">Continue</button></form>',
    ].join(''),
  );
}

export function confirmPage(session: ForgeSession, p: LinkPreview): string {
  const form = (step: 'confirm' | 'cancel', label: string) =>
    `<form method="post">${hidden('csrf', session.csrf)}${hidden('step', step)}${hidden('nonce', p.nonce)}<button type="submit">${escapeHtml(label)}</button></form>`;
  return page(
    'Confirm the link',
    [
      '<p>Link this chat account</p>',
      `<p>chat account: <strong>${escapeHtml(p.labels.user)}</strong> (<code>${escapeHtml(p.chat.user)}</code>)</p>`,
      `<p>workspace: <strong>${escapeHtml(p.labels.workspace)}</strong> (<code>${escapeHtml(p.chat.workspace)}</code>)</p>`,
      `<p>to your forge login <strong>${escapeHtml(p.forgeLogin)}</strong>?</p>`,
      '<p>Whoever holds that chat account will act in the factory as you. If it is not your own account, do not confirm.</p>',
      form('confirm', 'Yes, this is my chat account'),
      form('cancel', 'No, this is not my account'),
    ].join(''),
  );
}

function donePage(session: ForgeSession): string {
  return page(
    'Linked',
    `<p>Your chat account is linked to <strong>${escapeHtml(session.user.login)}</strong>. You can close this page.</p>`,
  );
}

function cancelledPage(): string {
  return page('Not linked', '<p>Nothing was linked, and the code no longer works.</p>');
}

export function handleLinkGet(session: ForgeSession): PageAnswer {
  return { status: 200, html: codeForm(session) };
}

export async function handleLinkPost(
  links: ChatLinks,
  session: ForgeSession,
  form: Readonly<Record<string, string | undefined>>,
): Promise<PageAnswer> {
  const step = form.step;
  if (step === 'preview') {
    const r = await links.preview(session, { code: form.code, csrf: form.csrf });
    if (r.ok) return { status: 200, html: confirmPage(session, r.preview) };
    return { status: r.reason === 'csrf' ? 403 : 400, html: codeForm(session, REFUSAL_TEXT[r.reason]) };
  }
  if (step === 'confirm') {
    const r = await links.confirm(session, { nonce: form.nonce, csrf: form.csrf });
    if (r.ok) return { status: 200, html: donePage(session) };
    return { status: r.reason === 'csrf' ? 403 : 400, html: codeForm(session, REFUSAL_TEXT[r.reason]) };
  }
  if (step === 'cancel') {
    const ok = links.cancel(session, { nonce: form.nonce, csrf: form.csrf });
    return ok ? { status: 200, html: cancelledPage() } : { status: 403, html: codeForm(session, REFUSAL_TEXT.csrf) };
  }
  return { status: 400, html: codeForm(session) };
}
