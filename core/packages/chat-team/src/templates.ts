// Fixed reply templates. Every reply goes to the person's own DM (CHT-3) and is masked once more
// at post. No template repeats a request's or a question's text; a link code appears only in the
// template for the person's own DM.

import type { TeamHelpProblem } from './commands.js';
import type { AskReply, TeamItemView, TeamNeedsYou } from './contract.js';

const STATE_WORDS: Record<TeamItemView['state'], string> = {
  created: 'created',
  triaged: 'triaged, brief waiting',
  queued: 'queued',
  running: 'running',
  in_review: 'in review',
  merged: 'merged',
  failed: 'failed',
  cancelled: 'cancelled',
};

/** Backticks and angle brackets would let a title open a mention or a link in Slack. */
function plain(text: string): string {
  return text.replace(/[`<>]/g, "'").replace(/\s+/g, ' ').trim();
}

export function linkCode(code: string, linkUrl: string, minutes: number): string {
  return [
    `Your link code: *${code}* (single use, expires in ${minutes} minutes).`,
    `Open ${linkUrl}, sign in with your forge login, type the code, and check that the page names *your* chat account and workspace before you confirm.`,
    'If you did not ask for this, ignore it: nothing is linked until you confirm on that page.',
  ].join('\n');
}

export function linkedNotice(forgeLogin: string): string {
  return `This chat account is now linked to the forge login ${plain(forgeLogin)}. If that was not you, type \`/factory unlink\` and tell the factory owner.`;
}

export function notLinked(): string {
  return 'This chat account is not linked to a forge login, so the factory does nothing for it. Type `/factory link` to link it.';
}

export function unlinked(done: boolean): string {
  return done ? 'This chat account is no longer linked.' : 'This chat account was not linked.';
}

export function requestCreated(key: string): string {
  return `Request ${key} created. Its brief comes back to you here; \`/factory status ${key}\` shows where it is.`;
}

function itemLine(i: TeamItemView): string {
  const title = i.title === null ? '' : ` ${plain(i.title)}`;
  return `${i.key} (${i.app}): ${STATE_WORDS[i.state]}${title ? ` -${title}` : ''}`;
}

export function itemStatus(i: TeamItemView): string {
  return itemLine(i);
}

export function myItems(items: TeamItemView[]): string {
  if (items.length === 0) return 'You have no open items.';
  return ['Your open items:', ...items.slice(0, 20).map((i) => `- ${itemLine(i)}`)].join('\n');
}

const WHAT: Record<TeamNeedsYou['items'][number]['what'], string> = {
  answer: 'questions to answer',
  accept: 'a brief to accept',
  review: 'a pull request to review',
};

export function needsYou(n: TeamNeedsYou): string {
  if (n.items.length === 0) return 'Nothing needs you.';
  return ['Needs you:', ...n.items.slice(0, 20).map((i) => `- ${i.key}: ${WHAT[i.what]}`)].join('\n');
}

export function askReply(r: AskReply): string {
  if (r.notFound) return 'Not found in the shared context.';
  const lines = ['From the shared context (each quote checked against its file):'];
  r.claims.slice(0, 10).forEach((c, i) => {
    const behind = c.behind === 0 ? 'current' : `${c.behind} commit${c.behind === 1 ? '' : 's'} behind`;
    lines.push(
      `${i + 1}. > ${plain(c.quote)}`,
      `   ${c.scope}/${c.path}@${c.commit.slice(0, 12)} (${behind}${c.overdue ? ', due for review' : ''})`,
    );
  });
  return lines.join('\n');
}

/**
 * v1.x fix-cht-shd (correctness w23 #4): the accept page is owner-only (ACC), and the door cannot
 * tell the owner from a member, so the hand-over says who accepts.
 */
export function acceptHandOver(key: string, pageUrl: string): string {
  return `The factory owner accepts ${key} on the accept page, signed in with their forge login: ${pageUrl}\nIf you are not the owner, there is nothing to do: the owner accepts it. A click in chat cannot accept.`;
}

export function ownerOnly(name: string): string {
  return `\`${name}\` is not a team command. The factory owner uses it from their own DM or the CLI.`;
}

const HELP: Record<TeamHelpProblem, string> = {
  unknown: 'I did not recognise that command.',
  'bad-key': 'That needs an item key, like ASF-12.',
  empty: 'That needs some text after the command.',
  'too-long': 'That text is too long.',
  'bad-app': 'That app name is not valid.',
  'bad-arguments': 'That command takes no arguments.',
};

/** `history`: decision 65; off, the door works through `/factory` in a DM only. */
export function help(problem: TeamHelpProblem | null, history: boolean): string {
  return [
    ...(problem === null ? [] : [HELP[problem]]),
    history
      ? 'Team commands (`/factory <command>`, or mention me in a channel; replies come here):'
      : 'Team commands (`/factory <command>` in a DM; replies come here):',
    '- `request [--app <app>] <text>`',
    '- `status [<key>]`',
    '- `needs-you`',
    '- `ask <question>`',
    '- `accept <key>` (the accept page link; the owner accepts)',
    '- `link`, `unlink`',
  ].join('\n');
}

export function refused(code: string, rule: string | undefined): string {
  return `The factory refused that (${code}${rule ? `: ${rule}` : ''}).`;
}

export function serviceDown(): string {
  return 'The factory did not answer. Try again later.';
}
