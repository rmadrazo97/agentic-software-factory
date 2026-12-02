// Team text → one command. Only the command word and its fixed arguments are read; the text of
// `request` and `ask` is passed on unchanged as untrusted input (CHT-5) and is never parsed for
// further commands or links. Owner actions stay on the owner's pinned DM and the CLI.
import { AppNameSchema, ASK_LIMITS, STEP_LIMITS, WorkItemKeySchema } from '@asf/api';

export type TeamHelpProblem = 'unknown' | 'bad-key' | 'empty' | 'too-long' | 'bad-app' | 'bad-arguments';

/** Commands a team member cannot use here: the owner's DM door and the CLI hold them. */
export const OWNER_ONLY_COMMANDS = [
  'pause',
  'resume',
  'kill',
  'retry',
  'onboard',
  'close',
  'config',
  'digest',
  'brief',
  'answer',
] as const;

export type TeamCommand =
  | { kind: 'request'; app: string | null; text: string }
  | { kind: 'status'; key: string | null }
  | { kind: 'needs-you' }
  | { kind: 'ask'; question: string }
  /** Accept never completes in chat (decision 24): the door answers with the page link. */
  | { kind: 'accept'; key: string }
  | { kind: 'link' }
  | { kind: 'unlink' }
  | { kind: 'owner-only'; name: string }
  | { kind: 'help'; problem: TeamHelpProblem | null };

const OWNER_ONLY: ReadonlySet<string> = new Set(OWNER_ONLY_COMMANDS);

function splitWord(text: string): { word: string; rest: string } {
  const m = /^(\S+)(?:\s+([\s\S]*))?$/.exec(text);
  return { word: m?.[1] ?? '', rest: m?.[2] ?? '' };
}

function key(text: string | undefined): string | null {
  if (text === undefined) return null;
  const k = text.toUpperCase();
  return WorkItemKeySchema.safeParse(k).success ? k : null;
}

function parseRequest(after: string): TeamCommand {
  let app: string | null = null;
  let text = after;
  const first = splitWord(after);
  if (first.word === '--app' || first.word.startsWith('--app=')) {
    const inline = first.word.startsWith('--app=');
    const name = inline ? first.word.slice('--app='.length) : splitWord(first.rest).word;
    if (!AppNameSchema.safeParse(name).success) return { kind: 'help', problem: 'bad-app' };
    app = name;
    text = inline ? first.rest : splitWord(first.rest).rest;
  }
  if (text.trim() === '') return { kind: 'help', problem: 'empty' };
  if (text.length > STEP_LIMITS.requestText) return { kind: 'help', problem: 'too-long' };
  return { kind: 'request', app, text };
}

export function parseTeamCommand(input: string): TeamCommand {
  const { word, rest } = splitWord(input.replace(/^\s+/, ''));
  const cmd = word.toLowerCase();
  const args = rest.trim() === '' ? [] : rest.trim().split(/\s+/);
  switch (cmd) {
    case 'request':
      return parseRequest(rest);
    case 'ask':
      if (rest.trim() === '') return { kind: 'help', problem: 'empty' };
      if (rest.length > ASK_LIMITS.questionMax) return { kind: 'help', problem: 'too-long' };
      return { kind: 'ask', question: rest };
    case 'status': {
      if (args.length === 0) return { kind: 'status', key: null };
      const k = args.length === 1 ? key(args[0]) : null;
      return k ? { kind: 'status', key: k } : { kind: 'help', problem: 'bad-key' };
    }
    case 'needs-you':
    case 'needsyou':
      return args.length === 0 ? { kind: 'needs-you' } : { kind: 'help', problem: 'bad-arguments' };
    case 'accept': {
      const k = args.length === 1 ? key(args[0]) : null;
      return k ? { kind: 'accept', key: k } : { kind: 'help', problem: 'bad-key' };
    }
    case 'link':
    case 'unlink':
      return args.length === 0 ? { kind: cmd } : { kind: 'help', problem: 'bad-arguments' };
    case 'help':
    case '':
      return { kind: 'help', problem: null };
    default:
      return OWNER_ONLY.has(cmd) ? { kind: 'owner-only', name: cmd } : { kind: 'help', problem: 'unknown' };
  }
}
