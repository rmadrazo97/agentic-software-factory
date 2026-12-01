// The Slack text primitives every template uses (moved out of `templates.ts` so `launch.ts` shares
// them without an import cycle). Every variable string is masked, capped and escaped here.
import { mask, maskLine } from '@asf/api';

export const NAME_MAX = 80;

/** Slack's three control characters; with them escaped no text can form a link, mention or `<!channel>`. */
export function escapeSlack(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** A masked, one-line, capped, escaped field. */
export function field(text: string, max = NAME_MAX): string {
  return escapeSlack(maskLine(text, max));
}

/** A link to the owner's pull request or branch. Only http(s) URLs; anything else is dropped. */
export function link(url: string | null, label: string): string {
  if (url === null) return '';
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return '';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
  const href = mask(u.toString())
    .replace(/[<>|\s]/g, encodeURIComponent)
    .replace(/&/g, '&amp;');
  return `<${href}|${escapeSlack(label)}>`;
}
